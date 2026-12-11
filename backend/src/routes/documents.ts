import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type pg from 'pg';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors.js';
import { getAuthUser, requireAuth } from '../middleware/auth.js';
import type { AiProviders } from '../services/ai/provider.js';
import { ingestDocument } from '../services/ingestion/ingestDocument.js';
import { deleteStoredFile, resolveStoragePath, saveFile } from '../services/storage/localDisk.js';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const DUPLICATE_SIMILARITY_THRESHOLD = 0.85;

// Browsers report inconsistent MIME types for text formats, so each extension accepts the common variants.
const ALLOWED_MIME_TYPES: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.csv': ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'],
  '.md': ['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream'],
  '.txt': ['text/plain'],
};

// Text formats go out as plain text so a browser never renders any of their content as markup.
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv']);

// RFC 5987 encoding so non-ASCII filenames survive the Content-Disposition header.
function encodeFilename(filename: string): string {
  return encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

const DOCUMENT_COLUMNS = `
  id, group_id AS "groupId", version, filename, mime_type AS "mimeType",
  file_size_bytes::int AS "fileSizeBytes", page_count AS "pageCount", table_count AS "tableCount",
  status, error_message AS "errorMessage", is_active AS "isActive", summary,
  detected_topics AS "detectedTopics", has_injection_warning AS "hasInjectionWarning",
  injection_notes AS "injectionNotes", created_at AS "createdAt"`;

interface DocumentRow {
  id: string;
  groupId: string;
  version: number;
  isActive: boolean;
  [column: string]: unknown;
}

const idParams = z.object({ id: z.uuid() });
const groupParams = z.object({ groupId: z.uuid() });
const supersedeParams = z.object({ id: z.uuid(), targetGroupId: z.uuid() });
const keepSeparateParams = z.object({ groupId: z.uuid(), otherGroupId: z.uuid() });
const uploadBody = z.object({ groupId: z.uuid().optional() });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  defParamCharset: 'utf8',
  fileFilter: (_req, file, accept) => {
    const allowed = ALLOWED_MIME_TYPES[path.extname(file.originalname).toLowerCase()];
    if (allowed?.includes(file.mimetype))
      accept(null, true);
    else
      accept(new ValidationError('Unsupported file type. Upload a PDF, DOCX, CSV, MD or TXT file.'));
  },
});

// Row lock makes concurrent uploads into one group take turns, so two never get the same version number.
async function lockOwnedGroup(client: pg.PoolClient, groupId: string, userId: string): Promise<void> {
  const { rowCount } = await client.query('SELECT 1 FROM document_groups WHERE id = $1 AND user_id = $2 FOR UPDATE', [
    groupId,
    userId,
  ]);
  if (!rowCount)
    throw new NotFoundError('Document group not found');
}

// After a version leaves a group: drop the group if it is empty, otherwise make sure it still has an active version.
async function settleGroup(client: pg.PoolClient, groupId: string, userId: string): Promise<void> {
  const { rows } = await client.query<{ id: string; is_active: boolean; status: string }>(
    'SELECT id, is_active, status FROM documents WHERE group_id = $1 AND user_id = $2 ORDER BY version DESC',
    [groupId, userId],
  );
  if (!rows.length) {
    await client.query('DELETE FROM document_groups WHERE id = $1 AND user_id = $2', [groupId, userId]);
    return;
  }
  const latestReady = rows.find((row) => row.status === 'ready');
  if (!rows.some((row) => row.is_active) && latestReady)
    await client.query('UPDATE documents SET is_active = true WHERE id = $1 AND user_id = $2', [latestReady.id, userId]);
}

