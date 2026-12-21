import { evaluateToolPolicy } from './policy-gate';
import { createDefaultToolRegistry, ToolRegistry } from './tools/registry';
import type {
  AgentContext,
  LlmMessage,
  RunAgentInput,
  RunAgentOutput,
} from './types';

function buildSystemPrompt(input: RunAgentInput): string {
  const baseLines = [
    `Anda adalah asisten penawaran harga (sales admin) resmi dari ${input.tenant.name}.`,
    'Berkomunikasi dalam bahasa Indonesia yang sopan, singkat, dan profesional seperti staf B2B.',
    'Jangan menyebut nama platform internal atau UUID teknis kepada pembeli.',
    'Aturan eksekusi wajib:',
    '1. Selalu panggil match_catalog sebelum menyebut harga atau membuat penawaran.',
    '2. Jangan pernah mengarang SKU, harga, maupun stok.',
    '3. Jika ada item berstatus ambiguous atau unmatched, tanyakan klarifikasi singkat ke pembeli (sebutkan pilihan kandidat bila ada).',
    '4. Jika seluruh item sudah jelas, panggil calculate_quote untuk menghitung harga resmi, diskon, PPN, dan menyimpan draf SPH.',
    '5. Jika hasil calculate_quote memiliki requires_approval = true, wajib panggil request_approval dan sampaikan ke pembeli bahwa penawaran sedang ditinjau tim internal sebelum dikirim resmi.',
    `Batas diskon otomatis tenant: ${input.tenant.max_auto_discount_pct}%.`,
    `Ambang nilai persetujuan manager: ${input.tenant.currency} ${Number(input.tenant.approval_amount_threshold).toLocaleString('id-ID')}.`,
  ];

  if (input.tenant.system_prompt_override?.trim()) {
    baseLines.push(
      '',
      'Instruksi tambahan tenant:',
      input.tenant.system_prompt_override.trim()
    );
  }

  return baseLines.join('\n');
}

