// Server-side citation verification for RAG answers: keeps only markers that point at evidence actually sent
// to the LLM, renumbers them 1..n, and builds the citation records saved with the message. Used by rag.ts.
import type { EvidenceItem } from './retrieval.js';

/** A verified citation; chunkId is null when it cites a document-library entry rather than a chunk. */
export interface Citation {
  index: number;
  chunkId: string | null;
  documentId: string;
  filename: string;
  version: number;
  pageNumber: number;
  snippet: string;
  similarity: number;
}

// Inline markers like [2], [1, 3] or the full-width 【2】 some models emit, also when glued to the previous word
// ("values【8】", "9.80[1]"). Code such as items[1] is protected by skipping code segments, not by this pattern.
// A following "(" is a Markdown link, not a citation.
const CITATION_MARKER = /[[【](\d+(?:\s*,\s*\d+)*)[\]】](?!\()/g;
// Fenced and inline code; citation markers are never parsed or rewritten inside these.
const CODE_SEGMENT = /(```[\s\S]*?```|`[^`\n]*`)/;
// Space left before punctuation once a marker is removed, as in "capped [9]." -> "capped .".
const SPACE_BEFORE_PUNCTUATION = /[ \t]+([.,;:!?])/g;

/** Applies a rewrite only to prose, leaving code segments untouched. split() puts code at odd indexes. */
function mapProse(text: string, rewrite: (prose: string) => string): string {
  return text
    .split(CODE_SEGMENT)
    .map((segment, index) => (index % 2 === 1 ? segment : rewrite(segment)))
    .join('');
}

/** Removes every citation marker from prose, for answers shown without citations (abstentions). */
export function stripMarkers(text: string): string {
  return mapProse(text, (prose) => prose.replace(CITATION_MARKER, '').replace(SPACE_BEFORE_PUNCTUATION, '$1')).trim();
}

/** Counts markers in prose that point at a real evidence id. */
function countValidMarkers(answer: string, evidenceCount: number): number {
  let count = 0;
  mapProse(answer, (prose) => {
    for (const match of prose.matchAll(CITATION_MARKER))
      count += (match[1] ?? '').split(',').map(Number).filter((id) => id >= 1 && id <= evidenceCount).length;
    return prose;
  });
  return count;
}

/**
 * Adds markers for the ids the model listed in cited_chunk_ids when it wrote none inline. The model already
 * committed to those sources, so the answer stays cited instead of being discarded. The markers go at the end
 * of the first paragraph (the direct answer, per the prompt), before its closing punctuation, so they never
 * dangle after a trailing table or code block.
 */
export function appendCitedIds(answer: string, citedIds: number[], evidenceCount: number): string {
  const validIds = [...new Set(citedIds)].filter((id) => id >= 1 && id <= evidenceCount);
  if (!validIds.length || countValidMarkers(answer, evidenceCount) > 0)
    return answer;
  const markers = validIds.map((id) => `[${id}]`).join('');
  const text = answer.trim();
  // The first paragraph ends at a blank line, or where a code fence, table or list begins.
  const breakAt = text.search(/\n\s*\n|\n(?=```|\||\s*[-*] |\s*\d+\. )/);
  const head = breakAt === -1 ? text : text.slice(0, breakAt);
  const tail = breakAt === -1 ? '' : text.slice(breakAt);
  const closing = /([.!?:])$/.exec(head);
  const citedHead = closing ? `${head.slice(0, -1)} ${markers}${closing[1]}` : `${head} ${markers}`;
  return citedHead + tail;
}

/** Keeps only markers that point at an evidence item and renumbers them 1..n in order of first appearance. */
export function verifyCitations(answer: string, evidence: EvidenceItem[]): { answer: string; citations: Citation[] } {
  const order: number[] = [];
  const rewritten = mapProse(answer, (prose) =>
    prose
      .replace(CITATION_MARKER, (_marker, list: string) => {
        const kept = list
          .split(',')
          .map((value) => Number(value.trim()))
          .filter((id) => id >= 1 && id <= evidence.length);
        for (const id of kept)
          if (!order.includes(id))
            order.push(id);
        return [...new Set(kept)].map((id) => `[${order.indexOf(id) + 1}]`).join('');
      })
      .replace(SPACE_BEFORE_PUNCTUATION, '$1'),
  );

  const citations = order.flatMap((originalId, position) => {
    const item = evidence[originalId - 1];
    return item
      ? [{
        index: position + 1,
        chunkId: item.chunkId,
        documentId: item.documentId,
        filename: item.filename,
        version: item.version,
        pageNumber: item.pageNumber,
        snippet: item.content,
        similarity: item.similarity,
      }]
      : [];
  });
  return { answer: rewritten.trim(), citations };
}
