'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOutAction } from '../actions';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Ringkasan' },
  { href: '/dashboard/conversations', label: 'Inbox WA' },
  { href: '/dashboard/approvals', label: 'Approvals' },
  { href: '/dashboard/quotes', label: 'Daftar SPH' },
  { href: '/dashboard/catalogs', label: 'Katalog SKU' },
  { href: '/dashboard/runs', label: 'Audit Runs' },
  { href: '/dashboard/settings', label: 'Tim & Pengaturan' },
];

export function DashboardNav() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-sm font-bold text-slate-950">
              Q
            </span>
            <div>
              <div className="text-sm font-semibold tracking-tight text-white">
                Quotra
              </div>
              <div className="text-[11px] text-slate-400">Control Plane</div>
            </div>
          </Link>

          <nav className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === '/dashboard'
                  ? pathname === '/dashboard'
                  : pathname.startsWith(item.href);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <form action={signOutAction}>
          <button
            type="submit"
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            Keluar
          </button>
        </form>
      </div>
    </header>
  );
}
