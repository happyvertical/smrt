import { defineConfig } from 'vitest/config';

// Integration suite (#6348): the all-package browser build. Needs `pnpm build`
// first; in CI turbo's `test:integration` task depends on `^build`.
export default defineConfig({
  test: {
    globalSetup: ['../vitest/src/test-home.global-setup.ts'],
    globals: true,
    environment: 'node',
    include: ['src/__tests__/**/*.integration.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
