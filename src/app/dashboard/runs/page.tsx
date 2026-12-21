import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import { formatNumber } from '@/lib/dashboard/format';
import { NoTenantNotice } from '../_components/NoTenantNotice';
import {
  RunsAuditExplorer,
  type AgentRunView,
  type ToolLogView,
} from './_components/RunsAuditExplorer';

type RawRow = Record<string, unknown>;

function pickString(row: RawRow, keys: string[]): string | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  return null;
}

function pickNumber(row: RawRow, keys: string[]): number | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function pickPayload(row: RawRow, keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return row[key];
    }
  }
  return null;
}

function normalizeToolLog(row: RawRow): ToolLogView | null {
  const id = pickString(row, ['id']);
  const runId = pickString(row, ['agent_run_id', 'run_id']);
  if (!id || !runId) return null;

  return {
    id,
    run_id: runId,
    tool_name: pickString(row, ['tool_name', 'name']) ?? 'unknown_tool',
    status: pickString(row, ['status']) ?? 'unknown',
    duration_ms: pickNumber(row, ['latency_ms', 'duration_ms', 'execution_ms']),
    iteration: pickNumber(row, ['iteration', 'step_no', 'sequence_no']),
    error_message: pickString(row, ['error_message', 'error']),
    input_payload: pickPayload(row, [
      'input_args',
      'input_payload',
      'input',
      'args',
      'arguments',
      'request_payload',
    ]),
    output_payload: pickPayload(row, [
      'output_result',
      'output_payload',
      'output',
      'result',
      'response_payload',
    ]),
    created_at: pickString(row, ['created_at', 'executed_at']),
  };
}

function normalizeAgentRun(
  row: RawRow,
  toolLogs: ToolLogView[]
): AgentRunView | null {
  const id = pickString(row, ['id']);
  if (!id) return null;

  const promptTokens = pickNumber(row, ['prompt_tokens', 'input_tokens']);
  const completionTokens = pickNumber(row, [
    'completion_tokens',
    'output_tokens',
  ]);
  const explicitTotal = pickNumber(row, ['total_tokens', 'tokens_used']);
  const totalTokens =
    explicitTotal ?? (promptTokens ?? 0) + (completionTokens ?? 0);

  return {
    id,
    conversation_id: pickString(row, ['conversation_id']),
    status: pickString(row, ['status']) ?? 'unknown',
    model_name: pickString(row, ['model_name', 'model']),
    iterations: pickNumber(row, ['iterations', 'iteration_count']) ?? 0,
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: totalTokens,
    latency_ms: pickNumber(row, ['latency_ms', 'duration_ms']),
    error_message: pickString(row, ['error_message', 'error']),
    created_at: pickString(row, ['created_at', 'started_at']),
    completed_at: pickString(row, ['completed_at', 'finished_at']),
    tool_logs: toolLogs,
  };
}

function computePercentile(values: number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1)
  );
  return sorted[idx];
}

