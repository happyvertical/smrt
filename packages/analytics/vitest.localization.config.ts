import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  test: {
    globalSetup: ['../vitest/src/test-home.global-setup.ts'],
    environment: 'jsdom',
    include: ['src/i18n/__tests__/round17.dom.ts'],
    fileParallelism: false,
  },
});
