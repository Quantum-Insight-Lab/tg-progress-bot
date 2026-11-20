import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 15000,
    // Сто воркеров сразу на агенте сборки убивают процесс: канал воркера закрывается.
    maxWorkers: 2,
    globalSetup: ['./tests/pglite-fast.ts'],
    alias: {
      '@electric-sql/pglite': fileURLToPath(new URL('./tests/pglite-fast.ts', import.meta.url)),
    },
  },
});
