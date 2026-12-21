'use client';

import { useState, useTransition, type FormEvent } from 'react';
import { formatCurrency } from '@/lib/dashboard/format';
import { updateTenantPolicyAction } from '../actions';

interface Props {
  initialThreshold: number;
  initialMaxDiscountPct: number;
  currency: string;
  canEdit: boolean;
}

export function TenantPolicyForm({
  initialThreshold,
  initialMaxDiscountPct,
  currency,
  canEdit,
}: Props) {
  const [savedThreshold, setSavedThreshold] = useState(initialThreshold);
  const [savedDiscount, setSavedDiscount] = useState(initialMaxDiscountPct);
  const [thresholdInput, setThresholdInput] = useState(String(initialThreshold));
  const [discountInput, setDiscountInput] = useState(String(initialMaxDiscountPct));
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isPending, startTransition] = useTransition();

  const parsedThreshold = Number(thresholdInput);
  const parsedDiscount = Number(discountInput);
  const thresholdValid =
    thresholdInput.trim() !== '' &&
    Number.isFinite(parsedThreshold) &&
    parsedThreshold >= 0;
  const discountValid =
    discountInput.trim() !== '' &&
    Number.isFinite(parsedDiscount) &&
    parsedDiscount >= 0 &&
    parsedDiscount <= 100;

  const hasChanges =
    thresholdValid &&
    discountValid &&
    (parsedThreshold !== savedThreshold || parsedDiscount !== savedDiscount);

  if (!canEdit) {
    return (
      <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs">
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-slate-400">Ambang Approval</dt>
            <dd className="mt-0.5 font-semibold text-white">
              {formatCurrency(savedThreshold, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400">Diskon Otomatis Maks.</dt>
            <dd className="mt-0.5 font-semibold text-white">
              {savedDiscount}%
            </dd>
          </div>
        </dl>
        <p className="text-[11px] text-slate-500">
          Hanya Owner yang dapat mengubah batas approval dan diskon otomatis.
        </p>
      </div>
    );
  }

  function handleReset() {
    setThresholdInput(String(savedThreshold));
    setDiscountInput(String(savedDiscount));
    setFeedback(null);
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    if (!thresholdValid) {
      setFeedback({ ok: false, text: 'Nominal ambang approval harus berupa angka minimal 0.' });
      return;
    }
    if (!discountValid) {
      setFeedback({ ok: false, text: 'Diskon maksimal harus di antara 0% sampai 100%.' });
      return;
    }

    startTransition(async () => {
      const res = await updateTenantPolicyAction({
        approvalAmountThreshold: parsedThreshold,
        maxAutoDiscountPct: parsedDiscount,
      });

      setFeedback({ ok: res.ok, text: res.message });

      if (res.ok) {
        const nextThreshold = res.approvalAmountThreshold ?? parsedThreshold;
        const nextDiscount = res.maxAutoDiscountPct ?? parsedDiscount;
        setSavedThreshold(nextThreshold);
        setSavedDiscount(nextDiscount);
        setThresholdInput(String(nextThreshold));
        setDiscountInput(String(nextDiscount));
      }
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 space-y-3 border-t border-slate-800 pt-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="policy-threshold"
            className="block text-xs font-medium text-slate-300"
          >
            Ambang Approval ({currency})
          </label>
          <input
            id="policy-threshold"
            type="number"
            min={0}
            step={100000}
            required
            disabled={isPending}
            value={thresholdInput}
            onChange={(e) => setThresholdInput(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none disabled:opacity-60"
          />
          <div className="mt-1 text-[11px] text-emerald-300">
            {thresholdValid
              ? `Pratinjau: ${formatCurrency(parsedThreshold, currency)}`
              : 'Masukkan angka nominal valid'}
          </div>
        </div>

        <div>
          <label
            htmlFor="policy-discount"
            className="block text-xs font-medium text-slate-300"
          >
            Diskon Otomatis Maks. (%)
          </label>
          <input
            id="policy-discount"
            type="number"
            min={0}
            max={100}
            step={0.5}
            required
            disabled={isPending}
            value={discountInput}
            onChange={(e) => setDiscountInput(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none disabled:opacity-60"
          />
          <div className="mt-1 text-[11px] text-slate-400">
            Permintaan di atas {discountValid ? `${parsedDiscount}%` : '-'} wajib approval.
          </div>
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

      <div className="flex items-center justify-end gap-2">
        {hasChanges && (
          <button
            type="button"
            disabled={isPending}
            onClick={handleReset}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-60"
          >
            Batal
          </button>
        )}
        <button
          type="submit"
          disabled={isPending || !hasChanges}
          className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? 'Menyimpan...' : 'Simpan Kebijakan'}
        </button>
      </div>
    </form>
  );
}
