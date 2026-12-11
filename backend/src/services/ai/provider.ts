import type { z } from 'zod';

export const EMBEDDING_DIMENSIONS = 768;

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbeddingProvider {
  /** Returns one unit-length vector per input text, in input order. */
  embedBatch(texts: string[], taskType: EmbeddingTaskType): Promise<number[][]>;
}

export interface DocumentSummary {
  summary: string;
  detectedTopics: string[];
}

export interface LLMProvider {
  generateJson<T>(systemPrompt: string, userPrompt: string, schema: z.ZodType<T>): Promise<T>;
  summarizeDocument(sampleText: string): Promise<DocumentSummary>;
}

export interface AiProviders {
  llm: LLMProvider;
  embeddings: EmbeddingProvider;
}
