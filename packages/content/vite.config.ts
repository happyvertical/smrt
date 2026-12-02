import { svelteKitWorkspaceAliases } from './workspace-aliases.js';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
// Hand-written by design — does not use createPackageConfig (per
// docs/content/standards.md §3). Dual-mode build: when SMRT_PACKAGE_BUILD
// is unset, runs as a SvelteKit dev server (sveltekit({ preprocess: vitePreprocess(), outDir: ".svelte-kit", alias: process.env.SMRT_PACKAGE_BUILD === '1' ? {} : svelteKitWorkspaceAliases }) + smrtConsumer()
// + smrtPlugin scanning routes/ and models/). When set, builds as a
// library. createPackageConfig is library-only and would require a
// SvelteKit-aware mode toggle to absorb this pattern.

import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import {
  viteWorkspaceAliases,
  workspaceAliasPackageNames,
} from './workspace-aliases.js';

// Keep configResolved side effects in this package when Vite loads the config
// while checking a dependent workspace package (#2199).
const packageRoot = import.meta.dirname;

export default defineConfig(async ({ mode }) => {
  const isPackageBuild =
    mode === 'library' || process.env.SMRT_PACKAGE_BUILD === '1';

  // Library build mode (used by `pnpm run build`)
  if (isPackageBuild) {
    const { createPackageConfig } = await import('../../vite.config.base.js');
    // Delegate to the shared package config which handles entry points,
    // externals, dts generation, and svelte-package exclusion.
    const config = createPackageConfig('content', {
      entries: [
        'i18n/catalog',
        'body-format',
        'content-editor-assistant',
        'ui',
        'mock-smrt-client',
        'playground',
        'workbench',
        'publish-readiness',
        'server', 'i18n/catalogs'],
      svelte: 'svelte',
      dtsExclude: ['src/lib/server/**/*', 'src/routes/**/*', 'src/hooks.server.ts'],
    });
    // createPackageConfig returns a UserConfigExport; resolve it
    const resolved = typeof config === 'function' ? await (config as any)({ mode, command: 'build' }) : config;
    return resolved;
  }

  // SvelteKit dev mode (used by `pnpm run dev`)
  const { importWorkspaceModule } = await import(
    '../core/src/utils/import-workspace-module.js'
  );
  const { smrtPlugin } = await importWorkspaceModule<
    typeof import('@happyvertical/smrt-core/vite-plugin')
  >({
    packageName: '@happyvertical/smrt-core/vite-plugin',
    distEntry: 'packages/core/dist/vite-plugin.js',
    sourceEntry: 'packages/core/src/vite-plugin/index.ts',
    purpose: 'content package Vite config',
  });
  const { smrtConsumer } = await importWorkspaceModule<
    typeof import('@happyvertical/smrt-core/consumer-plugin')
  >({
    packageName: '@happyvertical/smrt-core/consumer-plugin',
    distEntry: 'packages/core/dist/consumer-plugin.js',
    sourceEntry: 'packages/core/src/consumer-plugin/index.ts',
    purpose: 'content package consumer plugin',
  });

  return {
    root: packageRoot,
    oxc: {
      decorator: {
        legacy: true,
        emitDecoratorMetadata: true,
      },
    },
    resolve: {
      alias: viteWorkspaceAliases,
    },
    optimizeDeps: {
      exclude: workspaceAliasPackageNames,
    },
    ssr: {
      noExternal: workspaceAliasPackageNames,
    },
    plugins: [
      sveltekit({ preprocess: vitePreprocess(), outDir: ".svelte-kit", alias: process.env.SMRT_PACKAGE_BUILD === '1' ? {} : svelteKitWorkspaceAliases }),
      smrtConsumer({
        projectRoot: packageRoot,
        svelteKit: true,
      }),
      smrtPlugin({
        projectRoot: packageRoot,
        include: ['src/**/*.ts'],
        exclude: ['**/*.test.ts', '**/*.spec.ts', 'src/svelte/**/*', 'src/routes/**/*', '**/*.svelte'],
        generateTypes: false,
        svelteKit: {
          enabled: true,
          routesDir: 'src/routes/api/v1',
          objectsDir: 'src/models',
        },
      }),
    ],
  };
});
