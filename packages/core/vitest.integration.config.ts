import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Integration suites (#6348): tests that boot real processes, pack and install
 * packages, or run a real Vite dev server. They keep every other setting of the
 * unit config (manifest registration, decorators, forks pool) and run in their
 * own CI job instead of the unit shards. Files are named
 * `*.integration.test.ts`; the unit config excludes that suffix.
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
