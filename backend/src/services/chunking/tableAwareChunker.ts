import type { ParsedPage } from '../parsing/index.js';

export interface Chunk {
  chunkIndex: number;
  content: string;
  pageNumber: number;
  sectionHeading: string | null;
  isTable: boolean;
  tokenEstimate: number;
}

interface ProseUnit {
  text: string;
  separator: string;
  tokens: number;
  pageNumber: number;
}

const PROSE_TARGET_TOKENS = 600;
const PROSE_OVERLAP_TOKENS = 100;
const TABLE_MAX_TOKENS = 1500;

// Roughly 4 characters per token for English text; close enough for sizing chunks.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function splitByWords(text: string, maxTokens: number): string[] {
  const words = text.split(/\s+/);
  const pieces: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && estimateTokens(candidate) > maxTokens) {
      pieces.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current)
    pieces.push(current);
  return pieces;
}

// Long lines are broken into sentences so overlap can carry a few sentences instead of a whole paragraph.
function splitLongLine(line: string): string[] {
  if (estimateTokens(line) <= PROSE_OVERLAP_TOKENS)
    return [line];
  return line
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentence) =>
      estimateTokens(sentence) > PROSE_TARGET_TOKENS ? splitByWords(sentence, PROSE_TARGET_TOKENS) : [sentence],
    );
}

function toProseUnits(text: string, pageNumber: number): ProseUnit[] {
  const units: ProseUnit[] = [];
  let separator = '\n\n';
  for (const line of text.split('\n')) {
    const trimmed = line.trimEnd();
    if (!trimmed.trim()) {
      separator = '\n\n';
      continue;
    }
    splitLongLine(trimmed).forEach((piece, index) => {
      units.push({ text: piece, separator: index === 0 ? separator : ' ', tokens: estimateTokens(piece), pageNumber });
    });
    separator = '\n';
  }
  return units;
}

function joinUnits(units: ProseUnit[]): string {
  return units.map((unit, index) => (index === 0 ? unit.text : unit.separator + unit.text)).join('');
}

function sumTokens(units: ProseUnit[]): number {
  return units.reduce((sum, unit) => sum + unit.tokens, 0);
}

function splitTable(table: string): string[] {
  if (estimateTokens(table) <= TABLE_MAX_TOKENS)
    return [table];

  const [header = '', separator = '', ...rows] = table.split('\n');
  const prefix = `${header}\n${separator}`;
  const parts: string[] = [];
  let currentRows: string[] = [];
  for (const row of rows) {
    const candidate = [prefix, ...currentRows, row].join('\n');
    // A single row larger than the limit is kept whole rather than cut mid-row.
    if (currentRows.length && estimateTokens(candidate) > TABLE_MAX_TOKENS) {
      parts.push([prefix, ...currentRows].join('\n'));
      currentRows = [];
    }
    currentRows.push(row);
  }
  if (currentRows.length)
    parts.push([prefix, ...currentRows].join('\n'));
  return parts;
}

export function chunkDocument(pages: ParsedPage[]): Chunk[] {
  const chunks: Chunk[] = [];
  let sectionHeading: string | null = null;
  let buffer: ProseUnit[] = [];

  const pushChunk = (content: string, pageNumber: number, isTable: boolean) => {
    chunks.push({
      chunkIndex: chunks.length,
      content,
      pageNumber,
      sectionHeading,
      isTable,
      tokenEstimate: estimateTokens(content),
    });
  };

  // The heading is repeated at the top of each prose chunk so every chunk carries its section context.
  const flushProse = () => {
    const first = buffer[0];
    if (first) {
      const body = joinUnits(buffer);
      pushChunk(sectionHeading ? `${sectionHeading}\n\n${body}` : body, first.pageNumber, false);
    }
    buffer = [];
  };

  const addProseUnit = (unit: ProseUnit) => {
    if (buffer.length && sumTokens(buffer) + unit.tokens > PROSE_TARGET_TOKENS) {
      const emitted = buffer;
      flushProse();
      let overlapStart = emitted.length;
      while (overlapStart > 0 && sumTokens(emitted.slice(overlapStart - 1)) <= PROSE_OVERLAP_TOKENS)
        overlapStart--;
      const overlap = emitted.slice(overlapStart);
      if (sumTokens(overlap) + unit.tokens <= PROSE_TARGET_TOKENS)
        buffer = overlap;
    }
    buffer.push(unit);
  };

  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind === 'table') {
        flushProse();
        for (const part of splitTable(block.content))
          pushChunk(part, page.pageNumber, true);
      } else if (block.kind === 'heading') {
        flushProse();
        sectionHeading = block.content;
      } else {
        toProseUnits(block.content, page.pageNumber).forEach(addProseUnit);
      }
    }
  }
  flushProse();
  return chunks;
}
