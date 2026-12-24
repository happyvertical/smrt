import { defineConfig } from 'vitest/config';
import base from '../vitest.config';

/** Real models, on this computer only. Never part of a test run. */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['evals/**/*.eval.ts'],
    exclude: ['**/node_modules/**'],
    testTimeout: 3_600_000,
    hookTimeout: 600_000,
  },
});
