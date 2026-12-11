import { setTimeout as sleep } from 'node:timers/promises';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { recoverStuckDocuments } from './services/ingestion/ingestDocument.js';

const STARTUP_DB_ATTEMPTS = 5;
const STARTUP_DB_RETRY_MS = 3000;

/** Neon can take several seconds to wake from idle, so the first query is retried instead of crashing the server. */
async function recoverWithRetry(): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await recoverStuckDocuments();
    } catch (err) {
      if (attempt >= STARTUP_DB_ATTEMPTS)
        throw err;
      console.warn(`Database not reachable yet (attempt ${attempt}/${STARTUP_DB_ATTEMPTS}), retrying in ${STARTUP_DB_RETRY_MS / 1000}s`);
      await sleep(STARTUP_DB_RETRY_MS);
    }
  }
}

const recovered = await recoverWithRetry();
if (recovered)
  console.log(`Marked ${recovered} interrupted document(s) as failed`);

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT}`);
});
