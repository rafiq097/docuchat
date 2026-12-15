import type pg from 'pg';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError, UnprocessableEntityError } from '../../errors.js';
import type { AiProviders, DocumentSummary } from '../ai/provider.js';
import { centroid, toPgVector } from '../ai/vectors.js';
import { type Chunk, chunkDocument } from '../chunking/tableAwareChunker.js';
import { type ParsedPage, parseDocument } from '../parsing/index.js';
import { scanForInjection } from '../security/injectionScanner.js';

export interface IngestionJob {
  documentId: string;
  userId: string;
  filename: string;
  mimeType: string;
  contents: Buffer;
}

// About 2,500 tokens at ~4 characters per token, so a summary call fits Groq's 8,000 tokens-per-minute cap.
const SUMMARY_SAMPLE_CHARS = 10_000;

export async function recoverStuckDocuments(): Promise<number> {
  // Runs once at boot before the server accepts requests, so every 'processing' row across all users is orphaned.
  const { rowCount } = await pool.query(
    `UPDATE documents SET status = 'failed', error_message = $1 WHERE status = 'processing'`,
    ['Processing was interrupted by a server restart. Please upload the file again.'],
  );
  return rowCount ?? 0;
}

/** Strips invisible characters and runs the injection scanner on every block, as ingestion stores them. */
export function sanitizePages(pages: ParsedPage[]) {
  const notes = new Set<string>();
  let hasWarning = false;
  const sanitized = pages.map((page) => ({
    ...page,
    blocks: page.blocks.map((block) => {
      const scan = scanForInjection(block.content);
      hasWarning ||= scan.hasWarning;
      scan.notes.forEach((note) => notes.add(note));
      return { ...block, content: scan.sanitizedText };
    }),
  }));
  return { pages: sanitized, hasWarning, notes: [...notes] };
}

async function insertChunks(client: pg.PoolClient, job: IngestionJob, chunks: Chunk[], embeddings: number[][]) {
  await client.query(
    `INSERT INTO document_chunks
       (document_id, user_id, chunk_index, page_number, section_heading, is_table, content, token_estimate, embedding)
     SELECT $1, $2, t.chunk_index, t.page_number, t.section_heading, t.is_table, t.content, t.token_estimate, t.embedding::vector
     FROM unnest($3::int[], $4::int[], $5::text[], $6::bool[], $7::text[], $8::int[], $9::text[])
       AS t(chunk_index, page_number, section_heading, is_table, content, token_estimate, embedding)`,
    [
      job.documentId,
      job.userId,
      chunks.map((chunk) => chunk.chunkIndex),
      chunks.map((chunk) => chunk.pageNumber),
      chunks.map((chunk) => chunk.sectionHeading),
      chunks.map((chunk) => chunk.isTable),
      chunks.map((chunk) => chunk.content),
      chunks.map((chunk) => chunk.tokenEstimate),
      embeddings.map(toPgVector),
    ],
  );
}

interface IngestionResult {
  chunks: Chunk[];
  embeddings: number[][];
  pageCount: number;
  tableCount: number;
  summary: DocumentSummary | null;
  hasWarning: boolean;
  notes: string[];
}

async function activateVersion(job: IngestionJob, result: IngestionResult): Promise<void> {
  const { rows: located } = await pool.query<{ group_id: string }>(
    'SELECT group_id FROM documents WHERE id = $1 AND user_id = $2',
    [job.documentId, job.userId],
  );
  const groupId = located[0]?.group_id;
  if (!groupId)
    return;

  await withTransaction(async (client) => {
    // Group lock first, then document lock: the same order every writer uses, so cutovers never deadlock.
    await client.query('SELECT 1 FROM document_groups WHERE id = $1 AND user_id = $2 FOR UPDATE', [groupId, job.userId]);
    const { rows } = await client.query<{ version: number }>(
      `SELECT version FROM documents WHERE id = $1 AND user_id = $2 AND status = 'processing' FOR UPDATE`,
      [job.documentId, job.userId],
    );
    const document = rows[0];
    if (!document)
      return;

    await insertChunks(client, job, result.chunks, result.embeddings);

    const { rows: activeRows } = await client.query<{ version: number }>(
      'SELECT version FROM documents WHERE group_id = $1 AND user_id = $2 AND is_active',
      [groupId, job.userId],
    );
    // An older upload that finishes after a newer one becomes ready but must not take over.
    const becomesActive = (activeRows[0]?.version ?? 0) < document.version;
    if (becomesActive)
      await client.query('UPDATE documents SET is_active = false WHERE group_id = $1 AND user_id = $2 AND is_active', [
        groupId,
        job.userId,
      ]);

    await client.query(
      `UPDATE documents SET
         status = 'ready', is_active = $3, error_message = NULL,
         page_count = $4, table_count = $5, summary = $6, detected_topics = $7,
         has_injection_warning = $8, injection_notes = $9, doc_embedding = $10::vector
       WHERE id = $1 AND user_id = $2`,
      [
        job.documentId,
        job.userId,
        becomesActive,
        result.pageCount,
        result.tableCount,
        result.summary?.summary ?? null,
        result.summary?.detectedTopics ?? [],
        result.hasWarning,
        result.notes.length ? result.notes.join('\n') : null,
        toPgVector(centroid(result.embeddings)),
      ],
    );
  });
}

// Slow parsing and AI calls run before the transaction so row locks are held only briefly.
async function runPipeline(job: IngestionJob, ai: AiProviders): Promise<void> {
  const parsed = await parseDocument(job.contents, job.mimeType, job.filename);
  const { pages, hasWarning, notes } = sanitizePages(parsed.pages);
  const chunks = chunkDocument(pages);
  if (!chunks.length)
    throw new UnprocessableEntityError('This file has no extractable text.');

  const embeddings = await ai.embeddings.embedBatch(chunks.map((chunk) => chunk.content), 'RETRIEVAL_DOCUMENT');

  const sample = chunks.map((chunk) => chunk.content).join('\n\n').slice(0, SUMMARY_SAMPLE_CHARS);
  // A missing summary should not block an otherwise searchable document.
  const summary = await ai.llm.summarizeDocument(sample).catch((err: unknown) => {
    console.error(`Summary generation failed for document ${job.documentId}:`, err);
    return null;
  });

  await activateVersion(job, {
    chunks,
    embeddings,
    pageCount: parsed.pageCount,
    tableCount: parsed.tableCount,
    summary,
    hasWarning,
    notes,
  });
}

export async function ingestDocument(job: IngestionJob, ai: AiProviders): Promise<void> {
  try {
    await runPipeline(job, ai);
  } catch (err) {
    if (!(err instanceof AppError))
      console.error(`Ingestion failed for document ${job.documentId}:`, err);
    const message = err instanceof AppError ? err.message : 'Processing failed. Please try uploading the file again.';
    await pool.query(
      `UPDATE documents SET status = 'failed', error_message = $3 WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
      [job.documentId, job.userId, message],
    );
  }
}
