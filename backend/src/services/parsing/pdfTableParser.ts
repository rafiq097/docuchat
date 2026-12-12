import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { UnprocessableEntityError } from '../../errors.js';
import { toMarkdownTable } from './markdownTable.js';
import type { ParsedBlock, ParsedDocument, ParsedPage } from './types.js';

interface Glyph {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface Segment {
  text: string;
  x0: number;
  x1: number;
}

interface Line {
  segments: Segment[];
  fontSize: number;
}

const MIN_CHARS_PER_PAGE = 20;
// Items on the same baseline drift by a fraction of the font size in real-world PDFs.
const LINE_Y_TOLERANCE_EM = 0.5;
// Word spacing is roughly 0.25em; anything wider than this is treated as a column gutter.
const COLUMN_GAP_EM = 1.2;
const HEADING_SIZE_RATIO = 1.25;
const HEADING_MAX_CHARS = 120;
const COLUMN_X_TOLERANCE = 4;
// A printed page label alone on a line: "7", "xii", "Page 3", "3 of 40", "- 3 -".
const PAGE_LABEL_LINE = /^[-\u2013\s]*(page\s+)?(\d{1,4}|[ivxlcdm]{1,7})(\s*(of|\/)\s*\d{1,4})?[-\u2013\s]*$/i;

function groupIntoLines(glyphs: Glyph[]): Glyph[][] {
  const sorted = [...glyphs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Glyph[][] = [];
  for (const glyph of sorted) {
    const current = lines.at(-1);
    const anchor = current?.[0];
    if (current && anchor && Math.abs(anchor.y - glyph.y) <= anchor.fontSize * LINE_Y_TOLERANCE_EM)
      current.push(glyph);
    else
      lines.push([glyph]);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function toLine(glyphs: Glyph[]): Line {
  const fontSize = Math.max(...glyphs.map((glyph) => glyph.fontSize));
  const segments: Segment[] = [];
  for (const glyph of glyphs) {
    const previous = segments.at(-1);
    const gap = previous ? glyph.x - previous.x1 : Infinity;
    if (previous && gap < fontSize * COLUMN_GAP_EM) {
      const joiner = gap > fontSize * 0.1 && !previous.text.endsWith(' ') ? ' ' : '';
      previous.text += joiner + glyph.text;
      previous.x1 = Math.max(previous.x1, glyph.x + glyph.width);
    } else {
      segments.push({ text: glyph.text, x0: glyph.x, x1: glyph.x + glyph.width });
    }
  }
  return { segments: segments.map((segment) => ({ ...segment, text: segment.text.trim() })), fontSize };
}

function lineText(line: Line): string {
  return line.segments.map((segment) => segment.text).join(' ');
}

function detectColumns(lines: Line[]): Array<{ x0: number; x1: number }> {
  const spans = lines
    .flatMap((line) => line.segments.map(({ x0, x1 }) => ({ x0, x1 })))
    .sort((a, b) => a.x0 - b.x0);
  const columns: Array<{ x0: number; x1: number }> = [];
  for (const span of spans) {
    const last = columns.at(-1);
    if (last && span.x0 <= last.x1 + COLUMN_X_TOLERANCE)
      last.x1 = Math.max(last.x1, span.x1);
    else
      columns.push({ ...span });
  }
  return columns;
}

// Returns null when the rows do not line up into at least two consistent columns.
function buildTable(lines: Line[]): string | null {
  const columns = detectColumns(lines);
  if (columns.length < 2)
    return null;

  const rows: string[][] = [];
  for (const line of lines) {
    const cells: string[] = Array.from({ length: columns.length }, () => '');
    for (const segment of line.segments) {
      const columnIndex = columns.findIndex((column) => segment.x0 <= column.x1 + COLUMN_X_TOLERANCE);
      if (columnIndex === -1 || cells[columnIndex])
        return null;
      cells[columnIndex] = segment.text;
    }
    rows.push(cells);
  }
  return toMarkdownTable(rows);
}

/**
 * Drops a page-number header or footer (first or last line of the page). Left in, it lands mid-sentence in
 * chunk text and adds noise to both embeddings and keyword search.
 */
function dropPageLabels(lines: Line[]): Line[] {
  const isLabel = (line: Line | undefined) => line !== undefined && PAGE_LABEL_LINE.test(lineText(line).trim());
  const trimmed = isLabel(lines.at(-1)) ? lines.slice(0, -1) : lines;
  return isLabel(trimmed[0]) ? trimmed.slice(1) : trimmed;
}

function linesToBlocks(lines: Line[], bodyFontSize: number): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let textLines: string[] = [];
  const flushText = () => {
    if (textLines.length)
      blocks.push({ kind: 'text', content: textLines.join('\n') });
    textLines = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line)
      continue;

    if (line.segments.length >= 2) {
      let end = index;
      while ((lines[end + 1]?.segments.length ?? 0) >= 2)
        end++;
      const table = end > index ? buildTable(lines.slice(index, end + 1)) : null;
      if (table) {
        flushText();
        blocks.push({ kind: 'table', content: table });
        index = end;
        continue;
      }
    }

    const text = lineText(line);
    if (line.fontSize >= bodyFontSize * HEADING_SIZE_RATIO && text.length <= HEADING_MAX_CHARS) {
      flushText();
      blocks.push({ kind: 'heading', content: text });
    } else {
      textLines.push(text);
    }
  }
  flushText();
  return blocks;
}

// The most common font size by character count is treated as body text.
function findBodyFontSize(lines: Line[]): number {
  const charsBySize = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.fontSize);
    charsBySize.set(size, (charsBySize.get(size) ?? 0) + lineText(line).length);
  }
  const [bodySize] = [...charsBySize.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  return bodySize;
}

export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    verbosity: VerbosityLevel.ERRORS,
  });

  try {
    const pdf = await loadingTask.promise.catch((err: unknown) => {
      throw new UnprocessableEntityError(
        `Could not read this PDF: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    });

    const linesByPage: Line[][] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      const glyphs: Glyph[] = items.flatMap((item) =>
        'str' in item && item.str.trim()
          ? [{
              text: item.str,
              x: Number(item.transform[4]),
              y: Number(item.transform[5]),
              width: item.width,
              fontSize: item.height || Math.hypot(Number(item.transform[2]), Number(item.transform[3])),
            }]
          : [],
      );
      linesByPage.push(dropPageLabels(groupIntoLines(glyphs).map(toLine)));
      page.cleanup();
    }

    const allLines = linesByPage.flat();
    const totalChars = allLines.reduce((sum, line) => sum + lineText(line).length, 0);
    if (totalChars / pdf.numPages < MIN_CHARS_PER_PAGE)
      throw new UnprocessableEntityError(
        'This PDF has almost no extractable text and looks scanned or image-only. Run OCR on it or upload a text-based version.',
      );

    const bodyFontSize = findBodyFontSize(allLines);
    const pages: ParsedPage[] = linesByPage.map((lines, index) => ({
      pageNumber: index + 1,
      blocks: linesToBlocks(lines, bodyFontSize),
    }));
    const tableCount = pages.reduce(
      (count, page) => count + page.blocks.filter((block) => block.kind === 'table').length,
      0,
    );
    return { pages, pageCount: pdf.numPages, tableCount };
  } finally {
    await loadingTask.destroy();
  }
}
