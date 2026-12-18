/**
 * Scan attribution for the worker bundle (#6357): a lazy import of a removed
 * package inside a bundled chunk is judged against the packages whose own
 * source holds the same load (esbuild's metafile lists the bundled inputs), so
 * a product's existing `acknowledgedDynamicImports` keep working with
 * `workerBundle` on, and one package's approval never covers another's.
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
  createFixture,
  type FakeEsbuild,
  type Fixture,
  type FixtureOptions,
  fakeEsbuild,
  type PackageSpec,
  packagesWithAppShell,
} from './testing/run-fixtures.js';

const here = dirname(fileURLToPath(import.meta.url));
const BUNDLE =
  'node_modules/@happyvertical/smrt-app-shell/worker-bundle/app-worker.js';

/** A kept package whose source holds `source` (never reached by the app). */
function writer(name: string, source: string, lazyImports?: string[]) {
  return {
    name,
    version: '1.0.0',
    files: { 'index.js': source },
    ...(lazyImports === undefined
      ? {}
      : { manifest: { smrtDesktop: { lazyImports } } }),
  } satisfies PackageSpec;
}

const LAZY = "export const load = () => import('googleapis');\n";
const REQUIRE = "export const load = () => require('googleapis');\n";
const RESOLVE =
  "export const where = () => import.meta.resolve('googleapis');\n";

