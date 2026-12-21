import { createHmac, timingSafeEqual } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import { runQuoteAgent } from '@/lib/agent/orchestrator';
import type { LlmMessage, TenantConfig } from '@/lib/agent/types';
import { createLlmAdapterFromEnv } from '@/lib/llm/adapter';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

export const maxDuration = 60;

interface WaIncomingMessage {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text?: { body?: string };
  image?: { id?: string; caption?: string; mime_type?: string };
  document?: { id?: string; caption?: string; filename?: string; mime_type?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
}

interface WaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: {
          phone_number_id?: string;
          display_phone_number?: string;
        };
        contacts?: Array<{
          wa_id?: string;
          profile?: { name?: string };
        }>;
        messages?: WaIncomingMessage[];
      };
    }>;
  }>;
}

interface NormalizedInboundEvent {
  phoneNumberId: string;
  externalMessageId: string;
  customerPhone: string;
  customerName: string | null;
  messageType: 'text' | 'image' | 'document' | 'audio' | 'interactive';
  body: string;
  mediaMimeType: string | null;
  rawPayload: WaIncomingMessage;
}

function verifyMetaSignature(rawBody: string, signatureHeader: string | null): boolean {
  const appSecret = process.env.WA_APP_SECRET;
  if (!appSecret) {
    return process.env.NODE_ENV !== 'production';
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const expected = `sha256=${createHmac('sha256', appSecret)
    .update(rawBody, 'utf8')
    .digest('hex')}`;

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, receivedBuf);
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return raw.trim();
  return `+${digits}`;
}

function extractInboundEvents(payload: WaWebhookPayload): NormalizedInboundEvent[] {
  const events: NormalizedInboundEvent[] = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !value?.messages?.length) continue;

      const contactMap = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (c.wa_id && c.profile?.name) {
          contactMap.set(c.wa_id, c.profile.name);
        }
      }

      for (const msg of value.messages) {
        if (!msg.id || !msg.from) continue;

        let messageType: NormalizedInboundEvent['messageType'] = 'text';
        let body = '';
        let mediaMimeType: string | null = null;

        if (msg.type === 'text') {
          messageType = 'text';
          body = msg.text?.body?.trim() || '';
        } else if (msg.type === 'interactive') {
          messageType = 'interactive';
          body =
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title ||
            '';
        } else if (msg.type === 'image') {
          messageType = 'image';
          mediaMimeType = msg.image?.mime_type || 'image/jpeg';
          body =
            msg.image?.caption?.trim() ||
            '[Pembeli mengirim foto daftar kebutuhan tanpa teks tambahan]';
        } else if (msg.type === 'document') {
          messageType = 'document';
          mediaMimeType = msg.document?.mime_type || 'application/pdf';
          const fileNote = msg.document?.filename
            ? ` (${msg.document.filename})`
            : '';
          body =
            msg.document?.caption?.trim() ||
            `[Pembeli mengirim dokumen${fileNote}]`;
        } else if (msg.type === 'audio') {
          messageType = 'audio';
          body = '[Pembeli mengirim pesan suara]';
        } else {
          continue;
        }

        if (!body) continue;

        events.push({
          phoneNumberId,
          externalMessageId: msg.id,
          customerPhone: normalizePhone(msg.from),
          customerName: contactMap.get(msg.from) ?? null,
          messageType,
          body,
          mediaMimeType,
          rawPayload: msg,
        });
      }
    }
  }

  return events;
}

