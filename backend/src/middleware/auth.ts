import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { UnauthorizedError } from '../errors.js';

export interface AuthUser {
  id: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const AUTH_COOKIE = 'docuchat_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
};

const tokenPayloadSchema = z.object({ sub: z.uuid() });

export function setAuthCookie(res: Response, user: AuthUser): void {
  const token = jwt.sign({ email: user.email }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: SESSION_TTL_SECONDS,
    algorithm: 'HS256',
  });
  res.cookie(AUTH_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL_SECONDS * 1000 });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE, cookieOptions);
}

function readUserId(req: Request): string | null {
  const token: unknown = req.cookies?.[AUTH_COOKIE];
  if (typeof token !== 'string')
    return null;

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    const parsed = tokenPayloadSchema.safeParse(decoded);
    return parsed.success ? parsed.data.sub : null;
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError)
      return null;

    throw err;
  }
}

// The user row is re-read on every request so a deleted account cannot keep using an unexpired token.
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const userId = readUserId(req);
  if (!userId)
    throw new UnauthorizedError();

  const { rows } = await pool.query<AuthUser>('SELECT id, email FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  if (!user)
    throw new UnauthorizedError();

  req.user = user;
  next();
};

export function getAuthUser(req: Request): AuthUser {
  if (!req.user)
    throw new UnauthorizedError();
  return req.user;
}
