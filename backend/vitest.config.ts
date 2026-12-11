// Vitest settings for the backend test suite.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests call the API directly, so the frontend's shared key from .env is switched off here.
    env: { INTERNAL_API_KEY: '' },
  },
});