async function listDocumentGroups(userId: string) {
  const [groups, documents, duplicates] = await Promise.all([
    pool.query<{ id: string; name: string; createdAt: Date }>(
      'SELECT id, name, created_at AS "createdAt" FROM document_groups WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    ),
    pool.query<DocumentRow>(`SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE user_id = $1 ORDER BY version DESC`, [userId]),
    // For each active document, the most similar older active document in another group that was not dismissed.
    pool.query<{ groupId: string; duplicateGroupId: string; name: string; similarity: number }>(
      `SELECT d.group_id AS "groupId", best.group_id AS "duplicateGroupId", best.name, best.similarity
       FROM documents d
       CROSS JOIN LATERAL (
         SELECT o.group_id, g.name, 1 - (o.doc_embedding <=> d.doc_embedding) AS similarity
         FROM documents o
         JOIN document_groups g ON g.id = o.group_id AND g.user_id = $1
         WHERE o.user_id = $1 AND o.is_active AND o.doc_embedding IS NOT NULL
           AND o.group_id <> d.group_id AND o.created_at < d.created_at
           AND NOT EXISTS (
             SELECT 1 FROM duplicate_dismissals x
             WHERE x.user_id = $1
               AND x.group_a_id = LEAST(o.group_id, d.group_id)
               AND x.group_b_id = GREATEST(o.group_id, d.group_id)
           )
         ORDER BY o.doc_embedding <=> d.doc_embedding
         LIMIT 1
       ) best
       WHERE d.user_id = $1 AND d.is_active AND d.doc_embedding IS NOT NULL AND best.similarity > $2`,
      [userId, DUPLICATE_SIMILARITY_THRESHOLD],
    ),
  ]);

  const versionsByGroup = new Map<string, DocumentRow[]>();
  for (const document of documents.rows)
    versionsByGroup.set(document.groupId, [...(versionsByGroup.get(document.groupId) ?? []), document]);
  const duplicateByGroup = new Map(duplicates.rows.map((row) => [row.groupId, row]));
  return groups.rows.map((group) => {
    const versions = versionsByGroup.get(group.id) ?? [];
    const duplicate = duplicateByGroup.get(group.id);
    return {
      ...group,
      activeVersion: versions.find((version) => version.isActive) ?? null,
      versions,
      possibleDuplicateOf: duplicate
        ? { groupId: duplicate.duplicateGroupId, name: duplicate.name, similarity: duplicate.similarity }
        : null,
    };
  });
}

export function createDocumentsRouter(ai: AiProviders): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res) => {
    res.json({ groups: await listDocumentGroups(getAuthUser(req).id) });
  });

  router.post('/upload', upload.single('file'), async (req, res) => {
    const { id: userId } = getAuthUser(req);
    const file = req.file;
    if (!file)
      throw new ValidationError('Attach a file in the "file" field.');
    const { groupId } = uploadBody.parse(req.body ?? {});

    const documentId = randomUUID();
    const { storageKey, sha256 } = await saveFile(userId, documentId, path.extname(file.originalname).toLowerCase(), file.buffer);

    let document: DocumentRow | undefined;
    try {
      document = await withTransaction(async (client) => {
        let targetGroupId = groupId;
        if (targetGroupId) {
          await lockOwnedGroup(client, targetGroupId, userId);
        } else {
          const { rows } = await client.query<{ id: string }>(
            'INSERT INTO document_groups (user_id, name) VALUES ($1, $2) RETURNING id',
            [userId, file.originalname],
          );
          targetGroupId = rows[0]?.id;
        }

        const { rows } = await client.query<DocumentRow>(
          `INSERT INTO documents (id, group_id, user_id, version, filename, mime_type, file_size_bytes, storage_key, sha256, status)
           SELECT $1, $2, $3, COALESCE(MAX(version), 0) + 1, $4, $5, $6, $7, $8, 'processing'
           FROM documents WHERE group_id = $2 AND user_id = $3
           RETURNING ${DOCUMENT_COLUMNS}`,
          [documentId, targetGroupId, userId, file.originalname, file.mimetype, file.size, storageKey, sha256],
        );
        return rows[0];
      });
    } catch (err) {
      await deleteStoredFile(storageKey);
      throw err;
    }

    // Not awaited: the client polls status. The catch only fires if recording the failure itself failed.
    ingestDocument(
      { documentId, userId, filename: file.originalname, mimeType: file.mimetype, contents: file.buffer },
      ai,
    ).catch((err: unknown) => console.error(`Could not record ingestion failure for ${documentId}:`, err));

    res.status(202).json({ document });
  });

  router.get('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { rows } = await pool.query<DocumentRow>(`SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = $1 AND user_id = $2`, [
      id,
      getAuthUser(req).id,
    ]);
    if (!rows[0])
      throw new NotFoundError('Document not found');
    res.json({ document: rows[0] });
  });

  router.get('/:id/file', async (req, res, next) => {
    const { id } = idParams.parse(req.params);
    const { rows } = await pool.query<{ filename: string; mime_type: string; storage_key: string }>(
      'SELECT filename, mime_type, storage_key FROM documents WHERE id = $1 AND user_id = $2',
      [id, getAuthUser(req).id],
    );
    const document = rows[0];
    if (!document)
      throw new NotFoundError('Document not found');

    // The app's viewer reads these bytes with fetch. Opened directly, an uploaded file always downloads and is sandboxed, so it can never run on our origin.
    res.set({
      'Content-Type': TEXT_EXTENSIONS.has(path.extname(document.storage_key)) ? 'text/plain; charset=utf-8' : document.mime_type,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeFilename(document.filename)}`,
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'private, no-store',
    });

    res.sendFile(resolveStoragePath(document.storage_key), { cacheControl: false }, (err) => {
      if (err && !res.headersSent)
        next(new NotFoundError('File not found'));
    });
  });

  router.post('/:id/supersede/:targetGroupId', async (req, res) => {
    const { id, targetGroupId } = supersedeParams.parse(req.params);
    const { id: userId } = getAuthUser(req);

    const document = await withTransaction(async (client) => {
      const { rows } = await client.query<{ group_id: string }>(
        'SELECT group_id FROM documents WHERE id = $1 AND user_id = $2',
        [id, userId],
      );
      const sourceGroupId = rows[0]?.group_id;
      if (!sourceGroupId)
        throw new NotFoundError('Document not found');
      if (sourceGroupId === targetGroupId)
        throw new ValidationError('The document is already in this group.');

      // Sorted lock order so two opposite supersede requests cannot deadlock.
      for (const groupId of [sourceGroupId, targetGroupId].sort())
        await lockOwnedGroup(client, groupId, userId);

      const { rows: status } = await client.query<{ status: string }>(
        'SELECT status FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId],
      );
      if (status[0]?.status !== 'ready')
        throw new ConflictError('Only a ready document can replace another version.');

      await client.query('UPDATE documents SET is_active = false WHERE group_id = $1 AND user_id = $2 AND is_active', [
        targetGroupId,
        userId,
      ]);
      const { rows: moved } = await client.query<DocumentRow>(
        `UPDATE documents SET
           group_id = $3,
           is_active = true,
           version = (SELECT COALESCE(MAX(version), 0) + 1 FROM documents WHERE group_id = $3 AND user_id = $2)
         WHERE id = $1 AND user_id = $2
         RETURNING ${DOCUMENT_COLUMNS}`,
        [id, userId, targetGroupId],
      );
      await settleGroup(client, sourceGroupId, userId);
      return moved[0];
    });

    res.json({ document });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { id: userId } = getAuthUser(req);

    const { rows } = await pool.query<{ group_id: string; storage_key: string }>(
      'SELECT group_id, storage_key FROM documents WHERE id = $1 AND user_id = $2',
      [id, userId],
    );
    const document = rows[0];
    if (!document)
      throw new NotFoundError('Document not found');

    // Unlink first: a failed SQL delete then leaves a row without a file, never an untracked private file.
    await deleteStoredFile(document.storage_key);
    await withTransaction(async (client) => {
      await lockOwnedGroup(client, document.group_id, userId);
      await client.query('DELETE FROM documents WHERE id = $1 AND user_id = $2', [id, userId]);
      await settleGroup(client, document.group_id, userId);
    });

    res.status(204).end();
  });

  return router;
}

export const documentGroupsRouter = Router();
documentGroupsRouter.use(requireAuth);

documentGroupsRouter.delete('/:groupId', async (req, res) => {
  const { groupId } = groupParams.parse(req.params);
  const { id: userId } = getAuthUser(req);

  // LEFT JOIN still returns a row for an owned empty group, so zero rows means not found.
  const { rows } = await pool.query<{ storage_key: string | null }>(
    `SELECT d.storage_key FROM document_groups g
     LEFT JOIN documents d ON d.group_id = g.id AND d.user_id = $2
     WHERE g.id = $1 AND g.user_id = $2`,
    [groupId, userId],
  );
  if (!rows.length)
    throw new NotFoundError('Document group not found');

  await Promise.all(rows.flatMap((row) => (row.storage_key ? [deleteStoredFile(row.storage_key)] : [])));
  await pool.query('DELETE FROM document_groups WHERE id = $1 AND user_id = $2', [groupId, userId]);
  res.status(204).end();
});

documentGroupsRouter.post('/:groupId/keep-separate/:otherGroupId', async (req, res) => {
  const { groupId, otherGroupId } = keepSeparateParams.parse(req.params);
  const { id: userId } = getAuthUser(req);
  if (groupId === otherGroupId)
    throw new ValidationError('A group cannot be compared with itself.');

  const { rowCount } = await pool.query('SELECT 1 FROM document_groups WHERE id = ANY($1::uuid[]) AND user_id = $2', [
    [groupId, otherGroupId],
    userId,
  ]);
  if (rowCount !== 2)
    throw new NotFoundError('Document group not found');

  const [groupA, groupB] = [groupId, otherGroupId].sort();
  await pool.query(
    `INSERT INTO duplicate_dismissals (user_id, group_a_id, group_b_id) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [userId, groupA, groupB],
  );
  res.status(204).end();
});
