import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as realBundler from '@happyvertical/smrt-desktop/bundler';
import * as realBuilder from '@happyvertical/smrt-macos';
import { describe, expect, it, vi } from 'vitest';
import {
  type DesktopBuildIo,
  type DesktopBundleCliOptions,
  type DesktopBundleIo,
  DesktopBundleUsageError,
  desktopCommands,
  loadDesktopTarget,
  parseDesktopBundleOptions,
  runDesktopBuild,
  runDesktopBundle,
} from '../desktop.js';

const {
  BUNDLE_EXIT_CODES,
  BundleError,
  bundleExitCode,
  serializeBundleReport,
} = realBundler;

const report = {
  version: 1,
  tool: { name: '@happyvertical/smrt-desktop', version: '0.0.0' },
  product: {
    productId: 'smrt-start',
    bundleId: 'com.happyvertical.smrt-start',
    displayName: 'SMRT Start',
    productVersion: '1.2.3',
    channel: 'stable',
  },
  target: 'aarch64-apple-darwin',
  host: { platform: 'darwin', arch: 'arm64', node: '26.8.1', pnpm: '11.25.0' },
  inputs: {
    packageJsonSha256: '1'.repeat(64),
    lockfileSha256: '2'.repeat(64),
    buildTreeSha256: '3'.repeat(64),
  },
  node: {
    version: '26.8.1',
    distFile: 'node-v26.8.1-darwin-arm64.tar.gz',
    archiveSha256: '4'.repeat(64),
    binarySha256: '5'.repeat(64),
    machine: 'arm64',
    pin: {
      verification: 'unverified',
      source: 'https://nodejs.org/dist/v26.8.1/SHASUMS256.txt',
      retrieved: '2026-11-09T00:43:17Z',
      shasumsSha256: 'a'.repeat(64),
      signerFingerprints: [],
    },
  },
  bridge: {
    file: 'bridge/smrt-mcp-bridge.mjs',
    sha256: '6'.repeat(64),
    bytes: 9,
  },
  features: {
    enabled: [],
    removedPackages: [],
    acknowledgedDynamicImports: [],
  },
  importScan: {
    filesReached: 3,
    loadTimeFiles: 2,
    unresolvedBareImports: 0,
    nonLiteralImports: 0,
    unscannedFiles: 0,
  },
  packages: [],
  natives: [],
  nativeExceptions: [],
  pruned: {
    files: 1,
    bytes: 2,
    removedPackageFiles: 3,
    removedPackageBytes: 4,
  },
  files: {
    count: 3,
    bytes: 3 * 1024 * 1024,
    listSha256: '7'.repeat(64),
    tauriBundleSha256: '8'.repeat(64),
    breakdown: {
      nodeBinary: 1048576,
      nodeModules: 1048576,
      appBuild: 1048576,
      other: 0,
    },
  },
} as const;

interface Harness {
  io: DesktopBundleIo;
  stdout: string[];
  stderr: string[];
  plan: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
}

function harness(run: () => unknown): Harness {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const plan = vi.fn(async (input: unknown) => ({ input }));
  const runFn = vi.fn(
    async (
      _plan: unknown,
      seams: Pick<
        realBundler.CreateBundleSeamsOptions,
        'onStage' | 'nodeArchiveTransfer'
      >,
    ) => {
      seams.onStage?.('inputs');
      seams.onStage?.('install');
      return run();
    },
  );
  const io: DesktopBundleIo = {
    loadBundler: async () =>
      ({
        ...realBundler,
        createBundlePlan: plan,
        createBundleSeams: (options: { onStage?: (s: string) => void }) =>
          options,
        runBundle: runFn,
      }) as unknown as typeof realBundler,
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
  };
  return { io, stdout, stderr, plan, run: runFn };
}

const ok = () => ({
  report,
  outDir: '/out',
  warnings: ['installed size is large'],
  stages: [],
});

it('forwards an injected Node archive transfer to the bundle seams', async () => {
  const { io, run } = harness(ok);
  const nodeArchiveTransfer = vi.fn(async () => {});
  expect(
    await runDesktopBundle([], { out: '/out' }, { ...io, nodeArchiveTransfer }),
  ).toBe(0);
  expect(run).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ nodeArchiveTransfer }),
  );
});

