import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AgentTool } from '../types';

const requestApprovalInputSchema = z.object({
  quote_id: z.string().uuid(),
  action_type: z
    .enum([
      'send_quote',
      'apply_special_discount',
      'override_price',
      'send_followup',
      'custom',
    ])
    .optional(),
  title: z.string().min(3).max(160),
  summary: z.string().min(5).max(1000),
  approver_phone: z.string().optional(),
  ttl_hours: z.number().int().min(1).max(168).optional(),
  extra_payload: z.record(z.string(), z.unknown()).optional(),
});

type RequestApprovalInput = z.infer<typeof requestApprovalInputSchema>;

function generateApprovalCode(): string {
  return `APV-${randomBytes(2).toString('hex').toUpperCase()}`;
}

export const requestApprovalTool: AgentTool<RequestApprovalInput> = {
  name: 'request_approval',
  description:
    'Membuat tiket persetujuan di pending_approvals dan mengubah status SPH menjadi pending_approval agar ditinjau owner atau approver sebelum dikirim ke pembeli.',
  riskLevel: 'approval_request',
  inputSchema: requestApprovalInputSchema,
  parametersJsonSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['quote_id', 'title', 'summary'],
    properties: {
      quote_id: { type: 'string', description: 'UUID quote dari calculate_quote.' },
      action_type: {
        type: 'string',
        enum: [
          'send_quote',
          'apply_special_discount',
          'override_price',
          'send_followup',
          'custom',
        ],
      },
      title: { type: 'string' },
      summary: { type: 'string' },
      approver_phone: { type: 'string' },
      ttl_hours: { type: 'integer', minimum: 1, maximum: 168 },
      extra_payload: { type: 'object' },
    },
  },
  async execute(input, ctx) {
    const actionType = input.action_type ?? 'send_quote';
    const ttlHours = input.ttl_hours ?? 24;

    const { data: quote, error: quoteFetchError } = await ctx.supabase
      .from('quotes')
      .select('id, quote_number, total_amount, discount_pct, status')
      .eq('id', input.quote_id)
      .eq('tenant_id', ctx.tenant.id)
      .single();

    if (quoteFetchError || !quote) {
      return {
        ok: false,
        error: 'SPH tidak ditemukan pada tenant ini.',
      };
    }

    const expiresAt = new Date(
      Date.now() + ttlHours * 60 * 60 * 1000
    ).toISOString();

    let createdApproval: { id: string; approval_code: string } | null = null;
    let lastError = '';

    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateApprovalCode();
      const { data, error } = await ctx.supabase
        .from('pending_approvals')
        .insert({
          tenant_id: ctx.tenant.id,
          run_id: ctx.runId,
          conversation_id: ctx.conversationId,
          quote_id: quote.id,
          approval_code: code,
          action_type: actionType,
          title: input.title,
          summary: input.summary,
          payload: {
            quote_number: quote.quote_number,
            total_amount: Number(quote.total_amount),
            discount_pct: Number(quote.discount_pct),
            ...(input.extra_payload ?? {}),
          },
          requested_by_contact: ctx.customerPhone ?? null,
          approver_phone:
            input.approver_phone ?? ctx.defaultApproverPhone ?? null,
          status: 'pending',
          expires_at: expiresAt,
        })
        .select('id, approval_code')
        .single();

      if (!error && data) {
        createdApproval = data;
        break;
      }

      lastError = error?.message ?? 'unknown error';
      if (error?.code !== '23505') break;
    }

    if (!createdApproval) {
      return {
        ok: false,
        error: `Gagal membuat tiket approval: ${lastError}`,
      };
    }

    await ctx.supabase
      .from('quotes')
      .update({ status: 'pending_approval' })
      .eq('id', quote.id)
      .eq('tenant_id', ctx.tenant.id);

    if (ctx.conversationId) {
      await ctx.supabase
        .from('conversations')
        .update({ status: 'awaiting_approval' })
        .eq('id', ctx.conversationId)
        .eq('tenant_id', ctx.tenant.id);
    }

    return {
      ok: true,
      data: {
        approval_id: createdApproval.id,
        approval_code: createdApproval.approval_code,
        quote_id: quote.id,
        quote_number: quote.quote_number,
        expires_at: expiresAt,
        status: 'pending',
      },
    };
  },
};
