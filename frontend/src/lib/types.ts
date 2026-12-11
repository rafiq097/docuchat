export interface User {
  id: string;
  email: string;
}

export type DocumentStatus = "processing" | "ready" | "failed";

export interface DocumentVersion {
  id: string;
  groupId: string;
  version: number;
  filename: string;
  mimeType: string;
  fileSizeBytes: number;
  pageCount: number | null;
  tableCount: number | null;
  status: DocumentStatus;
  errorMessage: string | null;
  isActive: boolean;
  summary: string | null;
  detectedTopics: string[];
  hasInjectionWarning: boolean;
  injectionNotes: string | null;
  createdAt: string;
}

export interface DocumentGroup {
  id: string;
  name: string;
  createdAt: string;
  activeVersion: DocumentVersion | null;
  versions: DocumentVersion[];
  possibleDuplicateOf: { groupId: string; name: string; similarity: number } | null;
}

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

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  abstained: boolean;
  createdAt: string;
  citations: Citation[];
}

export interface Thread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadPage {
  thread: Thread;
  messages: Message[];
  hasMore: boolean;
  nextCursor: string | null;
}
