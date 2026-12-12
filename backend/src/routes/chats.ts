import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db/pool.js';
import { AppError, NotFoundError } from '../errors.js';
import { getAuthUser, requireAuth } from '../middleware/auth.js';
import { chatRateLimiter } from '../middleware/rateLimit.js';
import type { AiProviders } from '../services/ai/provider.js';
import { answerQuestion, type Citation, type ConversationTurn } from '../services/ai/rag.js';

const DEFAULT_TITLE = 'New Chat';
// Two question-and-answer exchanges are enough to resolve follow-ups like "what about his age?".
const HISTORY_MESSAGES = 4;
const TITLE_MAX_CHARS = 60;

const threadParams = z.object({ threadId: z.uuid() });
const createThreadBody = z.object({ title: z.string().trim().min(1).max(200).optional() });
const messageBody = z.object({
  question: z.string().trim().min(1).max(2000),
  groupIds: z.array(z.uuid()).max(100).optional(),
});
const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // Cursor format: <ISO timestamp with microseconds>|<message uuid>
  before: z
    .string()
    .regex(/^[^|]+\|[^|]+$/)
    .transform((value) => value.split('|') as [string, string])
    .pipe(z.tuple([z.iso.datetime({ offset: true }), z.uuid()]))
    .optional(),
});

const THREAD_COLUMNS = 'id, title, created_at AS "createdAt", updated_at AS "updatedAt"';

// Microsecond-precision cursor so rows sharing a millisecond are neither skipped nor repeated.
const MESSAGE_COLUMNS = `
  id, role, content, abstained, created_at AS "createdAt",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTimestamp"`;

interface MessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: boolean;
  createdAt: Date;
  cursorTimestamp: string;
}

type CitationRow = Omit<Citation, 'chunkId'> & { messageId: string; chunkId: string | null };

