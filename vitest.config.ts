import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 15000,
    // Два воркера на агенте сборки всё ещё закрывают канал: github-log и origin-webhook
    // пересекаются и процесс умирает на ERR_IPC_CHANNEL_CLOSED. Один воркер доживает.
    maxWorkers: 1,
    globalSetup: ['./tests/pglite-fast.ts'],
    alias: {
      '@electric-sql/pglite': fileURLToPath(new URL('./tests/pglite-fast.ts', import.meta.url)),
    },
  },
});
