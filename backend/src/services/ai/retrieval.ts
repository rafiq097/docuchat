// Retrieval for the RAG pipeline: hybrid chunk search, follow-up aware rank merging, evidence budgeting
// and the document-library overview. Used by answerQuestion in rag.ts. Every query is scoped by user_id.
import { pool } from '../../db/pool.js';
import { estimateTokens } from '../chunking/tableAwareChunker.js';
import { toPgVector } from './vectors.js';

/** One piece of evidence shown to the LLM: a retrieved chunk, or (chunkId null) a document-library entry. */
export interface EvidenceItem {
  chunkId: string | null;
  documentId: string;
  filename: string;
  version: number;
  pageNumber: number;
  content: string;
  similarity: number;
  ftsMatch: boolean;
}

/**
 * A chunk returned by hybrid search; always backed by a real chunk row. The rank fields come from search and
 * are only read by the RAG trace (null rank: that retriever missed the chunk; absent: a neighbour chunk).
 */
export type RetrievedChunk = EvidenceItem & {
  chunkId: string;
  chunkIndex?: number;
  vectorRank?: number | null;
  ftsRank?: number | null;
  fusedScore?: number;
};

const CANDIDATES_PER_RETRIEVER = 24;
// Enough candidates for a first answer pass plus a "second look" pass over the lower-ranked ones.
export const FINAL_CHUNK_COUNT = 16;
// Evidence sent to the LLM is capped so one answer (prompt, evidence and up to 1,200 output tokens)
// stays under Groq's free-tier 8,000 tokens-per-minute limit. Small chunks are common (one code example per
// section), so the chunk cap is generous and the token budget is what usually binds.
const MAX_EVIDENCE_CHUNKS = 10;
const EVIDENCE_TOKEN_BUDGET = 3500;
// Standard Reciprocal Rank Fusion constant; dampens the advantage of top ranks.
const RRF_K = 60;
// The best few hits of each retriever (vector and keyword) are always ranked ahead of the fused rest.
const GUARANTEED_TOP_PER_LIST = 3;
// The library overview lists at most this many documents and trims each summary, keeping it near 1,100 tokens.
const LIBRARY_MAX_DOCUMENTS = 10;
const LIBRARY_SUMMARY_MAX_CHARS = 300;

/**
 * Hybrid retrieval over the user's active, ready documents. The scoped CTE is scanned exactly rather than
 * through the HNSW index: per-tenant chunk counts are small, and an approximate index with a tenant filter can
 * silently return fewer than the requested neighbours.
 */
export async function searchChunks(
  userId: string,
  question: string,
  queryEmbedding: number[],
  groupIds?: string[],
): Promise<RetrievedChunk[]> {
  const { rows } = await pool.query<RetrievedChunk>(
    `WITH scoped AS (
       SELECT c.id, c.document_id, c.chunk_index, c.page_number, c.content, c.embedding, c.tsv, d.filename, d.version
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id AND d.user_id = $1
       WHERE c.user_id = $1 AND d.is_active = true AND d.status = 'ready'
         AND ($4::uuid[] IS NULL OR d.group_id = ANY($4::uuid[]))
     ),
     vector_hits AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY embedding <=> $2::vector) AS rank
       FROM scoped
       ORDER BY embedding <=> $2::vector
       LIMIT $5
     ),
     -- Keyword search scored by inverse document frequency: each distinct question term a chunk contains adds
     -- idf^2, with idf = ln((N + 1) / (df + 0.5)) over the user's scoped chunks. Squaring (as Lucene's classic
     -- similarity does) lets one rare term ("head") outweigh several near-universal ones ("skill", "orbit",
     -- "report"), which plain ts_rank_cd over an OR query rewarded by repetition. Any one term may match, so
     -- multi-part questions still find chunks that cover only part of them.
     query_terms AS (
       SELECT DISTINCT quote_literal(lexeme)::tsquery AS term FROM unnest(to_tsvector('english', $3))
     ),
     term_weights AS (
       SELECT t.term, ln(((SELECT count(*) FROM scoped) + 1.0) / (count(s.id) + 0.5)) AS idf
       FROM query_terms t
       JOIN scoped s ON s.tsv @@ t.term
       GROUP BY t.term
     ),
     fts_scores AS (
       SELECT s.id, sum(w.idf * w.idf) AS score
       FROM scoped s
       JOIN term_weights w ON s.tsv @@ w.term
       GROUP BY s.id
     ),
     fts_hits AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY score DESC, id) AS rank
       FROM fts_scores
       ORDER BY score DESC, id
       LIMIT $5
     ),
     -- Reciprocal Rank Fusion: 1/(k + rank) from each list, 0 when a list missed the chunk.
     fused AS (
       SELECT COALESCE(v.id, f.id) AS id,
              COALESCE(1.0 / ($6 + v.rank), 0) + COALESCE(1.0 / ($6 + f.rank), 0) AS score,
              LEAST(v.rank, f.rank) <= $8 AS top_of_a_list,
              f.id IS NOT NULL AS fts_match,
              v.rank AS vector_rank,
              f.rank AS fts_rank
       FROM vector_hits v
       FULL OUTER JOIN fts_hits f ON f.id = v.id
     )
     SELECT s.id AS "chunkId", s.document_id AS "documentId", s.filename, s.version,
            s.chunk_index AS "chunkIndex", s.page_number AS "pageNumber", s.content,
            1 - (s.embedding <=> $2::vector) AS similarity, fused.fts_match AS "ftsMatch",
            -- Cast so pg returns numbers, not bigint/numeric strings.
            fused.vector_rank::int AS "vectorRank", fused.fts_rank::int AS "ftsRank", fused.score::float8 AS "fusedScore"
     FROM fused
     JOIN scoped s ON s.id = fused.id
     -- A chunk in the top few of either list always comes first: plain RRF lets chunks that are mediocre in both
     -- lists outrank the single best keyword hit (e.g. the one chunk naming the "Head of the Department").
     ORDER BY fused.top_of_a_list DESC, fused.score DESC
     LIMIT $7`,
    [
      userId,
      toPgVector(queryEmbedding),
      question,
      groupIds?.length ? groupIds : null,
      CANDIDATES_PER_RETRIEVER,
      RRF_K,
      FINAL_CHUNK_COUNT,
      GUARANTEED_TOP_PER_LIST,
    ],
  );
  return rows;
}

