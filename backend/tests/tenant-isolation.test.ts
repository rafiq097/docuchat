import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { pool } from '../src/db/pool.js';
import { searchChunks } from '../src/services/ai/rag.js';
import { ask, createMockAi, createThread, deleteAccount, signUp, type TestUser, type UploadedDocument, uploadText } from './helpers.js';

const mock = createMockAi();
const app = createApp(mock.ai);

let alice: TestUser;
let bob: TestUser;
let aliceDocument: UploadedDocument;
let bobDocument: UploadedDocument;
let aliceThread: string;

beforeAll(async () => {
  [alice, bob] = await Promise.all([signUp(app), signUp(app)]);
  aliceDocument = await uploadText(app, alice, 'launch.md', 'The launch code for project falcon is ZEBRA-42.');
  bobDocument = await uploadText(app, bob, 'garden.md', 'Tomatoes need six hours of sunlight every day.');
  aliceThread = await createThread(app, alice);
});

afterAll(async () => {
  await Promise.all([deleteAccount(app, alice), deleteAccount(app, bob)]);
  await pool.end();
});

describe('tenant isolation', () => {
  it('serves the original file to its owner as a sandboxed plain-text download', async () => {
    const res = await request(app).get(`/api/documents/${aliceDocument.id}/file`).set('Cookie', alice.cookie);

    expect(res.status).toBe(200);
    expect(res.text).toBe('The launch code for project falcon is ZEBRA-42.');
    expect(res.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(res.get('Content-Disposition')).toBe("attachment; filename*=UTF-8''launch.md");
    expect(res.get('Content-Security-Policy')).toBe('sandbox');
  });

  it('returns 404 for every document and group route on another user\'s ids', async () => {
    const asBob = (method: 'get' | 'post' | 'delete', url: string) => request(app)[method](url).set('Cookie', bob.cookie);

    const responses = await Promise.all([
      asBob('get', `/api/documents/${aliceDocument.id}`),
      asBob('get', `/api/documents/${aliceDocument.id}/file`),
      asBob('delete', `/api/documents/${aliceDocument.id}`),
      asBob('post', `/api/documents/${aliceDocument.id}/supersede/${bobDocument.groupId}`),
      asBob('post', `/api/documents/${bobDocument.id}/supersede/${aliceDocument.groupId}`),
      asBob('delete', `/api/document-groups/${aliceDocument.groupId}`),
      asBob('post', `/api/document-groups/${bobDocument.groupId}/keep-separate/${aliceDocument.groupId}`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    const { rowCount } = await pool.query('SELECT 1 FROM documents WHERE id = $1 AND is_active', [aliceDocument.id]);
    expect(rowCount).toBe(1);
  });

  it('refuses an upload into another user\'s group and leaves no file behind', async () => {
    const res = await request(app)
      .post('/api/documents/upload')
      .set('Cookie', bob.cookie)
      .field('groupId', aliceDocument.groupId)
      .attach('file', Buffer.from('intruder'), { filename: 'intruder.md', contentType: 'text/markdown' });

    expect(res.status).toBe(404);
    const bobFiles = await fs.readdir(path.resolve(env.UPLOAD_DIR, bob.id));
    expect(bobFiles).toHaveLength(1);
  });

  it('returns 404 for every chat route on another user\'s thread', async () => {
    const responses = await Promise.all([
      request(app).get(`/api/chats/${aliceThread}`).set('Cookie', bob.cookie),
      ask(app, bob, aliceThread, 'What is the launch code?'),
      request(app).delete(`/api/chats/${aliceThread}`).set('Cookie', bob.cookie),
    ]);

    for (const res of responses)
      expect(res.status).toBe(404);
  });

  it('lists only the caller\'s own documents and threads', async () => {
    const [documents, threads] = await Promise.all([
      request(app).get('/api/documents').set('Cookie', bob.cookie),
      request(app).get('/api/chats').set('Cookie', bob.cookie),
    ]);

    expect(documents.body.groups.map((group: { id: string }) => group.id)).toEqual([bobDocument.groupId]);
    expect(threads.body.threads).toEqual([]);
  });

  it('never retrieves another user\'s chunks, even for an exact match query', async () => {
    const [queryEmbedding] = await mock.ai.embeddings.embedBatch(['launch code project falcon ZEBRA-42'], 'RETRIEVAL_QUERY');

    const bobHits = await searchChunks(bob.id, 'launch code ZEBRA-42', queryEmbedding ?? []);
    const aliceHits = await searchChunks(alice.id, 'launch code ZEBRA-42', queryEmbedding ?? []);

    expect(bobHits.every((hit) => hit.documentId === bobDocument.id)).toBe(true);
    expect(aliceHits.map((hit) => hit.documentId)).toContain(aliceDocument.id);
  });

  it('ignores another user\'s group ids passed as a chat scope filter', async () => {
    const bobThread = await createThread(app, bob);

    const res = await ask(app, bob, bobThread, 'What is the launch code for project falcon?', [aliceDocument.groupId]);

    expect(res.status).toBe(201);
    expect(res.body.assistantMessage.abstained).toBe(true);
    expect(res.body.assistantMessage.content).not.toContain('ZEBRA');
  });
});
