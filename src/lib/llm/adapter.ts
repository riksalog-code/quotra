import { randomUUID } from 'node:crypto';
import type {
  LlmAdapter,
  LlmMessage,
  LlmResponse,
  LlmToolCall,
  ToolDefinition,
} from '@/lib/agent/types';

export type LlmProvider = 'gemini' | 'openai';

export interface LlmAdapterConfig {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  temperature?: number;
  timeoutMs?: number;
}

export interface FallbackEvent {
  reason: string;
  error: unknown;
}

export interface FallbackAdapterOptions {
  primary: LlmAdapter;
  fallback: LlmAdapter;
  /** Jika true, semua error (termasuk 401/404) akan memicu fallback. Default: false. */
  fallbackOnAnyError?: boolean;
  onFallback?: (event: FallbackEvent) => void;
}

export class LlmProviderError extends Error {
  readonly provider: LlmProvider;
  readonly model: string;
  readonly statusCode: number | null;
  readonly isTimeout: boolean;
  readonly isNetworkError: boolean;

  constructor(params: {
    message: string;
    provider: LlmProvider;
    model: string;
    statusCode?: number | null;
    isTimeout?: boolean;
    isNetworkError?: boolean;
    cause?: unknown;
  }) {
    super(params.message, { cause: params.cause });
    this.name = 'LlmProviderError';
    this.provider = params.provider;
    this.model = params.model;
    this.statusCode = params.statusCode ?? null;
    this.isTimeout = params.isTimeout ?? false;
    this.isNetworkError = params.isNetworkError ?? false;
  }
}

// ============================================================================
// HELPER UMUM & DETEKSI ERROR FALLBACK
// ============================================================================
function safeJsonParseObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { raw };
  }
}

function parseTimeoutMs(raw: string | undefined, fallbackMs: number): number {
  if (!raw) return fallbackMs;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1000) return fallbackMs;
  return parsed;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    err.message.toLowerCase().includes('timed out') ||
    err.message.toLowerCase().includes('aborted')
  );
}

export function getFallbackEligibility(
  err: unknown,
  fallbackOnAnyError = false
): { eligible: boolean; reason: string } {
  if (err instanceof LlmProviderError) {
    if (err.isTimeout) {
      return { eligible: true, reason: `timeout (${err.provider}/${err.model})` };
    }
    if (err.statusCode === 429) {
      return { eligible: true, reason: `http_429_rate_limit (${err.provider}/${err.model})` };
    }
    if (err.statusCode === 408) {
      return { eligible: true, reason: `http_408_timeout (${err.provider}/${err.model})` };
    }
    if (err.statusCode !== null && err.statusCode >= 500) {
      return {
        eligible: true,
        reason: `http_${err.statusCode}_upstream (${err.provider}/${err.model})`,
      };
    }
    if (err.isNetworkError) {
      return { eligible: true, reason: `network_error (${err.provider}/${err.model})` };
    }
    if (fallbackOnAnyError) {
      return {
        eligible: true,
        reason: `http_${err.statusCode ?? 'unknown'} (${err.provider}/${err.model})`,
      };
    }
    return { eligible: false, reason: 'non_retryable_provider_error' };
  }

  if (isAbortOrTimeoutError(err)) {
    return { eligible: true, reason: 'timeout' };
  }

  if (fallbackOnAnyError) {
    return { eligible: true, reason: 'unexpected_error' };
  }

  return { eligible: false, reason: 'non_retryable_error' };
}

