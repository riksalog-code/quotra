const STATUS_STYLES: Record<string, { label: string; className: string }> = {
  open: {
    label: 'Aktif',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  closed: {
    label: 'Selesai',
    className: 'border-slate-700 bg-slate-800 text-slate-400',
  },
  resolved: {
    label: 'Terselesaikan',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
  human_takeover: {
    label: 'Ditangani CS',
    className: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  },
  completed: {
    label: 'Selesai',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  awaiting_approval: {
    label: 'Menunggu Approval',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  running: {
    label: 'Berjalan',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
  failed: {
    label: 'Gagal',
    className: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  },
  success: {
    label: 'Sukses',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  error: {
    label: 'Error',
    className: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  },
  pending: {
    label: 'Menunggu Approval',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  pending_approval: {
    label: 'Menunggu Approval',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  approved: {
    label: 'Disetujui',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  executed: {
    label: 'Terkirim',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  sent: {
    label: 'Terkirim',
    className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
  deal: {
    label: 'Deal / PO',
    className: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200',
  },
  draft: {
    label: 'Draf',
    className: 'border-slate-600 bg-slate-800 text-slate-300',
  },
  needs_clarification: {
    label: 'Perlu Klarifikasi',
    className: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  },
  awaiting_po: {
    label: 'Menunggu PO',
    className: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  },
  rejected: {
    label: 'Ditolak',
    className: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  },
  expired: {
    label: 'Kedaluwarsa',
    className: 'border-slate-700 bg-slate-800/80 text-slate-400',
  },
  cancelled: {
    label: 'Dibatalkan',
    className: 'border-slate-700 bg-slate-800/80 text-slate-400',
  },
};

export function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_STYLES[status] ?? {
    label: status,
    className: 'border-slate-700 bg-slate-800 text-slate-300',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.className}`}
    >
      {cfg.label}
    </span>
  );
}
