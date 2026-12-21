import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import { formatCurrency, formatDateId } from '@/lib/dashboard/format';
import { NoTenantNotice } from '../_components/NoTenantNotice';
import { StatusBadge } from '../_components/StatusBadge';

interface QuoteItemRow {
  id: string;
  quote_id: string;
  line_no: number;
  sku_snapshot: string | null;
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  line_total: number;
  match_status: string;
}

interface QuoteRow {
  id: string;
  quote_number: string;
  customer_name: string | null;
  customer_company: string | null;
  customer_phone: string | null;
  status: string;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  valid_until: string | null;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

async function QuotesContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant } = ctx;

  const { data: quoteData } = await supabase
    .from('quotes')
    .select(
      'id, quote_number, customer_name, customer_company, customer_phone, status, subtotal, discount_amount, tax_rate, tax_amount, total_amount, valid_until, created_at, metadata'
    )
    .eq('tenant_id', tenant.id)
    .order('created_at', { ascending: false })
    .limit(30);

  const quotes = (quoteData ?? []) as QuoteRow[];
  const quoteIds = quotes.map((q) => q.id);

  const itemsByQuote = new Map<string, QuoteItemRow[]>();
  if (quoteIds.length > 0) {
    const { data: itemData } = await supabase
      .from('quote_items')
      .select(
        'id, quote_id, line_no, sku_snapshot, item_name, unit, qty, unit_price, line_total, match_status'
      )
      .eq('tenant_id', tenant.id)
      .in('quote_id', quoteIds)
      .order('line_no', { ascending: true });

    for (const item of (itemData ?? []) as QuoteItemRow[]) {
      const list = itemsByQuote.get(item.quote_id) ?? [];
      list.push(item);
      itemsByQuote.set(item.quote_id, list);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Daftar Surat Penawaran Harga (SPH)
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Menampilkan {quotes.length} SPH terbaru lengkap dengan rincian SKU, harga tier, PPN, dan dokumen PDF resmi.
        </p>
      </div>

      {quotes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          Belum ada draf atau SPH yang tercatat.
        </div>
      ) : (
        <div className="space-y-4">
          {quotes.map((q) => {
            const lineItems = itemsByQuote.get(q.id) ?? [];
            const hasCachedPdf =
              typeof q.metadata?.pdf_storage_path === 'string' &&
              q.metadata.pdf_storage_path.length > 0;

            return (
              <div
                key={q.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-white">
                        {q.quote_number}
                      </span>
                      <StatusBadge status={q.status} />
                      {hasCachedPdf && (
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                          PDF Siap
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-300">
                      {q.customer_company || q.customer_name || 'Pelanggan'}{' '}
                      <span className="text-slate-500">
                        ({q.customer_phone ?? '-'})
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-right">
                      <div className="text-base font-semibold text-emerald-300">
                        {formatCurrency(q.total_amount, tenant.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Subtotal {formatCurrency(q.subtotal, tenant.currency)} + PPN{' '}
                        {Number(q.tax_rate)}% (
                        {formatCurrency(q.tax_amount, tenant.currency)}) · s/d{' '}
                        {formatDateId(q.valid_until)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <a
                        href={`/api/quotes/${q.id}/pdf?inline=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
                      >
                        Pratinjau
                      </a>
                      <a
                        href={`/api/quotes/${q.id}/pdf`}
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                      >
                        Unduh PDF
                      </a>
                    </div>
                  </div>
                </div>

                {lineItems.length > 0 && (
                  <div className="mt-3 overflow-x-auto">
                    <table className="min-w-full text-left text-xs">
                      <thead className="text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="py-1.5 pr-3">#</th>
                          <th className="py-1.5 pr-3">SKU</th>
                          <th className="py-1.5 pr-3">Produk</th>
                          <th className="py-1.5 pr-3 text-right">Qty</th>
                          <th className="py-1.5 pr-3 text-right">Harga Satuan</th>
                          <th className="py-1.5 text-right">Jumlah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 text-slate-300">
                        {lineItems.map((item) => (
                          <tr key={item.id}>
                            <td className="py-1.5 pr-3 text-slate-500">
                              {item.line_no}
                            </td>
                            <td className="py-1.5 pr-3 font-mono text-slate-400">
                              {item.sku_snapshot ?? '-'}
                            </td>
                            <td className="py-1.5 pr-3">{item.item_name}</td>
                            <td className="py-1.5 pr-3 text-right">
                              {item.qty} {item.unit}
                            </td>
                            <td className="py-1.5 pr-3 text-right">
                              {formatCurrency(item.unit_price, tenant.currency)}
                            </td>
                            <td className="py-1.5 text-right font-medium text-white">
                              {formatCurrency(item.line_total, tenant.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function QuotesPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <QuotesContent />
    </Suspense>
  );
}
