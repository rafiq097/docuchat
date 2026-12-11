import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requireInternalKey } from './middleware/internalKey.js';
import { authRouter } from './routes/auth.js';
import { createChatsRouter } from './routes/chats.js';
import { createDocumentsRouter, documentGroupsRouter } from './routes/documents.js';
import { createAiProviders } from './services/ai/index.js';
import type { AiProviders } from './services/ai/provider.js';

export function createApp(ai: AiProviders = createAiProviders()) {
  const app = express();

  app.set('trust proxy', 1); // Required behind Caddy reverse proxy on EC2
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      const { rows } = await pool.query<{ extversion: string }>(
        "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
      );
      res.json({
        status: 'ok',
        db: 'connected',
        pgvector: rows[0]?.extversion ?? 'missing',
      });
    } catch (err) {
      console.error('Health check failed:', err);
      res.status(503).json({ status: 'error', db: 'disconnected' });
    }
  });

  // Health stays open for uptime checks; everything after it needs the frontend's key.
  app.use('/api', requireInternalKey);
  app.use('/api/auth', authRouter);
  app.use('/api/documents', createDocumentsRouter(ai));
  app.use('/api/document-groups', documentGroupsRouter);
  app.use('/api/chats', createChatsRouter(ai));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}