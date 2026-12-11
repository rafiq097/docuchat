import mammoth from 'mammoth';
import TurndownService from 'turndown';
import { UnprocessableEntityError } from '../../errors.js';
import { toMarkdownTable } from './markdownTable.js';
import { markdownToBlocks } from './textParser.js';
import type { ParsedBlock } from './types.js';

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });

turndown.addRule('gfmTable', {
  filter: 'table',
  replacement: (_content, node) => {
    const rows = Array.from(node.querySelectorAll('tr')).map((row) =>
      Array.from(row.querySelectorAll('th, td')).map((cell) => cell.textContent ?? ''),
    );
    return rows.length ? `\n\n${toMarkdownTable(rows)}\n\n` : '';
  },
});

export async function docxToBlocks(buffer: Buffer): Promise<ParsedBlock[]> {
  const { value: html } = await mammoth.convertToHtml({ buffer }).catch((err: unknown) => {
    throw new UnprocessableEntityError(
      `Could not read this DOCX file: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  });
  return markdownToBlocks(turndown.turndown(html));
}
