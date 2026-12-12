// Unit tests for server-side citation verification and follow-up rank merging (no database needed).
import { describe, expect, it } from 'vitest';
import { appendCitedIds, stripMarkers, verifyCitations } from '../src/services/ai/citations.js';
import { mergeRankings, type RetrievedChunk } from '../src/services/ai/retrieval.js';

const chunk = (id: string): RetrievedChunk => ({
  chunkId: id, documentId: 'doc', filename: 'guide.pdf', version: 1, pageNumber: 1, content: `text ${id}`, similarity: 0.7, ftsMatch: true,
});
const evidence = ['a', 'b', 'c'].map(chunk);

describe('appendCitedIds', () => {
  it('cites the first paragraph when the model listed sources but wrote no inline markers', () => {
    expect(appendCitedIds('The max_length is 2.', [1], 3)).toBe('The max_length is 2 [1].');
  });

  it('places markers before a trailing code block, never after it', () => {
    expect(appendCitedIds('The code is:\n\n```python\nqs[1]\n```', [2, 1], 3)).toBe('The code is [2][1]:\n\n```python\nqs[1]\n```');
  });

  it('leaves answers that already carry a valid inline marker unchanged and ignores unknown ids', () => {
    expect(appendCitedIds('Already cited [1].', [2], 3)).toBe('Already cited [1].');
    expect(appendCitedIds('Nothing valid.', [9], 3)).toBe('Nothing valid.');
  });
});

describe('verifyCitations', () => {
  it('accepts glued and full-width markers, drops unknown ids and renumbers in order', () => {
    const result = verifyCitations('Values【3】 and 9.80[1]. Bad [7].', evidence);
    expect(result.answer).toBe('Values[1] and 9.80[2]. Bad.');
    expect(result.citations.map((citation) => citation.chunkId)).toEqual(['c', 'a']);
  });

  it('never treats indexing inside code as a citation', () => {
    const result = verifyCitations('Use `items[2]` here [1].\n\n```\nrow[3]\n```', evidence);
    expect(result.answer).toBe('Use `items[2]` here [1].\n\n```\nrow[3]\n```');
    expect(result.citations).toHaveLength(1);
  });
});

describe('stripMarkers', () => {
  it('removes markers from prose only', () => {
    expect(stripMarkers('Not covered [1]. Keep `x[0]`.')).toBe('Not covered. Keep `x[0]`.');
  });
});

describe('mergeRankings', () => {
  it('interleaves the question and follow-up rankings without duplicates', () => {
    const merged = mergeRankings([[chunk('a'), chunk('b')], [chunk('c'), chunk('a'), chunk('d')]], 4);
    expect(merged.map((item) => item.chunkId)).toEqual(['a', 'c', 'b', 'd']);
  });
});
