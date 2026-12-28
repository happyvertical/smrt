import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { smrtPlaygroundVitePlugin } from '@happyvertical/smrt-playground/vite';

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createWorkspacePackageAliases() {
  const packagesDir = resolve(__dirname, '../..');
  const aliases: { find: RegExp; replacement: string }[] = [];

  for (const packageDirName of readdirSync(packagesDir)) {
    const packageDir = join(packagesDir, packageDirName);
    const packageJsonPath = join(packageDir, 'package.json');

    if (!existsSync(packageJsonPath)) {
      continue;
    }

    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const packageName = packageJson.name;
    if (
      typeof packageName !== 'string' ||
      (!packageName.startsWith('@happyvertical/smrt-') &&
        packageName !== '@happyvertical/smrter')
    ) {
      continue;
    }

    const srcIndexPath = join(packageDir, 'src', 'index.ts');
    if (existsSync(srcIndexPath)) {
      aliases.push({
        find: new RegExp(`^${escapeRegex(packageName)}$`),
        replacement: srcIndexPath,
      });
    }

    const svelteIndexPath = join(packageDir, 'src', 'svelte', 'index.ts');
    if (existsSync(svelteIndexPath)) {
      aliases.push({
        find: new RegExp(`^${escapeRegex(packageName)}/svelte$`),
        replacement: svelteIndexPath,
      });
    }
  }

  return aliases.sort(
    (left, right) => right.find.source.length - left.find.source.length,
  );
}

const workspacePackageAliases = createWorkspacePackageAliases();

export default defineConfig({
  esbuild: {
    // Workspace playground modules should not depend on each child package's
    // local `.svelte-kit` state just to transpile TypeScript metadata files.
    tsconfigRaw: JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        useDefineForClassFields: false,
      },
    }),
  },
  resolve: {
    alias: [
      ...workspacePackageAliases,
      {
        find: /^@happyvertical\/smrt-playground\/svelte$/,
        replacement: resolve(__dirname, '../src/svelte/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-playground\/vite$/,
        replacement: resolve(__dirname, '../src/vite.ts'),
      },
      {
        find: /^@happyvertical\/smrt-playground$/,
        replacement: resolve(__dirname, '../src/index.ts'),
      },
      {
        // Playground entries are loaded from workspace source, so subpaths
        // introduced by a source entry must not fall back to an unbuilt dist.
        find: /^@happyvertical\/smrt-svelte\/board$/,
        replacement: resolve(
          __dirname,
          '../../smrt-svelte/src/components/board/index.ts',
        ),
      },
      {
        // The theme gallery route composes the app shell from workspace source.
        find: /^@happyvertical\/smrt-svelte\/app$/,
        replacement: resolve(
          __dirname,
          '../../smrt-svelte/src/components/app/index.ts',
        ),
      },
      {
        find: /^@happyvertical\/smrt-svelte\/workspace$/,
        replacement: resolve(
          __dirname,
          '../../smrt-svelte/src/components/workspace/index.ts',
        ),
      },
      {
        find: /^@happyvertical\/smrt-ui\/data$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/components/data/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/feedback$/,
        replacement: resolve(
          __dirname,
          '../../smrt-ui/src/components/feedback/index.ts',
        ),
      },
      {
        find: /^@happyvertical\/smrt-ui\/forms$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/components/forms/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/themes\/styles\/(.*)$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/themes/styles/$1'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/themes$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/themes/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/layout$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/components/layout/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/ui$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/components/ui/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/registry$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/registry/index.ts'),
      },
      {
        find: /^@happyvertical\/smrt-ui\/i18n$/,
        replacement: resolve(__dirname, '../../smrt-ui/src/i18n/index.ts'),
      },
      {
        // These dependency-free browser entries are also consumed from source.
        find: /^@happyvertical\/smrt-web\/(ai|webmcp-tool-names|webmcp-page-tools)$/,
        replacement: resolve(__dirname, '../../smrt-web/src/$1.ts'),
      },
    ],
  },
  plugins: [smrtPlaygroundVitePlugin({ mode: 'workspace' }), sveltekit({ preprocess: vitePreprocess(), adapter: adapter({ strict: false }) })],
  server: {
    port: 5560,
    fs: {
      allow: [resolve(__dirname, '../../..')],
    },
  },
});
