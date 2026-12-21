'use client';

import { useState, useTransition, type FormEvent } from 'react';
import { addTeamMemberAction } from '../actions';

type AssignableRole = 'admin' | 'approver' | 'operator' | 'viewer';

function generateReadablePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function AddMemberForm({ callerIsOwner }: { callerIsOwner: boolean }) {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<AssignableRole>('approver');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const res = await addTeamMemberAction({
        displayName,
        email,
        phone,
        role,
        temporaryPassword,
      });

      setFeedback({ ok: res.ok, text: res.message });

      if (res.ok) {
        setDisplayName('');
        setEmail('');
        setPhone('');
        setTemporaryPassword('');
      }
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
    >
      <div className="mb-4">
        <h2 className="text-base font-semibold text-white">
          Tambah Anggota Tim Baru
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Akun baru otomatis terkonfirmasi dan bisa langsung masuk di <code className="text-emerald-300">/login</code> memakai email &amp; kata sandi sementara.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label
            htmlFor="member-name"
            className="block text-xs font-medium text-slate-300"
          >
            Nama Lengkap
          </label>
          <input
            id="member-name"
            type="text"
            required
            minLength={2}
            disabled={isPending}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Mis. Andi Wijaya"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="member-email"
            className="block text-xs font-medium text-slate-300"
          >
            Email Login
          </label>
          <input
            id="member-email"
            type="email"
            required
            disabled={isPending}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="approver@perusahaan.co.id"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="member-phone"
            className="block text-xs font-medium text-slate-300"
          >
            No. WhatsApp (Opsional)
          </label>
          <input
            id="member-phone"
            type="text"
            disabled={isPending}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+6281234567890"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="member-role"
            className="block text-xs font-medium text-slate-300"
          >
            Peran Akses
          </label>
          <select
            id="member-role"
            disabled={isPending}
            value={role}
            onChange={(e) => setRole(e.target.value as AssignableRole)}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
          >
            <option value="approver">Approver (Setujui/Tolak SPH)</option>
            <option value="operator">Operator (Pantau SPH &amp; Unduh PDF)</option>
            <option value="viewer">Viewer (Hanya Baca)</option>
            {callerIsOwner && (
              <option value="admin">Admin (Approval + Kelola Tim)</option>
            )}
          </select>
        </div>

        <div className="sm:col-span-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="member-password"
              className="block text-xs font-medium text-slate-300"
            >
              Kata Sandi Sementara (Min. 8 karakter)
            </label>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setTemporaryPassword(generateReadablePassword())}
              className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
            >
              Buat sandi acak
            </button>
          </div>
          <input
            id="member-password"
            type="text"
            required
            minLength={8}
            disabled={isPending}
            value={temporaryPassword}
            onChange={(e) => setTemporaryPassword(e.target.value)}
            placeholder="Catat lalu kirimkan ke anggota tim via WhatsApp"
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </div>

      {feedback && (
        <div
          className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <button
          type="submit"
          disabled={isPending}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isPending ? 'Menambahkan...' : 'Tambah Anggota Tim'}
        </button>
      </div>
    </form>
  );
}
