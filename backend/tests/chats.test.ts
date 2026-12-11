import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { ask, createMockAi, createThread, deleteAccount, signUp, type TestUser, uploadText } from './helpers.js';

const mock = createMockAi();
const app = createApp(mock.ai);
let user: TestUser;

beforeAll(async () => {
  user = await signUp(app);
  await uploadText(app, user, 'glossary.md', 'Glossary of terms: alpha, beta, gamma, delta and epsilon are project phases.');
});

afterAll(async () => {
  await deleteAccount(app, user);
  await pool.end();
});

describe('chat history pagination', () => {
  it('pages newest-first with a cursor and returns each page in chronological order', async () => {
    const thread = await createThread(app, user);
    const questions = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((term) => `What does the glossary say about ${term}?`);
    for (const question of questions)
      expect((await ask(app, user, thread, question)).status).toBe(201);

    const pages: Array<{ messages: Array<{ id: string; role: string; content: string }>; hasMore: boolean }> = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await request(app)
        .get(`/api/chats/${thread}`)
        .query(cursor ? { limit: 4, before: cursor } : { limit: 4 })
        .set('Cookie', user.cookie);
      expect(res.status).toBe(200);
      pages.push(res.body);
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(pages.map((page) => page.messages.length)).toEqual([4, 4, 2]);
    expect(pages.map((page) => page.hasMore)).toEqual([true, true, false]);

    const chronological = pages.reverse().flatMap((page) => page.messages);
    expect(new Set(chronological.map((message) => message.id)).size).toBe(10);
    expect(chronological.map((message) => message.role)).toEqual(Array.from({ length: 10 }, (_, index) => (index % 2 ? 'assistant' : 'user')));
    expect(chronological.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(questions);
  });

  it('rejects a malformed cursor', async () => {
    const thread = await createThread(app, user);

    const res = await request(app).get(`/api/chats/${thread}`).query({ before: 'not-a-cursor' }).set('Cookie', user.cookie);

    expect(res.status).toBe(400);
  });

  it('lists threads by most recent activity', async () => {
    const older = await createThread(app, user);
    const newer = await createThread(app, user);
    await ask(app, user, older, 'What does the glossary say about alpha?');

    const res = await request(app).get('/api/chats').set('Cookie', user.cookie);
    const ids = res.body.threads.map((thread: { id: string }) => thread.id);

    expect(ids.indexOf(older)).toBeLessThan(ids.indexOf(newer));
  });
});