const fixtures: Fixture[] = [];
function fixture(
  writers: PackageSpec[],
  options: FixtureOptions = {},
): Fixture {
  const created = createFixture({
    packages: [...packagesWithAppShell(), ...writers],
    dependencies: {
      a: '^1.0.0',
      googleapis: '^170.0.0',
      '@happyvertical/smrt-app-shell': '^0.79.0',
      ...Object.fromEntries(writers.map((item) => [item.name, '^1.0.0'])),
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

async function build(
  item: Fixture,
  chunk: string,
  inputs: readonly string[],
): Promise<Awaited<ReturnType<typeof runBundle>>> {
  return runBundle(
    await item.plan(),
    seamsWith(item, fakeEsbuild({ 'app-worker.js': chunk }, inputs)),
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

const approve = (...from: string[]) => ({
  acknowledgedDynamicImports: from.map((name) => ({
    from: name,
    specifier: 'googleapis',
  })),
});

describe('worker bundle scan attribution', () => {
  const A = () => writer('writer-a', LAZY);
  const B = () => writer('writer-b', LAZY);

  it('accepts a lazy import approved for the package that wrote it', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    const { report } = await build(item, LAZY, ['writer-a/index.js']);
    expect(report.features.acknowledgedDynamicImports).toEqual([
      { from: BUNDLE, specifier: 'googleapis' },
    ]);
  });

  it('still accepts an approval keyed on the app shell (the earlier model)', async () => {
    const item = fixture([A()], {
      config: approve('@happyvertical/smrt-app-shell'),
    });
    await build(item, LAZY, ['writer-a/index.js']);
  });

  it('fails closed when nobody approved the import', async () => {
    const item = fixture([A()]);
    expect(await code(build(item, LAZY, ['writer-a/index.js']))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('fails closed when only another package is approved', async () => {
    const item = fixture([A(), B()], { config: approve('writer-b') });
    expect(await code(build(item, LAZY, ['writer-a/index.js']))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('needs every package that wrote the import approved, not one of them', async () => {
    const both = ['writer-a/index.js', 'writer-b/index.js'];
    const partial = fixture([A(), B()], { config: approve('writer-a') });
    expect(await code(build(partial, LAZY, both))).toBe(
      'dynamic_import_unacknowledged',
    );
    const all = fixture([A(), B()], {
      config: approve('writer-a', 'writer-b'),
    });
    await build(all, LAZY, both);
  });

  it('fails closed when no bundled source holds the load', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    // The metafile lists no input at all, then one that holds something else.
    expect(await code(build(item, LAZY, []))).toBe(
      'dynamic_import_unacknowledged',
    );
    const other = fixture([writer('writer-a', "export default 'x';\n")], {
      config: approve('writer-a'),
    });
    expect(await code(build(other, LAZY, ['writer-a/index.js']))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('fails closed when the load is of another kind than the approved package wrote', async () => {
    // writer-a holds an import(); the chunk carries a require().
    const item = fixture([A()], { config: approve('writer-a') });
    expect(await code(build(item, REQUIRE, ['writer-a/index.js']))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('never lets an approved package cover another package writing the same load unseen by esbuild', async () => {
    // Both packages write require('googleapis') (writer-b through its own
    // createRequire, which esbuild does not record as an import): the same
    // lexer finds both in their sources, so both must be approved.
    const both = ['writer-a/index.js', 'writer-b/index.js'];
    const shadowed = writer(
      'writer-b',
      "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport const load = () => require('googleapis');\n",
    );
    const item = fixture([writer('writer-a', REQUIRE), shadowed], {
      config: approve('writer-a'),
    });
    expect(await code(build(item, REQUIRE, both))).toBe(
      'dynamic_import_unacknowledged',
    );
    // import.meta.resolve() is judged the same way.
    const resolved = fixture(
      [writer('writer-a', LAZY), writer('writer-b', RESOLVE)],
      { config: approve('writer-a') },
    );
    expect(await code(build(resolved, `${LAZY}${RESOLVE}`, both))).toBe(
      'dynamic_import_unacknowledged',
    );
  });

  it('counts a top-level require of a bundled package as the lazy load it becomes', async () => {
    const item = fixture(
      [
        writer(
          'writer-a',
          "const g = require('googleapis');\nexport default g;\n",
        ),
      ],
      { config: approve('writer-a') },
    );
    // Wrapped by the bundler, the same call sits inside a function.
    await build(item, REQUIRE, ['writer-a/index.js']);
  });

  it('fails closed when a bundled script cannot be read', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    expect(
      await code(build(item, LAZY, ['writer-a/index.js', 'missing/index.js'])),
    ).toBe('dynamic_import_unacknowledged');
  });

  it('never lets an approval cover a static import of a removed package', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    expect(
      await code(
        build(item, "import g from 'googleapis';\nexport default g;\n", [
          'writer-a/index.js',
        ]),
      ),
    ).toBe('removed_package_imported');
  });

  it('honours the originating first-party package own lazyImports', async () => {
    const item = fixture([writer('@happyvertical/sql', LAZY, ['googleapis'])]);
    await build(item, LAZY, ['@happyvertical/sql/index.js']);
    // A third-party package carrying the same field gets no such pass.
    const third = fixture([writer('writer-a', LAZY, ['googleapis'])]);
    expect(await code(build(third, LAZY, ['writer-a/index.js']))).toBe(
      'dynamic_import_unacknowledged',
    );
  });
});

describe("Tricia's existing approvals with workerBundle on", () => {
  const tricia = JSON.parse(
    readFileSync(
      resolve(here, '../../examples/tricia/smrt-desktop.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;

  const duck = "export const duck = () => import('@duckdb/node-api');\n";
  const tsx = "export const tsx = () => import('tsx');\n";
  const oxc = "export const oxc = () => import('oxc-transform');\n";
  const chunk = `${duck}${tsx}${oxc}export default 1;\n`;

  function triciaFixture(extra: PackageSpec[] = []): Fixture {
    const removed = ['@duckdb/node-api', 'tsx', 'oxc-transform'].map(
      (name) => ({
        name,
        version: '1.0.0',
        files: { 'index.js': 'export default 1;\n' },
      }),
    );
    return fixture(
      [
        writer('@happyvertical/sql', duck),
        writer('@happyvertical/smrt-core', `${tsx}${oxc}`),
        ...removed,
        ...extra,
      ],
      { config: tricia },
    );
  }
  const bundled = [
    '@happyvertical/sql/index.js',
    '@happyvertical/smrt-core/index.js',
  ];

  it('passes the scan with the unchanged acknowledgedDynamicImports keys', async () => {
    const { report } = await build(triciaFixture(), chunk, bundled);
    expect(
      report.features.acknowledgedDynamicImports.map((e) => e.specifier),
    ).toEqual(['@duckdb/node-api', 'oxc-transform', 'tsx']);
  });

  it('still fails closed on a lazy import Tricia did not approve', async () => {
    const item = triciaFixture([writer('writer-g', LAZY)]);
    expect(
      await code(
        build(item, `${chunk}${LAZY}`, [...bundled, 'writer-g/index.js']),
      ),
    ).toBe('dynamic_import_unacknowledged');
  });

  it('does not let the sql approval cover another package writing the same import', async () => {
    const item = triciaFixture([writer('writer-x', duck)]);
    expect(
      await code(build(item, chunk, [...bundled, 'writer-x/index.js'])),
    ).toBe('dynamic_import_unacknowledged');
  });
});
