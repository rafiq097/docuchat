import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { AiBusyError } from '../../errors.js';
import type { LLMProvider } from './provider.js';
import { noteModelUsed } from './ragTrace.js';
import { buildSummaryPrompts, summarySchema } from './summary.js';

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const REQUEST_TIMEOUT_MS = 30_000;
// Output caps keep a single call well inside the free tier's 8,000 tokens-per-minute budget.
const ANSWER_MAX_TOKENS = 1200;
const SUMMARY_MAX_TOKENS = 400;
// Cooldowns used when Groq sends no retry-after header.
const TPM_COOLDOWN_MS = 60_000;
const DAILY_COOLDOWN_MS = 60 * 60_000;
const SERVER_ERROR_COOLDOWN_MS = 5_000;
// The whole chain is retried once only when every model will be free again within this window.
const MAX_SHORT_RETRY_MS = 5_000;

const completionSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({ content: z.string().nullable().optional() }),
      finish_reason: z.string().nullable().optional(),
    }),
  ),
});

type JsonSchema = Record<string, unknown>;

class GroqRequestError extends Error {
  constructor(
    readonly status: number,
    readonly cooldownMs: number,
    body: string,
  ) {
    super(`Groq request failed with ${status}: ${body.slice(0, 300)}`);
  }
}

/** Reads how long a rate-limited or failing model should be skipped. */
function cooldownFor(response: Response, body: string): number {
  const retryAfterSeconds = Number(response.headers.get('retry-after'));
  const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : undefined;
  if (response.status >= 500)
    return retryAfterMs ?? SERVER_ERROR_COOLDOWN_MS;
  // Groq's request counters are per day, so zero remaining requests means the daily quota is gone.
  const dailyQuota = response.headers.get('x-ratelimit-remaining-requests') === '0' || /\b(TPD|RPD)\b|per day/i.test(body);
  if (dailyQuota)
    return Math.max(retryAfterMs ?? 0, DAILY_COOLDOWN_MS);
  return retryAfterMs ?? TPM_COOLDOWN_MS;
}

/**
 * Groq strict mode needs every object closed and every property required. Zod's safe-integer bounds are
 * dropped because they carry no meaning and strict validators may reject them.
 */
export function toStrictJsonSchema(schema: z.ZodType): JsonSchema {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node))
      return node.map(visit);
    if (node === null || typeof node !== 'object')
      return node;
    const result: JsonSchema = {};
    for (const [key, value] of Object.entries(node)) {
      const isSafeIntegerBound = (key === 'minimum' || key === 'maximum') && Math.abs(Number(value)) === Number.MAX_SAFE_INTEGER;
      if (!isSafeIntegerBound)
        result[key] = visit(value);
    }
    if (result.type === 'object' || 'properties' in result) {
      const properties = (result.properties ?? {}) as JsonSchema;
      result.properties = properties;
      result.required = Object.keys(properties);
      result.additionalProperties = false;
    }
    return result;
  };
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as JsonSchema;
  return visit(rest) as JsonSchema;
}

/** gpt-oss reasons at low effort; Qwen runs in plain instruct mode. Both keep answers fast and token-cheap. */
function reasoningOptions(model: string): Record<string, string> {
  if (model.startsWith('openai/gpt-oss'))
    return { reasoning_effort: 'low' };
  if (model.startsWith('qwen/'))
    return { reasoning_effort: 'none' };
  return {};
}

interface GroqOptions {
  apiKey: string;
  models: string[];
  /** Injectable for tests. */
  wait?: (ms: number) => Promise<unknown>;
}

/** An LLM provider that walks an ordered list of Groq models, skipping any that are rate limited. */
export function createGroqLlm({ apiKey, models, wait = sleep }: GroqOptions): LLMProvider {
  const cooldownUntil = new Map<string, number>();

  async function callModel<T>(model: string, systemPrompt: string, userPrompt: string, schema: z.ZodType<T>, maxTokens: number): Promise<T> {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: toStrictJsonSchema(schema) } },
        max_completion_tokens: maxTokens,
        ...reasoningOptions(model),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 429 || response.status >= 500) {
      const body = await response.text();
      throw new GroqRequestError(response.status, cooldownFor(response, body), body);
    }
    if (!response.ok)
      throw new Error(`Groq ${model} failed with ${response.status}: ${(await response.text()).slice(0, 300)}`);

    const choice = completionSchema.parse(await response.json()).choices[0];
    if (!choice?.message.content)
      throw new Error(`Groq ${model} returned no content (finish_reason: ${choice?.finish_reason ?? 'unknown'})`);
    return schema.parse(JSON.parse(choice.message.content));
  }

  /**
   * Tries each model once with no per-model backoff. Rate-limited models go on cooldown so later requests skip
   * them. Any other failure (bad JSON, schema mismatch) also moves on, since another model may do better.
   */
  async function complete<T>(systemPrompt: string, userPrompt: string, schema: z.ZodType<T>, maxTokens: number): Promise<T> {
    for (let pass = 1; pass <= 2; pass++) {
      let onlyShortCooldowns = true;
      for (const model of models) {
        if ((cooldownUntil.get(model) ?? 0) > Date.now()) {
          onlyShortCooldowns = false;
          continue;
        }
        try {
          const result = await callModel(model, systemPrompt, userPrompt, schema, maxTokens);
          noteModelUsed(`groq:${model}`);
          return result;
        } catch (err) {
          console.warn(`Groq model ${model} failed, trying the next one:`, err instanceof Error ? err.message : err);
          if (err instanceof GroqRequestError) {
            cooldownUntil.set(model, Date.now() + err.cooldownMs);
            onlyShortCooldowns &&= err.cooldownMs <= MAX_SHORT_RETRY_MS;
          } else {
            onlyShortCooldowns = false;
          }
        }
      }
      if (pass === 2 || !onlyShortCooldowns)
        break;
      const nextFreeAt = Math.min(...models.map((model) => cooldownUntil.get(model) ?? 0));
      await wait(Math.max(0, Math.min(nextFreeAt - Date.now(), MAX_SHORT_RETRY_MS)));
    }
    throw new AiBusyError();
  }

  return {
    generateJson: (systemPrompt, userPrompt, schema) => complete(systemPrompt, userPrompt, schema, ANSWER_MAX_TOKENS),
    async summarizeDocument(sampleText) {
      const { systemPrompt, userPrompt } = buildSummaryPrompts(sampleText);
      const { summary, topics } = await complete(systemPrompt, userPrompt, summarySchema, SUMMARY_MAX_TOKENS);
      return { summary, detectedTopics: topics };
    },
  };
}
