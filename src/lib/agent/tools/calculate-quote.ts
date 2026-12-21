import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { evaluateQuoteApprovalNeed } from '../policy-gate';
import type { AgentTool } from '../types';

function parseJsonArrayIfString(val: unknown): unknown {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}

const calculateQuoteInputSchema = z.object({
  customer_name: z.string().optional(),
  customer_company: z.string().optional(),
  customer_phone: z.string().optional(),
  include_tax: z.boolean().optional(),
  quote_discount_pct: z.number().min(0).max(100).optional(),
  notes: z.string().optional(),
  items: z.preprocess(
    parseJsonArrayIfString,
    z
    .array(
      z.object({
        catalog_item_id: z.string().uuid().nullable().optional(),
        raw_request_text: z.string().min(1),
        fallback_name: z.string().optional(),
        unit: z.string().optional(),
        qty: z.number().positive(),
        line_discount_pct: z.number().min(0).max(100).optional(),
        match_status: z
          .enum(['matched', 'ambiguous', 'unmatched', 'manual'])
          .optional(),
        match_confidence: z.number().min(0).max(1).nullable().optional(),
        clarification_note: z.string().optional(),
      })
    )
    .min(1)
    .max(50)
  ),
});

type CalculateQuoteInput = z.infer<typeof calculateQuoteInputSchema>;

interface TierPriceRule {
  min_qty: number;
  unit_price: number;
}

interface CatalogItemPriceRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  base_price: number;
  min_price: number | null;
  tier_pricing: unknown;
  tax_included: boolean;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function pickUnitPrice(row: CatalogItemPriceRow, qty: number): number {
  if (!Array.isArray(row.tier_pricing)) {
    return Number(row.base_price);
  }

  const validRules = row.tier_pricing
    .filter(
      (r): r is TierPriceRule =>
        typeof r === 'object' &&
        r !== null &&
        typeof (r as TierPriceRule).min_qty === 'number' &&
        typeof (r as TierPriceRule).unit_price === 'number' &&
        (r as TierPriceRule).unit_price >= 0
    )
    .sort((a, b) => b.min_qty - a.min_qty);

  const matchedRule = validRules.find((r) => qty >= r.min_qty);
  return matchedRule ? matchedRule.unit_price : Number(row.base_price);
}

function buildQuoteNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = randomBytes(3).toString('hex').toUpperCase();
  return `SPH-${datePart}-${randPart}`;
}