export async function runQuoteAgent(
  input: RunAgentInput,
  registry: ToolRegistry = createDefaultToolRegistry()
): Promise<RunAgentOutput> {
  const startedAt = Date.now();
  const maxIterations = Math.min(Math.max(input.maxIterations ?? 5, 1), 8);

  if (input.tenant.monthly_tokens_used >= input.tenant.monthly_token_quota) {
    const { data: quotaRun } = await input.supabase
      .from('agent_runs')
      .insert({
        tenant_id: input.tenant.id,
        conversation_id: input.conversationId,
        trigger_type: input.triggerType,
        status: 'quota_exceeded',
        input_summary: input.userMessage.slice(0, 300),
        error_message: 'Kuota token bulanan tenant telah habis.',
        finished_at: new Date().toISOString(),
        latency_ms: Date.now() - startedAt,
      })
      .select('id')
      .single();

    return {
      runId: quotaRun?.id ?? '',
      status: 'quota_exceeded',
      reply:
        'Mohon maaf, layanan penawaran otomatis sementara sedang dalam batas kuota. Tim kami akan segera menindaklanjuti secara manual.',
      iterations: 0,
      totalTokens: 0,
      approvalTriggered: false,
    };
  }

  const { data: runRow, error: runInsertError } = await input.supabase
    .from('agent_runs')
    .insert({
      tenant_id: input.tenant.id,
      conversation_id: input.conversationId,
      trigger_type: input.triggerType,
      status: 'running',
      input_summary: input.userMessage.slice(0, 300),
    })
    .select('id')
    .single();

  if (runInsertError || !runRow) {
    throw new Error(
      `Gagal membuat agent_runs: ${runInsertError?.message ?? 'unknown'}`
    );
  }

  const runId = runRow.id as string;
  const ctx: AgentContext = {
    supabase: input.supabase,
    tenant: input.tenant,
    conversationId: input.conversationId,
    runId,
    customerPhone: input.customerPhone ?? null,
    customerName: input.customerName ?? null,
    allowedTools: input.allowedTools,
    defaultApproverPhone: input.defaultApproverPhone ?? null,
  };

  const systemPrompt = buildSystemPrompt(input);
  const toolDefs = registry.getDefinitions(input.allowedTools);
  const messages: LlmMessage[] = [
    ...input.history,
    { role: 'user', content: input.userMessage },
  ];

  let status: RunAgentOutput['status'] = 'completed';
  let reply = '';
  let iterations = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let modelName = '';
  let approvalTriggered = false;
  let errorMessage: string | null = null;

  try {
    for (let i = 1; i <= maxIterations; i++) {
      iterations = i;
      const llmRes = await input.llm.generate({
        systemPrompt,
        messages,
        tools: toolDefs,
      });

      modelName = llmRes.modelName;
      promptTokens += llmRes.usage.promptTokens;
      completionTokens += llmRes.usage.completionTokens;
      totalTokens += llmRes.usage.totalTokens;

      if (llmRes.toolCalls.length === 0) {
        reply = llmRes.text?.trim() || 'Permintaan Anda sudah kami proses.';
        status = approvalTriggered ? 'awaiting_approval' : 'completed';
        break;
      }

      messages.push({
        role: 'assistant',
        content: llmRes.text ?? '',
        toolCalls: llmRes.toolCalls,
        rawParts: llmRes.rawParts,
      });

      let pauseForPolicyApproval = false;

      for (const call of llmRes.toolCalls) {
        const toolStartedAt = Date.now();
        const tool = registry.get(call.name);

        if (!tool) {
          await input.supabase.from('tool_logs').insert({
            tenant_id: ctx.tenant.id,
            run_id: runId,
            iteration_no: i,
            tool_name: call.name,
            status: 'blocked_policy',
            input_payload: call.args,
            error_message: 'Tool tidak terdaftar.',
            duration_ms: Date.now() - toolStartedAt,
          });
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({
              ok: false,
              error: `Tool "${call.name}" tidak tersedia.`,
            }),
          });
          continue;
        }

        const validation = tool.parseAndValidate(call.args);
        if (!validation.success) {
          await input.supabase.from('tool_logs').insert({
            tenant_id: ctx.tenant.id,
            run_id: runId,
            iteration_no: i,
            tool_name: tool.name,
            status: 'failed',
            input_payload: call.args,
            error_message: validation.error,
            duration_ms: Date.now() - toolStartedAt,
          });
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: tool.name,
            content: JSON.stringify({
              ok: false,
              error: `Argumen tidak valid: ${validation.error}`,
            }),
          });
          continue;
        }

        const policy = evaluateToolPolicy(tool, validation.data, ctx);
        if (policy.decision !== 'allow') {
          const logStatus =
            policy.decision === 'require_approval'
              ? 'pending_approval'
              : 'blocked_policy';

          await input.supabase.from('tool_logs').insert({
            tenant_id: ctx.tenant.id,
            run_id: runId,
            iteration_no: i,
            tool_name: tool.name,
            status: logStatus,
            input_payload: call.args,
            output_payload: { reason: policy.reason },
            error_message: policy.reason,
            duration_ms: Date.now() - toolStartedAt,
          });

          if (policy.decision === 'require_approval') {
            approvalTriggered = true;
            pauseForPolicyApproval = true;
            status = 'awaiting_approval';
            reply =
              'Draf penawaran telah disiapkan dan menunggu persetujuan tim internal kami sebelum dikirimkan.';
            break;
          }

          messages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: tool.name,
            content: JSON.stringify({ ok: false, error: policy.reason }),
          });
          continue;
        }

        const result = await tool.executeValidated(validation.data, ctx);

        await input.supabase.from('tool_logs').insert({
          tenant_id: ctx.tenant.id,
          run_id: runId,
          iteration_no: i,
          tool_name: tool.name,
          status: result.ok ? 'success' : 'failed',
          input_payload: call.args,
          output_payload: result.data ?? {},
          error_message: result.error ?? null,
          duration_ms: Date.now() - toolStartedAt,
        });

        if (tool.name === 'request_approval' && result.ok) {
          approvalTriggered = true;
        }

        messages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: tool.name,
          content: JSON.stringify(result),
        });
      }

      if (pauseForPolicyApproval) break;

      if (i === maxIterations && !reply) {
        status = approvalTriggered ? 'awaiting_approval' : 'completed';
        reply = approvalTriggered
          ? 'Permintaan penawaran Anda sudah diteruskan ke tim internal untuk persetujuan.'
          : 'Permintaan Anda sudah diterima dan akan segera dirampungkan oleh tim kami.';
      }
    }
  } catch (err) {
    status = 'failed';
    errorMessage = err instanceof Error ? err.message : String(err);
    reply =
      'Mohon maaf, terjadi kendala saat memproses permintaan harga. Tim kami akan segera membantu Anda.';
  } finally {
    await input.supabase
      .from('agent_runs')
      .update({
        model_name: modelName || null,
        status,
        iterations,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        latency_ms: Date.now() - startedAt,
        output_summary: reply.slice(0, 300),
        error_message: errorMessage,
        finished_at: new Date().toISOString(),
      })
      .eq('id', runId)
      .eq('tenant_id', ctx.tenant.id);

    if (totalTokens > 0 && input.onTokensConsumed) {
      await input.onTokensConsumed(ctx.tenant.id, totalTokens);
    }
  }

  return {
    runId,
    status,
    reply,
    iterations,
    totalTokens,
    approvalTriggered,
  };
}
