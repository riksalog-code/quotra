import Link from 'next/link';
import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import {
  formatCurrency,
  formatDateId,
  formatNumber,
} from '@/lib/dashboard/format';
import {
  ApprovalActionCard,
  type ApprovalCardItem,
} from './_components/ApprovalActionCard';
import { NoTenantNotice } from './_components/NoTenantNotice';
import { StatusBadge } from './_components/StatusBadge';

interface RawApprovalRow {
  id: string;
  approval_code: string;
  action_type: string;
  title: string;
  summary: string | null;
  payload: Record<string, unknown> | null;
  status: string;
  decision_note: string | null;
  requested_by_contact: string | null;
  expires_at: string;
  decided_at: string | null;
  created_at: string;
}

interface RawQuoteRow {
  id: string;
  quote_number: string;
  customer_name: string | null;
  customer_company: string | null;
  customer_phone: string | null;
  status: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  valid_until: string | null;
  created_at: string;
}

function mapApprovalRow(row: RawApprovalRow): ApprovalCardItem {
  const payload = row.payload ?? {};
  return {
    id: row.id,
    approval_code: row.approval_code,
    action_type: row.action_type,
    title: row.title,
    summary: row.summary,
    status: row.status,
    decision_note: row.decision_note,
    requested_by_contact: row.requested_by_contact,
    expires_at: row.expires_at,
    decided_at: row.decided_at,
    created_at: row.created_at,
    quote_number:
      typeof payload.quote_number === 'string' ? payload.quote_number : null,
    total_amount:
      typeof payload.total_amount === 'number' ? payload.total_amount : null,
    discount_pct:
      typeof payload.discount_pct === 'number' ? payload.discount_pct : null,
  };
}

async function DashboardOverviewContent() {
  const ctx = await requireDashboardContext();

  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant, member, canApprove } = ctx;

  const [pendingRes, quotesRes, runsRes] = await Promise.all([
    supabase
      .from('pending_approvals')
      .select(
        'id, approval_code, action_type, title, summary, payload, status, decision_note, requested_by_contact, expires_at, decided_at, created_at'
      )
      .eq('tenant_id', tenant.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('quotes')
      .select(
        'id, quote_number, customer_name, customer_company, customer_phone, status, subtotal, tax_amount, total_amount, valid_until, created_at'
      )
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(25),
    supabase
      .from('agent_runs')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id),
  ]);

  const pendingApprovals = ((pendingRes.data ?? []) as RawApprovalRow[]).map(
    mapApprovalRow
  );
  const quotes = (quotesRes.data ?? []) as RawQuoteRow[];
  const totalRuns = runsRes.count ?? 0;

  const activeQuoteStatuses = new Set([
    'draft',
    'pending_approval',
    'approved',
    'sent',
    'awaiting_po',
    'deal',
  ]);
  const activePipelineValue = quotes
    .filter((q) => activeQuoteStatuses.has(q.status))
    .reduce((acc, q) => acc + Number(q.total_amount ?? 0), 0);

  const tokenUsagePct =
    tenant.monthly_token_quota > 0
      ? Math.min(
          100,
          Math.round(
            (tenant.monthly_tokens_used / tenant.monthly_token_quota) * 1000
          ) / 10
        )
      : 0;

  return (
    <div className="space-y-6">
      {/* Header Tenant */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="uppercase tracking-wider">{tenant.plan_tier}</span>
            <span>•</span>
            <span>Peran: {member.role}</span>
            <span>•</span>
            <span>
              Ambang approval:{' '}
              {formatCurrency(tenant.approval_amount_threshold, tenant.currency)}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            {tenant.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/dashboard/approvals"
            className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600"
          >
            Semua Approvals
          </Link>
          <Link
            href="/dashboard/quotes"
            className="rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Kelola Daftar SPH
          </Link>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Antrean Approval Pending
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold text-amber-300">
              {pendingApprovals.length}
            </span>
            <span className="text-xs text-slate-500">tiket aktif</span>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            SPH di atas batas otomatis atau diskon khusus.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Pipeline Nilai SPH Aktif
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-300">
            {formatCurrency(activePipelineValue, tenant.currency)}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Dari {quotes.length} SPH terbaru (termasuk PPN).
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Total Eksekusi Agen AI
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold text-white">
              {formatNumber(totalRuns)}
            </span>
            <span className="text-xs text-slate-500">agent runs</span>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Tercatat penuh di audit trail Supabase.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Kuota Token Bulanan</span>
            <span className="text-slate-300">{tokenUsagePct}%</span>
          </div>
          <div className="mt-2 text-lg font-semibold text-white">
            {formatNumber(tenant.monthly_tokens_used)}{' '}
            <span className="text-xs font-normal text-slate-400">
              / {formatNumber(tenant.monthly_token_quota)}
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-400"
              style={{ width: `${tokenUsagePct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Antrean Pending Approvals */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">
            Antrean Persetujuan (Pending Approvals)
          </h2>
          <Link
            href="/dashboard/approvals"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Lihat riwayat →
          </Link>
        </div>

        {pendingApprovals.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-sm text-slate-400">
            Tidak ada tiket persetujuan yang menunggu saat ini.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {pendingApprovals.map((item) => (
              <ApprovalActionCard
                key={item.id}
                item={item}
                currency={tenant.currency}
                canApprove={canApprove}
              />
            ))}
          </div>
        )}
      </section>

      {/* Daftar SPH Terbaru */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">
            Daftar Surat Penawaran Harga (SPH) Terbaru
          </h2>
          <Link
            href="/dashboard/quotes"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Lihat detail item →
          </Link>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="min-w-full divide-y divide-slate-800 text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Nomor SPH</th>
                <th className="px-4 py-3">Pembeli / Perusahaan</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Total (Inc. PPN)</th>
                <th className="px-4 py-3">Berlaku s/d</th>
                <th className="px-4 py-3 text-right">Dokumen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-xs">
              {quotes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Belum ada SPH yang dibuat.
                  </td>
                </tr>
              ) : (
                quotes.slice(0, 10).map((q) => (
                  <tr key={q.id} className="hover:bg-slate-900/80">
                    <td className="px-4 py-3 font-mono font-medium text-white">
                      {q.quote_number}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-200">
                        {q.customer_company || q.customer_name || 'Pelanggan'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {q.customer_phone ?? '-'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={q.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-emerald-300">
                      {formatCurrency(q.total_amount, tenant.currency)}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {formatDateId(q.valid_until)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <a
                        href={`/api/quotes/${q.id}/pdf`}
                        className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                      >
                        Unduh PDF
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-10 w-64 rounded-lg bg-slate-800" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="h-28 rounded-xl bg-slate-900" />
        ))}
      </div>
      <div className="h-56 rounded-xl bg-slate-900" />
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardOverviewContent />
    </Suspense>
  );
}