async function RunsAuditContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant } = ctx;

  const [runsRes, toolLogsRes] = await Promise.all([
    supabase
      .from('agent_runs')
      .select('*', { count: 'exact' })
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('tool_logs')
      .select('*')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  const rawRuns = (runsRes.data ?? []) as RawRow[];
  const rawTools = (toolLogsRes.data ?? []) as RawRow[];

  const toolsByRunId = new Map<string, ToolLogView[]>();
  for (const raw of rawTools) {
    const normalized = normalizeToolLog(raw);
    if (!normalized) continue;
    const list = toolsByRunId.get(normalized.run_id) ?? [];
    list.push(normalized);
    toolsByRunId.set(normalized.run_id, list);
  }

  // Urutkan tool_logs secara kronologis per eksekusi (#1, #2, #3...)
  for (const [, list] of toolsByRunId) {
    list.sort((a, b) => {
      if (a.iteration !== null && b.iteration !== null && a.iteration !== b.iteration) {
        return a.iteration - b.iteration;
      }
      return (a.created_at ?? '').localeCompare(b.created_at ?? '');
    });
  }

  const runs: AgentRunView[] = rawRuns
    .map((r) => {
      const id = pickString(r, ['id']) ?? '';
      return normalizeAgentRun(r, toolsByRunId.get(id) ?? []);
    })
    .filter((r): r is AgentRunView => r !== null);

  const totalRunCount = runsRes.count ?? runs.length;
  const okStatuses = new Set(['completed', 'awaiting_approval', 'success']);
  const successRuns = runs.filter((r) => okStatuses.has(r.status)).length;
  const failedRuns = runs.filter(
    (r) => r.status === 'failed' || Boolean(r.error_message)
  ).length;
  const successRatePct =
    runs.length > 0 ? Math.round((successRuns / runs.length) * 1000) / 10 : 0;

  const validLatencies = runs
    .map((r) => r.latency_ms)
    .filter((v): v is number => v !== null && v > 0);
  const avgLatencyMs =
    validLatencies.length > 0
      ? Math.round(
          validLatencies.reduce((acc, v) => acc + v, 0) / validLatencies.length
        )
      : 0;
  const p95LatencyMs = computePercentile(validLatencies, 95);

  const sampleTotalTokens = runs.reduce((acc, r) => acc + r.total_tokens, 0);
  const avgTokensPerRun =
    runs.length > 0 ? Math.round(sampleTotalTokens / runs.length) : 0;
  const quotaPct =
    tenant.monthly_token_quota > 0
      ? Math.min(
          100,
          Math.round(
            (tenant.monthly_tokens_used / tenant.monthly_token_quota) * 1000
          ) / 10
        )
      : 0;

  const displayedToolLogs = runs.flatMap((r) => r.tool_logs);
  const toolSuccessCount = displayedToolLogs.filter(
    (t) => t.status === 'success' || t.status === 'completed'
  ).length;
  const toolDurations = displayedToolLogs
    .map((t) => t.duration_ms)
    .filter((v): v is number => v !== null && v >= 0);
  const avgToolMs =
    toolDurations.length > 0
      ? Math.round(
          toolDurations.reduce((acc, v) => acc + v, 0) / toolDurations.length
        )
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Audit Trail Agent Runs &amp; Tool Logs
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Pantau setiap eksekusi Quote-to-Order Agent di{' '}
          <span className="text-slate-200">{tenant.name}</span> — mulai dari
          model LLM aktual, konsumsi token, latensi, pesan error, hingga argumen
          dan respons tiap pemanggilan tool.
        </p>
      </div>

      {/* 4 Kartu KPI Observabilitas */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Total Eksekusi &amp; Sukses
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold text-white">
              {formatNumber(totalRunCount)}
            </span>
            <span className="text-xs font-semibold text-emerald-300">
              {successRatePct}% sukses
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {failedRuns > 0 ? (
              <span className="text-rose-300">
                {failedRuns} eksekusi gagal dari {runs.length} run terakhir.
              </span>
            ) : (
              <span>Tidak ada kegagalan pada {runs.length} run terakhir.</span>
            )}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Rata-rata Latensi Agen
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold text-emerald-300">
              {avgLatencyMs > 0
                ? `${(avgLatencyMs / 1000).toFixed(2)} dtk`
                : '-'}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {formatNumber(avgLatencyMs)} ms
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            P95 latensi:{' '}
            {p95LatencyMs !== null
              ? `${formatNumber(Math.round(p95LatencyMs))} ms`
              : '-'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Konsumsi Token</span>
            <span className="text-slate-300">{quotaPct}% kuota</span>
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {formatNumber(avgTokensPerRun)}{' '}
            <span className="text-xs font-normal text-slate-400">
              token/run
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Bulan ini: {formatNumber(tenant.monthly_tokens_used)} /{' '}
            {formatNumber(tenant.monthly_token_quota)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Eksekusi Tool Supabase
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-semibold text-white">
              {formatNumber(displayedToolLogs.length)}
            </span>
            <span className="font-mono text-[11px] text-emerald-300">
              ~{formatNumber(avgToolMs)} ms/tool
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {formatNumber(toolSuccessCount)} dari{' '}
            {formatNumber(displayedToolLogs.length)} pemanggilan berhasil.
          </p>
        </div>
      </section>

      {/* Tabel & Detail Inspector */}
      <RunsAuditExplorer runs={runs} />
    </div>
  );
}

export default function RunsAuditPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <RunsAuditContent />
    </Suspense>
  );
}
