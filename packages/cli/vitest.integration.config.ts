import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Integration suites (#6348): tests that spawn real child processes or servers.
 * Same settings as the unit config, but only `*.integration.test.ts` files,
 * which the unit config excludes.
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
