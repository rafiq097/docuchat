// Dev tool: shows exactly what DocuChat ingestion extracts from a file, without uploading it. Writes the parsed
// blocks per page and the final chunks (as stored in document_chunks) to Markdown files for inspection.
// Usage: npm run inspect -- <file> [outputDir]   (default outputDir: ./inspect-output)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chunkDocument } from '../services/chunking/tableAwareChunker.js';
import { sanitizePages } from '../services/ingestion/ingestDocument.js';
import { parseDocument } from '../services/parsing/index.js';

/** Parses and chunks one file the same way ingestion does and writes parsed.md and chunks.md. */
async function inspectDocument(filePath: string, outputDir: string): Promise<void> {
  const parsed = await parseDocument(readFileSync(filePath), '', path.basename(filePath));
  const { pages } = sanitizePages(parsed.pages);
  const chunks = chunkDocument(pages);

  const parsedText = pages
    .map((page) => `\n===== PAGE ${page.pageNumber} =====\n` + page.blocks.map((block) => `--[${block.kind}]--\n${block.content}`).join('\n'))
    .join('\n');
  const chunkText = chunks
    .map((chunk) => `\n===== CHUNK ${chunk.chunkIndex} | page ${chunk.pageNumber} | table ${chunk.isTable} | ${chunk.tokenEstimate} tokens | heading: ${chunk.sectionHeading ?? '-'} =====\n${chunk.content}`)
    .join('\n');

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, 'parsed.md'), parsedText);
  writeFileSync(path.join(outputDir, 'chunks.md'), chunkText);

  const tableBlocks = pages.flatMap((page) => page.blocks).filter((block) => block.kind === 'table').length;
  console.info(`${parsed.pageCount} pages, ${tableBlocks} table blocks, ${chunks.length} chunks (${chunks.filter((chunk) => chunk.isTable).length} table chunks)`);
  console.info(`Wrote ${path.resolve(outputDir, 'parsed.md')} and chunks.md`);
}

const [filePath, outputDir = './inspect-output'] = process.argv.slice(2);
if (!filePath) {
  console.error('Usage: npm run inspect -- <file> [outputDir]');
  process.exit(1);
}
await inspectDocument(filePath, outputDir);
process.exit(0);
