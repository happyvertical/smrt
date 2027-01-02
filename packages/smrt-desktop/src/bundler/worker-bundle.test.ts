/**
 * The `worker_bundle` stage (smrt#6349 S3): the app shell's split worker
 * bundle, built at bundle time with the build tooling's esbuild over the
 * pruned, locked tree. Offline: esbuild is a stand-in that writes fixed files.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSidecarManifest } from '../sidecar-manifest.js';
import { BUNDLE_STAGES, BundleError } from './errors.js';
import { WORKER_BUNDLE_MAX_BYTES } from './options.js';
import {
  BUNDLE_FILES_FILENAME,
  formatFileList,
  parseBundleReport,
} from './report.js';
import {
  type BundleSeams,
  runBundle,
  type WorkerBundleRequest,
} from './run.js';
import { buildWorkerBundle, createBundleSeams } from './runtime.js';
import {
  appShellPackage,
  createFixture,
  type FakeEsbuild,
  type Fixture,
  type FixtureOptions,
  fakeEsbuild,
  packagesWithAppShell,
  readTree,
  sha256,
  stagingLeftovers,
  WORKER_BUNDLE_RECIPE,
} from './testing/run-fixtures.js';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SHELL = 'resources/app/node_modules/@happyvertical/smrt-app-shell';

const fixtures: Fixture[] = [];
function fixture(options: FixtureOptions = {}): Fixture {
  const created = createFixture({
    packages: packagesWithAppShell(),
    dependencies: {
      a: '^1.0.0',
      googleapis: '^170.0.0',
      '@happyvertical/smrt-app-shell': '^0.79.0',
    },
    ...options,
    config: { workerBundle: true, ...options.config },
  });
  fixtures.push(created);
  return created;
}
afterEach(() => {
  for (const item of fixtures.splice(0)) item.cleanup();
});

async function failure(promise: Promise<unknown>): Promise<BundleError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BundleError);
    return error as BundleError;
  }
  throw new Error('expected the bundle to fail');
}

/** Seams whose `bundleWorker` is the production seam over `esbuild`. */
function seamsWith(
  item: Fixture,
  esbuild: FakeEsbuild,
  requests: WorkerBundleRequest[] = [],
  overrides: Partial<BundleSeams> = {},
): BundleSeams {
  return item.seams({
    bundleWorker: async (request) => {
      requests.push(request);
      return buildWorkerBundle(esbuild, request);
    },
    ...overrides,
  });
}

