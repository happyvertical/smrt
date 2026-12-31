import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.mjs', 'src/**/*.{test,spec}.ts'],
    coverage: {
      include: ['bin/**/*.mjs', 'lib/**/*.mjs', 'src/**/*.ts'],
      exclude: ['src/**/*.{test,spec}.ts'],
    },
  },
});
