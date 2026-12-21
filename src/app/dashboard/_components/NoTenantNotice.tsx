export function NoTenantNotice({
  userId,
  email,
}: {
  userId: string;
  email: string | undefined;
}) {
  const sqlSnippet = `INSERT INTO public.tenant_members (tenant_id, user_id, role, display_name, phone, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  '${userId}',
  'owner',
  'Owner Pilot Quotra',
  '+6281200000099',
  true
)
ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = 'owner', is_active = true;`;

  return (
    <div className="mx-auto max-w-3xl rounded-2xl border border-amber-500/30 bg-slate-900 p-6">
      <h1 className="text-lg font-semibold text-white">
        Akun belum terhubung ke tenant Quotra
      </h1>
      <p className="mt-1.5 text-sm text-slate-300">
        Anda berhasil login sebagai <span className="font-mono text-emerald-300">{email ?? userId}</span>,
        tetapi RLS membatasi seluruh data sampai <code className="text-amber-300">user_id</code> Anda
        terdaftar di <code className="text-amber-300">public.tenant_members</code>.
      </p>
      <p className="mt-4 text-xs font-medium text-slate-400">
        Jalankan SQL ini sekali di Supabase SQL Editor lalu muat ulang halaman:
      </p>
      <pre className="mt-2 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-emerald-200">
        {sqlSnippet}
      </pre>
    </div>
  );
}