async function sendWhatsAppTextMessage(params: {
  phoneNumberId: string;
  to: string;
  text: string;
}): Promise<string | null> {
  const token = process.env.WA_ACCESS_TOKEN;
  if (!token) {
    console.warn('[Quotra WA] WA_ACCESS_TOKEN belum diset, pengiriman pesan dilewati.');
    return null;
  }

  const graphVersion = process.env.WA_GRAPH_VERSION || 'v22.0';
  const toDigits = params.to.replace(/[^\d]/g, '');

  const res = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(params.phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toDigits,
        type: 'text',
        text: {
          preview_url: false,
          body: params.text.slice(0, 4096),
        },
      }),
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[Quotra WA] Gagal kirim pesan (${res.status}):`, errText);
    return null;
  }

  const json = (await res.json()) as { messages?: Array<{ id?: string }> };
  return json.messages?.[0]?.id ?? null;
}

async function processInboundEvent(event: NormalizedInboundEvent): Promise<void> {
  const supabase = createAdminSupabaseClient();

  const { data: tenantRow, error: tenantErr } = await supabase
    .from('tenants')
    .select(
      'id, name, status, currency, default_tax_rate, approval_amount_threshold, max_auto_discount_pct, quote_validity_days, monthly_token_quota, monthly_tokens_used, system_prompt_override'
    )
    .eq('wa_phone_number_id', event.phoneNumberId)
    .single();

  if (tenantErr || !tenantRow) {
    console.warn(
      `[Quotra WA] Tidak ada tenant untuk wa_phone_number_id=${event.phoneNumberId}`
    );
    return;
  }

  const tenant: TenantConfig = {
    id: tenantRow.id,
    name: tenantRow.name,
    status: tenantRow.status,
    currency: tenantRow.currency,
    default_tax_rate: Number(tenantRow.default_tax_rate),
    approval_amount_threshold: Number(tenantRow.approval_amount_threshold),
    max_auto_discount_pct: Number(tenantRow.max_auto_discount_pct),
    quote_validity_days: Number(tenantRow.quote_validity_days),
    monthly_token_quota: Number(tenantRow.monthly_token_quota),
    monthly_tokens_used: Number(tenantRow.monthly_tokens_used),
    system_prompt_override: tenantRow.system_prompt_override,
  };

  const nowIso = new Date().toISOString();
  const { data: conversation, error: convErr } = await supabase
    .from('conversations')
    .upsert(
      {
        tenant_id: tenant.id,
        channel: 'whatsapp',
        external_contact_id: event.customerPhone,
        contact_name: event.customerName,
        last_message_at: nowIso,
      },
      { onConflict: 'tenant_id,channel,external_contact_id' }
    )
    .select('id, is_human_takeover')
    .single();

  if (convErr || !conversation) {
    console.error('[Quotra WA] Gagal upsert conversation:', convErr?.message);
    return;
  }

  const { data: insertedMsg, error: msgErr } = await supabase
    .from('messages')
    .insert({
      tenant_id: tenant.id,
      conversation_id: conversation.id,
      direction: 'inbound',
      sender_type: 'customer',
      external_message_id: event.externalMessageId,
      message_type: event.messageType,
      body: event.body,
      media_mime_type: event.mediaMimeType,
      raw_payload: event.rawPayload,
    })
    .select('id')
    .single();

  if (msgErr) {
    if (msgErr.code === '23505') return;
    console.error('[Quotra WA] Gagal menyimpan pesan masuk:', msgErr.message);
    return;
  }

  if (conversation.is_human_takeover) return;

  const { data: preQuotaRows } = await supabase.rpc('increment_tenant_tokens', {
    p_tenant_id: tenant.id,
    p_tokens: 0,
  });

  if (Array.isArray(preQuotaRows) && preQuotaRows[0]) {
    tenant.monthly_tokens_used = Number(preQuotaRows[0].monthly_tokens_used);
    tenant.monthly_token_quota = Number(preQuotaRows[0].monthly_token_quota);
  }

  const { data: approverRow } = await supabase
    .from('tenant_members')
    .select('phone')
    .eq('tenant_id', tenant.id)
    .eq('is_active', true)
    .in('role', ['owner', 'approver', 'admin'])
    .not('phone', 'is', null)
    .limit(1)
    .maybeSingle();

  const defaultApproverPhone = approverRow?.phone ?? null;

  const { data: recentRows } = await supabase
    .from('messages')
    .select('id, direction, body')
    .eq('tenant_id', tenant.id)
    .eq('conversation_id', conversation.id)
    .neq('id', insertedMsg.id)
    .order('created_at', { ascending: false })
    .limit(10);

  const history: LlmMessage[] = (recentRows ?? [])
    .reverse()
    .filter((m) => typeof m.body === 'string' && m.body.trim().length > 0)
    .map((m) => ({
      role: m.direction === 'inbound' ? 'user' : 'assistant',
      content: m.body as string,
    }));

  const llm = createLlmAdapterFromEnv();
  const result = await runQuoteAgent({
    supabase,
    llm,
    tenant,
    triggerType: 'whatsapp_inbound',
    conversationId: conversation.id,
    history,
    userMessage: event.body,
    customerPhone: event.customerPhone,
    customerName: event.customerName,
    defaultApproverPhone,
    onTokensConsumed: async (tenantId, tokens) => {
      const { error } = await supabase.rpc('increment_tenant_tokens', {
        p_tenant_id: tenantId,
        p_tokens: tokens,
      });
      if (error) {
        console.error('[Quotra WA] Gagal mencatat token tenant:', error.message);
      }
    },
  });

  const outboundExternalId = await sendWhatsAppTextMessage({
    phoneNumberId: event.phoneNumberId,
    to: event.customerPhone,
    text: result.reply,
  });

  await supabase.from('messages').insert({
    tenant_id: tenant.id,
    conversation_id: conversation.id,
    direction: 'outbound',
    sender_type: 'agent',
    external_message_id: outboundExternalId,
    message_type: 'text',
    body: result.reply,
    raw_payload: {
      run_id: result.runId,
      status: result.status,
      total_tokens: result.totalTokens,
    },
  });

  if (result.approvalTriggered && defaultApproverPhone) {
    const { data: approval } = await supabase
      .from('pending_approvals')
      .select('approval_code, title, summary')
      .eq('tenant_id', tenant.id)
      .eq('run_id', result.runId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (approval) {
      const notifyText = [
        `[Approval Quotra - ${approval.approval_code}]`,
        approval.title,
        approval.summary ? `\n${approval.summary}` : '',
        '\nSilakan tinjau dan setujui melalui dashboard Approvals Quotra.',
      ]
        .filter(Boolean)
        .join('\n');

      await sendWhatsAppTextMessage({
        phoneNumberId: event.phoneNumberId,
        to: defaultApproverPhone,
        text: notifyText,
      });
    }
  }
}

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  if (
    mode === 'subscribe' &&
    token &&
    token === process.env.WA_VERIFY_TOKEN &&
    challenge
  ) {
    return new NextResponse(challenge, { status: 200 });
  }

  return NextResponse.json({ error: 'Webhook verification failed' }, { status: 403 });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-hub-signature-256');

  if (!verifyMetaSignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  let payload: WaWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WaWebhookPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const events = extractInboundEvents(payload);

  if (events.length > 0) {
    after(async () => {
      for (const event of events) {
        try {
          await processInboundEvent(event);
        } catch (err) {
          console.error('[Quotra WA] Error memproses event:', err);
        }
      }
    });
  }

  return NextResponse.json({ ok: true, queued: events.length }, { status: 200 });
}