it("hands the build tooling's pinned esbuild to the bundle seams (smrt#6349)", async () => {
  const { io, run } = harness(ok);
  const loadEsbuild = vi.fn(async () => ({
    version: '0.0.0',
    build: async () => ({}),
  }));
  expect(
    await runDesktopBundle([], { out: '/out' }, { ...io, loadEsbuild }),
  ).toBe(0);
  expect(run).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ loadEsbuild }),
  );
  // The default loads smrt-cli's own esbuild dependency, lazily.
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../desktop.ts'),
    'utf8',
  );
  expect(source).toMatch(/import\(\s*'esbuild'\s*\)/);
  const cli = JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../../package.json'),
      'utf8',
    ),
  ) as { dependencies: Record<string, string> };
  expect(cli.dependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);
});

describe('desktop bundle option parsing', () => {
  it('maps every flag onto the bundler input', () => {
    const options: DesktopBundleCliOptions = {
      app: 'apps/start',
      build: 'apps/start/build',
      config: 'apps/start/smrt-desktop.json',
      target: 'x86_64-unknown-linux-gnu',
      out: 'dist/bundle',
      'product-id': 'smrt-start',
      'bundle-id': 'com.happyvertical.smrt-start',
      'display-name': 'SMRT Start',
      'product-version': '1.2.3',
      channel: 'beta',
      'node-version': '26.8.1',
      'node-archive': 'node.tar.gz',
      'node-cache': '/cache',
      bridge: 'bridge.mjs',
      features: 'images, ai-providers',
      'max-size': '350',
      measure: true,
      offline: true,
      'keep-sourcemaps': true,
      'require-verified-pins': true,
      force: true,
      json: true,
    };
    expect(parseDesktopBundleOptions([], options)).toEqual({
      json: true,
      input: {
        appDir: 'apps/start',
        buildDir: 'apps/start/build',
        productConfigPath: 'apps/start/smrt-desktop.json',
        target: 'x86_64-unknown-linux-gnu',
        outDir: 'dist/bundle',
        productId: 'smrt-start',
        bundleId: 'com.happyvertical.smrt-start',
        displayName: 'SMRT Start',
        productVersion: '1.2.3',
        channel: 'beta',
        nodeVersion: '26.8.1',
        nodeArchive: 'node.tar.gz',
        nodeCache: '/cache',
        bridgeFile: 'bridge.mjs',
        features: ['images', 'ai-providers'],
        maxSizeMB: 350,
        keepSourceMaps: true,
        offline: true,
        requireVerifiedPins: true,
        force: true,
        measure: true,
      },
    });
  });

  it('defaults the app to the current directory and leaves the rest unset', () => {
    expect(parseDesktopBundleOptions([], { out: 'o' })).toEqual({
      json: false,
      input: { appDir: '.', outDir: 'o' },
    });
  });

  it.each<[string, DesktopBundleCliOptions, string[]]>([
    ['out', {}, []],
    ['out', { out: '' }, []],
    ['max-size', { out: 'o', 'max-size': '0' }, []],
    ['max-size', { out: 'o', 'max-size': 'big' }, []],
    ['max-size', { out: 'o', 'max-size': '1.5' }, []],
    ['features', { out: 'o', features: 'a,,b' }, []],
    ['target', { out: 'o', target: '' }, []],
    ['measure', { out: 'o', measure: 'yes' as never }, []],
    ['(arguments)', { out: 'o' }, ['stray']],
  ])('rejects a bad %s', (field, options, args) => {
    try {
      parseDesktopBundleOptions(args, options);
      throw new Error('expected a usage error');
    } catch (error) {
      expect(error).toBeInstanceOf(DesktopBundleUsageError);
      expect((error as DesktopBundleUsageError).field).toBe(field);
    }
  });
});

