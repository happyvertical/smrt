import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Integration suites (#6348): real `pnpm install`/`build`, spawned servers and
 * full route generation. The unit config excludes `*.integration.test.ts`; CI
 * runs these through the M5 gate parts (e2e/support/gateSpec.mjs), which plan
 * them as their own config run.
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['__tests__/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
