import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit({ preprocess: vitePreprocess() })],
  // One smrt-ui (and one Svelte) for the tests as for the app: a linked
  // smrt-svelte (vite.config.ts's local aliases, a QA override) would
  // otherwise bring its own copy, and contexts set by one are invisible to
  // the other ("Theme context not found").
  resolve: { dedupe: ['svelte', '@happyvertical/smrt-ui'] },
  test: {
    globalSetup: ['../vitest/src/test-home.global-setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['tests/**/*.test.ts', 'tests/**/*.spec.ts'],
          exclude: ['tests/**/*.dom.test.ts', 'tests/**/*.dom.spec.ts'],
        },
      },
      {
        // `*.dom.test.ts` mount components: a DOM and Svelte's browser build.
        extends: true,
        resolve: { conditions: ['browser'] },
        test: {
          name: 'dom',
          include: ['tests/**/*.dom.test.ts', 'tests/**/*.dom.spec.ts'],
          environment: 'happy-dom',
          // Full-shell mount/reset/remount scenarios use an integration budget.
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
    ],
  },
});
