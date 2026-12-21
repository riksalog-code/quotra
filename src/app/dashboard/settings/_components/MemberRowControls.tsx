'use client';

import { useState, useTransition } from 'react';
import { updateTeamMemberAction } from '../actions';

type EditableRole = 'admin' | 'approver' | 'operator' | 'viewer';

interface Props {
  targetUserId: string;
  currentRole: string;
  currentActive: boolean;
  isSelf: boolean;
  canManage: boolean;
  callerIsOwner: boolean;
}

export function MemberRowControls({
  targetUserId,
  currentRole,
  currentActive,
  isSelf,
  canManage,
  callerIsOwner,
}: Props) {
  const [role, setRole] = useState<EditableRole>(
    currentRole === 'admin' ||
      currentRole === 'approver' ||
      currentRole === 'operator' ||
      currentRole === 'viewer'
      ? currentRole
      : 'operator'
  );
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isPending, startTransition] = useTransition();

  const locked =
    !canManage ||
    isSelf ||
    currentRole === 'owner' ||
    (currentRole === 'admin' && !callerIsOwner);

  if (locked) {
    return (
      <span className="text-[11px] text-slate-500">
        {isSelf
          ? 'Akun Anda'
          : currentRole === 'owner'
            ? 'Terkunci (Owner)'
            : 'Hanya baca'}
      </span>
    );
  }

  function applyUpdate(nextRole: EditableRole, nextActive: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateTeamMemberAction({
        targetUserId,
        role: nextRole,
        isActive: nextActive,
      });
      setFeedback({ ok: res.ok, text: res.message });
    });
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <select
          aria-label="Ubah peran anggota"
          disabled={isPending}
          value={role}
          onChange={(e) => {
            const nextRole = e.target.value as EditableRole;
            setRole(nextRole);
            applyUpdate(nextRole, currentActive);
          }}
          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
        >
          <option value="approver">approver</option>
          <option value="operator">operator</option>
          <option value="viewer">viewer</option>
          {callerIsOwner && <option value="admin">admin</option>}
        </select>

        <button
          type="button"
          disabled={isPending}
          onClick={() => applyUpdate(role, !currentActive)}
          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-60 ${
            currentActive
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
          }`}
        >
          {isPending ? '...' : currentActive ? 'Nonaktifkan' : 'Aktifkan'}
        </button>
      </div>

      {feedback && (
        <div
          className={`text-right text-[11px] ${
            feedback.ok ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
