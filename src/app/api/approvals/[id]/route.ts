import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  generateAndUploadQuotePdf,
  QUOTE_PDF_BUCKET,
} from '@/lib/pdf/quote-pdf';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const maxDuration = 60;

const uuidSchema = z.string().uuid();

const decisionBodySchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  decision_note: z.string().max(500).optional(),
  send_to_whatsapp: z.boolean().optional(),
});

async function sendWhatsAppQuoteDocument(params: {
  phoneNumberId: string;
  to: string;
  documentUrl: string;
  filename: string;
  caption: string;
}): Promise<string | null> {
  const token = process.env.WA_ACCESS_TOKEN;
  if (!token) return null;

  const graphVersion = process.env.WA_GRAPH_VERSION || 'v22.0';
  const toDigits = params.to.replace(/[^\d]/g, '');
  if (!toDigits) return null;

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
        type: 'document',
        document: {
          link: params.documentUrl,
          filename: params.filename,
          caption: params.caption.slice(0, 1024),
        },
      }),
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[Quotra Approval WA] Gagal kirim dokumen (${res.status}):`, errText);
    return null;
  }

  const json = (await res.json()) as { messages?: Array<{ id?: string }> };
  return json.messages?.[0]?.id ?? null;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'ID approval tidak valid.' }, { status: 400 });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data, error } = await supabase
    .from('pending_approvals')
    .select(
      'id, tenant_id, quote_id, conversation_id, approval_code, action_type, title, summary, payload, status, decision_note, decided_at, expires_at, created_at'
    )
    .eq('id', id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: 'Tiket approval tidak ditemukan.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, approval: data });
}

async function handleDecision(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'ID approval tidak valid.' }, { status: 400 });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let bodyRaw: unknown;
  try {
    bodyRaw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Body JSON tidak valid.' }, { status: 400 });
  }

  const parsed = decisionBodySchema.safeParse(bodyRaw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Payload tidak valid.', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { decision, decision_note, send_to_whatsapp } = parsed.data;
  const trimmedNote = decision_note?.trim() || null;

  // Eksekusi melalui klien SSR (RLS + trg_pending_approvals_guard aktif penuh)
  const { data: updated, error: updateErr } = await supabase
    .from('pending_approvals')
    .update({
      status: decision,
      decision_note: trimmedNote,
    })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id, tenant_id, quote_id, conversation_id, approval_code, status')
    .maybeSingle();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 400 });
  }
  if (!updated) {
    return NextResponse.json(
      {
        error:
          'Tiket tidak ditemukan, sudah diproses, atau akun Anda tidak memiliki izin approval.',
      },
      { status: 409 }
    );
  }

  const adminSupabase = createAdminSupabaseClient();

  if (updated.conversation_id) {
    await adminSupabase
      .from('conversations')
      .update({ status: 'open' })
      .eq('id', updated.conversation_id)
      .eq('tenant_id', updated.tenant_id);
  }

  let pdfInfo: { storage_path: string; quote_number: string; download_url: string } | null =
    null;
  let pdfWarning: string | null = null;
  let whatsappSent = false;

  if (updated.quote_id) {
    await adminSupabase
      .from('quotes')
      .update({ status: decision === 'approved' ? 'approved' : 'rejected' })
      .eq('id', updated.quote_id)
      .eq('tenant_id', updated.tenant_id);

    if (decision === 'approved') {
      try {
        const { data: memberRow } = await adminSupabase
          .from('tenant_members')
          .select('display_name, role')
          .eq('tenant_id', updated.tenant_id)
          .eq('user_id', user.id)
          .maybeSingle();

        const approverLabel =
          memberRow?.display_name || user.email || 'Approver Internal';

        const pdf = await generateAndUploadQuotePdf({
          adminSupabase,
          tenantId: updated.tenant_id,
          quoteId: updated.quote_id,
          approvedByLabel: approverLabel,
        });

        pdfInfo = {
          storage_path: pdf.storagePath,
          quote_number: pdf.quoteNumber,
          download_url: `/api/quotes/${updated.quote_id}/pdf`,
        };

        // Opsional: kirim otomatis ke WhatsApp bila konfigurasi Meta aktif
        if (send_to_whatsapp !== false && process.env.WA_ACCESS_TOKEN) {
          const [tenantWaRes, quoteWaRes] = await Promise.all([
            adminSupabase
              .from('tenants')
              .select('name, wa_phone_number_id')
              .eq('id', updated.tenant_id)
              .single(),
            adminSupabase
              .from('quotes')
              .select('customer_phone, total_amount, currency')
              .eq('id', updated.quote_id)
              .eq('tenant_id', updated.tenant_id)
              .single(),
          ]);

          const phoneNumberId = tenantWaRes.data?.wa_phone_number_id as
            | string
            | null
            | undefined;
          const customerPhone = quoteWaRes.data?.customer_phone as
            | string
            | null
            | undefined;

          if (phoneNumberId && customerPhone) {
            const { data: signed } = await adminSupabase.storage
              .from(QUOTE_PDF_BUCKET)
              .createSignedUrl(pdf.storagePath, 60 * 60 * 24);

            if (signed?.signedUrl) {
              const waMsgId = await sendWhatsAppQuoteDocument({
                phoneNumberId,
                to: customerPhone,
                documentUrl: signed.signedUrl,
                filename: `${pdf.quoteNumber}.pdf`,
                caption: `Berikut Surat Penawaran Harga resmi ${pdf.quoteNumber} dari ${tenantWaRes.data?.name ?? 'kami'}. Silakan hubungi kami untuk konfirmasi PO.`,
              });

              if (waMsgId) {
                whatsappSent = true;
                await adminSupabase
                  .from('quotes')
                  .update({ status: 'sent' })
                  .eq('id', updated.quote_id)
                  .eq('tenant_id', updated.tenant_id);

                if (updated.conversation_id) {
                  await adminSupabase.from('messages').insert({
                    tenant_id: updated.tenant_id,
                    conversation_id: updated.conversation_id,
                    direction: 'outbound',
                    sender_type: 'agent',
                    external_message_id: waMsgId,
                    message_type: 'document',
                    body: `SPH resmi ${pdf.quoteNumber}.pdf telah disetujui dan dikirim.`,
                    media_mime_type: 'application/pdf',
                    raw_payload: {
                      approval_code: updated.approval_code,
                      storage_path: pdf.storagePath,
                    },
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        pdfWarning = err instanceof Error ? err.message : String(err);
      }
    }
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/approvals');
  revalidatePath('/dashboard/quotes');

  return NextResponse.json({
    ok: true,
    approval: updated,
    pdf: pdfInfo,
    whatsapp_sent: whatsappSent,
    warning: pdfWarning,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return handleDecision(req, context);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return handleDecision(req, context);
}
