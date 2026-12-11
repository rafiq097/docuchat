import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../errors.js';

export const INTERNAL_KEY_HEADER = 'x-internal-key';

// Hashing first gives equal-length buffers, which timingSafeEqual requires.
const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Only the frontend proxy knows INTERNAL_API_KEY, so calls that hit the server's IP directly are refused.
 * Without a configured key (local dev, tests) every request passes.
 */
export function requireInternalKey(req: Request, _res: Response, next: NextFunction): void {
  if (!env.INTERNAL_API_KEY)
    return next();

  const provided = req.get(INTERNAL_KEY_HEADER) ?? '';
  if (!timingSafeEqual(digest(provided), digest(env.INTERNAL_API_KEY)))
    return next(new AppError(403, 'FORBIDDEN', 'Direct API access is not allowed.'));

  next();
}