function buildValidUntilDate(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const calculateQuoteTool: AgentTool<CalculateQuoteInput> = {
  name: 'calculate_quote',
  description:
    'Menghitung harga bertingkat, diskon, PPN, mengecek kebijakan approval tenant, serta menyimpan draf SPH ke tabel quotes dan quote_items.',
  riskLevel: 'draft',
  inputSchema: calculateQuoteInputSchema,
  parametersJsonSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      customer_name: { type: 'string' },
      customer_company: { type: 'string' },
      customer_phone: { type: 'string' },
      include_tax: { type: 'boolean' },
      quote_discount_pct: { type: 'number', minimum: 0, maximum: 100 },
      notes: { type: 'string' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['raw_request_text', 'qty'],
          properties: {
            catalog_item_id: { type: ['string', 'null'] },
            raw_request_text: { type: 'string' },
            fallback_name: { type: 'string' },
            unit: { type: 'string' },
            qty: { type: 'number' },
            line_discount_pct: { type: 'number', minimum: 0, maximum: 100 },
            match_status: {
              type: 'string',
              enum: ['matched', 'ambiguous', 'unmatched', 'manual'],
            },
            match_confidence: { type: ['number', 'null'] },
            clarification_note: { type: 'string' },
          },
        },
      },
    },
  },
  async execute(input, ctx) {
    const includeTax = input.include_tax ?? true;
    const quoteDiscountPct = input.quote_discount_pct ?? 0;

    const itemIds = input.items
      .map((i) => i.catalog_item_id)
      .filter((id): id is string => typeof id === 'string');

    const catalogMap = new Map<string, CatalogItemPriceRow>();

    if (itemIds.length > 0) {
      const { data, error } = await ctx.supabase
        .from('catalog_items')
        .select('id, sku, name, unit, base_price, min_price, tier_pricing, tax_included')
        .eq('tenant_id', ctx.tenant.id)
        .eq('is_active', true)
        .in('id', itemIds);

      if (error) {
        return {
          ok: false,
          error: `Gagal membaca harga katalog: ${error.message}`,
        };
      }

      for (const row of (data ?? []) as CatalogItemPriceRow[]) {
        catalogMap.set(row.id, row);
      }
    }

    const taxRate = Number(ctx.tenant.default_tax_rate);
    const belowMinPriceItems: string[] = [];
    let effectiveMaxDiscountPct = quoteDiscountPct;
    let hasUnresolvedItems = false;
    let subtotal = 0;

    const preparedItems = input.items.map((item, idx) => {
      const lineDiscountPct = item.line_discount_pct ?? 0;
      const matchStatus = item.match_status ?? 'matched';
      const row = item.catalog_item_id
        ? catalogMap.get(item.catalog_item_id)
        : undefined;

      if (!row || matchStatus === 'ambiguous' || matchStatus === 'unmatched') {
        hasUnresolvedItems = true;
        return {
          tenant_id: ctx.tenant.id,
          catalog_item_id: row?.id ?? null,
          line_no: idx + 1,
          raw_request_text: item.raw_request_text,
          sku_snapshot: row?.sku ?? null,
          item_name: row?.name ?? item.fallback_name ?? item.raw_request_text,
          unit: row?.unit ?? item.unit ?? 'pcs',
          qty: item.qty,
          unit_price: 0,
          discount_pct: lineDiscountPct,
          line_total: 0,
          match_status: row ? matchStatus : 'unmatched',
          match_confidence: item.match_confidence ?? null,
          clarification_note:
            item.clarification_note ??
            (row ? 'Menunggu klarifikasi varian.' : 'SKU belum ditemukan di katalog.'),
        };
      }

      const rawUnitPrice = pickUnitPrice(row, item.qty);
      const netUnitPrice =
        includeTax && row.tax_included && taxRate > 0
          ? roundMoney(rawUnitPrice / (1 + taxRate / 100))
          : rawUnitPrice;

      const afterLineDisc = roundMoney(
        netUnitPrice * (1 - lineDiscountPct / 100)
      );
      const lineTotal = roundMoney(afterLineDisc * item.qty);
      subtotal = roundMoney(subtotal + lineTotal);

      const combinedDiscountPct =
        (1 - (1 - lineDiscountPct / 100) * (1 - quoteDiscountPct / 100)) * 100;
      if (combinedDiscountPct > effectiveMaxDiscountPct) {
        effectiveMaxDiscountPct = combinedDiscountPct;
      }

      const finalEffectivePrice = afterLineDisc * (1 - quoteDiscountPct / 100);
      if (row.min_price !== null && finalEffectivePrice < Number(row.min_price)) {
        belowMinPriceItems.push(row.sku);
      }

      return {
        tenant_id: ctx.tenant.id,
        catalog_item_id: row.id,
        line_no: idx + 1,
        raw_request_text: item.raw_request_text,
        sku_snapshot: row.sku,
        item_name: row.name,
        unit: row.unit,
        qty: item.qty,
        unit_price: netUnitPrice,
        discount_pct: lineDiscountPct,
        line_total: lineTotal,
        match_status: matchStatus,
        match_confidence: item.match_confidence ?? 1,
        clarification_note: item.clarification_note ?? null,
      };
    });

    const discountAmount = roundMoney(subtotal * (quoteDiscountPct / 100));
    const taxableBase = roundMoney(subtotal - discountAmount);
    const taxAmount = includeTax ? roundMoney(taxableBase * (taxRate / 100)) : 0;
    const totalAmount = roundMoney(taxableBase + taxAmount);

    const approvalCheck = evaluateQuoteApprovalNeed({
      totalAmount,
      effectiveMaxDiscountPct,
      belowMinPriceItems,
      hasUnresolvedItems,
      approvalAmountThreshold: Number(ctx.tenant.approval_amount_threshold),
      maxAutoDiscountPct: Number(ctx.tenant.max_auto_discount_pct),
    });

    const quoteStatus = hasUnresolvedItems ? 'needs_clarification' : 'draft';
    const quoteNumber = buildQuoteNumber();
    const validUntil = buildValidUntilDate(ctx.tenant.quote_validity_days);

    const { data: quote, error: quoteError } = await ctx.supabase
      .from('quotes')
      .insert({
        tenant_id: ctx.tenant.id,
        conversation_id: ctx.conversationId,
        quote_number: quoteNumber,
        customer_name: input.customer_name ?? ctx.customerName ?? null,
        customer_company: input.customer_company ?? null,
        customer_phone: input.customer_phone ?? ctx.customerPhone ?? null,
        status: quoteStatus,
        currency: ctx.tenant.currency,
        subtotal,
        discount_pct: quoteDiscountPct,
        discount_amount: discountAmount,
        tax_rate: includeTax ? taxRate : 0,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        notes: input.notes ?? null,
        valid_until: validUntil,
        metadata: {
          requires_approval: approvalCheck.requiresApproval,
          approval_reasons: approvalCheck.reasons,
          created_by_run_id: ctx.runId,
        },
      })
      .select('id, quote_number, status, total_amount, valid_until')
      .single();

    if (quoteError || !quote) {
      return {
        ok: false,
        error: `Gagal menyimpan draf SPH: ${quoteError?.message ?? 'unknown error'}`,
      };
    }

    const itemsPayload = preparedItems.map((item) => ({
      ...item,
      quote_id: quote.id,
    }));

    const { error: itemsError } = await ctx.supabase
      .from('quote_items')
      .insert(itemsPayload);

    if (itemsError) {
      await ctx.supabase
        .from('quotes')
        .delete()
        .eq('id', quote.id)
        .eq('tenant_id', ctx.tenant.id);

      return {
        ok: false,
        error: `Gagal menyimpan rincian item SPH: ${itemsError.message}`,
      };
    }

    return {
      ok: true,
      data: {
        quote_id: quote.id,
        quote_number: quote.quote_number,
        status: quote.status,
        currency: ctx.tenant.currency,
        subtotal,
        discount_pct: quoteDiscountPct,
        discount_amount: discountAmount,
        tax_rate: includeTax ? taxRate : 0,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        valid_until: validUntil,
        has_unresolved_items: hasUnresolvedItems,
        requires_approval: approvalCheck.requiresApproval,
        approval_reasons: approvalCheck.reasons,
        line_count: preparedItems.length,
      },
    };
  },
};
