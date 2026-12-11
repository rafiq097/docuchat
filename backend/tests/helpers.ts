import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { EMBEDDING_DIMENSIONS, type AiProviders } from '../src/services/ai/provider.js';
import { normalize } from '../src/services/ai/vectors.js';

export const EMBEDDING_FAILURE_MARKER = 'SIMULATE_EMBEDDING_OUTAGE';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'do', 'does', 'for', 'how', 'in', 'is', 'it', 'of', 'on',
  'or', 'our', 'the', 'this', 'that', 'to', 'what', 'which', 'with', 'your',
]);

/** Deterministic bag-of-words embedding: texts sharing content words score high, unrelated texts near zero. */
function fakeEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  // A small constant component keeps every vector non-zero so cosine distance is always defined.
  vector[EMBEDDING_DIMENSIONS - 1] = 0.01;
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (STOPWORDS.has(word))
      continue;
    let hash = 2166136261;
    for (const char of word)
      hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    const slot = (hash >>> 0) % (EMBEDDING_DIMENSIONS - 1);
    vector[slot] = (vector[slot] ?? 0) + 1;
  }
  return normalize(vector);
}

type LlmResponder = (userPrompt: string) => unknown;

const citeFirstExcerpt: LlmResponder = () => ({
  answer: 'The documents state this clearly [1].',
  cited_chunk_ids: [1],
  abstained: false,
});

export function createMockAi() {
  const llmCalls: Array<{ systemPrompt: string; userPrompt: string }> = [];
  let responder = citeFirstExcerpt;

  const ai: AiProviders = {
    embeddings: {
      embedBatch: async (texts) => {
        if (texts.some((text) => text.includes(EMBEDDING_FAILURE_MARKER)))
          throw new Error('Simulated embedding outage');
        return texts.map(fakeEmbedding);
      },
    },
    llm: {
      generateJson: async (systemPrompt, userPrompt, schema) => {
        llmCalls.push({ systemPrompt, userPrompt });
        return schema.parse(responder(userPrompt));
      },
      summarizeDocument: async () => ({ summary: 'A test document.', detectedTopics: ['testing'] }),
    },
  };

  return {
    ai,
    llmCalls,
    respondWith(next: LlmResponder) {
      responder = next;
    },
    reset() {
      responder = citeFirstExcerpt;
      llmCalls.length = 0;
    },
  };
}

export interface TestUser {
  id: string;
  cookie: string;
}

export async function signUp(app: Express): Promise<TestUser> {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ email: `test-${randomUUID()}@docuchat.test`, password: 'integration-pass' });
  expect(res.status).toBe(201);
  const cookie = res.get('Set-Cookie')?.find((value) => value.startsWith('docuchat_session='))?.split(';')[0];
  if (!cookie)
    throw new Error('Signup did not set a session cookie');
  return { id: res.body.user.id, cookie };
}

export async function deleteAccount(app: Express, user: TestUser): Promise<void> {
  await request(app).delete('/api/auth/account').set('Cookie', user.cookie);
}

export interface UploadedDocument {
  id: string;
  groupId: string;
  version: number;
  status: string;
  isActive: boolean;
  hasInjectionWarning: boolean;
  injectionNotes: string | null;
}

export async function getDocument(app: Express, user: TestUser, id: string) {
  return request(app).get(`/api/documents/${id}`).set('Cookie', user.cookie);
}

export async function uploadText(
  app: Express,
  user: TestUser,
  filename: string,
  text: string,
  groupId?: string,
): Promise<UploadedDocument> {
  const upload = request(app)
    .post('/api/documents/upload')
    .set('Cookie', user.cookie)
    .attach('file', Buffer.from(text), { filename, contentType: 'text/markdown' });
  if (groupId)
    upload.field('groupId', groupId);
  const res = await upload;
  expect(res.status).toBe(202);

  // Ingestion runs in the background; with mock providers it finishes in a few database round trips.
  for (let attempt = 0; attempt < 100; attempt++) {
    const { body } = await getDocument(app, user, res.body.document.id);
    if (body.document.status !== 'processing')
      return body.document;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Document ${filename} did not finish processing`);
}

export async function createThread(app: Express, user: TestUser): Promise<string> {
  const res = await request(app).post('/api/chats').set('Cookie', user.cookie).send({});
  expect(res.status).toBe(201);
  return res.body.thread.id;
}

export async function ask(app: Express, user: TestUser, threadId: string, question: string, groupIds?: string[]) {
  return request(app)
    .post(`/api/chats/${threadId}/messages`)
    .set('Cookie', user.cookie)
    .send({ question, ...(groupIds && { groupIds }) });
}
