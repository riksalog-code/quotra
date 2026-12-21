import { createFallbackLlmAdapter, LlmProviderError } from '@/lib/llm/adapter';
import type { LlmAdapter, LlmResponse } from '@/lib/agent/types';

const okBackup: LlmAdapter = {
  async generate(): Promise<LlmResponse> {
    return {
      text: 'Berhasil ditangani oleh Gemini 3.5 Flash Lite',
      toolCalls: [],
      usage: { promptTokens: 10, completionTokens: 8, totalTokens: 18 },
      modelName: 'gemini-3.5-flash-lite',
    };
  },
};

const req = {
  systemPrompt: 'test',
  messages: [{ role: 'user' as const, content: 'halo' }],
  tools: [],
};

async function main() {
  // 1. Simulasi HTTP 429 pada primary -> harus fallback
  const primary429: LlmAdapter = {
    async generate() {
      throw new LlmProviderError({
        message: 'Rate limit exceeded',
        provider: 'openai',
        model: 'xkiro-primary',
        statusCode: 429,
      });
    },
  };
  let reason429 = '';
  const res1 = await createFallbackLlmAdapter({
    primary: primary429,
    fallback: okBackup,
    onFallback: (ev) => {
      reason429 = ev.reason;
    },
  }).generate(req);
  console.log('TEST 429     : PASS ->', res1.modelName, '| trigger:', reason429);

  // 2. Simulasi Timeout pada primary -> harus fallback
  const primaryTimeout: LlmAdapter = {
    async generate() {
      throw new LlmProviderError({
        message: 'Request timed out',
        provider: 'openai',
        model: 'xkiro-primary',
        isTimeout: true,
      });
    },
  };
  let reasonTimeout = '';
  const res2 = await createFallbackLlmAdapter({
    primary: primaryTimeout,
    fallback: okBackup,
    onFallback: (ev) => {
      reasonTimeout = ev.reason;
    },
  }).generate(req);
  console.log('TEST TIMEOUT : PASS ->', res2.modelName, '| trigger:', reasonTimeout);

  // 3. Simulasi HTTP 503 pada primary -> harus fallback
  const primary503: LlmAdapter = {
    async generate() {
      throw new LlmProviderError({
        message: 'Service unavailable',
        provider: 'openai',
        model: 'xkiro-primary',
        statusCode: 503,
      });
    },
  };
  let reason503 = '';
  const res3 = await createFallbackLlmAdapter({
    primary: primary503,
    fallback: okBackup,
    onFallback: (ev) => {
      reason503 = ev.reason;
    },
  }).generate(req);
  console.log('TEST 503     : PASS ->', res3.modelName, '| trigger:', reason503);

  // 4. Simulasi HTTP 401 -> tidak boleh fallback agar API key salah cepat terdeteksi
  const primary401: LlmAdapter = {
    async generate() {
      throw new LlmProviderError({
        message: 'Invalid API key',
        provider: 'openai',
        model: 'xkiro-primary',
        statusCode: 401,
      });
    },
  };
  try {
    await createFallbackLlmAdapter({
      primary: primary401,
      fallback: okBackup,
    }).generate(req);
    throw new Error('Seharusnya melempar error 401 tanpa fallback');
  } catch (err) {
    if (err instanceof LlmProviderError && err.statusCode === 401) {
      console.log('TEST 401     : PASS -> error 401 diteruskan tanpa disembunyikan');
    } else {
      throw err;
    }
  }
}

main().catch((err) => {
  console.error('TEST GAGAL:', err);
  process.exit(1);
});
