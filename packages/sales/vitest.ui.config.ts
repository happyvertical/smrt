import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  test: {
    globalSetup: ['../vitest/src/test-home.global-setup.ts'],
    globals: true,
    environment: 'jsdom',
    include: ['src/i18n/__tests__/helpers.test.ts', 'src/i18n/__tests__/components.test.ts', 'src/svelte/__tests__/lead-components.test.ts', 'src/svelte/__tests__/seller-governance-components.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    pool: 'forks',
  },
});
