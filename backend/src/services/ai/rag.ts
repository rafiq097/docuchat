// Grounded question answering (RAG) over a user's active documents: retrieve, ask the LLM with randomized
// evidence tags, verify citations on the server, and abstain when nothing supports an answer.
// Used by the POST /api/chats/:threadId/messages route.
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { appendCitedIds, type Citation, stripMarkers, verifyCitations } from './citations.js';
import { buildPrompts, type ConversationTurn } from './prompts.js';
import type { AiProviders } from './provider.js';
import { type RagTracer, startRagTrace } from './ragTrace.js';
import {
  type EvidenceItem,
  fitEvidenceBudget,
  loadLibraryOverview,
  loadNeighbors,
  mergeRankings,
  type RetrievedChunk,
  searchChunks,
} from './retrieval.js';

export type { Citation } from './citations.js';
export type { ConversationTurn } from './prompts.js';
// Re-exported for tests that exercise retrieval and budgeting directly.
export { fitEvidenceBudget, searchChunks } from './retrieval.js';

export interface RagAnswer {
  answer: string;
  citations: Citation[];
  abstained: boolean;
}

export const ABSTAIN_MESSAGE =
  "Your documents don't cover this, so I won't guess an answer. Try asking about one topic at a time, use words that appear in the document, or check which documents are selected for this chat.";

// Calibrated on gemini-embedding-001 at 768 dims: on-topic questions scored 0.69-0.81 against their source
// chunk, off-topic ones 0.47-0.51. Lower values (e.g. 0.30) would never trigger and every question would hit the LLM.
const MIN_VECTOR_SIMILARITY = 0.6;
// The first pass sees the best-ranked chunks; the rest are kept for a second look before abstaining.
const FIRST_PASS_CHUNKS = 8;
// Neighbours of the top hits are added so answers that straddle a chunk boundary arrive whole.
const NEIGHBOR_ANCHORS = 2;
// Questions about the library itself rather than a document's content.
const LIBRARY_QUESTION =
  /\b(documents?|docs?|files?|pdfs?|uploads?|uploaded|versions?|library|summary|summari[sz]e|overview|topics?)\b/i;

// cited_chunk_ids makes the model commit to its sources; the inline markers are what the user sees, so
// verification works from the markers and falls back to cited_chunk_ids only when the model wrote none.
const llmAnswerSchema = z.object({
  answer: z.string(),
  cited_chunk_ids: z.array(z.number().int()),
  abstained: z.boolean(),
});

const abstention = (answer = ABSTAIN_MESSAGE): RagAnswer => ({ answer, citations: [], abstained: true });

/** One answer pass: the question, its evidence, the thread history and where to trace it. */
interface AnswerPass {
  question: string;
  evidence: EvidenceItem[];
  history: ConversationTurn[];
  tracer: RagTracer;
  name: 'first' | 'second';
}

/** One LLM call over a fixed evidence set, with server-side citation verification. */
async function answerFromEvidence({ question, evidence, history, tracer, name }: AnswerPass, ai: AiProviders): Promise<RagAnswer> {
  const tracePass = tracer.pass(name, evidence);
  const { systemPrompt, userPrompt } = buildPrompts(question, evidence, randomBytes(8).toString('hex'), history);
  const raw = await ai.llm.generateJson(systemPrompt, userPrompt, llmAnswerSchema);
  let result: RagAnswer;
  if (raw.abstained) {
    result = abstention(stripMarkers(raw.answer) || ABSTAIN_MESSAGE);
  } else {
    const cited = appendCitedIds(raw.answer, raw.cited_chunk_ids, evidence.length);
    const verified = verifyCitations(cited, evidence);
    // A factual answer with no surviving citation is treated as unsupported.
    result = verified.citations.length ? { ...verified, abstained: false } : abstention();
  }
  if (tracePass)
    Object.assign(tracePass, { rawLlm: raw, verifiedAnswer: result.answer, citationCount: result.citations.length, abstained: result.abstained });
  return result;
}

/**
 * Retrieves with the question alone and, for follow-ups, with the previous question prepended, so "what about
 * his age?" still finds the chunk the earlier question was about. Both embeddings come from one batch call.
 */
