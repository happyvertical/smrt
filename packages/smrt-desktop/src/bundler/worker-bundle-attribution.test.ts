/**
 * Scan attribution for the worker bundle (#6357): a lazy import of a removed
 * package inside a bundled chunk is judged against the packages whose source
 * made that load, as esbuild's own metafile records it (one entry per
 * occurrence, specifier decoded as the chunk carries it), so a product's
 * existing `acknowledgedDynamicImports` keep working with `workerBundle` on,
 * and one package's approval never covers another's or an occurrence esbuild
 * did not record.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BundleError } from './errors.js';
import { machoThin } from './native/testing/native-fixtures.js';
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

/** A kept package (never reached by the app; only named by the metafile). */
function writer(name: string, lazyImports?: string[]) {
  return {
    name,
    version: '1.0.0',
    files: { 'index.js': 'export default 1;\n' },
    ...(lazyImports === undefined
      ? {}
      : { manifest: { smrtDesktop: { lazyImports } } }),
  } satisfies PackageSpec;
}

type Load = NonNullable<Parameters<typeof fakeEsbuild>[1]>[number];
const load = (name: string, extra: Partial<Load> = {}): Load => ({
  input: `${name}/index.js`,
  specifier: 'googleapis',
  ...extra,
});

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
  loads: readonly Load[],
): Promise<Awaited<ReturnType<typeof runBundle>>> {
  return runBundle(
    await item.plan(),
    seamsWith(item, fakeEsbuild({ 'app-worker.js': chunk }, loads)),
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
const UNACKNOWLEDGED = 'dynamic_import_unacknowledged';

describe('worker bundle scan attribution', () => {
  const A = () => writer('writer-a');
  const B = () => writer('writer-b');

  it('accepts a lazy import approved for the package that wrote it', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    const { report } = await build(item, LAZY, [load('writer-a')]);
    expect(report.features.acknowledgedDynamicImports).toEqual([
      { from: BUNDLE, specifier: 'googleapis' },
    ]);
  });

  it('still accepts an approval keyed on the app shell (the earlier model)', async () => {
    const item = fixture([A()], {
      config: approve('@happyvertical/smrt-app-shell'),
    });
    await build(item, LAZY, [load('writer-a')]);
  });

  it('fails closed when nobody approved the import', async () => {
    const item = fixture([A()]);
    expect(await code(build(item, LAZY, [load('writer-a')]))).toBe(
      UNACKNOWLEDGED,
    );
  });

  it('fails closed when only another package is approved', async () => {
    const item = fixture([A(), B()], { config: approve('writer-b') });
    expect(await code(build(item, LAZY, [load('writer-a')]))).toBe(
      UNACKNOWLEDGED,
    );
  });

  it('needs every package that wrote the import approved, not one of them', async () => {
    const both = [load('writer-a'), load('writer-b')];
    const partial = fixture([A(), B()], { config: approve('writer-a') });
    expect(await code(build(partial, LAZY, both))).toBe(UNACKNOWLEDGED);
    const all = fixture([A(), B()], {
      config: approve('writer-a', 'writer-b'),
    });
    await build(all, LAZY, both);
  });

  it('fails closed when esbuild recorded no such load for the chunk', async () => {
    const item = () => fixture([A()], { config: approve('writer-a') });
    // Nothing recorded at all.
    expect(await code(build(item(), LAZY, []))).toBe(UNACKNOWLEDGED);
    // Another specifier, another kind, another output file.
    for (const other of [
      load('writer-a', { specifier: 'other' }),
      load('writer-a', { kind: 'require-call' }),
      load('writer-a', { output: 'chunk-AAAA.js' }),
    ]) {
      expect(await code(build(item(), LAZY, [other]))).toBe(UNACKNOWLEDGED);
    }
  });

  it('fails closed when the chunk holds a load esbuild did not record', async () => {
    const approved = { config: approve('writer-a') };
    // A's import() is recorded once; the chunk has a second one nobody
    // recorded for A (a package that wrote it where esbuild left it alone).
    const twice = `${LAZY}export const again = () => import('googleapis');\n`;
    expect(
      await code(build(fixture([A()], approved), twice, [load('writer-a')])),
    ).toBe(UNACKNOWLEDGED);
    // import.meta.resolve() is never recorded as an import.
    expect(
      await code(
        build(fixture([A()], approved), `${LAZY}${RESOLVE}`, [
          load('writer-a'),
        ]),
      ),
    ).toBe(UNACKNOWLEDGED);
  });

  it('accepts fewer surviving loads than esbuild recorded (tree shaking)', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    await build(item, LAZY, [load('writer-a', { count: 2 })]);
  });

  it('does not attribute require() or require.resolve(), recorded or not', async () => {
    // A recorded require.resolve() must not cover another package's
    // import.meta.resolve() (esbuild records only the former), and a
    // recorded require() is written as a helper the scanner does not read.
    const resolveA = fixture([A()], { config: approve('writer-a') });
    expect(
      await code(
        build(resolveA, RESOLVE, [
          load('writer-a', { kind: 'require-resolve' }),
        ]),
      ),
    ).toBe(UNACKNOWLEDGED);
    const requireA = fixture([A()], { config: approve('writer-a') });
    expect(
      await code(
        build(requireA, REQUIRE, [load('writer-a', { kind: 'require-call' })]),
      ),
    ).toBe(UNACKNOWLEDGED);
    // The app shell's own approval still covers them (the earlier model).
    const shell = fixture([A()], {
      config: approve('@happyvertical/smrt-app-shell'),
    });
    await build(shell, `${REQUIRE}${RESOLVE}`, [
      load('writer-a', { kind: 'require-call' }),
    ]);
  });

  it('never lets an approval cover a static import of a removed package', async () => {
    const item = fixture([A()], { config: approve('writer-a') });
    expect(
      await code(
        build(item, "import g from 'googleapis';\nexport default g;\n", [
          load('writer-a'),
        ]),
      ),
    ).toBe('removed_package_imported');
  });

  it('honours the originating first-party package own lazyImports', async () => {
    const item = fixture([writer('@happyvertical/sql', ['googleapis'])]);
    await build(item, LAZY, [load('@happyvertical/sql')]);
    // A third-party package carrying the same field gets no such pass.
    const third = fixture([writer('writer-a', ['googleapis'])]);
    expect(await code(build(third, LAZY, [load('writer-a')]))).toBe(
      UNACKNOWLEDGED,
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

  const chunk = [
    "export const duck = () => import('@duckdb/node-api');",
    "export const tsx = () => import('tsx/esm/api');",
    "export const oxc = () => import('oxc-transform');",
    'export default 1;',
    '',
  ].join('\n');
  const sql = '@happyvertical/sql';
  const core = '@happyvertical/smrt-core';
  const loads = [
    load(sql, { specifier: '@duckdb/node-api' }),
    load(core, { specifier: 'tsx/esm/api' }),
    load(core, { specifier: 'oxc-transform' }),
  ];

  function triciaFixture(extra: PackageSpec[] = []): Fixture {
    const removed = ['@duckdb/node-api', 'tsx', 'oxc-transform'].map(
      (name) => ({
        name,
        version: '1.0.0',
        files: { 'index.js': 'export default 1;\n' },
      }),
    );
    const binding: PackageSpec = {
      name: '@libsql/darwin-arm64',
      main: 'index.node',
      files: { 'index.node': machoThin({ cpu: 'arm64', filetype: 8 }) },
    };
    return fixture([writer(sql), writer(core), binding, ...removed, ...extra], {
      config: tricia,
    });
  }

  it('passes the scan with the unchanged acknowledgedDynamicImports keys', async () => {
    const { report } = await build(triciaFixture(), chunk, loads);
    expect(
      report.features.acknowledgedDynamicImports.map((e) => e.specifier),
    ).toEqual(['@duckdb/node-api', 'oxc-transform', 'tsx/esm/api']);
  });

  it('still fails closed on a lazy import Tricia did not approve', async () => {
    const item = triciaFixture([writer('writer-g')]);
    expect(
      await code(build(item, `${chunk}${LAZY}`, [...loads, load('writer-g')])),
    ).toBe(UNACKNOWLEDGED);
  });

  it('does not let the sql approval cover another package writing the same import', async () => {
    const item = triciaFixture([writer('writer-x')]);
    expect(
      await code(
        build(item, chunk, [
          ...loads,
          load('writer-x', { specifier: '@duckdb/node-api' }),
        ]),
      ),
    ).toBe(UNACKNOWLEDGED);
  });
});
