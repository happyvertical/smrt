import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';

export default defineConfig({
  plugins: [smrtVitestPlugin({ verbose: true })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/import/__tests__/**/*.test.ts', 'src/import/__tests__/**/*.spec.ts'],
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['**/__tests__/**', '**/*.d.ts'],
    },
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    pool: 'forks',
  },
});