describe('desktop bundle exit codes', () => {
  it('returns 0 and prints a summary on success', async () => {
    const h = harness(ok);
    expect(await runDesktopBundle([], { out: 'o' }, h.io)).toBe(0);
    const out = h.stdout.join('');
    expect(out).toContain('Bundle written to /out');
    expect(out).toContain('3.0 MiB in 3 files');
    expect(out).toContain('smrt-start@1.2.3 (aarch64-apple-darwin)');
    expect(h.stderr.join('')).toContain(
      `[1/${realBundler.BUNDLE_STAGES.length}] inputs`,
    );
    expect(h.stderr.join('')).toContain('warning: installed size is large');
    expect(h.plan).toHaveBeenCalledWith(
      expect.objectContaining({ outDir: 'o' }),
    );
  });

  it('prints only the canonical report on stdout with --json', async () => {
    const h = harness(ok);
    expect(await runDesktopBundle([], { out: 'o', json: true }, h.io)).toBe(0);
    expect(h.stdout.join('')).toBe(serializeBundleReport(report as never));
    expect(h.stderr.join('')).not.toContain('[1/');
  });

  const table: [string, () => unknown, number][] = [
    ['usage', () => new BundleError('measure_needs_host_target'), 2],
    ['invalid input', () => new BundleError('bridge_missing'), 3],
    ['provenance', () => new BundleError('lockfile_drift'), 4],
    ['verification', () => new BundleError('build_step_required'), 5],
    ['budget', () => new BundleError('size_budget_exceeded'), 6],
    ['child failed', () => new BundleError('pnpm_failed'), 7],
    ['io', () => new BundleError('io_failed', {}, 'tree'), 8],
    ['internal', () => new Error('boom /secret/path'), 1],
  ];

  it.each(
    table,
  )('maps a %s failure to its exit code', async (_name, make, code) => {
    const h = harness(() => {
      throw make();
    });
    expect(await runDesktopBundle([], { out: 'o' }, h.io)).toBe(code);
    expect(bundleExitCode(make())).toBe(code);
    expect(h.stderr.join('')).not.toContain('/secret/path');
    expect(h.stdout.join('')).toBe('');
  });

  it('keeps the table in step with the bundler', () => {
    expect(table.map(([, , code]) => code).sort()).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(Object.values(BUNDLE_EXIT_CODES).sort()).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it('reports a usage error without touching the bundler', async () => {
    const h = harness(ok);
    expect(await runDesktopBundle([], {}, h.io)).toBe(2);
    expect(h.plan).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
    expect(h.stderr.join('')).toContain('[invalid_option, exit 2]');
    expect(h.stderr.join('')).toContain('option: out');
  });

  it('prints a failure document on stdout with --json and keeps stderr for humans', async () => {
    const h = harness(() => {
      throw new BundleError('lockfile_drift', { stage: 'install' });
    });
    expect(await runDesktopBundle([], { out: 'o', json: true }, h.io)).toBe(4);
    const document = JSON.parse(h.stdout.join(''));
    expect(document).toMatchObject({
      ok: false,
      code: 'lockfile_drift',
      category: 'provenance',
      exitCode: 4,
      stage: 'install',
    });
    expect(h.stderr.join('')).toContain('lockfile_drift');
  });

  it('lists offending subjects and native failures for a human', async () => {
    const h = harness(() => {
      throw new BundleError(
        'verification_failed',
        {
          stage: 'natives',
          failures: [{ path: 'resources/app/x.node', reason: 'wrong_machine' }],
          subjects: ['resources/app/x.node'],
        },
        'native',
      );
    });
    expect(await runDesktopBundle([], { out: 'o' }, h.io)).toBe(5);
    expect(h.stderr.join('')).toContain('resources/app/x.node: wrong_machine');
  });

  it('prints the report of an over-budget bundle that was not published', async () => {
    const h = harness(() => {
      throw new BundleError('size_budget_exceeded', {
        stage: 'report',
        report: report as never,
      });
    });
    expect(await runDesktopBundle([], { out: 'o' }, h.io)).toBe(6);
    expect(h.stderr.join('')).toContain(
      'installed size: 3.0 MiB (3 files); nothing was published',
    );

    const json = harness(() => {
      throw new BundleError('size_budget_exceeded', {
        report: report as never,
      });
    });
    expect(await runDesktopBundle([], { out: 'o', json: true }, json.io)).toBe(
      6,
    );
    expect(JSON.parse(json.stdout.join('')).report.files.bytes).toBe(
      3 * 1024 * 1024,
    );
  });

  it('reports a bundler that cannot be loaded as an internal error', async () => {
    const stderr: string[] = [];
    const code = await runDesktopBundle(
      [],
      { out: 'o' },
      {
        loadBundler: async () => {
          throw new Error('missing');
        },
        stdout: () => undefined,
        stderr: (text) => stderr.push(text),
      },
    );
    expect(code).toBe(1);
    expect(stderr.join('')).toContain('could not be loaded');
  });
});

describe('desktop bundle command definition', () => {
  const command = desktopCommands['desktop bundle'];

  it('is registered under its two-word name with no positional arguments', () => {
    expect(Object.keys(desktopCommands)).toEqual([
      'desktop build',
      'desktop bundle',
    ]);
    expect(command?.name).toBe('desktop bundle');
    expect(command?.args).toEqual([]);
  });

  it('documents every flag in its help', () => {
    expect(Object.keys(command?.options ?? {}).sort()).toEqual(
      [
        'app',
        'build',
        'bridge',
        'bundle-id',
        'channel',
        'config',
        'display-name',
        'features',
        'force',
        'json',
        'keep-sourcemaps',
        'max-size',
        'measure',
        'node-archive',
        'node-cache',
        'node-version',
        'offline',
        'out',
        'product-id',
        'product-version',
        'require-verified-pins',
        'target',
      ].sort(),
    );
    for (const option of Object.values(command?.options ?? {})) {
      expect(option.description.length).toBeGreaterThan(10);
    }
    expect(command?.description).toContain('exit codes');
  });

  it('sets the process exit code from the handler', async () => {
    const previous = process.exitCode;
    try {
      await command?.handler?.([], { json: false } as never);
      expect(process.exitCode).toBe(2);
    } finally {
      process.exitCode = previous;
    }
  });
});

describe('desktop bundle is loaded lazily', () => {
  it('imports the bundler only dynamically', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../desktop.ts'),
      'utf8',
    );
    const staticImports = source
      .split('\n')
      .filter((line) => /^import\s/.test(line) && !/^import type\s/.test(line));
    for (const target of ['macos', 'linux', 'windows']) {
      expect(staticImports.join('\n')).not.toContain(`smrt-${target}`);
      expect(source).toContain(`import('@happyvertical/smrt-${target}')`);
    }
  });
});

