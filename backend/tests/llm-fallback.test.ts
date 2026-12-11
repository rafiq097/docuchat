import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

// Fake keys only: fetch is mocked in every test, so nothing here reaches Groq or Gemini.
vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://unused',
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_CHAT_MODEL: 'gemini-3.8-flash',
    GEMINI_EMBED_MODEL: 'gemini-embedding-001',
    GROQ_CHAT_MODELS: 'model-a,model-b',
  },
}));

const { createGroqLlm, toStrictJsonSchema } = await import('../src/services/ai/groq.js');
const { createGeminiProviders } = await import('../src/services/ai/gemini.js');
const { createFallbackLlm } = await import('../src/services/ai/index.js');
const { fitEvidenceBudget } = await import('../src/services/ai/rag.js');
const { AiBusyError } = await import('../src/errors.js');

const answerSchema = z.object({ answer: z.string(), cited_chunk_ids: z.array(z.number().int()), abstained: z.boolean() });
const answer = { answer: 'Notice is 30 days [1].', cited_chunk_ids: [1], abstained: false };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const groqOk = () => json({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] });
const groqRateLimited = (retryAfterSeconds: string) =>
  json({ error: { message: 'Rate limit reached on tokens per minute (TPM)' } }, 429, { 'retry-after': retryAfterSeconds });
const geminiOk = () => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] });

const fetchMock = vi.fn<typeof fetch>();
const requestedModel = (call: number) => JSON.parse(String(fetchMock.mock.calls[call]?.[1]?.body)) as { model: string; reasoning_effort?: string };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Groq model failover', () => {
  it('moves to the next model on a 429 without waiting', async () => {
    const wait = vi.fn(async () => {});
    fetchMock.mockResolvedValueOnce(groqRateLimited('30')).mockResolvedValueOnce(groqOk());
    const groq = createGroqLlm({ apiKey: 'test', models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'], wait });

    await expect(groq.generateJson('system', 'user', answerSchema)).resolves.toEqual(answer);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedModel(0)).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'low' });
    expect(requestedModel(1)).toMatchObject({ model: 'qwen/qwen3.8-27b', reasoning_effort: 'none' });
    expect(wait).not.toHaveBeenCalled();
  });

  it('skips a model that is still cooling down on the next request', async () => {
    fetchMock.mockResolvedValueOnce(groqRateLimited('30')).mockResolvedValueOnce(groqOk()).mockResolvedValueOnce(groqOk());
    const groq = createGroqLlm({ apiKey: 'test', models: ['model-a', 'model-b'] });

    await groq.generateJson('system', 'user', answerSchema);
    await groq.generateJson('system', 'user', answerSchema);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requestedModel(2).model).toBe('model-b');
  });

  it('retries the chain once after a short wait when every model hit a brief TPM limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const wait = vi.fn(async () => {});
    fetchMock.mockResolvedValueOnce(groqRateLimited('1')).mockResolvedValueOnce(groqRateLimited('1'));
    const groq = createGroqLlm({ apiKey: 'test', models: ['model-a', 'model-b'], wait });
    // The cooldown is real time, so let the mocked wait expire it.
    wait.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 1_500);
      fetchMock.mockResolvedValueOnce(groqOk());
    });

    await expect(groq.generateJson('system', 'user', answerSchema)).resolves.toEqual(answer);
    expect(wait).toHaveBeenCalledOnce();
    expect(wait.mock.calls[0]?.[0]).toBeLessThanOrEqual(5_000);
  });

  it('gives up with a 503 when every model is out of quota', async () => {
    fetchMock.mockResolvedValue(groqRateLimited('600'));
    const groq = createGroqLlm({ apiKey: 'test', models: ['model-a', 'model-b'] });

    await expect(groq.generateJson('system', 'user', answerSchema)).rejects.toBeInstanceOf(AiBusyError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('provider fallback chain', () => {
  it('falls back to Gemini when every Groq model is rate limited', async () => {
    fetchMock.mockImplementation(async (url) => (String(url).includes('groq.com') ? groqRateLimited('60') : geminiOk()));
    const llm = createFallbackLlm([createGroqLlm({ apiKey: 'test', models: ['model-a', 'model-b'] }), createGeminiProviders().llm]);

    await expect(llm.generateJson('system', 'user', answerSchema)).resolves.toEqual(answer);
    const hosts = fetchMock.mock.calls.map(([url]) => new URL(String(url)).host);
    expect(hosts).toEqual(['api.groq.com', 'api.groq.com', 'generativelanguage.googleapis.com']);
  });
});

describe('Gemini retry policy', () => {
  it('fails fast on a daily quota 429 instead of backing off', async () => {
    fetchMock.mockResolvedValue(
      json(
        { error: { code: 429, details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }, { retryDelay: '5s' }] } },
        429,
      ),
    );

    await expect(createGeminiProviders().llm.generateJson('system', 'user', answerSchema)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('strict JSON schema for Groq', () => {
  it('closes every object, requires every property and drops $schema', () => {
    const schema = toStrictJsonSchema(z.object({ title: z.string(), meta: z.object({ pages: z.number().int() }) }));
    const meta = (schema.properties as Record<string, Record<string, unknown>>).meta;

    expect(schema).not.toHaveProperty('$schema');
    expect(schema).toMatchObject({ additionalProperties: false, required: ['title', 'meta'] });
    expect(meta).toMatchObject({ additionalProperties: false, required: ['pages'] });
    expect((meta?.properties as Record<string, unknown>).pages).toEqual({ type: 'integer' });
  });
});

describe('evidence token budget', () => {
  const chunk = (id: number, characters: number) => ({
    chunkId: String(id), documentId: 'doc', filename: 'f.pdf', version: 1, pageNumber: 1,
    content: 'x'.repeat(characters), similarity: 0.8, ftsMatch: false,
  });

  it('keeps at most 6 chunks and skips one that would overflow the budget', () => {
    // 4,000 characters is about 1,000 tokens; the 8,000-character table chunk would push past 3,500.
    const chunks = [chunk(1, 4000), chunk(2, 4000), chunk(3, 8000), chunk(4, 400), chunk(5, 400), chunk(6, 400), chunk(7, 400), chunk(8, 400)];
    expect(fitEvidenceBudget(chunks).map((kept) => kept.chunkId)).toEqual(['1', '2', '4', '5', '6', '7']);
  });
});