function sanitizeSchemaForGemini(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return { type: 'OBJECT', properties: {} };
  }

  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (Array.isArray(src.type)) {
    const nonNullTypes = src.type.filter((t) => t !== 'null');
    if (src.type.includes('null')) {
      out.nullable = true;
    }
    const primary = typeof nonNullTypes[0] === 'string' ? nonNullTypes[0] : 'string';
    out.type = primary.toUpperCase();
  } else if (typeof src.type === 'string') {
    out.type = src.type.toUpperCase();
  }

  if (typeof src.description === 'string') out.description = src.description;
  if (Array.isArray(src.enum)) out.enum = src.enum;
  if (Array.isArray(src.required)) out.required = src.required;
  if (typeof src.minimum === 'number') out.minimum = src.minimum;
  if (typeof src.maximum === 'number') out.maximum = src.maximum;

  if (src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
    const props: Record<string, unknown> = {};
    const requiredSet = new Set(Array.isArray(src.required) ? src.required : []);
    for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) {
      const sanitized = sanitizeSchemaForGemini(v);
      const isEmptyObject =
        sanitized.type === 'OBJECT' &&
        (!sanitized.properties ||
          Object.keys(sanitized.properties as Record<string, unknown>).length === 0);
      if (isEmptyObject && !requiredSet.has(k)) continue;
      props[k] = sanitized;
    }
    out.properties = props;
  }

  if (src.items) {
    out.items = sanitizeSchemaForGemini(src.items);
  }

  return out;
}

async function fetchWithProviderErrors(params: {
  provider: LlmProvider;
  model: string;
  url: string;
  init: RequestInit;
  timeoutMs: number;
}): Promise<Response> {
  let res: Response;

  try {
    res = await fetch(params.url, {
      ...params.init,
      signal: AbortSignal.timeout(params.timeoutMs),
    });
  } catch (err) {
    const isTimeout = isAbortOrTimeoutError(err);
    const detail = err instanceof Error ? err.message : String(err);
    throw new LlmProviderError({
      message: isTimeout
        ? `${params.provider} timeout setelah ${params.timeoutMs}ms (${params.model}): ${detail}`
        : `${params.provider} network error (${params.model}): ${detail}`,
      provider: params.provider,
      model: params.model,
      statusCode: null,
      isTimeout,
      isNetworkError: !isTimeout,
      cause: err,
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new LlmProviderError({
      message: `${params.provider} API error (${res.status}): ${errText.slice(0, 500)}`,
      provider: params.provider,
      model: params.model,
      statusCode: res.status,
      isTimeout: res.status === 408,
      isNetworkError: false,
    });
  }

  return res;
}

// ============================================================================
// 1. GEMINI ADAPTER
// ============================================================================
interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  thought_signature?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

function toGeminiContents(messages: LlmMessage[]): GeminiContent[] {
  const contents: GeminiContent[] = [];

  for (const msg of messages) {
    if (msg.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: msg.content }],
      });
      continue;
    }

    if (msg.role === 'assistant') {
      if (Array.isArray(msg.rawParts) && msg.rawParts.length > 0) {
        contents.push({ role: 'model', parts: msg.rawParts as GeminiPart[] });
        continue;
      }

      const parts: GeminiPart[] = [];
      if (msg.content.trim()) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const call of msg.toolCalls) {
          const fcPart: GeminiPart = {
            functionCall: {
              name: call.name,
              args: call.args,
            },
          };
          if (call.thoughtSignature) {
            fcPart.thoughtSignature = call.thoughtSignature;
          }
          parts.push(fcPart);
        }
      }
      if (parts.length > 0) {
        contents.push({ role: 'model', parts });
      }
      continue;
    }

    if (msg.role === 'tool') {
      const responsePart: GeminiPart = {
        functionResponse: {
          name: msg.toolName || 'unknown_tool',
          response: safeJsonParseObject(msg.content),
        },
      };

      const prev = contents[contents.length - 1];
      if (
        prev &&
        prev.role === 'user' &&
        prev.parts.every((p) => Boolean(p.functionResponse))
      ) {
        prev.parts.push(responsePart);
      } else {
        contents.push({ role: 'user', parts: [responsePart] });
      }
    }
  }

  return contents;
}