describe('the worker_bundle stage', () => {
  it('builds the worker bundle into the app shell package and lists it in the file list and report', async () => {
    const item = fixture();
    const esbuild = fakeEsbuild();
    const requests: WorkerBundleRequest[] = [];
    const result = await runBundle(
      await item.plan(),
      seamsWith(item, esbuild, requests),
    );

    // Between prune_copy and scan.
    expect(result.stages).toEqual(
      BUNDLE_STAGES.filter((stage) => stage !== 'measure'),
    );
    const order = result.stages.indexOf('worker_bundle');
    expect(result.stages[order - 1]).toBe('prune_copy');
    expect(result.stages[order + 1]).toBe('scan');

    // Into the app shell's own directory, beside the source worker.
    const tree = readTree(item.outDir);
    const files = [...tree.keys()].filter((path) =>
      path.startsWith(`${SHELL}/worker-bundle/`),
    );
    expect(files).toEqual([
      `${SHELL}/worker-bundle/app-worker.js`,
      `${SHELL}/worker-bundle/chunk-AAAA.js`,
      `${SHELL}/worker-bundle/manifest.json`,
    ]);

    // esbuild ran in the package directory, with the recipe's options, the
    // removed packages as externals and its own log silenced.
    const [request] = requests;
    expect(request?.appShellVersion).toBe('0.79.1');
    expect(request?.external).toEqual([
      'googleapis',
      'googleapis-common',
      'vite',
    ]);
    const [options] = esbuild.calls;
    expect(options?.absWorkingDir).toBe(request?.packageDir);
    expect(options?.keepNames).toBe(true);
    expect(options?.logLevel).toBe('silent');
    expect(options?.external).toEqual([
      'libsql',
      '*.node',
      'googleapis',
      'googleapis-common',
      'vite',
    ]);

    // The manifest the app shell validates: this version, these outputs and
    // the digest of the compiled worker it was built from.
    const manifest = JSON.parse(
      (tree.get(`${SHELL}/worker-bundle/manifest.json`) as Buffer).toString(),
    );
    expect(manifest).toMatchObject({
      schema: 1,
      appShellVersion: '0.79.1',
      esbuildVersion: '0.28.2',
      entry: 'app-worker.js',
      outputs: {
        'app-worker.js': sha256(
          tree.get(`${SHELL}/worker-bundle/app-worker.js`) as Buffer,
        ),
        'chunk-AAAA.js': sha256(
          tree.get(`${SHELL}/worker-bundle/chunk-AAAA.js`) as Buffer,
        ),
      },
      inputs: {
        'dist/engine/app-worker.js': sha256(
          tree.get(`${SHELL}/dist/engine/app-worker.js`) as Buffer,
        ),
      },
    });

    // In bundle-files.sha256, and recorded in the report.
    const list = readFileSync(join(item.outDir, BUNDLE_FILES_FILENAME), 'utf8');
    const entries = files.map((path) => ({
      path,
      sha256: sha256(tree.get(path) as Buffer),
    }));
    for (const entry of entries) {
      expect(list).toContain(`${entry.sha256}  ${entry.path}\n`);
    }
    const report = parseBundleReport(
      readFileSync(join(item.outDir, 'bundle-report.json'), 'utf8'),
    );
    expect(report.workerBundle).toEqual({
      path: `${SHELL}/worker-bundle`,
      files: 3,
      bytes: entries.reduce(
        (sum, entry) => sum + (tree.get(entry.path) as Buffer).length,
        0,
      ),
      gzipBytes: expect.any(Number),
      digest: sha256(formatFileList(entries)),
      esbuildVersion: '0.28.2',
    });
    expect(report.workerBundle?.gzipBytes).toBeGreaterThan(0);
  });

  it('starts the sidecar with SMRT_APP_SHELL_WORKER=auto when the stage ran', async () => {
    const item = fixture();
    await runBundle(await item.plan(), seamsWith(item, fakeEsbuild()));
    const sidecar = parseSidecarManifest(
      readFileSync(
        join(item.outDir, 'resources/sidecar-manifest.json'),
        'utf8',
      ),
    );
    expect(sidecar.env?.SMRT_APP_SHELL_WORKER).toBe('auto');
  });

  it('builds no worker bundle and sets no worker mode unless the product turns it on', async () => {
    for (const workerBundle of [undefined, false]) {
      const item = fixture({ config: { workerBundle } });
      const requests: WorkerBundleRequest[] = [];
      const result = await runBundle(
        await item.plan(),
        seamsWith(item, fakeEsbuild(), requests),
      );
      expect(requests).toEqual([]);
      expect(result.stages).not.toContain('worker_bundle');
      expect(result.report.workerBundle).toBeUndefined();
      expect(existsSync(join(item.outDir, SHELL, 'worker-bundle'))).toBe(false);
      const sidecar = parseSidecarManifest(
        readFileSync(
          join(item.outDir, 'resources/sidecar-manifest.json'),
          'utf8',
        ),
      );
      expect(sidecar.env).not.toHaveProperty('SMRT_APP_SHELL_WORKER');
    }
  });

  it('accepts workerBundle only as a boolean in smrt-desktop.json', async () => {
    const item = fixture({ config: { workerBundle: 'yes' } });
    await expect(item.plan()).rejects.toMatchObject({
      code: 'config_invalid_field',
      field: 'workerBundle',
    });
  });

  // An app shell whose recipe can pack packages: it names each offered
  // package's modules (here one, landing in the chunk) and records them.
  const PACKING_RECIPE = `${WORKER_BUNDLE_RECIPE.replace(
    'outputs, inputs };',
    "outputs, inputs, packages: Object.fromEntries(packages.map((p) => [p.name, { version: p.version, modules: { 'index.js': RECORD }}])) };",
  ).replace(
    'esbuildVersion, cwd = process.cwd() })',
    'esbuildVersion, cwd = process.cwd(), packages })',
  )}
export function workerBundlePackages(names, from) {
  return names.map((name) => {
    const manifest = JSON.parse(readFileSync(new URL('../../' + name + '/package.json', from), 'utf8'));
    return { name, version: manifest.version, root: String(from), modules: { 'index.js': 'package-1' } };
  });
}
`;
  const packing = (record = 'chunk-AAAA.js', config = {}) =>
    fixture({
      packages: packagesWithAppShell(
        appShellPackage({
          recipe: PACKING_RECIPE.replace('RECORD', JSON.stringify(record)),
        }),
      ),
      config: { shellPackages: ['a'], ...config },
    });

  it('packs the packages the product offers and starts the sidecar with them', async () => {
    const item = packing();
    const requests: WorkerBundleRequest[] = [];
    await runBundle(
      await item.plan(),
      seamsWith(item, fakeEsbuild(), requests),
    );
    expect(requests[0]?.packages).toEqual(['a']);
    const manifest = JSON.parse(
      readFileSync(
        join(item.outDir, SHELL, 'worker-bundle/manifest.json'),
        'utf8',
      ),
    );
    expect(manifest.packages).toEqual({
      a: { version: '1.0.0', modules: { 'index.js': 'chunk-AAAA.js' } },
    });
    const sidecar = parseSidecarManifest(
      readFileSync(
        join(item.outDir, 'resources/sidecar-manifest.json'),
        'utf8',
      ),
    );
    expect(sidecar.env?.SMRT_APP_SHELL_PACKAGES).toBe('a');
  });

  it('offers the packages to the sidecar without a worker bundle too, and none by default', async () => {
    const offered = fixture({
      packages: undefined,
      dependencies: undefined,
      config: { workerBundle: false, shellPackages: ['a'] },
    });
    await runBundle(await offered.plan(), seamsWith(offered, fakeEsbuild()));
    const env = (item: Fixture) =>
      parseSidecarManifest(
        readFileSync(
          join(item.outDir, 'resources/sidecar-manifest.json'),
          'utf8',
        ),
      ).env;
    expect(env(offered)?.SMRT_APP_SHELL_PACKAGES).toBe('a');
    const plain = fixture();
    const requests: WorkerBundleRequest[] = [];
    await runBundle(
      await plain.plan(),
      seamsWith(plain, fakeEsbuild(), requests),
    );
    expect(requests[0]?.packages).toEqual([]);
    expect(env(plain)).not.toHaveProperty('SMRT_APP_SHELL_PACKAGES');
  });

  it('fails when an offered package is not installed, or the app shell cannot pack packages', async () => {
    const absent = packing(undefined, { shellPackages: ['a', 'not-there'] });
    const missing = await failure(
      runBundle(await absent.plan(), seamsWith(absent, fakeEsbuild())),
    );
    expect(missing.code).toBe('worker_bundle_package_missing');
    expect(missing.stage).toBe('worker_bundle');
    expect(missing.subjects).toEqual(['not-there']);

    // An older app shell: its recipe has no way to name a package's modules.
    const old = fixture({ config: { shellPackages: ['a'] } });
    const unsupported = await failure(
      runBundle(await old.plan(), seamsWith(old, fakeEsbuild())),
    );
    expect(unsupported.code).toBe('worker_bundle_package_missing');
    expect(unsupported.subjects).toEqual(['a']);
  });

  it('refuses a bundle whose manifest does not hold the offered packages in its own files', async () => {
    const item = packing('not-an-output.js');
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild())),
    );
    expect(error.code).toBe('worker_bundle_invalid_output');
  });

  it('rejects hoisted transitive packages even for a prebuilt worker', async () => {
    const item = fixture({
      config: { workerBundle: false, shellPackages: ['b'] },
    });
    const error = await failure(runBundle(await item.plan(), item.seams()));
    expect(error.code).toBe('worker_bundle_package_missing');
    expect(error.subjects).toEqual(['b']);
  });

  it('refuses an incompatible package version, empty modules or an unsafe module path', async () => {
    for (const entry of [
      { version: '2.0.0', modules: { 'index.js': 'chunk-AAAA.js' } },
      { version: '1.0.0', modules: {} },
      { version: '1.0.0', modules: { '../index.js': 'chunk-AAAA.js' } },
    ]) {
      const item = packing();
      const error = await failure(
        runBundle(
          await item.plan(),
          item.seams({
            bundleWorker: async (request) => {
              const result = await buildWorkerBundle(fakeEsbuild(), request);
              const file = join(request.outdir, 'manifest.json');
              const manifest = JSON.parse(readFileSync(file, 'utf8'));
              manifest.packages.a = entry;
              writeFileSync(file, JSON.stringify(manifest));
              return result;
            },
          }),
        ),
      );
      expect(error.code).toBe('worker_bundle_invalid_output');
    }
  });

  it('refuses to execute a recipe that the installed package does not export', async () => {
    const item = fixture({
      packages: packagesWithAppShell({ ...appShellPackage(), manifest: {} }),
    });
    const requests: WorkerBundleRequest[] = [];
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild(), requests)),
    );
    expect(error.code).toBe('worker_bundle_input_missing');
    expect(requests).toEqual([]);
  });

  it('discovers a differently named host through the published recipe subpath', async () => {
    const host = appShellPackage();
    const item = fixture({
      packages: packagesWithAppShell({
        ...host,
        name: '@example/worker-host',
        manifest: { exports: { './worker-bundle-recipe': './dist/recipe.js' } },
        files: { ...host.files, 'dist/recipe.js': WORKER_BUNDLE_RECIPE },
      }),
      dependencies: {
        a: '^1.0.0',
        googleapis: '^170.0.0',
        '@example/worker-host': '^0.79.0',
      },
    });
    const { report } = await runBundle(
      await item.plan(),
      seamsWith(item, fakeEsbuild()),
    );
    expect(report.workerBundle?.path).toBe(
      'resources/app/node_modules/@example/worker-host/worker-bundle',
    );
  });

  it('refuses a recipe outside the host directory before executing it', async () => {
    const item = fixture({
      packages: packagesWithAppShell({
        ...appShellPackage(),
        manifest: { exports: { './worker-bundle-recipe': './../other.js' } },
      }),
    });
    const requests: WorkerBundleRequest[] = [];
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild(), requests)),
    );
    expect(error.code).toBe('worker_bundle_input_missing');
    expect(requests).toEqual([]);
  });

  it('refuses ambiguous direct providers before executing either recipe', async () => {
    const item = fixture({
      packages: [
        ...packagesWithAppShell(),
        { ...appShellPackage(), name: 'second-host' },
      ],
      dependencies: {
        a: '^1.0.0',
        googleapis: '^170.0.0',
        '@happyvertical/smrt-app-shell': '^0.79.0',
        'second-host': '^0.79.0',
      },
    });
    const requests: WorkerBundleRequest[] = [];
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild(), requests)),
    );
    expect(error.code).toBe('worker_bundle_input_missing');
    expect(requests).toEqual([]);
  });

  it('accepts shellPackages only as a list of package names', async () => {
    for (const shellPackages of ['a', ['../a'], ['a', 'a'], ['A']]) {
      const item = fixture({ config: { shellPackages } });
      await expect(item.plan()).rejects.toMatchObject({
        code: 'config_invalid_field',
        field: 'shellPackages',
      });
    }
  });

  it('fails when a feature removes a package the worker bundle imports at load time', async () => {
    const item = fixture();
    const error = await failure(
      runBundle(
        await item.plan(),
        seamsWith(
          item,
          fakeEsbuild({
            'app-worker.js':
              "import google from 'googleapis';\nexport default google;\n",
          }),
        ),
      ),
    );
    expect(error.code).toBe('removed_package_imported');
    expect(error.stage).toBe('scan');
    expect(error.subjects.join('\n')).toContain(
      'node_modules/@happyvertical/smrt-app-shell/worker-bundle/app-worker.js',
    );
    expect(existsSync(item.outDir)).toBe(false);
  });

  it('accepts the lazy imports the app shell declares, and only those', async () => {
    const source = {
      'app-worker.js':
        "export const load = () => import('googleapis');\nexport default 1;\n",
    };
    const undeclared = fixture();
    const error = await failure(
      runBundle(
        await undeclared.plan(),
        seamsWith(undeclared, fakeEsbuild(source)),
      ),
    );
    expect(error.code).toBe('dynamic_import_unacknowledged');

    const declared = fixture({
      packages: packagesWithAppShell(
        appShellPackage({ lazyImports: ['googleapis'] }),
      ),
    });
    const { report } = await runBundle(
      await declared.plan(),
      seamsWith(declared, fakeEsbuild(source)),
    );
    expect(report.features.acknowledgedDynamicImports).toEqual([
      {
        from: 'node_modules/@happyvertical/smrt-app-shell/worker-bundle/app-worker.js',
        specifier: 'googleapis',
      },
    ]);
  });

  it('scans every chunk of the worker bundle, even one no import the scanner sees reaches', async () => {
    const item = fixture();
    const error = await failure(
      runBundle(
        await item.plan(),
        seamsWith(
          item,
          fakeEsbuild({
            'app-worker.js':
              "const name = ['./orphan', 'BBBB.js'].join('-');\nexport const load = () => import(name);\n",
            'orphan-BBBB.js':
              "export const load = () => import('googleapis');\n",
          }),
        ),
      ),
    );
    expect(error.code).toBe('dynamic_import_unacknowledged');
    expect(error.subjects.join('\n')).toContain(
      'node_modules/@happyvertical/smrt-app-shell/worker-bundle/orphan-BBBB.js',
    );
  });

  it('scans a worker bundle file above the default 8 MiB scan cap instead of listing it as unscanned', async () => {
    const big = `${'// padding\n'.repeat(800_000)}import Database from 'libsql';\nexport default Database;\n`;
    expect(big.length).toBeGreaterThan(8 * 1024 * 1024);
    const item = fixture();
    const { report } = await runBundle(
      await item.plan(),
      seamsWith(item, fakeEsbuild({ 'app-worker.js': big })),
    );
    expect(report.importScan.unscannedFiles).toBe(0);
  });

  it('refuses a worker bundle above its size ceiling', async () => {
    const item = fixture();
    const plan = await item.plan();
    expect(plan.workerBundle).toEqual({ maxBytes: WORKER_BUNDLE_MAX_BYTES });
    expect(WORKER_BUNDLE_MAX_BYTES).toBe(32 * 1024 * 1024);
    const error = await failure(
      runBundle(
        { ...plan, workerBundle: { maxBytes: 64 } },
        seamsWith(item, fakeEsbuild()),
      ),
    );
    expect(error.code).toBe('worker_bundle_too_large');
    expect(error.exitCode).toBe(6);
    expect(existsSync(item.outDir)).toBe(false);
    expect(stagingLeftovers(join(item.root, 'dist'))).toEqual([]);
  });

  it('refuses a worker bundle holding anything but JavaScript and its manifest', async () => {
    const filesByCase: Record<string, string>[] = [
      { 'app-worker.js': 'export default 1;\n', 'addon.node': 'x' },
      { 'app-worker.js': 'export default 1;\n', 'app-worker.js.map': '{}' },
    ];
    for (const files of filesByCase) {
      const item = fixture();
      const error = await failure(
        runBundle(await item.plan(), seamsWith(item, fakeEsbuild(files))),
      );
      expect(error.code).toBe('worker_bundle_invalid_output');
    }
  });

  it('refuses a worker bundle whose manifest does not match its files', async () => {
    const item = fixture();
    const esbuild = fakeEsbuild();
    const error = await failure(
      runBundle(
        await item.plan(),
        item.seams({
          bundleWorker: async (request) => {
            const built = await buildWorkerBundle(esbuild, request);
            // A chunk changed after the manifest was written.
            const { writeFileSync } = await import('node:fs');
            writeFileSync(join(request.outdir, 'chunk-AAAA.js'), 'changed\n');
            return built;
          },
        }),
      ),
    );
    expect(error.code).toBe('worker_bundle_invalid_output');
  });

  it('needs esbuild from the build tooling', async () => {
    const item = fixture();
    const error = await failure(runBundle(await item.plan(), item.seams()));
    expect(error.code).toBe('worker_bundle_tool_missing');
    expect(error.stage).toBe('worker_bundle');
    expect(error.exitCode).toBe(2);
    // The production seams build no bundle without the tooling's esbuild.
    expect(createBundleSeams().bundleWorker).toBeUndefined();
    const failing = createBundleSeams({
      loadEsbuild: () => Promise.reject(new Error('not installed')),
    });
    await expect(
      failing.bundleWorker?.({
        packageDir: '/x',
        entry: '/x/e.js',
        outdir: '/x/o',
        recipe: '/x/r.js',
        appShellVersion: '1.0.0',
        external: [],
      }),
    ).rejects.toMatchObject({ code: 'worker_bundle_tool_missing' });
  });

  it('reports a failed esbuild run with fixed text', async () => {
    const item = fixture();
    const error = await failure(
      runBundle(
        await item.plan(),
        item.seams({
          bundleWorker: () =>
            Promise.reject(new Error(`Could not resolve ${item.root}/secret`)),
        }),
      ),
    );
    expect(error.code).toBe('worker_bundle_failed');
    expect(error.message).not.toContain(item.root);
    expect(error.exitCode).toBe(7);
  });

  it('refuses a worker bundle recipe that imports anything but Node built-ins', async () => {
    const item = fixture({
      packages: packagesWithAppShell(
        appShellPackage({
          recipe: "import { build } from 'esbuild';\nexport { build };\n",
        }),
      ),
    });
    const requests: WorkerBundleRequest[] = [];
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild(), requests)),
    );
    expect(error.code).toBe('worker_bundle_recipe_not_self_contained');
    expect(requests).toEqual([]);
  });

  it('fails when the app shell package is not in the bundle', async () => {
    const item = fixture({ packages: undefined, dependencies: undefined });
    const error = await failure(
      runBundle(await item.plan(), seamsWith(item, fakeEsbuild())),
    );
    expect(error.code).toBe('worker_bundle_input_missing');
    expect(error.exitCode).toBe(3);
  });
});

