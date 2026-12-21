import { z } from 'zod';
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

const matchCatalogInputSchema = z.object({
  items: z.preprocess(
    parseJsonArrayIfString,
    z
    .array(
      z.object({
        raw_text: z.string().min(1),
        query: z.string().min(1),
        qty: z.number().positive(),
        unit: z.string().optional(),
      })
    )
    .min(1)
    .max(30)
  ),
  limit_per_item: z.number().int().min(1).max(10).optional(),
});

type MatchCatalogInput = z.infer<typeof matchCatalogInputSchema>;

interface FuzzyCatalogRow {
  id: string;
  catalog_id: string;
  sku: string;
  name: string;
  brand: string | null;
  variant: string | null;
  unit: string;
  base_price: number;
  min_price: number | null;
  tier_pricing: unknown;
  stock_qty: number | null;
  similarity_score: number;
}

const HIGH_CONFIDENCE_THRESHOLD = 0.55;
const AMBIGUITY_GAP_THRESHOLD = 0.15;

export const matchCatalogTool: AgentTool<MatchCatalogInput> = {
  name: 'match_catalog',
  description:
    'Mencocokkan daftar item permintaan harga (RFQ) pembeli ke katalog SKU aktif tenant memakai fuzzy search. Wajib dipanggil sebelum calculate_quote.',
  riskLevel: 'read',
  inputSchema: matchCatalogInputSchema,
  parametersJsonSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['raw_text', 'query', 'qty'],
          properties: {
            raw_text: { type: 'string', description: 'Teks asli dari pembeli.' },
            query: {
              type: 'string',
              description: 'Kata kunci produk/ukuran/SKU yang sudah dirapikan.',
            },
            qty: { type: 'number', description: 'Jumlah barang yang diminta.' },
            unit: { type: 'string', description: 'Satuan jika disebutkan.' },
          },
        },
      },
      limit_per_item: { type: 'integer', minimum: 1, maximum: 10 },
    },
  },
  async execute(input, ctx) {
    const limitPerItem = input.limit_per_item ?? 5;
    const results: Record<string, unknown>[] = [];

    for (const reqItem of input.items) {
      const { data, error } = await ctx.supabase.rpc(
        'search_catalog_items_fuzzy',
        {
          p_tenant_id: ctx.tenant.id,
          p_query: reqItem.query.trim(),
          p_limit: limitPerItem,
          p_min_similarity: 0.35,
        }
      );

      if (error) {
        return {
          ok: false,
          error: `Gagal mencocokkan katalog untuk "${reqItem.query}": ${error.message}`,
        };
      }

      const candidates = (data ?? []) as FuzzyCatalogRow[];

      if (candidates.length === 0) {
        results.push({
          raw_text: reqItem.raw_text,
          query: reqItem.query,
          qty: reqItem.qty,
          requested_unit: reqItem.unit ?? null,
          match_status: 'unmatched',
          match_confidence: 0,
          selected_item: null,
          candidates: [],
        });
        continue;
      }

      const top = candidates[0];
      const second = candidates[1];
      const isExactSku =
        top.sku.trim().toLowerCase() === reqItem.query.trim().toLowerCase();
      const scoreGap = second
        ? top.similarity_score - second.similarity_score
        : 1;

      const isClearMatch =
        isExactSku ||
        (top.similarity_score >= HIGH_CONFIDENCE_THRESHOLD &&
          scoreGap >= AMBIGUITY_GAP_THRESHOLD);

      results.push({
        raw_text: reqItem.raw_text,
        query: reqItem.query,
        qty: reqItem.qty,
        requested_unit: reqItem.unit ?? null,
        match_status: isClearMatch ? 'matched' : 'ambiguous',
        match_confidence: Number(
          Math.min(1, isExactSku ? 1 : top.similarity_score).toFixed(3)
        ),
        selected_item: isClearMatch
          ? {
              catalog_item_id: top.id,
              sku: top.sku,
              name: top.name,
              brand: top.brand,
              variant: top.variant,
              unit: top.unit,
              base_price: Number(top.base_price),
              stock_qty: top.stock_qty !== null ? Number(top.stock_qty) : null,
            }
          : null,
        candidates: candidates.map((c) => ({
          catalog_item_id: c.id,
          sku: c.sku,
          name: c.name,
          brand: c.brand,
          variant: c.variant,
          unit: c.unit,
          base_price: Number(c.base_price),
          stock_qty: c.stock_qty !== null ? Number(c.stock_qty) : null,
          similarity_score: Number(c.similarity_score.toFixed(3)),
        })),
      });
    }

    return {
      ok: true,
      data: {
        matched_count: results.filter((r) => r.match_status === 'matched')
          .length,
        ambiguous_count: results.filter((r) => r.match_status === 'ambiguous')
          .length,
        unmatched_count: results.filter((r) => r.match_status === 'unmatched')
          .length,
        items: results,
      },
    };
  },
};
