import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { smrtVitestPlugin } from '../vitest/src/index.ts';

/**
 * Two projects, as in smrt-prompts: the server suites run against
 * `@happyvertical/smrt-core`'s Node entry, while the `./svelte` component
 * suites need Svelte's `browser` condition so `mount`/`unmount` resolve to the
 * client runtime under jsdom. Applied globally, that condition would send
 * smrt-core to its browser build.
 */
export default defineConfig({
  test: {
    globals: true,
    testTimeout: 30000,
    fileParallelism: false,
    pool: 'forks',
    projects: [
      {
        plugins: [smrtVitestPlugin(), svelte()],
        test: {
          name: 'server',
          globals: true,
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
          exclude: ['src/svelte/**'],
          testTimeout: 30000,
          // Hooks never inherit testTimeout; manifest generation happens in setup.
          hookTimeout: 30000,
          fileParallelism: false,
          pool: 'forks',
        },
      },
      {
        plugins: [svelte()],
        resolve: {
          conditions: ['browser'],
        },
        test: {
          name: 'svelte',
          globals: true,
          environment: 'jsdom',
          include: ['src/svelte/**/*.test.ts', 'src/svelte/**/*.spec.ts'],
          testTimeout: 30000,
          hookTimeout: 30000,
          fileParallelism: false,
          pool: 'forks',
        },
      },
    ],
  },
});
