import type {
  AgentContext,
  PolicyDecision,
  RegisteredTool,
} from './types';

export function evaluateToolPolicy(
  tool: RegisteredTool,
  validatedArgs: unknown,
  ctx: AgentContext
): PolicyDecision {
  if (ctx.allowedTools && !ctx.allowedTools.includes(tool.name)) {
    return {
      decision: 'deny',
      reason: `Tool "${tool.name}" tidak diizinkan pada sesi ini.`,
    };
  }

  if (validatedArgs && typeof validatedArgs === 'object') {
    const record = validatedArgs as Record<string, unknown>;
    if (
      typeof record.tenant_id === 'string' &&
      record.tenant_id !== ctx.tenant.id
    ) {
      return {
        decision: 'deny',
        reason: 'Pelanggaran isolasi tenant pada argumen tool.',
      };
    }
  }

  const tenantIsActive =
    ctx.tenant.status === 'pilot' || ctx.tenant.status === 'active';
  if (!tenantIsActive && tool.riskLevel !== 'read') {
    return {
      decision: 'deny',
      reason: `Status tenant "${ctx.tenant.status}" tidak dapat menjalankan aksi tulis.`,
    };
  }

  if (tool.riskLevel === 'external_send') {
    return {
      decision: 'require_approval',
      reason: `Aksi "${tool.name}" mengirim dokumen keluar dan wajib disetujui approver.`,
    };
  }

  return { decision: 'allow' };
}

export interface QuoteApprovalCheckInput {
  totalAmount: number;
  effectiveMaxDiscountPct: number;
  belowMinPriceItems: string[];
  hasUnresolvedItems: boolean;
  approvalAmountThreshold: number;
  maxAutoDiscountPct: number;
}

export interface QuoteApprovalCheckResult {
  requiresApproval: boolean;
  reasons: string[];
}

export function evaluateQuoteApprovalNeed(
  input: QuoteApprovalCheckInput
): QuoteApprovalCheckResult {
  const reasons: string[] = [];

  if (input.totalAmount > input.approvalAmountThreshold) {
    reasons.push(
      `Total nilai penawaran (${input.totalAmount.toLocaleString('id-ID')}) melebihi batas otomatis (${input.approvalAmountThreshold.toLocaleString('id-ID')}).`
    );
  }

  if (input.effectiveMaxDiscountPct > input.maxAutoDiscountPct) {
    reasons.push(
      `Diskon efektif (${input.effectiveMaxDiscountPct.toFixed(2)}%) melebihi batas otomatis (${input.maxAutoDiscountPct.toFixed(2)}%).`
    );
  }

  if (input.belowMinPriceItems.length > 0) {
    reasons.push(
      `Harga bersih di bawah batas minimum untuk SKU: ${input.belowMinPriceItems.join(', ')}.`
    );
  }

  if (input.hasUnresolvedItems) {
    reasons.push(
      'Masih ada item RFQ berstatus ambiguous atau unmatched yang perlu konfirmasi.'
    );
  }

  return {
    requiresApproval: reasons.length > 0,
    reasons,
  };
}