function createGeminiAdapter(config: LlmAdapterConfig): LlmAdapter {
  const baseUrl = (
    config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
  ).replace(/\/+$/, '');
  const temperature = config.temperature ?? 0.2;
  const timeoutMs = config.timeoutMs ?? 25000;

  return {
    async generate({ systemPrompt, messages, tools }): Promise<LlmResponse> {
      const endpoint = `${baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;

      const body: Record<string, unknown> = {
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: toGeminiContents(messages),
        generationConfig: {
          temperature,
        },
      };

      if (tools.length > 0) {
        body.tools = [
          {
            functionDeclarations: tools.map((t: ToolDefinition) => ({
              name: t.name,
              description: t.description,
              parameters: sanitizeSchemaForGemini(t.parameters),
            })),
          },
        ];
        body.toolConfig = {
          functionCallingConfig: { mode: 'AUTO' },
        };
      }

      const res = await fetchWithProviderErrors({
        provider: 'gemini',
        model: config.model,
        url: endpoint,
        timeoutMs,
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      });

      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };

      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const textChunks: string[] = [];
      const toolCalls: LlmToolCall[] = [];

      for (const part of parts) {
        if (typeof part.text === 'string' && part.text.length > 0 && !part.thought) {
          textChunks.push(part.text);
        }
        if (part.functionCall?.name) {
          const sig = part.thoughtSignature ?? part.thought_signature;
          toolCalls.push({
            id: `call_${randomUUID().slice(0, 12)}`,
            name: part.functionCall.name,
            args:
              part.functionCall.args &&
              typeof part.functionCall.args === 'object' &&
              !Array.isArray(part.functionCall.args)
                ? part.functionCall.args
                : {},
            ...(sig ? { thoughtSignature: sig } : {}),
          });
        }
      }

      const promptTokens = json.usageMetadata?.promptTokenCount ?? 0;
      const completionTokens = json.usageMetadata?.candidatesTokenCount ?? 0;
      const totalTokens =
        json.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens;

      return {
        text: textChunks.length > 0 ? textChunks.join('\n').trim() : null,
        toolCalls,
        rawParts: parts.length > 0 ? parts : undefined,
        usage: { promptTokens, completionTokens, totalTokens },
        modelName: config.model,
      };
    },
  };
}

// ============================================================================
// 2. OPENAI-COMPATIBLE ADAPTER (xKiro / OpenAI / OpenRouter)
// ============================================================================
function toOpenAiMessages(
  systemPrompt: string,
  messages: LlmMessage[]
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [
    { role: 'system', content: systemPrompt },
  ];

  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: msg.content });
      continue;
    }

    if (msg.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: JSON.stringify(call.args),
          },
        }));
      }
      out.push(entry);
      continue;
    }

    if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId || 'unknown_call',
        content: msg.content,
      });
    }
  }

  return out;
}

function createOpenAiAdapter(config: LlmAdapterConfig): LlmAdapter {
  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(
    /\/+$/,
    ''
  );
  const temperature = config.temperature ?? 0.2;
  const timeoutMs = config.timeoutMs ?? 25000;

  return {
    async generate({ systemPrompt, messages, tools }): Promise<LlmResponse> {
      const body: Record<string, unknown> = {
        model: config.model,
        temperature,
        messages: toOpenAiMessages(systemPrompt, messages),
      };

      if (tools.length > 0) {
        body.tools = tools.map((t: ToolDefinition) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
        body.tool_choice = 'auto';
      }

      const res = await fetchWithProviderErrors({
        provider: 'openai',
        model: config.model,
        url: `${baseUrl}/chat/completions`,
        timeoutMs,
        init: {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(body),
        },
      });

      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const message = json.choices?.[0]?.message;
      const toolCalls: LlmToolCall[] = (message?.tool_calls ?? [])
        .filter((tc) => Boolean(tc.function?.name))
        .map((tc) => ({
          id: tc.id || `call_${randomUUID().slice(0, 12)}`,
          name: tc.function!.name!,
          args: safeJsonParseObject(tc.function?.arguments || '{}'),
        }));

      const promptTokens = json.usage?.prompt_tokens ?? 0;
      const completionTokens = json.usage?.completion_tokens ?? 0;
      const totalTokens =
        json.usage?.total_tokens ?? promptTokens + completionTokens;

      const text = message?.content?.trim() || null;

      if (
        toolCalls.length === 0 &&
        text &&
        /could not execute tool\(s\)/i.test(text)
      ) {
        throw new LlmProviderError({
          message: `Upstream gateway gagal mem-parsing tool call (${json.model || config.model}): ${text.slice(0, 300)}`,
          provider: 'openai',
          model: json.model || config.model,
          statusCode: 502,
        });
      }

      return {
        text,
        toolCalls,
        usage: { promptTokens, completionTokens, totalTokens },
        modelName: json.model || config.model,
      };
    },
  };
}

// ============================================================================
// 3. FALLBACK WRAPPER & FACTORY
// ============================================================================
export function createFallbackLlmAdapter(
  options: FallbackAdapterOptions
): LlmAdapter {
  const { primary, fallback, fallbackOnAnyError = false, onFallback } = options;

  return {
    async generate(params): Promise<LlmResponse> {
      try {
        return await primary.generate(params);
      } catch (primaryErr) {
        const check = getFallbackEligibility(primaryErr, fallbackOnAnyError);
        if (!check.eligible) {
          throw primaryErr;
        }

        if (onFallback) {
          onFallback({ reason: check.reason, error: primaryErr });
        } else {
          const msg =
            primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          console.warn(
            `[Quotra LLM] Primary gagal (${check.reason}), mengalihkan ke fallback: ${msg.slice(0, 200)}`
          );
        }

        try {
          return await fallback.generate(params);
        } catch (fallbackErr) {
          const primaryMsg =
            primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
          const fallbackMsg =
            fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          throw new Error(
            `Primary gagal [${check.reason}]: ${primaryMsg} | Fallback gagal: ${fallbackMsg}`,
            { cause: fallbackErr }
          );
        }
      }
    },
  };
}

export function createLlmAdapter(config: LlmAdapterConfig): LlmAdapter {
  if (config.provider === 'openai') {
    return createOpenAiAdapter(config);
  }
  return createGeminiAdapter(config);
}

function normalizeProvider(raw: string | undefined, defaultVal: LlmProvider): LlmProvider {
  const val = (raw || defaultVal).trim().toLowerCase();
  return val === 'openai' ? 'openai' : 'gemini';
}

export function createLlmAdapterFromEnv(): LlmAdapter {
  const primaryProvider = normalizeProvider(process.env.LLM_PROVIDER, 'gemini');
  const primaryApiKey = process.env.LLM_API_KEY?.trim();
  const primaryModel =
    process.env.LLM_DEFAULT_MODEL?.trim() ||
    (primaryProvider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4o-mini');

  if (!primaryApiKey) {
    throw new Error('LLM_API_KEY wajib diisi di environment.');
  }

  const primary = createLlmAdapter({
    provider: primaryProvider,
    apiKey: primaryApiKey,
    model: primaryModel,
    baseUrl: process.env.LLM_BASE_URL?.trim() || undefined,
    timeoutMs: parseTimeoutMs(process.env.LLM_TIMEOUT_MS, 25000),
  });

  // Aktifkan fallback otomatis bila LLM_FALLBACK_API_KEY diisi
  const fallbackApiKey = process.env.LLM_FALLBACK_API_KEY?.trim();
  if (!fallbackApiKey) {
    return primary;
  }

  const fallbackProvider = normalizeProvider(
    process.env.LLM_FALLBACK_PROVIDER,
    'gemini'
  );
  const fallbackModel =
    process.env.LLM_FALLBACK_MODEL?.trim() ||
    (fallbackProvider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4o-mini');

  const fallback = createLlmAdapter({
    provider: fallbackProvider,
    apiKey: fallbackApiKey,
    model: fallbackModel,
    baseUrl: process.env.LLM_FALLBACK_BASE_URL?.trim() || undefined,
    timeoutMs: parseTimeoutMs(process.env.LLM_FALLBACK_TIMEOUT_MS, 25000),
  });

  return createFallbackLlmAdapter({
    primary,
    fallback,
    fallbackOnAnyError: process.env.LLM_FALLBACK_ON_ANY_ERROR === 'true',
  });
}