/** The thread's most recent messages, oldest first, so the answer engine can resolve follow-up questions. */
async function loadRecentHistory(threadId: string, userId: string): Promise<ConversationTurn[]> {
  const { rows } = await pool.query<ConversationTurn>(
    `SELECT role, content FROM chat_messages
     WHERE thread_id = $1 AND user_id = $2 AND NOT abstained
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [threadId, userId, HISTORY_MESSAGES],
  );
  return rows.reverse();
}

async function assertThreadOwned(threadId: string, userId: string) {
  const { rows } = await pool.query<{ id: string; title: string; createdAt: Date; updatedAt: Date }>(
    `SELECT ${THREAD_COLUMNS} FROM chat_threads WHERE id = $1 AND user_id = $2`,
    [threadId, userId],
  );
  if (!rows[0])
    throw new NotFoundError('Chat not found');
  return rows[0];
}

// message_citations has no user_id column, so the join on chat_messages enforces tenant isolation.
async function loadCitations(messageIds: string[], userId: string): Promise<Map<string, Omit<CitationRow, 'messageId'>[]>> {
  const { rows } = await pool.query<CitationRow>(
    `SELECT mc.message_id AS "messageId", mc.citation_index AS "index", mc.chunk_id AS "chunkId",
            mc.document_id AS "documentId", mc.filename_label AS filename, mc.version_label AS version,
            mc.page_number AS "pageNumber", mc.snippet, mc.similarity_score AS similarity
     FROM message_citations mc
     JOIN chat_messages m ON m.id = mc.message_id AND m.user_id = $2
     WHERE mc.message_id = ANY($1::uuid[])
     ORDER BY mc.citation_index`,
    [messageIds, userId],
  );
  const byMessage = new Map<string, Omit<CitationRow, 'messageId'>[]>();
  for (const { messageId, ...citation } of rows)
    byMessage.set(messageId, [...(byMessage.get(messageId) ?? []), citation]);
  return byMessage;
}

function toMessage({ cursorTimestamp: _cursor, ...message }: MessageRow, citations: Omit<CitationRow, 'messageId'>[] = []) {
  return { ...message, citations };
}

export function createChatsRouter(ai: AiProviders): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ${THREAD_COLUMNS} FROM chat_threads WHERE user_id = $1 ORDER BY updated_at DESC`,
      [getAuthUser(req).id],
    );
    res.json({ threads: rows });
  });

  router.post('/', async (req, res) => {
    const { title } = createThreadBody.parse(req.body ?? {});
    const { rows } = await pool.query(
      `INSERT INTO chat_threads (user_id, title) VALUES ($1, $2) RETURNING ${THREAD_COLUMNS}`,
      [getAuthUser(req).id, title ?? DEFAULT_TITLE],
    );
    res.status(201).json({ thread: rows[0] });
  });

  router.get('/:threadId', async (req, res) => {
    const { threadId } = threadParams.parse(req.params);
    const { limit, before } = historyQuery.parse(req.query);
    const { id: userId } = getAuthUser(req);
    const thread = await assertThreadOwned(threadId, userId);

    // Newest first with one extra row to detect another page, then reversed for display.
    const { rows } = await pool.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM chat_messages
       WHERE thread_id = $1 AND user_id = $2
         AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT $5`,
      [threadId, userId, before?.[0] ?? null, before?.[1] ?? null, limit + 1],
    );
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const oldest = page.at(-1);
    const citations = await loadCitations(page.map((message) => message.id), userId);

    res.json({
      thread,
      messages: page.reverse().map((message) => toMessage(message, citations.get(message.id))),
      hasMore,
      nextCursor: hasMore && oldest ? `${oldest.cursorTimestamp}|${oldest.id}` : null,
    });
  });

  router.post('/:threadId/messages', chatRateLimiter, async (req, res) => {
    const { threadId } = threadParams.parse(req.params);
    const { question, groupIds } = messageBody.parse(req.body);
    const { id: userId } = getAuthUser(req);
    await assertThreadOwned(threadId, userId);
    const history = await loadRecentHistory(threadId, userId);

    const result = await answerQuestion(userId, question, groupIds, ai, history).catch((err: unknown) => {
      console.error('Answer generation failed:', err);
      if (err instanceof AppError)
        throw err;
      throw new AppError(502, 'AI_UNAVAILABLE', 'The AI service could not answer right now. Please try again.');
    });

    // Both messages are written only after the answer exists, so a failed AI call leaves no orphaned question.
    // clock_timestamp() keeps the question strictly before the answer inside one transaction.
    const saved = await withTransaction(async (client) => {
      const { rows: userRows } = await client.query<MessageRow>(
        `INSERT INTO chat_messages (thread_id, user_id, role, content, created_at)
         VALUES ($1, $2, 'user', $3, clock_timestamp()) RETURNING ${MESSAGE_COLUMNS}`,
        [threadId, userId, question],
      );
      const { rows: assistantRows } = await client.query<MessageRow>(
        `INSERT INTO chat_messages (thread_id, user_id, role, content, abstained, created_at)
         VALUES ($1, $2, 'assistant', $3, $4, clock_timestamp()) RETURNING ${MESSAGE_COLUMNS}`,
        [threadId, userId, result.answer, result.abstained],
      );
      const assistant = assistantRows[0];
      if (assistant && result.citations.length)
        await client.query(
          `INSERT INTO message_citations
             (message_id, document_id, chunk_id, citation_index, filename_label, version_label, page_number, snippet, similarity_score)
           SELECT $1, t.document_id, t.chunk_id, t.citation_index, t.filename, t.version, t.page_number, t.snippet, t.similarity
           FROM unnest($2::uuid[], $3::uuid[], $4::int[], $5::text[], $6::int[], $7::int[], $8::text[], $9::real[])
             AS t(document_id, chunk_id, citation_index, filename, version, page_number, snippet, similarity)`,
          [
            assistant.id,
            result.citations.map((citation) => citation.documentId),
            result.citations.map((citation) => citation.chunkId),
            result.citations.map((citation) => citation.index),
            result.citations.map((citation) => citation.filename),
            result.citations.map((citation) => citation.version),
            result.citations.map((citation) => citation.pageNumber),
            result.citations.map((citation) => citation.snippet),
            result.citations.map((citation) => citation.similarity),
          ],
        );
      const title = question.length > TITLE_MAX_CHARS ? `${question.slice(0, TITLE_MAX_CHARS).trimEnd()}...` : question;
      const { rows: threadRows } = await client.query(
        `UPDATE chat_threads
         SET updated_at = now(), title = CASE WHEN title = $3 THEN $4 ELSE title END
         WHERE id = $1 AND user_id = $2
         RETURNING ${THREAD_COLUMNS}`,
        [threadId, userId, DEFAULT_TITLE, title],
      );
      return { userMessage: userRows[0], assistantMessage: assistant, thread: threadRows[0] };
    });

    res.status(201).json({
      thread: saved.thread,
      userMessage: saved.userMessage && toMessage(saved.userMessage),
      assistantMessage: saved.assistantMessage && toMessage(saved.assistantMessage, result.citations),
    });
  });

  router.delete('/:threadId', async (req, res) => {
    const { threadId } = threadParams.parse(req.params);
    const { rowCount } = await pool.query('DELETE FROM chat_threads WHERE id = $1 AND user_id = $2', [
      threadId,
      getAuthUser(req).id,
    ]);
    if (!rowCount)
      throw new NotFoundError('Chat not found');
    res.status(204).end();
  });

  return router;
}