async function retrieveCandidates(
  userId: string,
  question: string,
  groupIds: string[] | undefined,
  history: ConversationTurn[],
  ai: AiProviders,
): Promise<RetrievedChunk[]> {
  const previousQuestion = history.filter((turn) => turn.role === 'user').at(-1)?.content;
  const queries = previousQuestion ? [question, `${previousQuestion}\n${question}`] : [question];
  const embeddings = await ai.embeddings.embedBatch(queries, 'RETRIEVAL_QUERY');
  if (embeddings.length !== queries.length)
    throw new Error('Embedding provider returned no vector for the question');
  const rankings = await Promise.all(
    queries.map((query, index) => searchChunks(userId, query, embeddings[index] ?? [], groupIds)),
  );
  return mergeRankings(rankings);
}

/** Top hits with their neighbouring chunks, then the remaining first-pass hits, deduplicated. */
async function buildFirstPassEvidence(userId: string, candidates: RetrievedChunk[]): Promise<RetrievedChunk[]> {
  const ranked = candidates.slice(0, FIRST_PASS_CHUNKS);
  const neighbors = await loadNeighbors(userId, ranked.slice(0, NEIGHBOR_ANCHORS));
  const ordered = [...ranked.slice(0, NEIGHBOR_ANCHORS), ...neighbors, ...ranked.slice(NEIGHBOR_ANCHORS)];
  const unique = new Map(ordered.map((chunk) => [chunk.chunkId, chunk]));
  return fitEvidenceBudget([...unique.values()]);
}

/** The retrieve, gate, first pass and second look pipeline behind answerQuestion. */
async function runPipeline(
  userId: string,
  question: string,
  groupIds: string[] | undefined,
  ai: AiProviders,
  history: ConversationTurn[],
  tracer: RagTracer,
): Promise<RagAnswer> {
  const candidates = await retrieveCandidates(userId, question, groupIds, history, ai);
  tracer.candidates(candidates);
  const library = LIBRARY_QUESTION.test(question) ? await loadLibraryOverview(userId, groupIds) : [];

  const maxSimilarity = Math.max(0, ...candidates.map((chunk) => chunk.similarity));
  const anyFtsMatch = candidates.some((chunk) => chunk.ftsMatch);
  const relevant = candidates.length > 0 && (maxSimilarity >= MIN_VECTOR_SIMILARITY || anyFtsMatch);
  tracer.gate({ maxSimilarity, minSimilarity: MIN_VECTOR_SIMILARITY, anyFtsMatch, libraryItems: library.length, passed: relevant || library.length > 0 });
  if (!relevant && !library.length)
    return abstention();

  const firstEvidence = await buildFirstPassEvidence(userId, candidates);
  const first = await answerFromEvidence({ question, evidence: [...firstEvidence, ...library], history, tracer, name: 'first' }, ai);
  if (!first.abstained)
    return first;

  // Second look: the top hits for context plus every candidate the first pass did not see.
  const seen = new Set(firstEvidence.map((chunk) => chunk.chunkId));
  const unseen = candidates.filter((chunk) => !seen.has(chunk.chunkId));
  if (!unseen.length)
    return first;
  const secondEvidence = fitEvidenceBudget([...candidates.slice(0, 1), ...unseen]);
  const second = await answerFromEvidence({ question, evidence: secondEvidence, history, tracer, name: 'second' }, ai);
  return second.abstained ? first : second;
}

/**
 * Answers a question strictly from the user's active documents (optionally limited to groupIds). Abstains
 * without calling the LLM when nothing relevant is retrieved, and takes a second look at lower-ranked chunks
 * before abstaining when the first pass found no answer. With RAG_TRACE on, every step is recorded.
 */
export async function answerQuestion(
  userId: string,
  question: string,
  groupIds: string[] | undefined,
  ai: AiProviders,
  history: ConversationTurn[] = [],
): Promise<RagAnswer> {
  const tracer = startRagTrace(question);
  const result = await tracer.run(() => runPipeline(userId, question, groupIds, ai, history, tracer));
  tracer.finish(result.answer, result.abstained, result.citations);
  return result;
}
