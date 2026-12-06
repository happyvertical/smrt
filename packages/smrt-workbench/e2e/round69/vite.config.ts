import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte()],
  resolve: { dedupe: ['svelte'] },
  test: { include: ['e2e/round69/*.ssr.test.ts'], environment: 'node' },
});
