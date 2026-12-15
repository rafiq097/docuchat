import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { type AiProviders, EMBEDDING_DIMENSIONS, type EmbeddingTaskType } from './provider.js';
import { buildSummaryPrompts, summarySchema } from './summary.js';
import { estimateTokens } from '../chunking/tableAwareChunker.js';
import { noteModelUsed } from './ragTrace.js';
import { normalize } from './vectors.js';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const EMBED_BATCH_SIZE = 50;
// The free tier also limits embedding input tokens per minute. A request larger than that limit can never
// succeed however long we wait, so batches are capped well below it and later batches wait out the window.
const EMBED_BATCH_TOKEN_BUDGET = 15_000;
const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 1000;
const REQUEST_TIMEOUT_MS = 60_000;
// Longest 429 wait worth sleeping through. A user waiting on a chat answer gets a fast failure instead;
// document ingestion runs in the background, so it can wait out a per-minute quota window.
const INTERACTIVE_MAX_RETRY_WAIT_MS = 15_000;
const BACKGROUND_MAX_RETRY_WAIT_MS = 90_000;

const embedResponseSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()).length(EMBEDDING_DIMENSIONS) })),
});

const generateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
});

class GeminiRequestError extends Error {
  /** Server-suggested wait from the RetryInfo detail of a 429, e.g. "retryDelay": "42s". */
  readonly retryAfterMs: number | undefined;
  /** The quota violation names a per-day limit, e.g. GenerateRequestsPerDayPerProjectPerModel. */
  readonly dailyQuota: boolean;

  constructor(readonly status: number, body: string) {
    // Name the exact quota that was hit; the generic message alone does not say which limit it was.
    const quotaId = /"quotaId":\s*"([^"]+)"/.exec(body)?.[1];
    const quotaValue = /"quotaValue":\s*"([^"]+)"/.exec(body)?.[1];
    const quota = quotaId ? ` (quota ${quotaId}, limit ${quotaValue ?? 'unknown'})` : '';
    super(`Gemini request failed with ${status}${quota}: ${body.slice(0, 300)}`);
    const retryDelay = /"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1];
    this.retryAfterMs = retryDelay ? Number(retryDelay) * 1000 : undefined;
    this.dailyQuota = /PerDay/i.test(body);
  }
}

function isRetryable(err: unknown, maxRetryWaitMs: number): boolean {
  if (err instanceof GeminiRequestError) {
    // A daily quota or a wait longer than the caller can afford will not clear in time, so fail fast.
    if (err.status === 429)
      return !err.dailyQuota && (err.retryAfterMs ?? 0) <= maxRetryWaitMs;
    return err.status >= 500;
  }
  // Network failures and timeouts surface as TypeError / DOMException from fetch.
  return err instanceof TypeError || (err instanceof DOMException && err.name === 'TimeoutError');
}

async function postOnce(path: string, body: unknown): Promise<unknown> {
  if (!env.GEMINI_API_KEY)
    throw new Error('GEMINI_API_KEY is not configured');

  // Key in a header, not the query string, so it never appears in request logs.
  const response = await fetch(`${API_BASE}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok)
    throw new GeminiRequestError(response.status, await response.text());
  return response.json();
}

async function post(path: string, body: unknown, maxRetryWaitMs = INTERACTIVE_MAX_RETRY_WAIT_MS): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await postOnce(path, body);
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !isRetryable(err, maxRetryWaitMs))
        throw err;
      // Exponential backoff (1s, 2s, 4s, 8s) plus jitter so parallel workers do not retry in lockstep,
      // stretched to the server's suggested delay when it gives one.
      const backoffMs = BASE_BACKOFF_MS * 2 ** (attempt - 1) + Math.random() * 250;
      const suggestedMs = err instanceof GeminiRequestError ? (err.retryAfterMs ?? 0) : 0;
      await sleep(Math.max(backoffMs, suggestedMs));
    }
  }
}

/** Groups texts in order so each request stays within both the item limit and the token budget. */
export function planEmbeddingBatches(texts: string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let currentTokens = 0;
  for (const text of texts) {
    const tokens = estimateTokens(text);
    if (current.length && (current.length === EMBED_BATCH_SIZE || currentTokens + tokens > EMBED_BATCH_TOKEN_BUDGET)) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(text);
    currentTokens += tokens;
  }
  if (current.length)
    batches.push(current);
  return batches;
}

async function embedBatch(texts: string[], taskType: EmbeddingTaskType): Promise<number[][]> {
  const model = env.GEMINI_EMBED_MODEL;
  const vectors: number[][] = [];
  const maxRetryWaitMs = taskType === 'RETRIEVAL_DOCUMENT' ? BACKGROUND_MAX_RETRY_WAIT_MS : INTERACTIVE_MAX_RETRY_WAIT_MS;
  for (const batch of planEmbeddingBatches(texts)) {
    const raw = await post(`${model}:batchEmbedContents`, {
      requests: batch.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
      })),
    }, maxRetryWaitMs);
    const { embeddings } = embedResponseSchema.parse(raw);
    if (embeddings.length !== batch.length)
      throw new Error(`Gemini returned ${embeddings.length} embeddings for ${batch.length} inputs`);
    // Truncated (768-dim) Gemini embeddings are not unit length, so normalize before any averaging or cosine math.
    vectors.push(...embeddings.map((embedding) => normalize(embedding.values)));
  }
  return vectors;
}

async function generateJson<T>(systemPrompt: string, userPrompt: string, schema: z.ZodType<T>): Promise<T> {
  const raw = await post(`${env.GEMINI_CHAT_MODEL}:generateContent`, {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      thinkingConfig: { thinkingLevel: 'low' },
      responseMimeType: 'application/json',
      responseJsonSchema: z.toJSONSchema(schema),
    },
  });
  const candidate = generateResponseSchema.parse(raw).candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('');
  if (!text)
    throw new Error(`Gemini returned no content (finishReason: ${candidate?.finishReason ?? 'unknown'})`);
  const parsed = schema.parse(JSON.parse(text));
  noteModelUsed(`gemini:${env.GEMINI_CHAT_MODEL}`);
  return parsed;
}

async function summarizeDocument(sampleText: string) {
  const { systemPrompt, userPrompt } = buildSummaryPrompts(sampleText);
  const { summary, topics } = await generateJson(systemPrompt, userPrompt, summarySchema);
  return { summary, detectedTopics: topics };
}

export function createGeminiProviders(): AiProviders {
  return {
    llm: { generateJson, summarizeDocument },
    embeddings: { embedBatch },
  };
}
