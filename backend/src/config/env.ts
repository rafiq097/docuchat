import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    // Proxies in front of the server: 1 for Vercel alone, 2 for Vercel then Caddy on EC2. Used to read the real client IP.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    CORS_ORIGIN: z.string().default('http://localhost:3000'),
    UPLOAD_DIR: z.string().default('./uploads'),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_CHAT_MODEL: z.string().default('gemini-3.8-flash'),
    GEMINI_EMBED_MODEL: z.string().default('gemini-embedding-001'),
    GROQ_API_KEY: z.string().optional(),
    // Shared secret the frontend proxy sends on every /api call. Required in production.
    // A blank value (as copied from .env.example) counts as unset.
    INTERNAL_API_KEY: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z.string().min(32, 'INTERNAL_API_KEY must be at least 32 characters').optional(),
    ),
    // Ordered fallback list, tried left to right before Gemini.
    GROQ_CHAT_MODELS: z.string().default('openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b'),
    // Local debugging: log retrieval candidates, evidence and raw LLM output per question (see ragTrace.ts).
    // Only the exact string "true" enables it, so "false" or a blank value stays off.
    RAG_TRACE: z.preprocess((value) => value === 'true', z.boolean()),
    RAG_TRACE_DIR: z.string().default('./rag-traces'),
}).refine((value) => value.NODE_ENV !== 'production' || Boolean(value.INTERNAL_API_KEY), {
    message: 'INTERNAL_API_KEY is required in production',
    path: ['INTERNAL_API_KEY'],
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
    console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}

export const env = parsed.data;