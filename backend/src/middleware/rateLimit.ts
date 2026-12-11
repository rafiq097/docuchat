import { ipKeyGenerator, rateLimit, type RateLimitExceededEventHandler } from 'express-rate-limit';
import { AppError } from '../errors.js';

function rejectWithAppError(message: string): RateLimitExceededEventHandler {
  return (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', message));
}

// Only failed attempts count, so normal logins never lock anyone out but password guessing does.
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rejectWithAppError('Too many failed attempts. Try again in a few minutes.'),
});

// Keyed by user so each account gets its own LLM budget regardless of shared IPs.
export const chatRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
  handler: rejectWithAppError('Too many messages. Please wait a moment.'),
});
