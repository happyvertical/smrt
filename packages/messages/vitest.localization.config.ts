import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    include: ['src/svelte/__tests__/round34.dom.ts'],
    fileParallelism: false,
    server: { deps: { external: [/\/messages\/dist\/index\.js$/] } },
  },
});
