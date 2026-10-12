import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 15000,
    maxWorkers: '100%',
    globalSetup: ['./tests/pglite-fast.ts'],
    alias: {
      '@electric-sql/pglite': fileURLToPath(new URL('./tests/pglite-fast.ts', import.meta.url)),
    },
  },
});
