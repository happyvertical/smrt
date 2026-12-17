// Integration suites (#6348): tests that start real app workers, boot hosts or
// servers, or replay whole pipelines. `*.integration.test.ts` files; the default
// config excludes them. Same setup as the default config, SQLite engine, with
// the long timeouts these boots need. Run with `pnpm test:integration`.
import { defineConfig } from 'vitest/config';
import base, { INTEGRATION_TESTS } from './vitest.config.ts';

const baseTest = (base as { test?: Record<string, unknown> }).test ?? {};

export default defineConfig({
  ...base,
  test: {
    ...baseTest,
    include: [INTEGRATION_TESTS],
    exclude: ['**/node_modules/**'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