describe('desktop build', () => {
  const result = {
    outDir: '/out',
    target: 'aarch64-apple-darwin',
    product: {
      productId: 'demo',
      bundleId: 'com.example.demo',
      displayName: 'Demo',
      productVersion: '1.0.0',
    },
    wrapperVersion: '0.60.18',
    installers: ['Demo.app'],
    signed: false,
    smoke: false,
    warnings: ['w'],
  } as const;

  function io(overrides: Partial<typeof realBuilder> = {}) {
    const out: string[] = [];
    const err: string[] = [];
    const runBuild = vi.fn(async () => result);
    const createBuildSeams = vi.fn(async () => ({}) as never);
    const harness: DesktopBuildIo = {
      loadBuilder: async (target) =>
        ({
          ...(await loadDesktopTarget(target)),
          runBuild,
          createBuildSeams,
          ...overrides,
        }) as never,
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    };
    return { harness, out, err, runBuild, createBuildSeams };
  }

  it('passes the Windows sign relay through to the plan and refuses it elsewhere', async () => {
    const h = io();
    expect(
      await runDesktopBuild(
        [],
        {
          bundle: 'b',
          out: 'o',
          target: 'x86_64-pc-windows-gnu',
          'sign-relay': 'record',
          'sign-relay-dir': 'r',
        },
        h.harness,
      ),
    ).toBe(0);
    expect(h.runBuild).toHaveBeenCalledWith(
      expect.objectContaining({
        signRelay: { mode: 'record', dir: resolve('r') },
      }),
      expect.anything(),
    );
    const bad = io();
    expect(
      await runDesktopBuild(
        [],
        {
          bundle: 'b',
          out: 'o',
          target: 'aarch64-apple-darwin',
          'sign-relay': 'record',
          'sign-relay-dir': 'r',
        },
        bad.harness,
      ),
    ).toBe(2);
    expect(bad.runBuild).not.toHaveBeenCalled();
  });

  it('builds from a plan made of the options and prints a summary', async () => {
    const h = io();
    const code = await runDesktopBuild(
      [],
      { app: 'a', bundle: 'b', out: 'o', target: 'aarch64-apple-darwin' },
      h.harness,
    );
    expect(code).toBe(0);
    expect(h.runBuild).toHaveBeenCalledWith(
      {
        appDir: resolve('a'),
        bundleDir: resolve('b'),
        outDir: resolve('o'),
        target: 'aarch64-apple-darwin',
        smoke: false,
      },
      expect.anything(),
    );
    expect(h.out.join('')).toContain('Unsigned installer written to /out');
    expect(h.out.join('')).toContain('signed     no');
    expect(h.err.join('')).toContain('warning: w');
  });

  it('prints the result as JSON with --json', async () => {
    const h = io();
    const code = await runDesktopBuild(
      [],
      { bundle: 'b', out: 'o', target: 'aarch64-apple-darwin', json: true },
      h.harness,
    );
    expect(code).toBe(0);
    expect(JSON.parse(h.out.join(''))).toMatchObject({
      ok: true,
      signed: false,
    });
  });

  it('refuses bad options without touching the seams', async () => {
    for (const [args, options, field] of [
      [['x'], { bundle: 'b', out: 'o' }, '(arguments)'],
      [[], { out: 'o' }, 'bundle'],
      [[], { bundle: 'b' }, 'out'],
      [[], { bundle: '', out: 'o' }, 'bundle'],
      [[], { bundle: 'b', out: 'o', smoke: 'yes' }, 'smoke'],
    ] as const) {
      const h = io();
      const code = await runDesktopBuild(args, options as never, h.harness);
      expect(code, field).toBe(2);
      expect(h.err.join('')).toContain(`option: ${field}`);
      expect(h.createBuildSeams).not.toHaveBeenCalled();
    }
  });

  it('maps a BuildError to its exit code with fixed text only', async () => {
    const h = io({
      runBuild: async () => {
        throw new realBuilder.BuildError('wrapper_version_drift', {
          stage: 'inputs',
        });
      },
    });
    const code = await runDesktopBuild(
      [],
      { bundle: 'b', out: 'o', target: 'aarch64-apple-darwin', json: true },
      h.harness,
    );
    expect(code).toBe(5);
    expect(JSON.parse(h.out.join(''))).toMatchObject({
      ok: false,
      code: 'wrapper_version_drift',
      exitCode: 5,
    });
    expect(h.err.join('')).toContain('wrapper_version_drift');
  });

  it('turns an unexpected error into an internal failure without its text', async () => {
    const h = io({
      runBuild: async () => {
        throw new Error('/secret/path leaked');
      },
    });
    const code = await runDesktopBuild(
      [],
      { bundle: 'b', out: 'o', target: 'aarch64-apple-darwin' },
      h.harness,
    );
    expect(code).toBe(1);
    expect(h.err.join('')).not.toContain('secret');
  });

  it('is registered with documented flags and loads the builder lazily', () => {
    const command = desktopCommands['desktop build'];
    expect(command?.args).toEqual([]);
    expect(Object.keys(command?.options ?? {}).sort()).toEqual(
      [
        'app',
        'bundle',
        'json',
        'out',
        'sign-relay',
        'sign-relay-dir',
        'smoke',
        'target',
      ].sort(),
    );
    expect(command?.description).toContain('UNSIGNED');
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../desktop.ts'),
      'utf8',
    );
    expect(source).toContain('loadBuilder: loadDesktopTarget');
  });
});
