import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import {
  ApprovalActionCard,
  type ApprovalCardItem,
} from '../_components/ApprovalActionCard';
import { NoTenantNotice } from '../_components/NoTenantNotice';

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

function toCardItem(row: RawApprovalRow): ApprovalCardItem {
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

async function ApprovalsContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant, canApprove } = ctx;

  const { data } = await supabase
    .from('pending_approvals')
    .select(
      'id, approval_code, action_type, title, summary, payload, status, decision_note, requested_by_contact, expires_at, decided_at, created_at'
    )
    .eq('tenant_id', tenant.id)
    .order('created_at', { ascending: false })
    .limit(50);

  const items = ((data ?? []) as RawApprovalRow[]).map(toCardItem);
  const pending = items.filter((i) => i.status === 'pending');
  const history = items.filter((i) => i.status !== 'pending');

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Antrean Persetujuan SPH
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Keputusan dicatat otomatis dengan identitas akun Anda melalui proteksi RLS &amp; trigger database.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-amber-300">
          Menunggu Keputusan ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-400">
            Seluruh antrean approval telah diselesaikan.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {pending.map((item) => (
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

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
          Riwayat Keputusan ({history.length})
        </h2>
        {history.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-400">
            Belum ada riwayat keputusan approval.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {history.map((item) => (
              <ApprovalActionCard
                key={item.id}
                item={item}
                currency={tenant.currency}
                canApprove={false}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function ApprovalsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <ApprovalsContent />
    </Suspense>
  );
}
