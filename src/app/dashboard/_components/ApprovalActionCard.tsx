'use client';

import { useState, useTransition } from 'react';
import { formatCurrency, formatDateTimeWib } from '@/lib/dashboard/format';
import { decideApprovalAction } from '../actions';
import { StatusBadge } from './StatusBadge';

export interface ApprovalCardItem {
  id: string;
  approval_code: string;
  action_type: string;
  title: string;
  summary: string | null;
  status: string;
  decision_note: string | null;
  requested_by_contact: string | null;
  expires_at: string;
  decided_at: string | null;
  created_at: string;
  quote_number: string | null;
  total_amount: number | null;
  discount_pct: number | null;
}

interface Props {
  item: ApprovalCardItem;
  currency: string;
  canApprove: boolean;
}

export function ApprovalActionCard({ item, currency, canApprove }: Props) {
  const [note, setNote] = useState(item.decision_note ?? '');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isPending, startTransition] = useTransition();

  function handleDecision(decision: 'approved' | 'rejected') {
    setFeedback(null);
    startTransition(async () => {
      const res = await decideApprovalAction({
        approvalId: item.id,
        decision,
        decisionNote: note,
      });
      setFeedback({ ok: res.ok, text: res.message });
    });
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-300">
              {item.approval_code}
            </span>
            <StatusBadge status={item.status} />
            {item.quote_number && (
              <span className="font-mono text-xs text-slate-400">
                {item.quote_number}
              </span>
            )}
          </div>
          <h3 className="text-sm font-semibold text-white">{item.title}</h3>
        </div>

        {item.total_amount !== null && (
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Nilai SPH
            </div>
            <div className="text-base font-semibold text-emerald-300">
              {formatCurrency(item.total_amount, currency)}
            </div>
          </div>
        )}
      </div>

      {item.summary && (
        <p className="mt-2.5 whitespace-pre-line text-xs leading-relaxed text-slate-300">
          {item.summary}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
        <span>Kontak: {item.requested_by_contact ?? '-'}</span>
        <span>Dibuat: {formatDateTimeWib(item.created_at)} WIB</span>
        <span>Batas: {formatDateTimeWib(item.expires_at)} WIB</span>
        {item.discount_pct !== null && item.discount_pct > 0 && (
          <span>Diskon: {item.discount_pct}%</span>
        )}
      </div>

      {item.status === 'pending' && canApprove && (
        <div className="mt-4 space-y-2.5 border-t border-slate-800 pt-3">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={isPending}
            placeholder="Catatan keputusan (opsional, mis. Disetujui sesuai harga tier 10+)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleDecision('approved')}
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isPending ? 'Memproses...' : 'Setujui SPH'}
            </button>

            <button
              type="button"
              disabled={isPending}
              onClick={() => handleDecision('rejected')}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Tolak
            </button>
          </div>
        </div>
      )}

      {item.status === 'pending' && !canApprove && (
        <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-400">
          Peran akun Anda hanya memiliki akses baca untuk antrean approval ini.
        </div>
      )}

      {item.status !== 'pending' && item.decision_note && (
        <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
          <span className="font-medium text-slate-400">Catatan:</span>{' '}
          {item.decision_note}
        </div>
      )}

      {feedback && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            feedback.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
