import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';
import { declarations } from '../../scripts/declarations.js';
import {
  loadPinnedSdkCatalog,
  PACKAGED_SDK_CATALOG,
} from './src/knowledge/sdk-catalog.js';

const packageDir = resolve(__dirname);
const monorepoRoot = resolve(packageDir, '..', '..');

function shipSdkCatalog() {
  const input = loadPinnedSdkCatalog(
    new URL(
      'src/knowledge/sdk-catalog-data/',
      pathToFileURL(resolve(packageDir, 'package.json')),
    ),
  );
  if (input.status !== 'available') {
    throw new Error(`The pinned SDK catalog is invalid: ${input.diagnostic}`);
  }
  writeFileSync(resolve(packageDir, 'dist', PACKAGED_SDK_CATALOG), input.bytes);
}

async function shipMonorepoKnowledge() {
  const shipper = resolve(monorepoRoot, 'scripts', 'ship-knowledge-pages.mjs');
  const intentsDir = resolve(monorepoRoot, 'docs', 'knowledge', 'intents');
  if (!existsSync(shipper) || !existsSync(intentsDir)) return;
  const { shipPackageKnowledge } = await import(pathToFileURL(shipper).href);
  shipPackageKnowledge(packageDir, monorepoRoot);
}

export default defineConfig({
  plugins: [
    {
      name: 'smrt-dev-mcp-executable-entrypoint',
      async writeBundle() {
        chmodSync(resolve(packageDir, 'dist/index.js'), 0o755);
        shipSdkCatalog();
        await shipMonorepoKnowledge();
      },
    },
    declarations({ packageDir: __dirname }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(packageDir, 'src/index.ts'),
        knowledge: resolve(packageDir, 'src/knowledge.ts'),
        'agent-skills': resolve(packageDir, 'src/agent-skills.ts'),
        'dev-plane': resolve(packageDir, 'src/dev-plane.ts'),
        runtime: resolve(packageDir, 'src/runtime.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: [
        /^@modelcontextprotocol\//,
        /^@happyvertical\/smrt-core/,
        /^@happyvertical\/smrt-scanner/,
        /^@happyvertical\/smrt-config/,
        /^@happyvertical\/sql/,
        /^node:/,
      ],
      output: {
        banner: (chunk) =>
          chunk.name === 'index' ? '#!/usr/bin/env node' : '',
      },
    },
    target: 'esnext',
    minify: false,
    sourcemap: true,
  },
});
