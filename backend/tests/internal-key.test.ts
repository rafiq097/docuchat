import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const KEY = 'test-internal-key-that-is-long-enough-123';

vi.mock('../src/config/env.js', () => ({ env: { INTERNAL_API_KEY: KEY } }));

const { requireInternalKey, INTERNAL_KEY_HEADER } = await import('../src/middleware/internalKey.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');

const app = express();
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api', requireInternalKey);
app.get('/api/auth/me', (_req, res) => res.json({ reached: true }));
app.use(errorHandler);

describe('internal key between frontend and backend', () => {
  it('refuses a request that skips the frontend', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses a wrong key', async () => {
    const res = await request(app).get('/api/auth/me').set(INTERNAL_KEY_HEADER, 'guess');
    expect(res.status).toBe(403);
  });

  it('lets the frontend proxy through', async () => {
    const res = await request(app).get('/api/auth/me').set(INTERNAL_KEY_HEADER, KEY);
    expect(res.status).toBe(200);
  });

  it('keeps the health check open', async () => {
    expect((await request(app).get('/api/health')).status).toBe(200);
  });
});
