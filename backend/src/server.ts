import { env } from './config/env.js';
import { createApp } from './app.js';
import { recoverStuckDocuments } from './services/ingestion/ingestDocument.js';

const recovered = await recoverStuckDocuments();
if (recovered)
  console.log(`Marked ${recovered} interrupted document(s) as failed`);

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`Server running on http://localhost:${env.PORT}`);
});
