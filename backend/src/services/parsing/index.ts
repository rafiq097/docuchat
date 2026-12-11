import path from 'node:path';
import { UnprocessableEntityError } from '../../errors.js';
import { docxToBlocks } from './docxParser.js';
import { parsePdf } from './pdfTableParser.js';
import { csvToBlocks, decodeText, markdownToBlocks, plainTextToBlocks } from './textParser.js';
import type { ParsedBlock, ParsedDocument } from './types.js';

export type { ParsedBlock, ParsedDocument, ParsedPage } from './types.js';

type DocumentFormat = 'pdf' | 'docx' | 'csv' | 'md' | 'txt';

const FORMAT_BY_EXTENSION: Record<string, DocumentFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.csv': 'csv',
  '.md': 'md',
  '.markdown': 'md',
  '.txt': 'txt',
};

const FORMAT_BY_MIME: Record<string, DocumentFormat> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'text/plain': 'txt',
};

async function extractBlocks(format: Exclude<DocumentFormat, 'pdf'>, buffer: Buffer): Promise<ParsedBlock[]> {
  switch (format) {
    case 'docx':
      return docxToBlocks(buffer);
    case 'csv':
      return csvToBlocks(decodeText(buffer));
    case 'md':
      return markdownToBlocks(decodeText(buffer));
    case 'txt':
      return plainTextToBlocks(decodeText(buffer));
  }
}

export async function parseDocument(buffer: Buffer, mimeType: string, filename: string): Promise<ParsedDocument> {
  const format = FORMAT_BY_EXTENSION[path.extname(filename).toLowerCase()] ?? FORMAT_BY_MIME[mimeType];
  if (!format)
    throw new UnprocessableEntityError('Unsupported file type. Upload a PDF, DOCX, CSV, MD or TXT file.');

  if (format === 'pdf')
    return parsePdf(buffer);

  // Non-PDF formats have no reliable page boundaries, so everything is reported as page 1.
  const blocks = await extractBlocks(format, buffer);
  if (!blocks.length)
    throw new UnprocessableEntityError('This file has no extractable text.');

  return {
    pages: [{ pageNumber: 1, blocks }],
    pageCount: 1,
    tableCount: blocks.filter((block) => block.kind === 'table').length,
  };
}
