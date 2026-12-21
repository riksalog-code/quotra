import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stdin as inputStream, stdout as outputStream } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { runQuoteAgent } from '@/lib/agent/orchestrator';
import type { LlmMessage, TenantConfig } from '@/lib/agent/types';
import { createLlmAdapterFromEnv } from '@/lib/llm/adapter';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

const DEFAULT_TENANT_SLUG = 'sumber-teknik-pilot';
const SIM_CONTACT_ID = '+6281999990001';
const SIM_CONTACT_NAME = 'Budi Santoso (Simulasi)';

const SCENARIOS: Record<string, { label: string; prompt: string }> = {
  ambiguous: {
    label: 'Uji Ambiguitas SKU (MCB 16A ada Schneider & Chint)',
    prompt:
      'Halo, minta penawaran Kabel NYM 3x2.5 Supreme 5 roll dan MCB 16A 20 pcs dong.',
  },
  standard: {
    label: 'Uji Draf SPH Standar (Di bawah ambang approval Rp 10 juta)',
    prompt:
      'Tolong buatkan penawaran untuk CV Maju Jaya: Kabel NYM 3x2.5 Supreme 5 roll dan Lampu Panel 18W Philips 10 unit.',
  },
  approval: {
    label: 'Uji Trigger Approval (Total > Rp 10 juta -> pending_approvals)',
    prompt:
      'Halo, saya dari PT Karya Konstruksi. Minta SPH resmi untuk MCCB 3P 100A Schneider 10 pcs dan Kabel NYM 3x2.5 Supreme 10 roll.',
  },
};

