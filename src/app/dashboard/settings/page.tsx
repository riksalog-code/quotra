import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import { formatCurrency, formatDateTimeWib } from '@/lib/dashboard/format';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { NoTenantNotice } from '../_components/NoTenantNotice';
import { AddMemberForm } from './_components/AddMemberForm';
import { MemberRowControls } from './_components/MemberRowControls';

interface MemberRow {
  user_id: string;
  role: string;
  display_name: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

const ROLE_BADGE_CLASS: Record<string, string> = {
  owner: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200',
  admin: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  approver: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  operator: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  viewer: 'border-slate-600 bg-slate-800 text-slate-300',
};

async function SettingsContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { tenant, member, user } = ctx;
  const callerIsOwner = member.role === 'owner';
  const canManageTeam = member.role === 'owner' || member.role === 'admin';

  // Gunakan adminSupabase yang dikunci ketat ke tenant.id hasil verifikasi RLS
  // agar owner juga bisa melihat anggota nonaktif serta email dari auth.users.
  const adminSupabase = createAdminSupabaseClient();
  const { data: memberRows } = await adminSupabase
    .from('tenant_members')
    .select('user_id, role, display_name, phone, is_active, created_at')
    .eq('tenant_id', tenant.id)
    .order('created_at', { ascending: true });

  const rawMembers = (memberRows ?? []) as MemberRow[];

  const enrichedMembers = await Promise.all(
    rawMembers.map(async (m) => {
      const { data: authRes } = await adminSupabase.auth.admin.getUserById(
        m.user_id
      );
      return {
        ...m,
        email: authRes?.user?.email ?? '(email tidak tersedia)',
      };
    })
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Manajemen Tim &amp; Pengaturan Tenant
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Kelola akses <span className="text-slate-200">{tenant.name}</span>. Seluruh batasan peran ditegakkan langsung oleh RLS PostgreSQL.
        </p>
      </div>

      {/* Ringkasan Kebijakan Tenant & Matriks Peran */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Kebijakan Penawaran Aktif
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-slate-400">Slug Tenant</dt>
              <dd className="mt-0.5 font-mono text-slate-200">{tenant.slug}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Paket</dt>
              <dd className="mt-0.5 uppercase text-emerald-300">
                {tenant.plan_tier}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Ambang Approval</dt>
              <dd className="mt-0.5 font-semibold text-white">
                {formatCurrency(tenant.approval_amount_threshold, tenant.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Diskon Otomatis Maks.</dt>
              <dd className="mt-0.5 font-semibold text-white">
                {tenant.max_auto_discount_pct}%
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Hak Akses Peran (RLS)
          </h2>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-300">
            <li>
              <span className="font-semibold text-emerald-300">Owner / Admin:</span>{' '}
              Kelola tim, setujui/tolak SPH, dan akses seluruh Control Plane.
            </li>
            <li>
              <span className="font-semibold text-amber-300">Approver:</span>{' '}
              Menyetujui atau menolak antrean SPH (termasuk trigger PDF otomatis).
            </li>
            <li>
              <span className="font-semibold text-violet-300">Operator:</span>{' '}
              Memantau dashboard, rincian SPH, serta pratinjau/unduh PDF tanpa izin approval.
            </li>
            <li>
              <span className="font-semibold text-slate-400">Viewer:</span>{' '}
              Akses baca saja untuk pemantauan laporan.
            </li>
          </ul>
        </div>
      </section>

      {/* Form Tambah Anggota */}
      {canManageTeam ? (
        <AddMemberForm callerIsOwner={callerIsOwner} />
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
          Anda masuk dengan peran <span className="font-semibold text-slate-200">{member.role}</span>. Hubungi Owner tenant untuk menambah atau mengubah anggota tim.
        </div>
      )}

      {/* Tabel Daftar Anggota */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">
            Daftar Anggota Tim ({enrichedMembers.length})
          </h2>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-900 uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Anggota</th>
                <th className="px-4 py-3">Peran</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Ditambahkan</th>
                <th className="px-4 py-3 text-right">Kelola</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {enrichedMembers.map((m) => {
                const badgeClass =
                  ROLE_BADGE_CLASS[m.role] ??
                  'border-slate-700 bg-slate-800 text-slate-300';

                return (
                  <tr key={m.user_id} className="hover:bg-slate-900/80">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">
                        {m.display_name || 'Tanpa Nama'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {m.email}
                      </div>
                      {m.phone && (
                        <div className="text-[11px] text-slate-500">{m.phone}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium uppercase ${badgeClass}`}
                      >
                        {m.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          m.is_active
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        }`}
                      >
                        {m.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {formatDateTimeWib(m.created_at)} WIB
                    </td>
                    <td className="px-4 py-3 text-right">
                      <MemberRowControls
                        targetUserId={m.user_id}
                        currentRole={m.role}
                        currentActive={m.is_active}
                        isSelf={m.user_id === user.id}
                        canManage={canManageTeam}
                        callerIsOwner={callerIsOwner}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
