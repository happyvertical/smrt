import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    include: ['tests/localization/case-localization.dom.ts'],
    fileParallelism: false,
    server: { deps: { external: [/\/support\/dist\/index\.js$/] } },
  },
});
