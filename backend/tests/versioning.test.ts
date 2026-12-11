import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import {
  ask,
  createMockAi,
  createThread,
  deleteAccount,
  EMBEDDING_FAILURE_MARKER,
  getDocument,
  signUp,
  type TestUser,
  uploadText,
} from './helpers.js';

const mock = createMockAi();
const app = createApp(mock.ai);
let user: TestUser;

interface GroupSummary {
  id: string;
  activeVersion: { id: string; version: number } | null;
  versions: Array<{ id: string; version: number; isActive: boolean }>;
  possibleDuplicateOf: { groupId: string; similarity: number } | null;
}

async function listGroups(): Promise<GroupSummary[]> {
  const res = await request(app).get('/api/documents').set('Cookie', user.cookie);
  return res.body.groups;
}

beforeAll(async () => {
  user = await signUp(app);
});

afterAll(async () => {
  await deleteAccount(app, user);
  await pool.end();
});

describe('atomic versioning', () => {
  it('cuts over from v1 to v2 so retrieval only sees v2', async () => {
    const v1 = await uploadText(app, user, 'refunds.md', 'Refund window policy: customers may request refunds within 14 days.');
    const v2 = await uploadText(app, user, 'refunds.md', 'Refund window policy: customers may request refunds within 30 days.', v1.groupId);

    expect(v2.version).toBe(2);
    expect(v2.isActive).toBe(true);
    expect((await getDocument(app, user, v1.id)).body.document.isActive).toBe(false);

    const thread = await createThread(app, user);
    const res = await ask(app, user, thread, 'What is the refund window policy?');
    const lastPrompt = mock.llmCalls.at(-1)?.userPrompt ?? '';

    expect(res.body.assistantMessage.citations).toHaveLength(1);
    expect(res.body.assistantMessage.citations[0]).toMatchObject({ documentId: v2.id, version: 2 });
    expect(lastPrompt).toContain('30 days');
    expect(lastPrompt).not.toContain('14 days');
  });

  it('keeps v1 active and searchable when v2 fails during ingestion', async () => {
    const v1 = await uploadText(app, user, 'shipping.md', 'Shipping policy: orders ship within 2 business days.');
    const v2 = await uploadText(app, user, 'shipping.md', `Shipping policy rewritten. ${EMBEDDING_FAILURE_MARKER}`, v1.groupId);

    expect(v2.status).toBe('failed');
    expect(v2.isActive).toBe(false);
    const group = (await listGroups()).find((candidate) => candidate.id === v1.groupId);
    expect(group?.activeVersion?.id).toBe(v1.id);
    const { rowCount } = await pool.query('SELECT 1 FROM document_chunks WHERE document_id = $1', [v2.id]);
    expect(rowCount).toBe(0);
  });

  it('enforces at most one active version per group at the database level', async () => {
    const v1 = await uploadText(app, user, 'warranty.md', 'Warranty coverage lasts one year.');
    await uploadText(app, user, 'warranty.md', 'Warranty coverage lasts two years.', v1.groupId);

    await expect(pool.query('UPDATE documents SET is_active = true WHERE id = $1', [v1.id])).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('suggests a similar older document, remembers "keep both", and supersedes on request', async () => {
    const older = await uploadText(app, user, 'handbook-2025.md', 'Employee handbook: remote work allowed two days weekly, office badge required.');
    const newer = await uploadText(app, user, 'handbook-2026.md', 'Employee handbook: remote work allowed three days weekly, office badge required.');

    const suggestion = (await listGroups()).find((group) => group.id === newer.groupId)?.possibleDuplicateOf;
    expect(suggestion?.groupId).toBe(older.groupId);
    expect(suggestion?.similarity).toBeGreaterThan(0.85);

    const keepBoth = await request(app)
      .post(`/api/document-groups/${newer.groupId}/keep-separate/${older.groupId}`)
      .set('Cookie', user.cookie);
    expect(keepBoth.status).toBe(204);
    expect((await listGroups()).find((group) => group.id === newer.groupId)?.possibleDuplicateOf).toBeNull();

    const superseded = await request(app)
      .post(`/api/documents/${newer.id}/supersede/${older.groupId}`)
      .set('Cookie', user.cookie);
    expect(superseded.status).toBe(200);
    expect(superseded.body.document).toMatchObject({ groupId: older.groupId, version: 2, isActive: true });

    const groups = await listGroups();
    expect(groups.some((group) => group.id === newer.groupId)).toBe(false);
    const merged = groups.find((group) => group.id === older.groupId);
    expect(merged?.versions.map((version) => [version.version, version.isActive])).toEqual([
      [2, true],
      [1, false],
    ]);
  });

  it('rejects superseding a document that is not ready', async () => {
    const target = await uploadText(app, user, 'faq.md', 'Frequently asked questions about billing.');
    const failed = await uploadText(app, user, 'broken.md', `Broken upload ${EMBEDDING_FAILURE_MARKER}`);

    const res = await request(app).post(`/api/documents/${failed.id}/supersede/${target.groupId}`).set('Cookie', user.cookie);

    expect(res.status).toBe(409);
  });
});
