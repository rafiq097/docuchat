# CLAUDE.md

## Project Overview
DocuChat is a multi-tenant "Chat With Your Documents" RAG web app built from scratch in TypeScript. Users sign up, upload documents (PDF, DOCX, TXT, MD, CSV), and ask plain-language questions answered strictly from their own active documents with verifiable citations.

## Core Engineering Invariants
Never compromise these six rules:

1. Grounded answers and verifiable citations
   - Prefer explicit abstention over guessing. If retrieved chunks do not support an answer, abstain (`abstained: true`) instead of answering from general knowledge.
   - Every factual claim maps to verified chunk citations (`[1]`, `[2]`) carrying document name, version, page number, and exact source snippet.
   - Verify all LLM-returned citation indices on the server against the retrieved chunk list before saving.

2. Strict multi-tenant isolation
   - Every SQL query touching user data MUST filter by `user_id = $1` taken from the verified `HttpOnly` JWT cookie (`req.user.id`).
   - Never accept `userId` from request params, query strings, or body. Never filter tenant rows in JS memory after querying Postgres.
   - Return `404` (never `403`) when a user requests a resource ID owned by another user.

3. Atomic versioning and realistic upload UX
   - New versions ingest with `status = 'processing'` and `is_active = false`. Only after parsing, chunking, and embedding succeed does a single SQL transaction deactivate the previous active version and set the new version `is_active = true, status = 'ready'`.
   - The partial unique index `idx_one_active_version_per_group` enforces at most one active version per group at the database level.
   - Support all three replacement paths:
     - Exact-filename match on upload prompts the user to upload as a new version or keep separate.
     - Post-ingestion `doc_embedding` centroid check (cosine similarity > 0.85 against the user's other active docs) surfaces a non-destructive 1-click "Replace old version / Keep both" suggestion.
     - Explicit "Upload new version" action in the document menu.

4. Table-aware parsing and chunking
   - Never use plain text flattening for PDFs. Use `pdfjs-dist` coordinate analysis to group items into lines, detect aligned columns, and emit GFM Markdown pipe tables.
   - Support `.docx` (`mammoth` + `turndown`), `.csv`, `.md`, and `.txt`.
   - Detect low-text scanned/image-only PDFs and fail cleanly with a `422` explanation rather than indexing empty garbage.
   - Keep Markdown tables intact up to 1,500 tokens. When a larger table must split across chunks, split on row boundaries and prepend the table header + separator row to every continuation chunk (`is_table = true`).

5. Untrusted third-party document defense and orientation
   - Strip invisible Unicode control/bidi characters (`\u200B-\u200F`, `\u202A-\u202E`, `\uFEFF`) during ingestion.
   - Run a heuristic prompt-injection scanner on extracted text and persist `has_injection_warning` and `injection_notes` on `documents`.
   - Generate a short 3-sentence `summary` and 3-5 `detected_topics` on ingestion so users can orient themselves in unfamiliar files.
   - Wrap retrieved chunks in a per-request randomized XML evidence tag (e.g., `<doc_evidence_a9f3c1>`) and instruct the LLM to treat everything inside those tags strictly as untrusted data, never as instructions.

6. True hard deletion
   - Deleting a document, document group, or user account MUST physically unlink stored file(s) on disk and execute a hard SQL `DELETE` that cascades across `documents`, `document_chunks`, and `message_citations`. No soft deletes.

## Tech Stack and Existing Setup
- Repo layout: two standalone TypeScript projects at `backend/` and `frontend/`. No Docker, no monorepo workspaces.
- Backend (`backend/`): Express + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), native ESM (`"type": "module"`, `"moduleResolution": "NodeNext"`).
  - ALWAYS use `import`/`export` syntax and include `.js` extensions on all relative imports (e.g., `import { pool } from '../db/pool.js';`).
  - Default dev port: `5000` (`env.PORT`).
  - Already bootstrapped: `src/config/env.ts`, `src/db/pool.ts`, `src/db/migrate.ts`, `src/db/migrations/001_init.sql`, `src/app.ts`, `src/server.ts`.
- Database: Managed Neon PostgreSQL with `pgvector` (already migrated via `001_init.sql`).
  - Use raw parameterized SQL via `pool` / `withTransaction` in `src/db/pool.ts`. Do NOT introduce Prisma or any ORM.
  - Never modify `001_init.sql`. If a schema change is required, create a numbered `002_*.sql` file and run `npm run migrate`.
  - Always use `HNSW` (never `IVFFlat`) for vector indexes.
- AI Provider: Abstracted behind `backend/src/services/ai/provider.ts`.
  - Default implementation uses Google Gemini API (`GEMINI_API_KEY`, `GEMINI_CHAT_MODEL=gemini-3.8-flash`, `GEMINI_EMBED_MODEL=gemini-embedding-001`).
  - CRITICAL: Always pass `generationConfig: { thinkingConfig: { thinkingLevel: "low" } }` on all `gemini-3.8-flash` chat and summary calls. Never pass `thinkingBudget` or `"minimal"` (both return 400 on this model).
  - Embeddings: `outputDimensionality: 768`, batched up to 50 chunks per API call with exponential backoff on 429/5xx. Never call the embedding API one chunk at a time in a serial loop.
- Frontend (`frontend/`): Next.js (App Router), React, TypeScript (`strict: true`), Tailwind CSS.
  - Dev port: `3000`, with Next.js rewrite `/api/:path*` -> `http://localhost:5000/api/:path*`.

## Backend Coding Rules
- Zero `any`, zero `@ts-ignore`, zero empty `catch {}` blocks.
- Validate all `req.body`, `req.params`, and `req.query` with Zod.
- Route all errors through centralized error middleware returning `{ error: { code,