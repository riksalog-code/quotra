'use client';

import { useMemo, useState, useTransition } from 'react';
import { formatCurrency, formatNumber } from '@/lib/dashboard/format';
import { toggleCatalogItemActiveAction } from '../actions';

export interface CatalogItemView {
  id: string;
  catalog_name: string;
  sku: string;
  name: string;
  brand: string | null;
  variant: string | null;
  unit: string;
  base_price: number;
  min_price: number;
  stock_qty: number;
  tier_pricing: Array<{ min_qty?: number; price?: number; unit_price?: number }>;
  is_active: boolean;
}

interface Props {
  items: CatalogItemView[];
  currency: string;
  canManage: boolean;
}

export function CatalogTable({ items, currency, canManage }: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>(
    'active'
  );
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isPending, startTransition] = useTransition();

  const brands = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.brand?.trim()) set.add(item.brand.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'inactive' && item.is_active) return false;
      if (brandFilter !== 'ALL' && (item.brand ?? '') !== brandFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        item.sku,
        item.name,
        item.brand ?? '',
        item.variant ?? '',
        item.catalog_name,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, query, statusFilter, brandFilter]);

  function handleToggle(item: CatalogItemView) {
    setFeedback(null);
    setTogglingId(item.id);
    startTransition(async () => {
      const res = await toggleCatalogItemActiveAction({
        itemId: item.id,
        isActive: !item.is_active,
      });
      setFeedback({ ok: res.ok, text: res.message });
      setTogglingId(null);
    });
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-white">
          Daftar SKU ({filtered.length} dari {items.length})
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari SKU, produk, merek..."
            className="w-56 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />

          <select
            aria-label="Filter merek"
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="ALL">Semua Merek</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="active">SKU Aktif</option>
            <option value="inactive">Nonaktif</option>
            <option value="all">Semua Status</option>
          </select>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            feedback.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
          <thead className="bg-slate-900 uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">SKU</th>
              <th className="px-4 py-3">Produk &amp; Varian</th>
              <th className="px-4 py-3">Merek</th>
              <th className="px-4 py-3 text-right">Harga Dasar</th>
              <th className="px-4 py-3 text-right">Harga Min</th>
              <th className="px-4 py-3">Harga Tier</th>
              <th className="px-4 py-3 text-right">Stok</th>
              <th className="px-4 py-3">Status</th>
              {canManage && <th className="px-4 py-3 text-right">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={canManage ? 9 : 8}
                  className="px-4 py-8 text-center text-slate-400"
                >
                  Tidak ada SKU yang cocok dengan filter saat ini.
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const stockLow = item.stock_qty <= 10;
                const stockEmpty = item.stock_qty <= 0;

                return (
                  <tr key={item.id} className="hover:bg-slate-900/80">
                    <td className="px-4 py-3 font-mono font-semibold text-white">
                      {item.sku}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-200">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.variant ? `${item.variant} · ` : ''}
                        {item.catalog_name}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {item.brand ?? '-'}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-emerald-300">
                      {formatCurrency(item.base_price, currency)}
                      <div className="text-[10px] font-normal text-slate-500">
                        per {item.unit}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-300">
                      {formatCurrency(item.min_price, currency)}
                    </td>
                    <td className="px-4 py-3">
                      {item.tier_pricing.length === 0 ? (
                        <span className="text-slate-500">-</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {item.tier_pricing.map((tier, idx) => {
                            const tierPrice = tier.unit_price ?? tier.price ?? 0;
                            return (
                              <span
                                key={`${item.id}-t-${idx}`}
                                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                              >
                                &ge;{tier.min_qty ?? 0}:{' '}
                                {formatCurrency(tierPrice, currency)}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`font-mono font-semibold ${
                          stockEmpty
                            ? 'text-rose-400'
                            : stockLow
                              ? 'text-amber-300'
                              : 'text-slate-200'
                        }`}
                      >
                        {formatNumber(item.stock_qty)}
                      </span>{' '}
                      <span className="text-[11px] text-slate-500">
                        {item.unit}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          item.is_active
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-slate-700 bg-slate-800 text-slate-400'
                        }`}
                      >
                        {item.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isPending && togglingId === item.id}
                          onClick={() => handleToggle(item)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
                        >
                          {isPending && togglingId === item.id
                            ? '...'
                            : item.is_active
                              ? 'Nonaktifkan'
                              : 'Aktifkan'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
