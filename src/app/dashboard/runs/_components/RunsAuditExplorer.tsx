'use client';

import { useMemo, useState } from 'react';
import { formatDateTimeWib, formatNumber } from '@/lib/dashboard/format';
import { StatusBadge } from '../../_components/StatusBadge';

export interface ToolLogView {
  id: string;
  run_id: string;
  tool_name: string;
  status: string;
  duration_ms: number | null;
  iteration: number | null;
  error_message: string | null;
  input_payload: unknown;
  output_payload: unknown;
  created_at: string | null;
}

export interface AgentRunView {
  id: string;
  conversation_id: string | null;
  status: string;
  model_name: string | null;
  iterations: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number;
  latency_ms: number | null;
  error_message: string | null;
  created_at: string | null;
  completed_at: string | null;
  tool_logs: ToolLogView[];
}

interface Props {
  runs: AgentRunView[];
}

function formatLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '-';
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} dtk (${formatNumber(Math.round(ms))} ms)`;
  }
  return `${formatNumber(Math.round(ms))} ms`;
}

function formatPayloadJson(payload: unknown): string {
  if (payload === null || payload === undefined) return '(kosong)';
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return '(kosong)';
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return trimmed;
    }
  }
  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
}

function latencyColorClass(ms: number | null): string {
  if (ms === null) return 'text-slate-400';
  if (ms >= 12000) return 'text-rose-300';
  if (ms >= 6000) return 'text-amber-300';
  return 'text-emerald-300';
}

export function RunsAuditExplorer({ runs }: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [modelFilter, setModelFilter] = useState<string>('ALL');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const firstFailed = runs.find(
      (r) => r.status === 'failed' || Boolean(r.error_message)
    );
    const initialTarget = firstFailed ?? runs[0];
    return initialTarget ? { [initialTarget.id]: true } : {};
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const availableStatuses = useMemo(() => {
    const set = new Set<string>();
    for (const r of runs) {
      if (r.status) set.add(r.status);
    }
    return Array.from(set).sort();
  }, [runs]);

  const availableModels = useMemo(() => {
    const set = new Set<string>();
    for (const r of runs) {
      if (r.model_name?.trim()) set.add(r.model_name.trim());
    }
    return Array.from(set).sort();
  }, [runs]);

  const filteredRuns = useMemo(() => {
    const q = query.trim().toLowerCase();

    return runs.filter((run) => {
      if (statusFilter !== 'ALL' && run.status !== statusFilter) return false;
      if (modelFilter !== 'ALL' && (run.model_name ?? '') !== modelFilter) {
        return false;
      }
      if (onlyErrors) {
        const hasToolError = run.tool_logs.some(
          (t) =>
            t.status === 'error' ||
            t.status === 'failed' ||
            Boolean(t.error_message)
        );
        if (run.status !== 'failed' && !run.error_message && !hasToolError) {
          return false;
        }
      }
      if (!q) return true;

      const toolNames = run.tool_logs.map((t) => t.tool_name).join(' ');
      const haystack = [
        run.id,
        run.conversation_id ?? '',
        run.status,
        run.model_name ?? '',
        run.error_message ?? '',
        toolNames,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [runs, query, statusFilter, modelFilter, onlyErrors]);

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  async function copyRunId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1500);
    } catch {
      // Abaikan bila clipboard API tidak tersedia
    }
  }

  return (
    <section className="space-y-4">
      {/* Bar Pencarian & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-white">
          Riwayat Eksekusi ({filteredRuns.length} dari {runs.length})
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari Run ID, model, tool, error..."
            className="w-60 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />

          <select
            aria-label="Filter status run"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="ALL">Semua Status</option>
            {availableStatuses.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter model LLM"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="ALL">Semua Model</option>
            {availableModels.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={onlyErrors}
              onChange={(e) => setOnlyErrors(e.target.checked)}
              className="accent-rose-500"
            />
            Hanya Error
          </label>
        </div>
      </div>

      {/* Daftar Eksekusi */}
      {filteredRuns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
          Tidak ada riwayat eksekusi yang sesuai dengan filter saat ini.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRuns.map((run) => {
            const isExpanded = Boolean(expandedIds[run.id]);
            const hasError =
              run.status === 'failed' || Boolean(run.error_message);
            const shortId = run.id.slice(0, 8);

            return (
              <div
                key={run.id}
                className={`rounded-xl border transition ${
                  hasError
                    ? 'border-rose-500/35 bg-slate-900/80'
                    : 'border-slate-800 bg-slate-900/60'
                }`}
              >
                {/* Header Baris Run */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpand(run.id)}
                        className="font-mono text-xs font-semibold text-white hover:text-emerald-300"
                        title={run.id}
                      >
                        #{shortId}
                      </button>
                      <StatusBadge status={run.status} />
                      <span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {run.model_name || '(model tidak tercatat)'}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {formatDateTimeWib(run.created_at)} WIB
                      </span>
                    </div>

                    {/* Ringkasan Tool & Cuplikan Error */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {run.tool_logs.length === 0 ? (
                        <span className="text-[11px] text-slate-500">
                          Tidak ada tool dipanggil
                        </span>
                      ) : (
                        run.tool_logs.map((tl, idx) => {
                          const toolFailed =
                            tl.status === 'error' ||
                            tl.status === 'failed' ||
                            Boolean(tl.error_message);
                          return (
                            <span
                              key={tl.id}
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                toolFailed
                                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                                  : 'border-slate-700 bg-slate-950 text-emerald-300'
                              }`}
                            >
                              <span>#{idx + 1}</span>
                              <span>{tl.tool_name}</span>
                              {tl.duration_ms !== null && (
                                <span className="text-slate-400">
                                  ({Math.round(tl.duration_ms)}ms)
                                </span>
                              )}
                            </span>
                          );
                        })
                      )}
                    </div>

                    {!isExpanded && run.error_message && (
                      <p className="max-w-3xl truncate pt-0.5 font-mono text-[11px] text-rose-300">
                        Error: {run.error_message}
                      </p>
                    )}
                  </div>

                  {/* Metrik Kanan + Tombol Ekspansi */}
                  <div className="flex flex-wrap items-center gap-4 text-right text-xs">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Token
                      </div>
                      <div className="font-mono font-semibold text-white">
                        {formatNumber(run.total_tokens)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Iterasi
                      </div>
                      <div className="font-mono font-semibold text-slate-200">
                        {run.iterations}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Latensi
                      </div>
                      <div
                        className={`font-mono font-semibold ${latencyColorClass(
                          run.latency_ms
                        )}`}
                      >
                        {run.latency_ms !== null
                          ? `${formatNumber(Math.round(run.latency_ms))} ms`
                          : '-'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExpand(run.id)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
                    >
                      {isExpanded ? 'Tutup' : 'Detail'}
                    </button>
                  </div>
                </div>

                {/* Panel Detail Ekspansi */}
                {isExpanded && (
                  <div className="space-y-4 border-t border-slate-800 bg-slate-950/60 p-4 text-xs">
                    {/* Metadata Teknis */}
                    <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-900/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          Run ID
                        </div>
                        <div className="mt-0.5 flex items-center gap-2">
                          <code className="truncate font-mono text-[11px] text-slate-200">
                            {run.id}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyRunId(run.id)}
                            className="shrink-0 rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-emerald-500 hover:text-emerald-300"
                          >
                            {copiedId === run.id ? 'Disalin' : 'Salin'}
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          Conversation ID
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-slate-300">
                          {run.conversation_id ?? '-'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          Rincian Token
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-200">
                          Total: {formatNumber(run.total_tokens)}
                          {(run.prompt_tokens !== null ||
                            run.completion_tokens !== null) && (
                            <span className="text-slate-400">
                              {' '}
                              (In: {formatNumber(run.prompt_tokens ?? 0)} / Out:{' '}
                              {formatNumber(run.completion_tokens ?? 0)})
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          Total Latensi
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-200">
                          {formatLatency(run.latency_ms)}
                        </div>
                      </div>
                    </div>

                    {/* Kotak Error Message Penuh */}
                    {run.error_message && (
                      <div className="space-y-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                          Error Message
                        </div>
                        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-rose-200">
                          {run.error_message}
                        </pre>
                      </div>
                    )}

                    {/* Rincian Tool Logs */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Rincian Tool Logs ({run.tool_logs.length})
                        </h3>
                      </div>

                      {run.tool_logs.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-800 px-3 py-4 text-center text-[11px] text-slate-500">
                          Eksekusi ini tidak memiliki catatan pemanggilan tool di tabel <code>tool_logs</code>.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {run.tool_logs.map((tl, idx) => (
                            <div
                              key={tl.id}
                              className="rounded-lg border border-slate-800 bg-slate-900/80 p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                                    #{idx + 1}
                                  </span>
                                  <span className="font-mono text-xs font-semibold text-emerald-300">
                                    {tl.tool_name}
                                  </span>
                                  <StatusBadge status={tl.status} />
                                  {tl.iteration !== null && (
                                    <span className="text-[11px] text-slate-500">
                                      Iterasi {tl.iteration}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
                                  <span>
                                    {tl.duration_ms !== null
                                      ? `${formatNumber(Math.round(tl.duration_ms))} ms`
                                      : '-'}
                                  </span>
                                  {tl.created_at && (
                                    <span>{formatDateTimeWib(tl.created_at)}</span>
                                  )}
                                </div>
                              </div>

                              {tl.error_message && (
                                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded border border-rose-500/30 bg-rose-950/30 p-2 font-mono text-[11px] text-rose-200">
                                  {tl.error_message}
                                </pre>
                              )}

                              <div className="mt-2.5 grid gap-2 lg:grid-cols-2">
                                <details className="rounded border border-slate-800 bg-slate-950/80">
                                  <summary className="cursor-pointer select-none px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white">
                                    Input / Argumen Tool
                                  </summary>
                                  <pre className="max-h-56 overflow-auto border-t border-slate-800 p-2.5 font-mono text-[11px] text-slate-300">
                                    {formatPayloadJson(tl.input_payload)}
                                  </pre>
                                </details>

                                <details className="rounded border border-slate-800 bg-slate-950/80">
                                  <summary className="cursor-pointer select-none px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white">
                                    Output / Respons Tool
                                  </summary>
                                  <pre className="max-h-56 overflow-auto border-t border-slate-800 p-2.5 font-mono text-[11px] text-slate-300">
                                    {formatPayloadJson(tl.output_payload)}
                                  </pre>
                                </details>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
