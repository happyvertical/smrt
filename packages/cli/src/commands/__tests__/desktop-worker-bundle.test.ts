/**
 * The real worker-bundle seam with smrt-cli's own pinned esbuild (smrt#6349):
 * the production `createBundleSeams({ loadEsbuild }).bundleWorker` over a tiny
 * app-shell-shaped package. Offline; no pnpm, no network.
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as realBundler from '@happyvertical/smrt-desktop/bundler';
import { afterEach, describe, expect, it } from 'vitest';

/** The recipe contract of `@happyvertical/smrt-app-shell/worker-bundle-recipe`. */
const RECIPE = `import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export function workerBundleOptions({ entry, outdir }) {
  return { entryPoints: [entry], outdir, bundle: true, splitting: true, format: 'esm', platform: 'node', target: 'node24', keepNames: true, minify: false, legalComments: 'none', metafile: true, logLevel: 'warning', external: ['libsql'], banner: { js: "import { createRequire as __r } from 'node:module';\\nconst require = __r(import.meta.url);" } };
}
export function writeWorkerBundleManifest({ metafile, outdir, packageRoot, appShellVersion, esbuildVersion, cwd = process.cwd() }) {
  const inputs = {};
  for (const key of Object.keys(metafile.inputs)) {
    const rel = relative(packageRoot, resolve(cwd, key));
    if (rel.startsWith('dist' + sep)) inputs[rel.split(sep).join('/')] = sha256(readFileSync(resolve(cwd, key)));
  }
  const outputs = {};
  for (const key of Object.keys(metafile.outputs)) {
    const rel = relative(outdir, resolve(cwd, key));
    if (!rel.startsWith('..') && rel.endsWith('.js')) outputs[rel.split(sep).join('/')] = sha256(readFileSync(resolve(cwd, key)));
  }
  writeFileSync(join(outdir, 'manifest.json'), JSON.stringify({ schema: 1, appShellVersion, esbuildVersion, entry: 'app-worker.js', inputDigest: 'x', outputs, inputs }, null, 2) + '\\n');
}
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** `node_modules/@happyvertical/smrt-app-shell` with a worker and a helper dependency. */
function stagedTree(): { root: string; packageDir: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-worker-bundle-')));
  roots.push(root);
  const modules = join(root, 'node_modules');
  const packageDir = join(modules, '@happyvertical', 'smrt-app-shell');
  put(
    join(packageDir, 'package.json'),
    JSON.stringify({ name: '@happyvertical/smrt-app-shell', version: '1.2.3' }),
  );
  put(
    join(packageDir, 'dist/engine/app-worker.js'),
    [
      "import helper from 'helper';",
      "import Database from 'libsql';",
      'export class Chore {}',
      'export async function optional() {',
      "  try { return await import('not-installed-peer'); } catch { return null; }",
      '}',
      "export const lazy = () => import('./lazy.js');",
      'export default [helper, Database, Chore.name];',
      '',
    ].join('\n'),
  );
  put(join(packageDir, 'dist/engine/lazy.js'), 'export const lazy = true;\n');
  put(join(packageDir, 'dist/engine/worker-bundle-recipe.js'), RECIPE);
  put(
    join(modules, 'helper/package.json'),
    JSON.stringify({ name: 'helper', version: '1.0.0', main: 'index.js' }),
  );
  put(join(modules, 'helper/index.js'), 'module.exports = 41 + 1;\n');
  return { root, packageDir };
}

async function build(packageDir: string): Promise<Map<string, string>> {
  const outdir = join(packageDir, 'worker-bundle');
  rmSync(outdir, { recursive: true, force: true });
  const seams = realBundler.createBundleSeams({
    loadEsbuild: async () =>
      (await import('esbuild')) as unknown as realBundler.EsbuildLike,
  });
  const result = await seams.bundleWorker?.({
    packageDir,
    entry: join(packageDir, 'dist/engine/app-worker.js'),
    outdir,
    recipe: join(packageDir, 'dist/engine/worker-bundle-recipe.js'),
    appShellVersion: '1.2.3',
    external: ['removed-by-feature'],
  });
  expect(result?.esbuildVersion).toMatch(/^\d+\.\d+\.\d+$/);
  return new Map(
    readdirSync(outdir)
      .sort()
      .map((name) => [name, readFileSync(join(outdir, name), 'utf8')]),
  );
}

describe('the worker bundle seam with the pinned esbuild', () => {
  it('bundles in the package directory, keeps optional and native imports, and is reproducible', async () => {
    const first = stagedTree();
    const files = await build(first.packageDir);

    const entry = files.get('app-worker.js') ?? '';
    // A bundled CommonJS helper, an external native, an absent optional peer
    // left as an import, and class names kept.
    expect(entry).toContain('41 + 1');
    expect(entry).toMatch(/from ["']libsql["']/);
    expect(entry).toMatch(/import\(["']not-installed-peer["']\)/);
    expect(entry).toContain('Chore');
    // Only JavaScript and the manifest; the lazy module is its own chunk.
    expect(
      [...files.keys()].every(
        (name) => name.endsWith('.js') || name === 'manifest.json',
      ),
    ).toBe(true);
    expect(files.size).toBeGreaterThan(2);

    const manifest = JSON.parse(files.get('manifest.json') ?? '{}');
    expect(manifest.appShellVersion).toBe('1.2.3');
    expect(Object.keys(manifest.inputs)).toContain('dist/engine/app-worker.js');
    expect(Object.keys(manifest.outputs)).toContain('app-worker.js');

    // No absolute or staging path reaches the output.
    for (const text of files.values()) {
      expect(text).not.toContain(first.root);
      expect(text).not.toContain(tmpdir());
    }

    // The same tree in another place gives the same bytes.
    const second = stagedTree();
    expect(await build(second.packageDir)).toEqual(files);
  });
});
