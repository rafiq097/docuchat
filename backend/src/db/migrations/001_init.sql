CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE document_groups (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_doc_groups_user ON document_groups(user_id);


CREATE TABLE documents (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id               UUID NOT NULL REFERENCES document_groups(id) ON DELETE CASCADE,
  user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version                INT NOT NULL CHECK (version >= 1),
  filename               TEXT NOT NULL,
  mime_type              TEXT NOT NULL,
  file_size_bytes        BIGINT NOT NULL,
  storage_key            TEXT NOT NULL,
  sha256                 TEXT NOT NULL,
  page_count             INT NOT NULL DEFAULT 0,
  table_count            INT NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL CHECK (status IN ('processing', 'ready', 'failed')),
  error_message          TEXT,
  is_active              BOOLEAN NOT NULL DEFAULT false,
  summary                TEXT,
  detected_topics        TEXT[] NOT NULL DEFAULT '{}',
  has_injection_warning  BOOLEAN NOT NULL DEFAULT false,
  injection_notes        TEXT,
  doc_embedding          vector(768),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, version)
);

CREATE UNIQUE INDEX idx_one_active_version_per_group ON documents(group_id) WHERE is_active = true;
CREATE INDEX idx_documents_user_active ON documents(user_id, is_active);


CREATE TABLE document_chunks (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id      UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chunk_index      INT NOT NULL,
  page_number      INT NOT NULL,
  section_heading  TEXT,
  is_table         BOOLEAN NOT NULL DEFAULT false,
  content          TEXT NOT NULL,
  token_estimate   INT NOT NULL,
  embedding        vector(768) NOT NULL,
  tsv              tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_chunks_user_doc ON document_chunks(user_id, document_id);
CREATE INDEX idx_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX idx_chunks_tsv_gin ON document_chunks USING gin (tsv);


CREATE TABLE chat_threads (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'New Chat',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_threads_user ON chat_threads(user_id, updated_at DESC);

CREATE TABLE chat_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content     TEXT NOT NULL,
  abstained   BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE message_citations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id       UUID NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  document_id      UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_id         UUID REFERENCES document_chunks(id) ON DELETE CASCADE,
  citation_index   INT NOT NULL,
  filename_label   TEXT NOT NULL,
  version_label    INT NOT NULL,
  page_number      INT NOT NULL,
  snippet          TEXT NOT NULL,
  similarity_score REAL NOT NULL
);

CREATE INDEX idx_citations_message ON message_citations(message_id);
CREATE INDEX idx_messages_thread ON chat_messages(thread_id, created_at DESC, id DESC);
CREATE INDEX idx_citations_document ON message_citations(document_id);