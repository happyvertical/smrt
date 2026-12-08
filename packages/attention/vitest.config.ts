import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from "../vitest/src/index.ts";

export default defineConfig({
  // Attention has no SMRT models or generated manifest.
  plugins: [smrtVitestPlugin({ generateManifest: false }), svelte()],
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.svelte'],
      exclude: ['src/__tests__/**'],
    },
  },
});
