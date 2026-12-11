export interface ParsedBlock {
  kind: 'heading' | 'text' | 'table';
  content: string;
}

export interface ParsedPage {
  pageNumber: number;
  blocks: ParsedBlock[];
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
  tableCount: number;
}
