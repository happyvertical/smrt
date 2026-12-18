/**
 * Scan attribution for the worker bundle (#6357): a lazy import of a removed
 * package inside a bundled chunk is judged against the package that wrote it
 * (esbuild's metafile says which), so a product's existing
 * `acknowledgedDynamicImports` keep working with `workerBundle` on, and one
 * package's approval never covers another's.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BundleError } from './errors.js';
import {
  type BundleSeams,
  runBundle,
  type WorkerBundleRequest,
} from './run.js';
import { buildWorkerBundle } from './runtime.js';
import {
  appShellPackage,
  createFixture,
  type FakeEsbuild,
  type Fixture,
  type FixtureOptions,
  fakeEsbuild,
  packagesWithAppShell,
} from './testing/run-fixtures.js';

const here = dirname(fileURLToPath(import.meta.url));
const BUNDLE =
  'node_modules/@happyvertical/smrt-app-shell/worker-bundle/app-worker.js';

const fixtures: Fixture[] = [];
function fixture(options: FixtureOptions = {}): Fixture {
  const created = createFixture({
    packages: packagesWithAppShell(),
    dependencies: {
      a: '^1.0.0',
      b: '^1.0.0',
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

function seamsWith(item: Fixture, esbuild: FakeEsbuild): BundleSeams {
  return item.seams({
    bundleWorker: (request: WorkerBundleRequest) =>
      buildWorkerBundle(esbuild, request),
  });
}

const CHUNK =
  "export const load = () => import('googleapis');\nexport default 1;\n";

async function scan(
  item: Fixture,
  lazyLoads: Parameters<typeof fakeEsbuild>[2],
): Promise<Awaited<ReturnType<typeof runBundle>>> {
  return runBundle(
    await item.plan(),
    seamsWith(item, fakeEsbuild({ 'app-worker.js': CHUNK }, lazyLoads)),
  );
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BundleError);
    return (error as BundleError).code;
  }
  throw new Error('expected the bundle to fail');
}

const fromA = { input: 'a/index.js', specifier: 'googleapis' };
const fromB = { input: 'b/index.js', specifier: 'googleapis' };

describe('worker bundle scan attribution', () => {
  it('accepts a lazy import approved for the package that wrote it', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [{ from: 'a', specifier: 'googleapis' }],
      },
    });
    const { report } = await scan(item, [fromA]);
    expect(report.features.acknowledgedDynamicImports).toEqual([
      { from: BUNDLE, specifier: 'googleapis' },
    ]);
  });

  it('still accepts an approval keyed on the app shell (the earlier model)', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [
          { from: '@happyvertical/smrt-app-shell', specifier: 'googleapis' },
        ],
      },
    });
    await scan(item, [fromA]);
  });

  it('fails closed when nobody approved the import', async () => {
    expect(await code(scan(fixture(), [fromA]))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('fails closed when only another package is approved', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [{ from: 'b', specifier: 'googleapis' }],
      },
    });
    expect(await code(scan(item, [fromA]))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('needs every package that wrote the import approved, not one of them', async () => {
    const ack = { from: 'a', specifier: 'googleapis' };
    const partial = fixture({
      config: { acknowledgedDynamicImports: [ack] },
    });
    expect(await code(scan(partial, [fromA, fromB]))).toBe(
      'dynamic_import_unacknowledged',
    );
    const both = fixture({
      config: {
        acknowledgedDynamicImports: [
          ack,
          { from: 'b', specifier: 'googleapis' },
        ],
      },
    });
    await scan(both, [fromA, fromB]);
  });

  it('fails closed when the metafile names no importer for the import', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [{ from: 'a', specifier: 'googleapis' }],
      },
    });
    expect(await code(scan(item, []))).toBe('dynamic_import_unacknowledged');
    // An importer of another specifier says nothing about this one.
    expect(
      await code(
        scan(
          fixture({
            config: {
              acknowledgedDynamicImports: [
                { from: 'a', specifier: 'googleapis' },
              ],
            },
          }),
          [{ input: 'a/index.js', specifier: 'other' }],
        ),
      ),
    ).toBe('dynamic_import_unacknowledged');
  });

  it('ignores a static import in the metafile when attributing a lazy one', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [{ from: 'a', specifier: 'googleapis' }],
      },
    });
    expect(
      await code(scan(item, [{ ...fromA, kind: 'import-statement' }])),
    ).toBe('dynamic_import_unacknowledged');
  });

  it('never lets an approval cover a static import of a removed package', async () => {
    const item = fixture({
      config: {
        acknowledgedDynamicImports: [{ from: 'a', specifier: 'googleapis' }],
      },
    });
    const error = await code(
      runBundle(
        await item.plan(),
        seamsWith(
          item,
          fakeEsbuild(
            {
              'app-worker.js':
                "import g from 'googleapis';\nexport default g;\n",
            },
            [fromA],
          ),
        ),
      ),
    );
    expect(error).toBe('removed_package_imported');
  });

  it('honours the originating first-party package own lazyImports', async () => {
    const packages = [
      ...packagesWithAppShell(),
      {
        name: '@happyvertical/sql',
        version: '1.0.0',
        files: { 'index.js': 'export default 1;\n' },
        manifest: { smrtDesktop: { lazyImports: ['googleapis'] } },
      },
    ];
    const item = fixture({
      packages,
      dependencies: {
        a: '^1.0.0',
        googleapis: '^170.0.0',
        '@happyvertical/sql': '^1.0.0',
        '@happyvertical/smrt-app-shell': '^0.79.0',
      },
    });
    await scan(item, [
      { input: '@happyvertical/sql/index.js', specifier: 'googleapis' },
    ]);
  });
});

describe("Tricia's existing approvals with workerBundle on", () => {
  const tricia = JSON.parse(
    readFileSync(
      resolve(here, '../../examples/tricia/smrt-desktop.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;

  function triciaFixture(extra: Record<string, unknown> = {}): Fixture {
    return fixture({
      packages: [
        ...packagesWithAppShell(),
        ...['@happyvertical/sql', '@happyvertical/smrt-core'].map((name) => ({
          name,
          version: '1.0.0',
          dependencies: {
            '@duckdb/node-api': '^1.0.0',
            tsx: '^4.0.0',
            'oxc-transform': '^1.0.0',
          },
          files: { 'index.js': 'export default 1;\n' },
        })),
        ...['@duckdb/node-api', 'tsx', 'oxc-transform'].map((name) => ({
          name,
          version: '1.0.0',
          files: { 'index.js': 'export default 1;\n' },
        })),
      ],
      dependencies: {
        a: '^1.0.0',
        '@happyvertical/sql': '^1.0.0',
        '@happyvertical/smrt-core': '^1.0.0',
        '@happyvertical/smrt-app-shell': '^0.79.0',
      },
      config: { ...tricia, ...extra },
    });
  }

  const chunk = [
    "export const duck = () => import('@duckdb/node-api');",
    "export const tsx = () => import('tsx');",
    "export const oxc = () => import('oxc-transform');",
    'export default 1;',
    '',
  ].join('\n');
  const lazyLoads = [
    { input: '@happyvertical/sql/index.js', specifier: '@duckdb/node-api' },
    { input: '@happyvertical/smrt-core/index.js', specifier: 'tsx' },
    { input: '@happyvertical/smrt-core/index.js', specifier: 'oxc-transform' },
  ];

  it('passes the scan with the unchanged acknowledgedDynamicImports keys', async () => {
    const item = triciaFixture();
    const { report } = await runBundle(
      await item.plan(),
      seamsWith(item, fakeEsbuild({ 'app-worker.js': chunk }, lazyLoads)),
    );
    expect(
      report.features.acknowledgedDynamicImports.map((e) => e.specifier),
    ).toEqual(['@duckdb/node-api', 'oxc-transform', 'tsx']);
  });

  it('still fails closed on a lazy import Tricia did not approve', async () => {
    const item = triciaFixture();
    const error = await code(
      runBundle(
        await item.plan(),
        seamsWith(
          item,
          fakeEsbuild(
            {
              'app-worker.js': `${chunk}export const g = () => import('googleapis');\n`,
            },
            [
              ...lazyLoads,
              { input: '@happyvertical/sql/index.js', specifier: 'googleapis' },
            ],
          ),
        ),
      ),
    );
    expect(error).toBe('dynamic_import_unacknowledged');
  });

  it('does not let the sql approval cover the same import written by another package', async () => {
    const item = triciaFixture();
    const error = await code(
      runBundle(
        await item.plan(),
        seamsWith(
          item,
          fakeEsbuild({ 'app-worker.js': chunk }, [
            ...lazyLoads,
            { input: 'a/index.js', specifier: '@duckdb/node-api' },
          ]),
        ),
      ),
    );
    expect(error).toBe('dynamic_import_unacknowledged');
  });
});
