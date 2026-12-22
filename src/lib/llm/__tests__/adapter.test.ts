import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LlmAdapter,
  LlmMessage,
  LlmResponse,
  ToolDefinition,
} from '@/lib/agent/types';
import { createFallbackLlmAdapter, LlmProviderError } from '../adapter';

function makeResponse(
  modelName: string,
  overrides: Partial<LlmResponse> = {}
): LlmResponse {
  return {
    text: 'OK',
    toolCalls: [],
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    modelName,
    ...overrides,
  };
}

describe('createFallbackLlmAdapter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sampleMessages: LlmMessage[] = [
    { role: 'user', content: 'Minta penawaran Kabel NYM 3x2.5 Supreme 5 roll' },
  ];
  const emptyTools: ToolDefinition[] = [];

  it('mengalihkan ke fallback saat primary gagal dengan 429, 503, 502, atau timeout', async () => {
    const transientErrors = [
      new LlmProviderError({
        message: 'rate limited',
        provider: 'openai',
        model: 'primary-model',
        statusCode: 429,
      }),
      new LlmProviderError({
        message: 'high demand',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        statusCode: 503,
      }),
      new LlmProviderError({
        message: 'gateway tool parse error',
        provider: 'openai',
        model: 'qwen-free',
        statusCode: 502,
      }),
      Object.assign(new Error('request timed out'), { name: 'AbortError' }),
    ];

    for (const err of transientErrors) {
      const primaryGenerate = vi.fn().mockRejectedValue(err);
      const fallbackGenerate = vi
        .fn()
        .mockResolvedValue(
          makeResponse('fallback-model', { text: 'Dari fallback' })
        );
      const onFallback = vi.fn();

      const primary: LlmAdapter = { generate: primaryGenerate };
      const fallback: LlmAdapter = { generate: fallbackGenerate };

      const adapter = createFallbackLlmAdapter({
        primary,
        fallback,
        onFallback,
      });

      const res = await adapter.generate({
        systemPrompt: 'system',
        messages: sampleMessages,
        tools: emptyTools,
      });

      expect(primaryGenerate).toHaveBeenCalledTimes(1);
      expect(fallbackGenerate).toHaveBeenCalledTimes(1);
      expect(onFallback).toHaveBeenCalledTimes(1);
      expect(res.modelName).toBe('fallback-model');
      expect(res.text).toBe('Dari fallback');
    }
  });

  it('tidak mengalihkan ke fallback pada error auth/izin 401 atau 403', async () => {
    for (const statusCode of [401, 403] as const) {
      const authErr = new LlmProviderError({
        message: 'permission denied',
        provider: 'openai',
        model: 'paid-only',
        statusCode,
      });
      const primaryGenerate = vi.fn().mockRejectedValue(authErr);
      const fallbackGenerate = vi
        .fn()
        .mockResolvedValue(makeResponse('fallback'));

      const adapter = createFallbackLlmAdapter({
        primary: { generate: primaryGenerate },
        fallback: { generate: fallbackGenerate },
      });

      await expect(
        adapter.generate({
          systemPrompt: 'system',
          messages: sampleMessages,
          tools: emptyTools,
        })
      ).rejects.toMatchObject({ statusCode });
      expect(fallbackGenerate).not.toHaveBeenCalled();
    }
  });

  it('mempertahankan thoughtSignature dan rawParts antar-iterasi pada respons', async () => {
    const rawParts = [
      {
        thoughtSignature: 'sig_abc123',
        functionCall: {
          name: 'match_catalog',
          args: { items: [{ query: 'MCB 16A', qty: 20 }] },
        },
      },
    ];
    const primaryGenerate = vi.fn().mockResolvedValue(
      makeResponse('gemini-3.5-flash-lite', {
        text: null,
        rawParts,
        toolCalls: [
          {
            id: 'call_1',
            name: 'match_catalog',
            args: { items: [{ query: 'MCB 16A', qty: 20 }] },
            thoughtSignature: 'sig_abc123',
          },
        ],
      })
    );
    const fallbackGenerate = vi
      .fn()
      .mockResolvedValue(makeResponse('fallback'));

    const adapter = createFallbackLlmAdapter({
      primary: { generate: primaryGenerate },
      fallback: { generate: fallbackGenerate },
    });

    const turn1 = await adapter.generate({
      systemPrompt: 'system',
      messages: sampleMessages,
      tools: emptyTools,
    });

    expect(turn1.toolCalls[0]?.thoughtSignature).toBe('sig_abc123');
    expect(turn1.rawParts).toEqual(rawParts);
  });
});
