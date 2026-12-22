'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatCurrency } from '@/lib/dashboard/format';

export interface CatalogOption {
  id: string;
  name: string;
  is_active: boolean;
}

interface ImportIssue {
  lineNumber: number;
  sku?: string;
  message: string;
}

interface ImportSampleRow {
  sku: string;
  name: string;
  brand: string | null;
  unit: string;
  base_price: number;
  min_price: number;
  stock_qty: number;
  tier_count: number;
  action: 'insert' | 'update';
}

interface ImportApiResponse {
  ok: boolean;
  dry_run?: boolean;
  error?: string;
  delimiter?: string;
  catalog?: { id: string; name: string };
  summary?: {
    total_rows: number;
    valid_rows: number;
    to_insert?: number;
    to_update?: number;
    invalid_rows?: number;
    inserted?: number;
    updated?: number;
    failed?: number;
  };
  sample?: ImportSampleRow[];
  errors?: ImportIssue[];
  warnings?: ImportIssue[];
}

interface Props {
  catalogs: CatalogOption[];
  currency: string;
  canImport: boolean;
}

export function CatalogImportPanel({ catalogs, currency, canImport }: Props) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(
    catalogs.find((c) => c.is_active)?.id ?? catalogs[0]?.id ?? ''
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedCsv, setPastedCsv] = useState('');
  const [busy, setBusy] = useState<'dry' | 'commit' | null>(null);
  const [result, setResult] = useState<ImportApiResponse | null>(null);

  if (!canImport) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
        Peran akun Anda hanya memiliki akses baca terhadap katalog SKU. Hubungi Owner atau Admin untuk memperbarui pricelist.
      </div>
    );
  }

  async function runImport(dryRun: boolean) {
    setResult(null);

    if (mode === 'file' && !selectedFile) {
      setResult({
        ok: false,
        error: 'Pilih file .csv terlebih dahulu sebelum memproses impor.',
      });
      return;
    }

    if (mode === 'paste' && !pastedCsv.trim()) {
      setResult({
        ok: false,
        error: 'Tempelkan isi CSV pricelist terlebih dahulu.',
      });
      return;
    }

    setBusy(dryRun ? 'dry' : 'commit');

    try {
      let res: Response;

      if (mode === 'file' && selectedFile) {
        const fd = new FormData();
        fd.append('file', selectedFile);
        if (selectedCatalogId) fd.append('catalog_id', selectedCatalogId);
        if (dryRun) fd.append('dry_run', 'true');

        res = await fetch('/api/catalogs/import', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await fetch('/api/catalogs/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            csv: pastedCsv,
            catalogId: selectedCatalogId || undefined,
            dryRun,
          }),
        });
      }

      const json = (await res.json()) as ImportApiResponse;
      setResult(json);

      if (json.ok && !dryRun) {
        if (fileInputRef.current) fileInputRef.current.value = '';
        setSelectedFile(null);
        router.refresh();
      }
    } catch (err) {
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi server impor.',
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">
            Impor Pricelist CSV Distributor
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Mendukung pemisah koma (<code>,</code>) maupun titik koma (<code>;</code> Excel Indonesia). SKU yang sudah ada otomatis diperbarui; SKU baru langsung ditambahkan.
          </p>
        </div>

        <a
          href="/api/catalogs/import?template=1"
          className="inline-flex items-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
        >
          Unduh Template CSV
        </a>
      </div>

      {/* Pilihan Katalog & Mode Input */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setMode('file')}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              mode === 'file'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Unggah File CSV
          </button>
          <button
            type="button"
            onClick={() => setMode('paste')}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              mode === 'paste'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Tempel Teks CSV
          </button>
        </div>

        {catalogs.length > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="target-catalog" className="text-slate-400">
              Katalog Target:
            </label>
            <select
              id="target-catalog"
              value={selectedCatalogId}
              onChange={(e) => setSelectedCatalogId(e.target.value)}
              disabled={busy !== null}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {catalogs.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} {cat.is_active ? '' : '(Nonaktif)'}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Area Input */}
      <div className="mt-4">
        {mode === 'file' ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              disabled={busy !== null}
              onChange={(e) => {
                setSelectedFile(e.target.files?.[0] ?? null);
                setResult(null);
              }}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-emerald-300 hover:file:bg-slate-700"
            />
            <p className="mt-2 text-[11px] text-slate-400">
              Kolom wajib: <code className="text-slate-200">sku</code>,{' '}
              <code className="text-slate-200">name</code>,{' '}
              <code className="text-slate-200">base_price</code>. Opsional:{' '}
              <code>brand</code>, <code>variant</code>, <code>unit</code>,{' '}
              <code>min_price</code>, <code>stock_qty</code>,{' '}
              <code>tier_pricing</code> (format <code>10:660000|25:645000</code> atau JSON),{' '}
              <code>is_active</code>.
            </p>
          </div>
        ) : (
          <textarea
            rows={6}
            disabled={busy !== null}
            value={pastedCsv}
            onChange={(e) => setPastedCsv(e.target.value)}
            placeholder={
              'sku;name;brand;variant;unit;base_price;min_price;stock_qty;tier_pricing\nKBL-NYY-4X4-SUP;Kabel NYY 4x4mm 50m;Supreme;Roll 50m;roll;1420000;1320000;40;10:1360000'
            }
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        )}
      </div>

      {/* Tombol Aksi */}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => runImport(true)}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'dry' ? 'Menganalisis...' : 'Pratinjau (Dry Run)'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => runImport(false)}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'commit' ? 'Mengimpor...' : 'Impor ke Katalog'}
        </button>
      </div>

      {/* Hasil Pratinjau atau Impor */}
      {result && (
        <div
          className={`mt-4 space-y-3 rounded-xl border p-4 text-xs ${
            result.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {!result.ok && (
            <div className="font-medium">
              {result.error || 'Impor CSV gagal diproses.'}
            </div>
          )}

          {result.ok && result.summary && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                {result.dry_run
                  ? `Hasil Pratinjau (belum disimpan) — Katalog: ${result.catalog?.name ?? '-'}`
                  : `Impor Selesai — Katalog: ${result.catalog?.name ?? '-'}`}
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                <span className="rounded bg-slate-950/60 px-2 py-0.5">
                  Pemisah: {result.delimiter}
                </span>
                {result.dry_run ? (
                  <>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-emerald-300">
                      Baru: {result.summary.to_insert ?? 0}
                    </span>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-sky-300">
                      Update: {result.summary.to_update ?? 0}
                    </span>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-rose-300">
                      Error: {result.summary.invalid_rows ?? 0}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-emerald-300">
                      Ditambahkan: {result.summary.inserted ?? 0}
                    </span>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-sky-300">
                      Diperbarui: {result.summary.updated ?? 0}
                    </span>
                    <span className="rounded bg-slate-950/60 px-2 py-0.5 text-rose-300">
                      Gagal: {result.summary.failed ?? 0}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          {result.sample && result.sample.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/80">
              <table className="min-w-full text-left text-[11px]">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Aksi</th>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">Produk</th>
                    <th className="px-3 py-2 text-right">Harga Dasar</th>
                    <th className="px-3 py-2 text-right">Stok</th>
                    <th className="px-3 py-2 text-right">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {result.sample.map((row) => (
                    <tr key={row.sku}>
                      <td className="px-3 py-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            row.action === 'insert'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-sky-500/20 text-sky-300'
                          }`}
                        >
                          {row.action === 'insert' ? 'Baru' : 'Update'}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-mono">{row.sku}</td>
                      <td className="px-3 py-1.5">
                        {row.name}{' '}
                        {row.brand && (
                          <span className="text-slate-400">({row.brand})</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {formatCurrency(row.base_price, currency)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {row.stock_qty} {row.unit}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {row.tier_count > 0 ? `${row.tier_count} tingkat` : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result.warnings && result.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
              <div className="font-semibold">Peringatan ({result.warnings.length}):</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {result.warnings.slice(0, 8).map((w, idx) => (
                  <li key={`${w.lineNumber}-${idx}`}>
                    Baris {w.lineNumber}
                    {w.sku ? ` [${w.sku}]` : ''}: {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.errors && result.errors.length > 0 && (
            <div className="rounded-lg border border-rose-500/30 bg-slate-950/70 p-2.5 text-[11px] text-rose-200">
              <div className="font-semibold">Detail Error ({result.errors.length}):</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {result.errors.slice(0, 10).map((e, idx) => (
                  <li key={`${e.lineNumber}-${idx}`}>
                    Baris {e.lineNumber}
                    {e.sku ? ` [${e.sku}]` : ''}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
