import { env } from '../../config/env.js';
import { AiBusyError } from '../../errors.js';
import { createGeminiProviders } from './gemini.js';
import { createGroqLlm } from './groq.js';
import type { AiProviders, LLMProvider } from './provider.js';

/** Tries each provider in order and reports a clean 503 only when all of them failed. */
export function createFallbackLlm(providers: LLMProvider[]): LLMProvider {
  async function firstSuccess<T>(call: (provider: LLMProvider) => Promise<T>): Promise<T> {
    for (const provider of providers) {
      try {
        return await call(provider);
      } catch (err) {
        console.warn('LLM provider failed, falling back:', err instanceof Error ? err.message : err);
      }
    }
    throw new AiBusyError();
  }

  return {
    generateJson: (systemPrompt, userPrompt, schema) => firstSuccess((provider) => provider.generateJson(systemPrompt, userPrompt, schema)),
    summarizeDocument: (sampleText) => firstSuccess((provider) => provider.summarizeDocument(sampleText)),
  };
}

/** Embeddings always come from Gemini; answers come from Groq first (when configured) with Gemini as the last resort. */
export function createAiProviders(): AiProviders {
  const gemini = createGeminiProviders();
  const groqModels = env.GROQ_CHAT_MODELS.split(',').map((model) => model.trim()).filter(Boolean);
  const chain = env.GROQ_API_KEY && groqModels.length ? [createGroqLlm({ apiKey: env.GROQ_API_KEY, models: groqModels }), gemini.llm] : [gemini.llm];
  return { embeddings: gemini.embeddings, llm: createFallbackLlm(chain) };
}