function loadEnvFile(filename: string): void {
  const fullPath = resolve(process.cwd(), filename);
  if (!existsSync(fullPath)) return;

  const content = readFileSync(fullPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;

    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function formatIdr(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

async function loadTenantAndConversation(slug: string, resetSession: boolean) {
  const supabase = createAdminSupabaseClient();

  const { data: tenantRow, error: tenantErr } = await supabase
    .from('tenants')
    .select(
      'id, name, status, currency, default_tax_rate, approval_amount_threshold, max_auto_discount_pct, quote_validity_days, monthly_token_quota, monthly_tokens_used, system_prompt_override'
    )
    .eq('slug', slug)
    .single();

  if (tenantErr || !tenantRow) {
    throw new Error(
      `Tenant dengan slug "${slug}" tidak ditemukan: ${tenantErr?.message ?? 'not found'}`
    );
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

  // Sinkronkan rollover kuota bulan baru (p_tokens = 0)
  const { data: preQuotaRows } = await supabase.rpc('increment_tenant_tokens', {
    p_tenant_id: tenant.id,
    p_tokens: 0,
  });

  if (Array.isArray(preQuotaRows) && preQuotaRows[0]) {
    tenant.monthly_tokens_used = Number(preQuotaRows[0].monthly_tokens_used);
    tenant.monthly_token_quota = Number(preQuotaRows[0].monthly_token_quota);
  }

  // Gunakan channel 'web' agar tidak bercampur dengan percakapan WhatsApp asli
  const { data: conversation, error: convErr } = await supabase
    .from('conversations')
    .upsert(
      {
        tenant_id: tenant.id,
        channel: 'web',
        external_contact_id: SIM_CONTACT_ID,
        contact_name: SIM_CONTACT_NAME,
        status: 'open',
        is_human_takeover: false,
        last_message_at: new Date().toISOString(),
      },
      { onConflict: 'tenant_id,channel,external_contact_id' }
    )
    .select('id')
    .single();

  if (convErr || !conversation) {
    throw new Error(`Gagal membuat sesi simulasi: ${convErr?.message ?? 'unknown'}`);
  }

  if (resetSession) {
    await supabase
      .from('messages')
      .delete()
      .eq('tenant_id', tenant.id)
      .eq('conversation_id', conversation.id);
  }

  return { supabase, tenant, conversationId: conversation.id as string };
}

async function inspectRunArtifacts(
  tenantId: string,
  conversationId: string,
  runId: string
): Promise<void> {
  const supabase = createAdminSupabaseClient();

  // 0. Detail Run & Error (jika gagal)
  const { data: runInfo } = await supabase
    .from('agent_runs')
    .select('model_name, latency_ms, error_message')
    .eq('tenant_id', tenantId)
    .eq('id', runId)
    .single();

  if (runInfo) {
    console.log(
      `[Run Meta] Model: ${runInfo.model_name ?? '-'} | Latency: ${runInfo.latency_ms ?? 0}ms`
    );
    if (runInfo.error_message) {
      console.log(`[Run Error] ${runInfo.error_message}`);
    }
  }

  // 1. Tool Logs
  const { data: toolLogs } = await supabase
    .from('tool_logs')
    .select('iteration_no, tool_name, status, duration_ms, error_message, output_payload')
    .eq('tenant_id', tenantId)
    .eq('run_id', runId)
    .order('created_at', { ascending: true });

  console.log('\n[Tool Logs]');
  if (!toolLogs || toolLogs.length === 0) {
    console.log('  (tidak ada tool yang dipanggil)');
  } else {
    for (const log of toolLogs) {
      const errSuffix = log.error_message ? ` | err: ${log.error_message}` : '';
      console.log(
        `  #${log.iteration_no} ${log.tool_name} -> ${log.status} (${log.duration_ms ?? 0}ms)${errSuffix}`
      );
    }
  }

  // 2. Quote yang dibuat pada run ini
  const { data: quotes } = await supabase
    .from('quotes')
    .select(
      'id, quote_number, status, subtotal, discount_amount, tax_amount, total_amount, valid_until, metadata'
    )
    .eq('tenant_id', tenantId)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(5);

  const matchedQuote = (quotes ?? []).find((q) => {
    const meta = q.metadata as Record<string, unknown> | null;
    return meta?.created_by_run_id === runId;
  });

  if (matchedQuote) {
    console.log('\n[Draf SPH Terbentuk]');
    console.log(
      `  No: ${matchedQuote.quote_number} | Status: ${matchedQuote.status} | Berlaku s/d: ${matchedQuote.valid_until}`
    );
    console.log(
      `  Subtotal: ${formatIdr(Number(matchedQuote.subtotal))} | Diskon: ${formatIdr(Number(matchedQuote.discount_amount))} | PPN: ${formatIdr(Number(matchedQuote.tax_amount))} | TOTAL: ${formatIdr(Number(matchedQuote.total_amount))}`
    );

    const { data: items } = await supabase
      .from('quote_items')
      .select('line_no, sku_snapshot, item_name, qty, unit, unit_price, line_total, match_status')
      .eq('tenant_id', tenantId)
      .eq('quote_id', matchedQuote.id)
      .order('line_no', { ascending: true });

    for (const item of items ?? []) {
      console.log(
        `    ${item.line_no}. [${item.sku_snapshot ?? 'N/A'}] ${item.item_name} — ${item.qty} ${item.unit} x ${formatIdr(Number(item.unit_price))} = ${formatIdr(Number(item.line_total))} (${item.match_status})`
      );
    }
  }

  // 3. Pending Approvals
  const { data: approvals } = await supabase
    .from('pending_approvals')
    .select('approval_code, action_type, title, status, expires_at')
    .eq('tenant_id', tenantId)
    .eq('run_id', runId);

  if (approvals && approvals.length > 0) {
    console.log('\n[Pending Approvals]');
    for (const apv of approvals) {
      console.log(
        `  Kode: ${apv.approval_code} | Tipe: ${apv.action_type} | Status: ${apv.status}`
      );
      console.log(`  Judul: ${apv.title} | Exp: ${apv.expires_at}`);
    }
  }

  // 4. Status kuota token terbaru
  const { data: quotaRow } = await supabase
    .from('tenants')
    .select('monthly_tokens_used, monthly_token_quota')
    .eq('id', tenantId)
    .single();

  if (quotaRow) {
    console.log(
      `\n[Kuota Token Tenant] ${Number(quotaRow.monthly_tokens_used).toLocaleString('id-ID')} / ${Number(quotaRow.monthly_token_quota).toLocaleString('id-ID')}`
    );
  }
}

async function executeTurn(params: {
  tenant: TenantConfig;
  conversationId: string;
  history: LlmMessage[];
  userMessage: string;
}): Promise<string> {
  const supabase = createAdminSupabaseClient();
  const llm = createLlmAdapterFromEnv();

  await supabase.from('messages').insert({
    tenant_id: params.tenant.id,
    conversation_id: params.conversationId,
    direction: 'inbound',
    sender_type: 'customer',
    message_type: 'text',
    body: params.userMessage,
  });

  console.log('\n============================================================');
  console.log(`USER  : ${params.userMessage}`);
  console.log('------------------------------------------------------------');

  const result = await runQuoteAgent({
    supabase,
    llm,
    tenant: params.tenant,
    triggerType: 'manual_web',
    conversationId: params.conversationId,
    history: params.history,
    userMessage: params.userMessage,
    customerPhone: SIM_CONTACT_ID,
    customerName: SIM_CONTACT_NAME,
    defaultApproverPhone: '+6281200000099',
    onTokensConsumed: async (tenantId, tokens) => {
      const { data, error } = await supabase.rpc('increment_tenant_tokens', {
        p_tenant_id: tenantId,
        p_tokens: tokens,
      });
      if (error) {
        console.error('[Simulasi] Gagal increment token:', error.message);
        return;
      }
      if (Array.isArray(data) && data[0]) {
        params.tenant.monthly_tokens_used = Number(data[0].monthly_tokens_used);
      }
    },
  });

  await supabase.from('messages').insert({
    tenant_id: params.tenant.id,
    conversation_id: params.conversationId,
    direction: 'outbound',
    sender_type: 'agent',
    message_type: 'text',
    body: result.reply,
    raw_payload: { run_id: result.runId, status: result.status },
  });

  console.log(`AGENT : ${result.reply}`);
  console.log('------------------------------------------------------------');
  console.log(
    `Run ID: ${result.runId} | Status: ${result.status} | Iterasi: ${result.iterations} | Token: ${result.totalTokens} | Approval: ${result.approvalTriggered}`
  );

  await inspectRunArtifacts(params.tenant.id, params.conversationId, result.runId);
  console.log('============================================================\n');

  return result.reply;
}

async function main(): Promise<void> {
  loadEnvFile('.env.local');
  loadEnvFile('.env');

  const arg = (process.argv[2] || 'approval').trim();
  const slug = process.env.SIM_TENANT_SLUG || DEFAULT_TENANT_SLUG;

  if (arg === 'chat') {
    const { tenant, conversationId } = await loadTenantAndConversation(slug, true);
    const history: LlmMessage[] = [];
    const rl = createInterface({ input: inputStream, output: outputStream });

    console.log(`\nMode Simulasi Interaktif Quotra — Tenant: ${tenant.name}`);
    console.log('Ketik pesan RFQ seperti pembeli di WhatsApp. Ketik "exit" untuk keluar.\n');

    try {
      while (true) {
        const line = (await rl.question('Pembeli > ')).trim();
        if (!line) continue;
        if (line.toLowerCase() === 'exit' || line.toLowerCase() === 'quit') break;

        const reply = await executeTurn({
          tenant,
          conversationId,
          history,
          userMessage: line,
        });

        history.push({ role: 'user', content: line });
        history.push({ role: 'assistant', content: reply });
      }
    } finally {
      rl.close();
    }
    return;
  }

  const scenario = SCENARIOS[arg];
  const promptText = scenario ? scenario.prompt : process.argv.slice(2).join(' ');

  if (scenario) {
    console.log(`\nMenjalankan skenario "${arg}": ${scenario.label}`);
  } else {
    console.log('\nMenjalankan pesan kustom:');
  }

  const { tenant, conversationId } = await loadTenantAndConversation(slug, true);
  await executeTurn({
    tenant,
    conversationId,
    history: [],
    userMessage: promptText,
  });
}

main().catch((err) => {
  console.error('\n[Simulasi Error]', err instanceof Error ? err.message : err);
  process.exit(1);
});
