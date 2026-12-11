import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { ConflictError, UnauthorizedError } from '../errors.js';
import {
  type AuthUser,
  clearAuthCookie,
  getAuthUser,
  requireAuth,
  setAuthCookie,
} from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/rateLimit.js';
import { deleteStoredFile, deleteUserDirectory } from '../services/storage/localDisk.js';

const BCRYPT_ROUNDS = 12;

// Compared against when the email is unknown so response time does not reveal which emails exist.
const UNKNOWN_USER_HASH = bcrypt.hashSync('unknown-user-placeholder', BCRYPT_ROUNDS);

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

const signupSchema = z.object({
  email: emailSchema,
  // bcrypt ignores input beyond 72 bytes
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(72),
});

export const authRouter = Router();

authRouter.post('/signup', authRateLimiter, async (req, res) => {
  const { email, password } = signupSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const { rows } = await pool.query<AuthUser>(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email`,
    [email, passwordHash],
  );
  const user = rows[0];
  if (!user)
    throw new ConflictError('An account with this email already exists');

  setAuthCookie(res, user);
  res.status(201).json({ user });
});

authRouter.post('/login', authRateLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  const { rows } = await pool.query<AuthUser & { password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email],
  );
  const row = rows[0];
  const passwordMatches = await bcrypt.compare(password, row?.password_hash ?? UNKNOWN_USER_HASH);
  if (!row || !passwordMatches)
    throw new UnauthorizedError('Invalid email or password');

  const user: AuthUser = { id: row.id, email: row.email };
  setAuthCookie(res, user);
  res.json({ user });
});

authRouter.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: getAuthUser(req) });
});

authRouter.delete('/account', requireAuth, async (req, res) => {
  const { id: userId } = getAuthUser(req);

  const { rows } = await pool.query<{ storage_key: string }>(
    'SELECT storage_key FROM documents WHERE user_id = $1',
    [userId],
  );
  await Promise.all(rows.map((row) => deleteStoredFile(row.storage_key)));
  // Also clears files from uploads that never got a documents row (e.g. a crash mid-upload).
  await deleteUserDirectory(userId);
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);

  clearAuthCookie(res);
  res.status(204).end();
});
