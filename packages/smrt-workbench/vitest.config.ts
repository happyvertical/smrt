import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';

export default defineConfig({
  plugins: [smrtVitestPlugin({ verbose: true }), svelte()],
  resolve: { dedupe: ['svelte'] },
  test: {
    // One test file at a time: keeps concurrent agent worktrees within memory (TESTING_STANDARD.md, standards.md).
    fileParallelism: false,
    include: [
      'src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}',
      'e2e/round69/*.ssr.test.ts',
    ],
    coverage: {
      include: ['src/**/*.{ts,svelte}'],
      exclude: ['**/*.d.ts', '**/__tests__/**', '**/*.{test,spec}.ts'],
    },
    exclude: ['host/**'],
  },
});
