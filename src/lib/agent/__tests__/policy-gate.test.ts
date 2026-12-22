import { describe, expect, it } from 'vitest';
import {
  evaluateQuoteApprovalNeed,
  type QuoteApprovalCheckInput,
} from '../policy-gate';

const baseInput: QuoteApprovalCheckInput = {
  totalAmount: 4_822_950,
  effectiveMaxDiscountPct: 0,
  belowMinPriceItems: [],
  hasUnresolvedItems: false,
  approvalAmountThreshold: 10_000_000,
  maxAutoDiscountPct: 5,
};

describe('evaluateQuoteApprovalNeed', () => {
  it('tidak memerlukan approval untuk SPH standar di bawah ambang & diskon aman', () => {
    const res = evaluateQuoteApprovalNeed(baseInput);

    expect(res.requiresApproval).toBe(false);
    expect(res.reasons).toHaveLength(0);
  });

  it('memicu approval saat totalAmount melebihi approvalAmountThreshold', () => {
    const res = evaluateQuoteApprovalNeed({
      ...baseInput,
      totalAmount: 22_755_000,
    });

    expect(res.requiresApproval).toBe(true);
    expect(res.reasons.length).toBeGreaterThan(0);
  });

  it('memicu approval saat effectiveMaxDiscountPct melebihi maxAutoDiscountPct', () => {
    const res = evaluateQuoteApprovalNeed({
      ...baseInput,
      effectiveMaxDiscountPct: 12,
    });

    expect(res.requiresApproval).toBe(true);
    expect(res.reasons.length).toBeGreaterThan(0);
  });

  it('memicu approval saat ada item di bawah min_price atau item unresolved', () => {
    const belowMin = evaluateQuoteApprovalNeed({
      ...baseInput,
      belowMinPriceItems: ['MCB-1P-16A-SCH'],
    });
    expect(belowMin.requiresApproval).toBe(true);

    const unresolved = evaluateQuoteApprovalNeed({
      ...baseInput,
      hasUnresolvedItems: true,
    });
    expect(unresolved.requiresApproval).toBe(true);
  });

  it('menggabungkan beberapa alasan sekaligus saat lebih dari satu batas terlewati', () => {
    const res = evaluateQuoteApprovalNeed({
      ...baseInput,
      totalAmount: 15_000_000,
      effectiveMaxDiscountPct: 10,
      belowMinPriceItems: ['KBL-NYM-3X25-SUP'],
      hasUnresolvedItems: true,
    });

    expect(res.requiresApproval).toBe(true);
    expect(res.reasons.length).toBeGreaterThanOrEqual(3);
  });
});
