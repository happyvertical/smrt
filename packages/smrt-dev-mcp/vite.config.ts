import { chmodSync, copyFileSync, readFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';
import { declarations } from '../../scripts/declarations.js';
import {
  loadSdkCatalog,
  PACKAGED_SDK_CATALOG,
  SDK_CATALOG_EXPORT,
} from './src/knowledge/sdk-catalog.js';

const packageDir = resolve(__dirname);

function shipSdkCatalog() {
  const base = pathToFileURL(resolve(packageDir, 'package.json'));
  const sdkManifest = findPackageJSON('@happyvertical/sdk-mcp', base);
  if (!sdkManifest) {
    throw new Error('The pinned SDK MCP build dependency is missing');
  }
  const source = createRequire(base).resolve(SDK_CATALOG_EXPORT);
  const input = loadSdkCatalog(source);
  if (input.status !== 'available') {
    throw new Error(`The pinned SDK catalog is invalid: ${input.diagnostic}`);
  }
  const { name, version } = JSON.parse(readFileSync(sdkManifest, 'utf8'));
  if (
    input.catalog.release.packageName !== name ||
    input.catalog.release.version !== version
  ) {
    throw new Error('The SDK catalog release does not match its build dependency');
  }
  copyFileSync(source, resolve(packageDir, 'dist', PACKAGED_SDK_CATALOG));
}

export default defineConfig({
  plugins: [
    {
      name: 'smrt-dev-mcp-executable-entrypoint',
      writeBundle() {
        chmodSync(resolve(packageDir, 'dist/index.js'), 0o755);
        shipSdkCatalog();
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
