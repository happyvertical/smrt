import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as root from './index.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(srcDir, '..');
const read = (path: string) => readFileSync(resolve(packageDir, path), 'utf8');

/** The runtime exports of the package root. Adding a name is deliberate. */
const ROOT_EXPORTS = [
  'RESERVED_ENV_KEYS',
  'buildSidecarEnv',
  'parseSidecarManifest',
  'serializeSidecarManifest',
];

describe('the package root exports an explicit list', () => {
  it('never uses export * (a new internal export cannot become public by accident)', () => {
    expect(read('src/index.ts')).not.toMatch(/export\s+\*/);
  });

  it('exports exactly the documented names', () => {
    expect(Object.keys(root).sort()).toEqual([...ROOT_EXPORTS].sort());
  });
});

describe('the package subpaths', () => {
  it('declares exactly the runtime and catalog aggregate entries', () => {
    const exports = JSON.parse(read('package.json')).exports;
    expect(Object.keys(exports)).toEqual([
      '.',
      './bundler',
      './builder',
      './launcher',
      './profile',
      './lan',
      './remote',
      './host',
      './package.json',
      './i18n/catalogs',
      './local-inference',
      './model-bank',
      './local-llama',
      './managed-local-model',
    ]);
    expect(exports['./i18n/catalogs']).toEqual({
      types: './dist/i18n/catalogs.d.ts',
      import: './dist/i18n/catalogs.js',
      default: './dist/i18n/catalogs.js',
    });
  });

  it('depends on app-runtime, connection tickets and the relay client (never as peers) without importing them at the root', () => {
    const manifest = JSON.parse(read('package.json'));
    expect(manifest.dependencies).toEqual({
      '@happyvertical/smrt-access-relay': 'workspace:*',
      '@happyvertical/smrt-app-runtime': 'workspace:*',
      '@happyvertical/smrt-connection-ticket': 'workspace:*',
    });
    expect(manifest.peerDependencies).toBeUndefined();
    expect(read('src/index.ts')).not.toMatch(
      /launcher|app-runtime|connection-ticket|access-relay|\/lan\b|\/remote\b|\/host\b/,
    );
  });

  it('builds the bundler as its own entry', () => {
    expect(read('vite.config.ts')).toContain(
      "{ name: 'bundler', source: 'src/bundler/index.ts' }",
    );
  });

  it('builds the installer builder as its own entry', () => {
    expect(read('vite.config.ts')).toContain(
      "{ name: 'builder', source: 'src/builder/index.ts' }",
    );
  });

  it('keeps the builder out of the root entry', () => {
    expect(read('src/index.ts')).not.toMatch(/builder/);
  });

  it('builds the launcher as its own entry', () => {
    expect(read('vite.config.ts')).toContain(
      "{ name: 'launcher', source: 'src/launcher/index.ts' }",
    );
  });

  it('publishes a browser-safe local contract separate from the Node model bank', () => {
    const config = read('vite.config.ts');
    const contract = read('src/local-inference/index.ts');
    expect(config).toContain(
      "{ name: 'local-inference', source: 'src/local-inference/index.ts' }",
    );
    expect(config).toContain(
      "{ name: 'model-bank', source: 'src/model-bank/index.ts' }",
    );
    expect(contract).not.toMatch(/\bimport\b|\bprocess\b|node:/);
    expect(config).toContain(
      "{ name: 'local-llama', source: 'src/local-llama/index.ts' }",
    );
    expect(read('src/index.ts')).not.toMatch(
      /model-bank|local-inference|local-llama/,
    );
  });
});
