// Opt-in RAG trace for local debugging (RAG_TRACE=true): for each question it records the retrieval candidates
// with their vector and keyword ranks, the relevance gate, the evidence sent to the LLM on each pass, the raw
// LLM JSON, the model that answered and the final verified answer. Writes one JSON file per question to
// RAG_TRACE_DIR and prints a short table to the console. Used by rag.ts and groq.ts; a no-op when disabled.
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env.js';
import { estimateTokens } from '../chunking/tableAwareChunker.js';
import type { EvidenceItem, RetrievedChunk } from './retrieval.js';

/** One chunk as seen by the trace: its position, scores and full text. */
interface TraceChunk {
  position: number;
  chunkId: string | null;
  chunkIndex: number | null;
  page: number;
  similarity: number;
  vectorRank: number | null;
  ftsRank: number | null;
  fusedScore: number | null;
  ftsMatch: boolean;
  tokens: number;
  content: string;
}

/** One LLM call: which evidence it saw, what it returned raw, and what survived citation checks. */
interface TracePass {
  name: 'first' | 'second';
  evidence: TraceChunk[];
  evidenceTokens: number;
  rawLlm?: unknown;
  verifiedAnswer?: string;
  citationCount?: number;
  abstained?: boolean;
}

interface TraceRecord {
  question: string;
  startedAt: string;
  durationMs?: number;
  models: string[];
  candidates: TraceChunk[];
  gate?: { maxSimilarity: number; minSimilarity: number; anyFtsMatch: boolean; libraryItems: number; passed: boolean };
  passes: TracePass[];
  final?: { answer: string; abstained: boolean; citations: { index: number; page: number; chunkId: string | null }[] };
}

// The console table shows this much of each chunk; the JSON file keeps the full text.
const PREVIEW_CHARS = 70;
// File names keep a short readable slug of the question.
const SLUG_CHARS = 40;

const activeTrace = new AsyncLocalStorage<RagTracer>();

function toTraceChunk(item: EvidenceItem | RetrievedChunk, position: number): TraceChunk {
  const ranked = item as Partial<RetrievedChunk>;
  return {
    position,
    chunkId: item.chunkId,
    chunkIndex: ranked.chunkIndex ?? null,
    page: item.pageNumber,
    similarity: Number(item.similarity.toFixed(4)),
    vectorRank: ranked.vectorRank ?? null,
    ftsRank: ranked.ftsRank ?? null,
    fusedScore: ranked.fusedScore === undefined ? null : Number(ranked.fusedScore.toFixed(5)),
    ftsMatch: item.ftsMatch,
    tokens: estimateTokens(item.content),
    content: item.content,
  };
}

function printChunkTable(title: string, chunks: TraceChunk[]): void {
  console.info(`[rag-trace] ${title}`);
  console.table(chunks.map((chunk) => ({
    pos: chunk.position,
    idx: chunk.chunkIndex,
    page: chunk.page,
    sim: chunk.similarity,
    vRank: chunk.vectorRank,
    ftsRank: chunk.ftsRank,
    rrf: chunk.fusedScore,
    tokens: chunk.tokens,
    text: chunk.content.replace(/\s+/g, ' ').slice(0, PREVIEW_CHARS),
  })));
}

/** Collects one question's trace. Every method does nothing when tracing is off. */
export class RagTracer {
  private readonly record: TraceRecord;
  private readonly startedMs = Date.now();

  constructor(question: string, private readonly enabled: boolean) {
    this.record = { question, startedAt: new Date().toISOString(), models: [], candidates: [], passes: [] };
  }

  /** Runs the pipeline with this tracer reachable from provider code (see noteModelUsed). */
  run<T>(work: () => Promise<T>): Promise<T> {
    return this.enabled ? activeTrace.run(this, work) : work();
  }

  candidates(chunks: RetrievedChunk[]): void {
    if (!this.enabled)
      return;
    this.record.candidates = chunks.map((chunk, index) => toTraceChunk(chunk, index + 1));
    printChunkTable(`"${this.record.question}" - ${chunks.length} candidates after fusion`, this.record.candidates);
  }

  gate(details: NonNullable<TraceRecord['gate']>): void {
    if (!this.enabled)
      return;
    this.record.gate = details;
    console.info('[rag-trace] relevance gate', details);
  }

  /** Records the evidence for a pass and returns a handle to attach the LLM result to it. */
  pass(name: TracePass['name'], evidence: EvidenceItem[]): TracePass | null {
    if (!this.enabled)
      return null;
    const chunks = evidence.map((item, index) => toTraceChunk(item, index + 1));
    const entry: TracePass = { name, evidence: chunks, evidenceTokens: chunks.reduce((sum, chunk) => sum + chunk.tokens, 0) };
    this.record.passes.push(entry);
    printChunkTable(`${name} pass evidence (${entry.evidenceTokens} tokens, ids as the LLM saw them)`, chunks);
    return entry;
  }

  model(name: string): void {
    if (this.enabled)
      this.record.models.push(name);
  }

  /** Stores the final answer and writes the trace file. */
  finish(answer: string, abstained: boolean, citations: { index: number; pageNumber: number; chunkId: string | null }[]): void {
    if (!this.enabled)
      return;
    this.record.durationMs = Date.now() - this.startedMs;
    this.record.final = { answer, abstained, citations: citations.map((citation) => ({ index: citation.index, page: citation.pageNumber, chunkId: citation.chunkId })) };
    mkdirSync(env.RAG_TRACE_DIR, { recursive: true });
    const slug = this.record.question.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, SLUG_CHARS).replace(/-+$/, '');
    const file = path.join(env.RAG_TRACE_DIR, `${this.record.startedAt.replace(/[:.]/g, '-')}-${slug}.json`);
    writeFileSync(file, JSON.stringify(this.record, null, 2));
    console.info(`[rag-trace] ${abstained ? 'ABSTAINED' : 'answered'} by ${this.record.models.join(' -> ') || 'no LLM call'} in ${this.record.durationMs} ms; trace saved to ${file}`);
  }
}

/** Starts a trace for one question; inert unless RAG_TRACE is on. */
export function startRagTrace(question: string): RagTracer {
  return new RagTracer(question, env.RAG_TRACE);
}

/** Lets an LLM provider report which model produced the answer for the question being traced. */
export function noteModelUsed(model: string): void {
  activeTrace.getStore()?.model(model);
}
