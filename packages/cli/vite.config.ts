// Hand-written by design — does not use createPackageConfig (per
// docs/content/standards.md §3). CLI ships as an SSR Node binary with
// `ssr: true` build mode, node24 target, and externalizes Node-only
// deps (rollup, esbuild, vite, jiti, tsx) that don't belong in a
// library-mode lib bundle. createPackageConfig is library-mode only.

import { defineConfig } from 'vite';
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { declarations } from '../../scripts/declarations.js';

export default defineConfig({
  build: {
    lib: {
      // `app` and `local-services` are side-effect-free subpaths;
      // `index` runs the CLI on import.
      entry: {'i18n/catalogs': 'src/i18n/catalogs.ts', index: 'src/index.ts', app: 'src/app/index.ts', 'local-services': 'src/local-services/index.ts', 'i18n/catalog': 'src/i18n/catalog.ts',
'i18n/catalogs': 'src/i18n/catalogs.ts' },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    // Build for Node.js, not browser
    ssr: true,
    rollupOptions: {
      external: [
        // Node.js built-ins
        /^node:/,
        'fs',
        'path',
        'url',
        'module',
        'os',
        'crypto',
        'util',
        'child_process',
        'https',
        'readline',
        'process',
        'events',
        'stream',
        'buffer',
        'zlib',
        'net',
        'dns',
        'http',
        'http2',
        'tls',
        'assert',
        'querystring',
        'perf_hooks',
        'v8',
        'vm',
        'tty',
        'worker_threads',

        // Internal SMRT packages
        '@happyvertical/smrt-agents',
        '@happyvertical/smrt-app-runtime',
        // The runtime owns the platform-specific native Keychain binding.
        /^@happyvertical\/smrt-app-runtime\//,
        '@happyvertical/smrt-assets',
        '@happyvertical/smrt-assets/locator',
        '@happyvertical/smrt-config',
        /^@happyvertical\/smrt-config\//,
        '@happyvertical/smrt-core',
        /^@happyvertical\/smrt-core\//,
        '@happyvertical/smrt-desktop',
        /^@happyvertical\/smrt-desktop\//,
        '@happyvertical/smrt-linux',
        '@happyvertical/smrt-macos',
        '@happyvertical/smrt-windows',
        '@happyvertical/smrt-dev-mcp',
        /^@happyvertical\/smrt-dev-mcp\//,
        '@happyvertical/smrt-scanner',
        '@happyvertical/smrt-types',
        // Process-wide registries (permissions, sessions): an
        // app that uses `./local-services` must share its own copy.
        /^@happyvertical\/smrt-users(?:\/|$)/,
        '@happyvertical/sql',
        '@happyvertical/utils',
        /^@happyvertical\/encryption(?:\/|$)/,

        // External dependencies to externalize
        /^@modelcontextprotocol\//,
        'fdir',
        'picomatch',
        'tinyglobby',
        'oxc-parser',
        'oxc-resolver',
        'tar',
        'yaml',
        'chokidar',
        'fsevents',
        'rollup',
        /^rollup\//,
        'esbuild',
        'vite',
        /^vite\//,
        'jiti',
        'tsx',
        'get-tsconfig',
      ],
    },
    target: 'node24',
    outDir: 'dist',
  },
  plugins: [
    {
      name: 'smrt:bundle-cookbook-template',
      async closeBundle() {
        const target = resolve(__dirname, 'dist/templates/cookbook');
        const template = resolve(__dirname, '../template-sveltekit');
        rmSync(target, { recursive: true, force: true });
        cpSync(resolve(template, 'template'), target, {
          recursive: true,
          filter: (file) => !/(?:^|\/)(node_modules|\.svelte-kit|\.gitignore)(?:\/|$)/.test(file),
        });
        // Keep environment examples portable when the CLI is a runtime
        // dependency. Apply restores their dotfile names in the new app.
        for (const name of readdirSync(target)) {
          if (/^\.env(\..+)?\.example$/.test(name))
            renameSync(resolve(target, name), resolve(target, `${name.slice(1)}.template`));
        }
        cpSync(resolve(template, 'generation/pnpmfile.cjs'), resolve(target, 'pnpmfile.template'));
        const monorepoRoot = resolve(__dirname, '..', '..');
        const shipper = resolve(monorepoRoot, 'scripts', 'ship-knowledge-pages.mjs');
        const intentsDir = resolve(monorepoRoot, 'docs', 'knowledge', 'intents');
        if (existsSync(shipper) && existsSync(intentsDir)) {
          const { shipPackageKnowledge } = await import(pathToFileURL(shipper).href);
          shipPackageKnowledge(__dirname, monorepoRoot);
        }
      },
    },
    declarations({
      packageDir: __dirname,
      entries: {'i18n/catalogs': 'src/i18n/catalogs.ts', app: 'src/app/index.ts', 'local-services': 'src/local-services/index.ts', 'i18n/catalog': 'src/i18n/catalog.ts',
'i18n/catalogs': 'src/i18n/catalogs.ts' },
    }),
  ],
  test: {
    globals: true,
    environment: 'node',
    pool: 'forks', // Fix for vitest 4.0 dynamic import timeouts in workspace
  },
});