/**
 * Interleaves several ranked lists (the question alone first, then the question with conversation context),
 * dropping duplicates, so a follow-up keeps its own best hits while gaining the chunks its context points at.
 */
export function mergeRankings(rankings: RetrievedChunk[][], limit = FINAL_CHUNK_COUNT): RetrievedChunk[] {
  const merged = new Map<string, RetrievedChunk>();
  const longest = Math.max(0, ...rankings.map((ranking) => ranking.length));
  for (let rank = 0; rank < longest && merged.size < limit; rank++)
    for (const ranking of rankings) {
      const chunk = ranking[rank];
      if (chunk && !merged.has(chunk.chunkId) && merged.size < limit)
        merged.set(chunk.chunkId, chunk);
    }
  return [...merged.values()];
}

/**
 * Keeps the best-ranked chunks that fit the token budget. A chunk that would overflow it (usually a large
 * table) is skipped whole rather than cut mid-row, and the top chunk is always kept.
 */
export function fitEvidenceBudget<T extends EvidenceItem>(chunks: T[]): T[] {
  const kept: T[] = [];
  let usedTokens = 0;
  for (const chunk of chunks) {
    if (kept.length === MAX_EVIDENCE_CHUNKS)
      break;
    const tokens = estimateTokens(chunk.content);
    if (kept.length > 0 && usedTokens + tokens > EVIDENCE_TOKEN_BUDGET)
      continue;
    kept.push(chunk);
    usedTokens += tokens;
  }
  return kept;
}

/**
 * Loads the chunks directly before and after each anchor chunk in the same document. An answer often straddles
 * a chunk boundary (a heading or code example in one chunk, its output or explanation in the next).
 */
export async function loadNeighbors(userId: string, anchors: RetrievedChunk[]): Promise<RetrievedChunk[]> {
  if (!anchors.length)
    return [];
  // Neighbours carry no question similarity of their own, so it is reported as 0.
  const { rows } = await pool.query<RetrievedChunk>(
    `SELECT DISTINCT ON (n.id) n.id AS "chunkId", n.document_id AS "documentId", d.filename, d.version,
            n.chunk_index AS "chunkIndex", n.page_number AS "pageNumber", n.content, 0::float8 AS similarity, false AS "ftsMatch"
     FROM document_chunks a
     JOIN document_chunks n ON n.document_id = a.document_id AND n.user_id = $1
       AND n.chunk_index IN (a.chunk_index - 1, a.chunk_index + 1)
     JOIN documents d ON d.id = n.document_id AND d.user_id = $1 AND d.is_active = true AND d.status = 'ready'
     WHERE a.user_id = $1 AND a.id = ANY($2::uuid[])
     ORDER BY n.id`,
    [userId, anchors.map((anchor) => anchor.chunkId)],
  );
  return rows;
}

interface LibraryRow {
  documentId: string;
  filename: string;
  version: number;
  versionCount: number;
  pageCount: number;
  tableCount: number;
  summary: string | null;
  topics: string[];
  uploadedAt: Date;
}

/**
 * Describes the user's active documents (name, version history, size, topics, summary) as evidence items, so
 * questions about the library itself ("what documents do I have?", "how many versions?") can be answered
 * and cited. Respects the chat's document selection.
 */
export async function loadLibraryOverview(userId: string, groupIds?: string[]): Promise<EvidenceItem[]> {
  const { rows } = await pool.query<LibraryRow>(
    `SELECT d.id AS "documentId", d.filename, d.version, d.page_count AS "pageCount", d.table_count AS "tableCount",
            d.summary, d.detected_topics AS topics, d.created_at AS "uploadedAt",
            (SELECT count(*)::int FROM documents v WHERE v.group_id = d.group_id AND v.user_id = $1) AS "versionCount"
     FROM documents d
     WHERE d.user_id = $1 AND d.is_active = true AND d.status = 'ready'
       AND ($2::uuid[] IS NULL OR d.group_id = ANY($2::uuid[]))
     ORDER BY d.created_at DESC
     LIMIT $3`,
    [userId, groupIds?.length ? groupIds : null, LIBRARY_MAX_DOCUMENTS],
  );
  return rows.map((row) => ({
    chunkId: null,
    documentId: row.documentId,
    filename: row.filename,
    version: row.version,
    pageNumber: 1,
    similarity: 0,
    ftsMatch: false,
    content: [
      `Document library entry: ${row.filename}`,
      `Active version: v${row.version} (${row.versionCount} version${row.versionCount === 1 ? '' : 's'} uploaded in total)`,
      `Uploaded: ${row.uploadedAt.toISOString().slice(0, 10)}`,
      `Pages: ${row.pageCount}, tables: ${row.tableCount}`,
      row.topics.length ? `Topics: ${row.topics.join(', ')}` : '',
      row.summary ? `Summary: ${row.summary.slice(0, LIBRARY_SUMMARY_MAX_CHARS)}` : '',
    ].filter(Boolean).join('\n'),
  }));
}
