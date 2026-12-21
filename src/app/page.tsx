import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
      <div className="space-y-4 text-center">
        <h1 className="text-2xl font-semibold text-white">Quotra Control Plane</h1>
        <p className="text-sm text-slate-400">
          Kelola antrean persetujuan SPH dan katalog harga B2B Anda.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Link
            href="/dashboard"
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Buka Dashboard
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-600"
          >
            Masuk
          </Link>
        </div>
      </div>
    </main>
  );
}