describe('esbuild ownership', () => {
  it('never ships esbuild: smrt-desktop does not depend on it and the staged --prod tree holds none', async () => {
    const own = JSON.parse(
      readFileSync(join(packageRoot, 'package.json'), 'utf8'),
    ) as Record<string, Record<string, string> | undefined>;
    for (const field of [
      'dependencies',
      'optionalDependencies',
      'peerDependencies',
    ]) {
      expect(Object.keys(own[field] ?? {})).not.toContain('esbuild');
    }
    // The build tooling owns the pinned copy.
    const cli = JSON.parse(
      readFileSync(join(packageRoot, '../cli/package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(cli.dependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);

    // Even an app shell that (wrongly) depended on esbuild would not ship it:
    // the toolchain feature always removes it, and the bundle keeps it external.
    const item = fixture({
      packages: [
        ...packagesWithAppShell({
          ...appShellPackage(),
          dependencies: { libsql: '^0.5.0', esbuild: '0.28.2' },
        }),
        {
          name: 'esbuild',
          version: '0.28.2',
          optionalDependencies: { '@esbuild/darwin-arm64': '0.28.2' },
          files: { 'lib/main.js': 'export const version = "0.28.2";\n' },
          main: 'lib/main.js',
        },
        {
          name: '@esbuild/darwin-arm64',
          version: '0.28.2',
          files: { 'bin/esbuild': 'binary' },
        },
      ],
    });
    const requests: WorkerBundleRequest[] = [];
    const { report } = await runBundle(
      await item.plan(),
      seamsWith(item, fakeEsbuild(), requests),
    );
    expect(requests[0]?.external).toContain('esbuild');
    expect(report.features.removedPackages.map((pkg) => pkg.name)).toEqual(
      expect.arrayContaining(['esbuild', '@esbuild/darwin-arm64']),
    );
    expect(report.workerBundle?.esbuildVersion).toBe('0.28.2');
    const paths = [...readTree(item.outDir).keys()];
    expect(
      paths.filter((path) =>
        /\/node_modules\/(?:esbuild|@esbuild)\//.test(path),
      ),
    ).toEqual([]);
  });
});
