import { UnprocessableEntityError } from '../../errors.js';
import { toMarkdownTable } from './markdownTable.js';
import type { ParsedBlock } from './types.js';

const TABLE_SEPARATOR_ROW = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;
const HEADING_LINE = /^#{1,6}\s+(.+?)\s*#*$/;

export function decodeText(buffer: Buffer): string {
  return buffer.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

export function markdownToBlocks(markdown: string): ParsedBlock[] {
  const lines = markdown.split('\n');
  const blocks: ParsedBlock[] = [];
  let textLines: string[] = [];
  const flushText = () => {
    const content = textLines.join('\n').trim();
    if (content)
      blocks.push({ kind: 'text', content });
    textLines = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    const heading = HEADING_LINE.exec(line);
    if (heading?.[1]) {
      flushText();
      blocks.push({ kind: 'heading', content: heading[1] });
      continue;
    }

    if (line.trimStart().startsWith('|') && TABLE_SEPARATOR_ROW.test(lines[index + 1]?.trim() ?? '')) {
      let end = index + 1;
      while (lines[end + 1]?.trimStart().startsWith('|'))
        end++;
      flushText();
      blocks.push({ kind: 'table', content: lines.slice(index, end + 1).map((row) => row.trim()).join('\n') });
      index = end;
      continue;
    }

    textLines.push(line);
  }
  flushText();
  return blocks;
}

// RFC 4180 style: quoted fields may contain commas, newlines and doubled quotes.
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  row.push(field);
  rows.push(row);
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

export function csvToBlocks(text: string): ParsedBlock[] {
  const rows = parseCsvRows(text);
  if (!rows.length)
    throw new UnprocessableEntityError('This CSV file has no rows');
  return [{ kind: 'table', content: toMarkdownTable(rows) }];
}

export function plainTextToBlocks(text: string): ParsedBlock[] {
  const content = text.trim();
  return content ? [{ kind: 'text', content }] : [];
}
