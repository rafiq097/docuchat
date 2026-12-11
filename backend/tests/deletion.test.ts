import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { pool } from '../src/db/pool.js';
import { ask, createMockAi, createThread, deleteAccount, getDocument, signUp, type TestUser, uploadText } from './helpers.js';

const mock = createMockAi();
const app = createApp(mock.ai);
let user: TestUser;

async function storedFilePath(documentId: string): Promise<string> {
  const { rows } = await pool.query<{ storage_key: string }>('SELECT storage_key FROM documents WHERE id = $1', [documentId]);
  return path.resolve(env.UPLOAD_DIR, rows[0]?.storage_key ?? '');
}

async function countRows(sql: string, id: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(sql, [id]);
  return rows[0]?.count ?? -1;
}

beforeAll(async () => {
  user = await signUp(app);
});

afterAll(async () => {
  await deleteAccount(app, user);
  await pool.end();
});

describe('hard deletion', () => {
  it('removes the file, document, chunks and citations when a cited document is deleted', async () => {
    const document = await uploadText(app, user, 'pricing.md', 'Pricing: the pro plan costs 20 dollars per month.');
    const filePath = await storedFilePath(document.id);
    const thread = await createThread(app, user);
    const answer = await ask(app, user, thread, 'What does the pro plan cost?');
    expect(answer.body.assistantMessage.citations).toHaveLength(1);

    const res = await request(app).delete(`/api/documents/${document.id}`).set('Cookie', user.cookie);

    expect(res.status).toBe(204);
    await expect(fs.access(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await countRows('SELECT count(*)::int AS count FROM documents WHERE id = $1', document.id)).toBe(0);
    expect(await countRows('SELECT count(*)::int AS count FROM document_chunks WHERE document_id = $1', document.id)).toBe(0);
    expect(await countRows('SELECT count(*)::int AS count FROM message_citations WHERE document_id = $1', document.id)).toBe(0);
    expect(await countRows('SELECT count(*)::int AS count FROM document_groups WHERE id = $1', document.groupId)).toBe(0);
  });

  it('promotes the previous ready version when the active version is deleted', async () => {
    const v1 = await uploadText(app, user, 'holidays.md', 'Public holidays: 10 days per year.');
    const v2 = await uploadText(app, user, 'holidays.md', 'Public holidays: 12 days per year.', v1.groupId);

    await request(app).delete(`/api/documents/${v2.id}`).set('Cookie', user.cookie);

    expect((await getDocument(app, user, v1.id)).body.document.isActive).toBe(true);
    expect((await getDocument(app, user, v2.id)).status).toBe(404);
  });

  it('removes every version file and row when a whole group is deleted', async () => {
    const v1 = await uploadText(app, user, 'security.md', 'Passwords rotate every 90 days.');
    const v2 = await uploadText(app, user, 'security.md', 'Passwords rotate every 60 days.', v1.groupId);
    const files = await Promise.all([storedFilePath(v1.id), storedFilePath(v2.id)]);

    const res = await request(app).delete(`/api/document-groups/${v1.groupId}`).set('Cookie', user.cookie);

    expect(res.status).toBe(204);
    for (const filePath of files)
      await expect(fs.access(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await countRows('SELECT count(*)::int AS count FROM documents WHERE group_id = $1', v1.groupId)).toBe(0);
    expect(await countRows('SELECT count(*)::int AS count FROM document_chunks WHERE document_id = $1', v2.id)).toBe(0);
  });

  it('hard-deletes a chat thread with its messages', async () => {
    await uploadText(app, user, 'onboarding.md', 'Onboarding takes five days.');
    const thread = await createThread(app, user);
    await ask(app, user, thread, 'How long does onboarding take?');

    const res = await request(app).delete(`/api/chats/${thread}`).set('Cookie', user.cookie);

    expect(res.status).toBe(204);
    expect(await countRows('SELECT count(*)::int AS count FROM chat_messages WHERE thread_id = $1', thread)).toBe(0);
  });
});
