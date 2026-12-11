import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { pool } from '../src/db/pool.js';

const app = createApp();
const email = `auth-${randomUUID()}@docuchat.test`;
const password = 'correct-horse-battery';

function sessionCookie(res: request.Response): string {
  const cookie = res.get('Set-Cookie')?.find((value) => value.startsWith('docuchat_session='));
  if (!cookie) throw new Error('Session cookie was not set');
  return cookie;
}

afterAll(async () => {
  const { rows } = await pool.query<{ id: string }>('DELETE FROM users WHERE email = $1 RETURNING id', [email]);
  await Promise.all(
    rows.map((row) => fs.rm(path.resolve(env.UPLOAD_DIR, row.id), { recursive: true, force: true })),
  );
  await pool.end();
});

describe('auth', () => {
  let userId = '';
  let cookie = '';

  it('signs up and sets an HttpOnly session cookie', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email, password });

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), email });
    expect(res.body.user.password_hash).toBeUndefined();
    const setCookie = sessionCookie(res);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    userId = res.body.user.id;
  });

  it('rejects a duplicate email regardless of case and whitespace', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: `  ${email.toUpperCase()} `, password });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects invalid signup input with a validation error', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a wrong password and an unknown email with the same message', async () => {
    const wrongPassword = await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: `missing-${randomUUID()}@docuchat.test`, password });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error).toEqual(unknownEmail.body.error);
  });

  it('logs in with valid credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ email, password });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: userId, email });
    cookie = sessionCookie(res);
  });

  it('returns the current user from /me only with a valid cookie', async () => {
    const authed = await request(app).get('/api/auth/me').set('Cookie', cookie);
    const anonymous = await request(app).get('/api/auth/me');
    const forged = await request(app).get('/api/auth/me').set('Cookie', 'docuchat_session=forged.token.value');

    expect(authed.status).toBe(200);
    expect(authed.body.user).toEqual({ id: userId, email });
    expect(anonymous.status).toBe(401);
    expect(forged.status).toBe(401);
  });

  it('clears the cookie on logout', async () => {
    const res = await request(app).post('/api/auth/logout').set('Cookie', cookie);

    expect(res.status).toBe(204);
    expect(sessionCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('hard-deletes the account, its rows and its stored files', async () => {
    const { rows: groups } = await pool.query<{ id: string }>(
      'INSERT INTO document_groups (user_id, name) VALUES ($1, $2) RETURNING id',
      [userId, 'notes.txt'],
    );
    const groupId = groups[0]?.id;
    const storageKey = `${userId}/${randomUUID()}.txt`;
    const filePath = path.resolve(env.UPLOAD_DIR, storageKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, 'confidential notes');
    await pool.query(
      `INSERT INTO documents (group_id, user_id, version, filename, mime_type, file_size_bytes, storage_key, sha256, status)
       VALUES ($1, $2, 1, 'notes.txt', 'text/plain', 18, $3, 'test-sha', 'ready')`,
      [groupId, userId, storageKey],
    );

    const res = await request(app).delete('/api/auth/account').set('Cookie', cookie);

    expect(res.status).toBe(204);
    await expect(fs.access(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.access(path.dirname(filePath))).rejects.toMatchObject({ code: 'ENOENT' });
    const { rowCount: userRows } = await pool.query('SELECT 1 FROM users WHERE id = $1', [userId]);
    const { rowCount: documentRows } = await pool.query('SELECT 1 FROM documents WHERE user_id = $1', [userId]);
    expect(userRows).toBe(0);
    expect(documentRows).toBe(0);

    const stale = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(stale.status).toBe(401);
  });

  it('returns the standard error shape for unknown routes and malformed JSON', async () => {
    const unknown = await request(app).get('/api/does-not-exist');
    const malformed = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');

    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('NOT_FOUND');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('BAD_REQUEST');
  });
});
