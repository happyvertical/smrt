import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { installers as linux } from '../../../smrt-linux/src/installers.js';
import { installers as macos } from '../../../smrt-macos/src/installers.js';
import { installers as windows } from '../../../smrt-windows/src/installers.js';
import { makeKey } from '../../wrapper/scripts/minisign-fixture.mjs';
import type { TargetTriple } from '../bundler/targets.js';
import {
  MISSING_UPDATER_KEY_PLACEHOLDER,
  TAURI_CLI_VERSION,
} from './constants.js';
import { BuildError } from './errors.js';
import {
  runBuild as buildInstaller,
  buildToolchainEnv,
  cargoLockWrapperVersion,
  cargoPackageVersion,
  createBuildPlan as planInstaller,
} from './run.js';
import {
  APP,
  BUNDLE,
  createFixture,
  type Fixture,
  OUT,
  TARGET,
} from './testing/fixtures.js';

const targets = { ...linux, ...macos, ...windows };
const createBuildPlan = (
  input: Parameters<typeof planInstaller>[0],
  host: Parameters<typeof planInstaller>[1],
) => planInstaller(input, host, targets);
const runBuild = (
  plan: Parameters<typeof buildInstaller>[0],
  seams: Parameters<typeof buildInstaller>[1],
) => buildInstaller(plan, seams, targets);

const host = { platform: 'darwin' as const, arch: 'arm64', cwd: '/' };
const plan = (extra: Record<string, unknown> = {}) =>
  createBuildPlan(
    { appDir: APP, bundleDir: BUNDLE, outDir: OUT, ...extra },
    host,
  );

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BuildError);
    return (error as BuildError).code;
  }
  throw new Error('expected a BuildError');
}

async function configuredBuild(
  fixture: Fixture,
  target = TARGET as TargetTriple,
) {
  let defaults: Record<string, unknown> = {};
  let overlay: Record<string, unknown> = {};
  const result = await runBuild(plan({ target }), {
    ...fixture.seams,
    async run(request) {
      if (request.command === 'tauri' && request.args[0] === 'build') {
        const config = request.args[request.args.indexOf('--config') + 1];
        const readJson = (path: string) =>
          JSON.parse(
            new TextDecoder().decode(
              fixture.fs.files.get(`${request.cwd}/${path}`),
            ),
          );
        defaults = readJson('tauri.conf.json');
        overlay = readJson(config as string);
      }
      return fixture.seams.run(request);
    },
  });
  return { defaults, overlay, result };
}

describe('createBuildPlan', () => {
  it('resolves relative paths against the invocation directory', () => {
    const relative = createBuildPlan(
      { appDir: '.', bundleDir: 'b/bundle', outDir: '../out' },
      { ...host, cwd: '/work/app' },
    );
    expect(relative).toMatchObject({
      appDir: '/work/app',
      bundleDir: '/work/app/b/bundle',
      outDir: '/work/out',
    });
  });
  it('defaults to the host target and rejects unsupported ones', () => {
    expect(plan().target).toBe(TARGET);
    expect(() => plan({ target: 'riscv64-unknown-linux-gnu' })).toThrow(
      BuildError,
    );
  });
  it('needs every path option', () => {
    expect(() =>
      createBuildPlan({ appDir: '', bundleDir: BUNDLE, outDir: OUT }, host),
    ).toThrow(BuildError);
  });
  it('refuses the smoke for a target that is not the host', () => {
    expect(() =>
      plan({ smoke: true, target: 'x86_64-unknown-linux-gnu' }),
    ).toThrow(expect.objectContaining({ code: 'smoke_needs_host_target' }));
  });
});

describe('the Cargo version readers', () => {
  it('read the package table only', () => {
    const toml =
      '[workspace]\nversion = "9.9.9"\n[package]\nname = "x"\nversion = "1.0.0" # c\n[dependencies]\nversion = "2"\n';
    expect(cargoPackageVersion(toml)).toBe('1.0.0');
    expect(
      cargoLockWrapperVersion(
        '[[package]]\nname = "smrt-desktop-wrapper"\nversion = "3.4.5"\n',
      ),
    ).toBe('3.4.5');
  });
});

describe('runBuild', () => {
  const helper = 'resources/app/node_modules/tool/bin/helper';
  const executableList = 'resources/package-executables.sha256';
  const content = '#!/usr/bin/perl\n';
  const digest = createHash('sha256').update(content).digest('hex');
  it.each([
    'aarch64-apple-darwin',
    'x86_64-unknown-linux-gnu',
  ] as const)('stages only the digest-listed package helper as executable for %s', async (target) => {
    const fixture = createFixture({
      target,
      extraResources: {
        [helper]: content,
        [helper + '-data']: content,
        [executableList]: `${digest}  ${helper}\n`,
      },
    });
    await runBuild(plan({ target }), fixture.seams);
    const mode = (file: string) =>
      [...fixture.fs.modes].find(([path]) => path.endsWith('/' + file))?.[1];
    expect(mode(helper)).toBe(0o755);
    expect(mode(helper + '-data')).toBe(0o644);
    expect(mode(executableList)).toBe(0o644);
  });
  it.each([
    'bad',
    `${digest}  resources/sidecar-manifest.json`,
    `${digest}  ${helper}-missing`,
    `${'0'.repeat(64)}  ${helper}`,
    `${digest}  ${helper}\n${digest}  ${helper}`,
  ])('refuses invalid package executable metadata (%#)', async (list) => {
    const fixture = createFixture({
      extraResources: {
        [helper]: content,
        [executableList]: list,
      },
    });
    expect(await code(runBuild(plan(), fixture.seams))).toBe('bundle_invalid');
    expect(fixture.fs.writes).toEqual([]);
  });

  it('builds an unsigned installer through the pinned stages', async () => {
    const fixture = createFixture();
    const result = await runBuild(plan(), fixture.seams);
    expect(result.signed).toBe(false);
    expect(result.installers).toEqual(['Demo App.app']);
    expect(fixture.stages).toEqual([
      'inputs',
      'materialize',
      'stage_bundle',
      'configure',
      'tauri_build',
      'collect',
    ]);
    const tauri = fixture.calls.find((c) => c.args[0] === 'build');
    expect(tauri?.args).toEqual([
      'build',
      '--no-sign',
      '--target',
      TARGET,
      '--config',
      'tauri.build.json',
      '--bundles',
      'app',
      '--',
      '--locked',
    ]);
    expect(
      fixture.fs.files.has(`${OUT}/Demo App.app/Contents/MacOS/demo`),
    ).toBe(true);
    // The scratch tree is gone and nothing was written beside the output.
    expect(
      [...fixture.fs.files.keys()].some((p) =>
        p.includes('.smrt-desktop-build-'),
      ),
    ).toBe(false);
  });

  it('writes the exact overlay with the product identity and no default endpoint', async () => {
    const { overlay } = await configuredBuild(createFixture());
    expect(overlay).toEqual({
      productName: 'Demo App',
      identifier: 'com.example.demo',
      version: '1.2.3',
      bundle: {
        icon: ['icons/product/icon.png', 'icons/product/icon.ico'],
        externalBin: ['binaries/demo-node'],
        resources: { 'resources/': './' },
        createUpdaterArtifacts: false,
      },
      plugins: {
        updater: { pubkey: 'dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=', endpoints: [] },
      },
    });
  });

  it('names the product where macOS says why the app asks for the microphone', async () => {
    const fixture = createFixture();
    let plist = '';
    await runBuild(plan(), {
      ...fixture.seams,
      async run(request) {
        if (request.command === 'tauri' && request.args[0] === 'build') {
          plist = new TextDecoder().decode(
            fixture.fs.files.get(`${request.cwd}/src/macos/Info.plist`),
          );
        }
        return fixture.seams.run(request);
      },
    });
    expect(plist).toBe(
      '<key>NSMicrophoneUsageDescription</key><string>Demo App listens.</string>',
    );
  });

  it('compiles and bundles the opt-in Apple bridge only for Apple silicon', async () => {
    const config = {
      appleFoundationModels: true,
      theme: { preset: 'glass', windowMaterial: 'auto' },
    };
    const fixture = createFixture({ config });
    const { overlay } = await configuredBuild(fixture);
    expect(overlay).toMatchObject({
      bundle: {
        externalBin: [
          'binaries/demo-node',
          'binaries/smrt-apple-foundation-models',
        ],
      },
      plugins: {
        'smrt-desktop': { appleFoundationModels: true, windowMaterial: 'auto' },
      },
    });
    expect(
      fixture.calls.find(({ command }) => command === 'xcrun')?.args,
    ).toEqual([
      '--sdk',
      'macosx',
      'swiftc',
      '-parse-as-library',
      '-target',
      'arm64-apple-macosx13.0',
      '-O',
      'native/apple-foundation-models.swift',
      '-o',
      'binaries/smrt-apple-foundation-models-aarch64-apple-darwin',
    ]);
    const target = 'x86_64-apple-darwin';
    const intel = createFixture({ config, target });
    expect((await configuredBuild(intel, target)).overlay).toMatchObject({
      bundle: { externalBin: ['binaries/demo-node'] },
    });
    expect(intel.calls.some(({ command }) => command === 'xcrun')).toBe(false);
  });

  it('fails an opt-in build if the Apple helper cannot be compiled', async () => {
    const fixture = createFixture({ config: { appleFoundationModels: true } });
    fixture.exit.xcrun = 1;
    await expect(runBuild(plan(), fixture.seams)).rejects.toMatchObject({
      code: 'apple_bridge_build_failed',
    });
    expect(
      fixture.calls.some(
        ({ command, args }) => command === 'tauri' && args[0] === 'build',
      ),
    ).toBe(false);
  });

  it.each([
    ['aarch64-apple-darwin', 'app', 'Demo App.app'],
    ['x86_64-apple-darwin', 'app', 'Demo App.app'],
    ['x86_64-pc-windows-gnu', 'nsis', 'Demo App-setup.exe'],
    ['aarch64-pc-windows-gnullvm', 'nsis', 'Demo App-setup.exe'],
    ['aarch64-unknown-linux-gnu', 'deb', 'demo.deb'],
    ['x86_64-unknown-linux-gnu', 'deb', 'demo.deb'],
  ] as const)('uses only the consumer updater config for %s', async (target, bundleKind, installer) => {
    const updaterEndpoint =
      'https://releases.consumer.example/desktop/latest.json';
    const { pubkey: updaterPublicKey } = makeKey();
    const fixture = createFixture({
      target,
      config: { updaterEndpoint, updaterPublicKey },
    });
    const drift = JSON.stringify({
      bundle: { createUpdaterArtifacts: true },
      plugins: {
        updater: {
          pubkey: 'wrapper-key',
          endpoints: ['https://inherited.example/latest.json'],
          'dangerous-accept-invalid-certs': true,
          dangerousInsecureTransportProtocol: true,
        },
        other: {},
      },
    });
    fixture.fs.put(`${fixture.seams.wrapperRoot}/tauri.conf.json`, drift);
    fixture.fs.put(`${APP}/tauri.conf.json`, drift);
    fixture.fs.put(`${APP}/tauri.macos.conf.json`, drift);

    const { defaults, overlay, result } = await configuredBuild(
      fixture,
      target,
    );
    expect(defaults.plugins).toEqual({ other: {} });
    expect(overlay.plugins).toEqual({
      updater: {
        pubkey: updaterPublicKey,
        endpoints: bundleKind === 'deb' ? [] : [updaterEndpoint],
      },
    });
    expect(overlay.bundle).toMatchObject({ createUpdaterArtifacts: false });
    expect(
      fixture.calls.find(({ args }) => args[0] === 'build')?.args,
    ).toContain(bundleKind);
    expect(result.installers).toEqual([installer]);
    expect(result.signed).toBe(false);
  });

  it.each([
    'x86_64-unknown-linux-gnu',
    'aarch64-unknown-linux-gnu',
  ] as const)('enables the consumer Linux updater only by explicit opt-in for %s', async (target) => {
    const updaterEndpoint =
      'https://releases.consumer.example/desktop/latest.json';
    const { pubkey: updaterPublicKey } = makeKey();
    const fixture = createFixture({
      target,
      config: {
        updaterEndpoint,
        updaterPublicKey,
        linuxUpdater: true,
      },
    });
    const { overlay, result } = await configuredBuild(fixture, target);
    expect(overlay.plugins).toMatchObject({
      updater: {
        pubkey: updaterPublicKey,
        endpoints: [updaterEndpoint],
      },
    });
    expect(overlay.bundle).toMatchObject({ createUpdaterArtifacts: false });
    expect(result.installers).toEqual(['demo.deb']);
  });

  it('refuses an active endpoint with no usable key before attempting the build', async () => {
    const fixture = createFixture({
      config: {
        updaterEndpoint:
          'https://releases.consumer.example/desktop/latest.json',
      },
    });
    expect(await code(runBuild(plan(), fixture.seams))).toBe('app_invalid');
    expect(fixture.calls).toEqual([]);
  });

  it('refuses a malformed wrapper config before attempting the build', async () => {
    const fixture = createFixture();
    fixture.fs.put(
      `${fixture.seams.wrapperRoot}/tauri.conf.json`,
      '{"plugins":[]}',
    );
    expect(await code(runBuild(plan(), fixture.seams))).toBe('wrapper_missing');
    expect(fixture.calls).toEqual([]);
  });

  it('never forwards signing variables or tokens to a child', async () => {
    const fixture = createFixture();
    await runBuild(plan(), fixture.seams);
    expect(fixture.calls.length).toBeGreaterThan(0);
    for (const call of fixture.calls) {
      expect(Object.keys(call.env)).not.toEqual(
        expect.arrayContaining(['APPLE_PASSWORD']),
      );
      expect(JSON.stringify(call.env)).not.toContain('never-forwarded');
    }
    expect(
      buildToolchainEnv({
        DISPLAY: ':99',
        XAUTHORITY: '/tmp/xvfb-run.1/Xauthority',
        NPM_TOKEN: 'x',
      }),
    ).toEqual({
      DISPLAY: ':99',
      XAUTHORITY: '/tmp/xvfb-run.1/Xauthority',
      CARGO_TERM_COLOR: 'never',
      CARGO_INCREMENTAL: '0',
    });
    // The Windows custody check in the smoke's sidecar needs the runner's
    // PowerShell module analysis cache (smrt#6114); nothing else of
    // PowerShell's environment is forwarded.
    expect(
      buildToolchainEnv({
        PSModuleAnalysisCachePath: 'C:\\PSModuleAnalysisCachePath\\Cache',
        PSModulePath: 'C:\\elsewhere',
        NPM_TOKEN: 'x',
      }),
    ).toEqual({
      PSModuleAnalysisCachePath: 'C:\\PSModuleAnalysisCachePath\\Cache',
      CARGO_TERM_COLOR: 'never',
      CARGO_INCREMENTAL: '0',
    });
    expect(buildToolchainEnv({ NPM_TOKEN: 'x', PATH: '/a' })).toEqual({
      PATH: '/a',
      CARGO_TERM_COLOR: 'never',
      CARGO_INCREMENTAL: '0',
    });
  });

  it('fails closed when an owner input is missing (no default icons)', async () => {
    const fixture = createFixture({ config: { icons: undefined } });
    expect(await code(runBuild(plan(), fixture.seams))).toBe(
      'identity_missing',
    );
    expect(fixture.calls.filter((c) => c.args[0] === 'build')).toEqual([]);
  });

  it('warns, not fails, without an updater public key (unsigned builds)', async () => {
    const fixture = createFixture({ config: { updaterPublicKey: undefined } });
    const result = await runBuild(plan(), fixture.seams);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).not.toMatch(/wrapper placeholder/);
  });

  it('never lets a product without a key inherit the wrapper key', async () => {
    const fixture = createFixture({ config: { updaterPublicKey: undefined } });
    const wrapper = JSON.parse(
      readFileSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          '../../wrapper/tauri.conf.json',
        ),
        'utf8',
      ),
    );
    wrapper.plugins.updater.endpoints = [
      'https://inherited.example/latest.json',
    ];
    fixture.fs.put(
      `${fixture.seams.wrapperRoot}/tauri.conf.json`,
      JSON.stringify(wrapper),
    );
    const { defaults, overlay } = await configuredBuild(fixture);
    expect(defaults.plugins).toEqual({});
    expect(overlay.plugins).toEqual({
      updater: { pubkey: MISSING_UPDATER_KEY_PLACEHOLDER, endpoints: [] },
    });
    const pubkey = MISSING_UPDATER_KEY_PLACEHOLDER;
    expect(pubkey).not.toBe(wrapper.plugins.updater.pubkey);
    expect(pubkey).not.toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  });

  it('fails on version drift between the wrapper and the package', async () => {
    const fixture = createFixture({ cargoVersion: '0.1.0' });
    expect(await code(runBuild(plan(), fixture.seams))).toBe(
      'wrapper_version_drift',
    );
    expect(fixture.calls.filter((c) => c.args[0] === 'build')).toEqual([]);
  });

  it('refuses another Tauri CLI version', async () => {
    const fixture = createFixture();
    fixture.tauriVersion = 'tauri-cli 2.0.0';
    expect(await code(runBuild(plan(), fixture.seams))).toBe(
      'tauri_version_mismatch',
    );
    fixture.tauriVersion = `tauri-cli ${TAURI_CLI_VERSION}`;
    await expect(runBuild(plan(), fixture.seams)).resolves.toBeDefined();
  });

  it('refuses a bundle for another target, product or a changed file', async () => {
    expect(
      await code(
        runBuild(
          plan(),
          createFixture({ reportTarget: 'x86_64-apple-darwin' }).seams,
        ),
      ),
    ).toBe('bundle_mismatch');

    const changed = createFixture();
    changed.fs.files.set(
      `${BUNDLE}/resources/sidecar-manifest.json`,
      new TextEncoder().encode('{"tampered":1}'),
    );
    expect(await code(runBuild(plan(), changed.seams))).toBe('bundle_mismatch');

    const extra = createFixture();
    extra.fs.put(`${BUNDLE}/resources/extra.txt`, 'unlisted');
    expect(await code(runBuild(plan(), extra.seams))).toBe('bundle_mismatch');

    const other = createFixture();
    other.fs.others.add(`${BUNDLE}/resources/link`);
    other.fs.dirs.add(`${BUNDLE}/resources`);
    expect(await code(runBuild(plan(), other.seams))).toBe('bundle_mismatch');
  });

  it('refuses a fragment that is not exactly what the bundler writes', async () => {
    const fixture = createFixture();
    fixture.fs.files.set(
      `${BUNDLE}/tauri.bundle.json`,
      new TextEncoder().encode(
        JSON.stringify({
          bundle: {
            externalBin: ['binaries/demo-node'],
            resources: { 'resources/': './' },
            active: false,
          },
        }),
      ),
    );
    expect(await code(runBuild(plan(), fixture.seams))).toBe('bundle_invalid');
  });

  it('maps a failing tauri to a fixed error without child output', async () => {
    const fixture = createFixture();
    fixture.exit.tauri = 1;
    const error = await runBuild(plan(), fixture.seams).catch(
      (cause: unknown) => cause,
    );
    expect(error).toMatchObject({
      code: 'tauri_failed',
      exitCode: 7,
      stage: 'tauri_build',
    });
    expect(error).toHaveProperty('message', 'tauri build failed');
    expect([...fixture.fs.files.keys()].some((p) => p.startsWith(OUT))).toBe(
      false,
    );
  });

  it('fails when tauri produced no installer', async () => {
    const fixture = createFixture();
    fixture.produce = false;
    expect(await code(runBuild(plan(), fixture.seams))).toBe('no_installer');
  });

  it('refuses a non-empty output directory', async () => {
    const fixture = createFixture();
    fixture.fs.put(`${OUT}/old.txt`, 'x');
    expect(await code(runBuild(plan(), fixture.seams))).toBe('output_exists');
  });

  it.each([
    ['github-hosted', 'true', '1'],
    ['self-hosted', 'true', undefined],
    ['github-hosted', undefined, undefined],
  ])('limits the isolated Keychain to the hosted Mac smoke (%s, %s)', async (runner, actions, expected) => {
    const { seams, calls } = createFixture();
    await runBuild(plan({ smoke: true }), {
      ...seams,
      env: {
        ...seams.env,
        GITHUB_ACTIONS: actions,
        RUNNER_ENVIRONMENT: runner,
        SMRT_SMOKE_MACOS_KEYCHAIN: 'untrusted',
      },
    });
    for (const call of calls) {
      expect(call.env.SMRT_SMOKE_MACOS_KEYCHAIN).toBe(
        call.args[0] === 'scripts/launch-smoke.mjs' ? expected : undefined,
      );
    }
  });

  it('runs the launch smoke after tauri and before collecting, for the host target only', async () => {
    const fixture = createFixture();
    await runBuild(plan({ smoke: true }), fixture.seams);
    expect(fixture.stages.slice(-3)).toEqual([
      'tauri_build',
      'smoke',
      'collect',
    ]);
    const smoke = fixture.calls.at(-1);
    expect(smoke?.command).toBe('/usr/bin/node');
    expect(smoke?.args.slice(0, 1)).toEqual(['scripts/launch-smoke.mjs']);
    expect(smoke?.args).toEqual(
      expect.arrayContaining(['--bundle', BUNDLE, '--triple', TARGET]),
    );
    expect(
      fixture.calls.some(
        (c) => c.command === 'cargo' && c.args.join(' ') === 'build --locked',
      ),
    ).toBe(true);
  });

  it('publishes nothing when the smoke fails', async () => {
    const fixture = createFixture();
    fixture.exit['/usr/bin/node'] = 1;
    const failed = await runBuild(plan({ smoke: true }), fixture.seams).catch(
      (e) => e as BuildError,
    );
    expect(failed).toMatchObject({ code: 'smoke_failed' });
    expect([...fixture.fs.files.keys()].some((p) => p.startsWith(OUT))).toBe(
      false,
    );
  });
});

it('propagates the public private document policy to the native wrapper', async () => {
  const fixture = createFixture({
    config: { privateDocuments: { routes: ['/documents/:id/pdf'] } },
  });
  const originalRun = fixture.seams.run;
  let policy: unknown;
  const seams = {
    ...fixture.seams,
    run: async (request: Parameters<typeof originalRun>[0]) => {
      if (request.command === 'tauri') {
        const overlay = [...fixture.fs.files.entries()].find(([path]) =>
          path.endsWith('tauri.build.json'),
        );
        if (overlay) {
          policy = JSON.parse(new TextDecoder().decode(overlay[1])).plugins[
            'smrt-desktop'
          ].privateDocuments;
        }
      }
      return originalRun(request);
    },
  };
  await runBuild(plan(), seams);
  expect(policy).toEqual({ routes: ['/documents/:id/pdf'] });
});

it('propagates window material to the native build overlay', async () => {
  const fixture = createFixture({
    config: { theme: { preset: 'glass', windowMaterial: 'auto' } },
  });
  const originalRun = fixture.seams.run;
  let material: unknown;
  await runBuild(plan(), {
    ...fixture.seams,
    run: async (request) => {
      if (request.command === 'tauri') {
        const overlay = [...fixture.fs.files.entries()].find(([path]) =>
          path.endsWith('tauri.build.json'),
        );
        if (overlay)
          material = JSON.parse(new TextDecoder().decode(overlay[1])).plugins[
            'smrt-desktop'
          ].windowMaterial;
      }
      return originalRun(request);
    },
  });
  expect(material).toBe('auto');
});

it('refuses private document policy on an unsupported native platform', async () => {
  const fixture = createFixture({
    config: { privateDocuments: { routes: ['/documents/:id/pdf'] } },
  });
  expect(
    await code(
      runBuild(plan({ target: 'x86_64-unknown-linux-gnu' }), fixture.seams),
    ),
  ).toBe('app_invalid');
});

describe('cloud window build', () => {
  it.each([
    undefined,
    'https://releases.consumer.example/desktop/latest.json',
  ])('builds the pinned cloud window with consumer updater endpoint %s', async (updaterEndpoint) => {
    const cloudOrigin = 'https://work.example:8443';
    const { pubkey: updaterPublicKey } = makeKey();
    const fixture = createFixture({
      config: {
        cloudOrigin: `${cloudOrigin}/`,
        updaterPublicKey,
        updaterEndpoint,
      },
    });
    const originalRun = fixture.seams.run;
    let overlay: Record<string, unknown> | undefined;
    await runBuild(plan({ smoke: true }), {
      ...fixture.seams,
      run: async (request) => {
        if (request.command === 'tauri' && request.args[0] === 'build') {
          const file = fixture.fs.files.get(
            join(request.cwd, 'tauri.build.json'),
          );
          expect(file).toBeDefined();
          overlay = JSON.parse(new TextDecoder().decode(file));
        }
        return originalRun(request);
      },
    });
    expect(overlay?.plugins).toEqual({
      'smrt-desktop': { cloudOrigin },
      updater: {
        pubkey: updaterPublicKey,
        endpoints: updaterEndpoint === undefined ? [] : [updaterEndpoint],
      },
    });
    expect(overlay?.bundle).toMatchObject({
      createUpdaterArtifacts: false,
      macOS: { minimumSystemVersion: '14.0' },
    });
    expect(overlay).not.toHaveProperty('app');
    const cargo = fixture.calls.find(
      (c) => c.command === 'cargo' && c.args[0] === 'build',
    );
    const smokeConfig = JSON.parse(cargo?.env.TAURI_CONFIG ?? '');
    expect(smokeConfig).toEqual({
      identifier: expect.stringMatching(/^com\.happyvertical\.smoke\./),
      plugins: { 'smrt-desktop': { cloudOrigin } },
    });
    expect(fixture.calls.at(-1)?.args.slice(-4)).toEqual([
      '--identifier',
      smokeConfig.identifier,
      '--cloud-origin',
      cloudOrigin,
    ]);
  });

  it.each([
    ['http://work.example', TARGET],
    ['https://work.example', 'x86_64-unknown-linux-gnu'],
  ])('rejects %s for %s before invoking native tooling', async (cloudOrigin, target) => {
    const fixture = createFixture({ config: { cloudOrigin } });
    expect(await code(runBuild(plan({ target }), fixture.seams))).toBe(
      'app_invalid',
    );
    expect(fixture.calls).toEqual([]);
  });
});

describe.each([
  'x86_64-pc-windows-gnu',
  'aarch64-pc-windows-gnullvm',
] as const)('the Windows sign relay for %s (smrt#5954)', (WIN) => {
  const RELAY = '/work/relay';
  const UNINSTALLER = { index: 0, kind: 'uninstaller' };
  const relayPlan = (mode: 'record' | 'apply', extra = {}) =>
    plan({ target: WIN, signRelay: mode, signRelayDir: RELAY, ...extra });

  it('lists the WebView2 loader where Tauri does not ship it itself', async () => {
    const fixture = createFixture({ target: WIN });
    let resources: unknown;
    await runBuild(plan({ target: WIN }), {
      ...fixture.seams,
      async run(request) {
        if (request.command === 'tauri' && request.args[0] === 'build') {
          resources = JSON.parse(
            new TextDecoder().decode(
              fixture.fs.files.get(`${request.cwd}/tauri.build.json`),
            ),
          ).bundle.resources;
          expect(request.env).not.toHaveProperty(
            'TAURI_SKIP_SIDECAR_SIGNATURE_CHECK',
          );
        }
        return fixture.seams.run(request);
      },
    });
    expect(resources).toEqual({
      'resources/': './',
      ...(WIN === 'aarch64-pc-windows-gnullvm'
        ? { [`target/${WIN}/WebView2Loader.dll`]: 'WebView2Loader.dll' }
        : {}),
    });
  });

  it('is a Windows-only option that never combines with the smoke', () => {
    expect(() => plan({ signRelay: 'record', signRelayDir: RELAY })).toThrow(
      BuildError,
    );
    expect(() => plan({ target: WIN, signRelay: 'record' })).toThrow(
      BuildError,
    );
    expect(() =>
      plan({ target: WIN, signRelay: 'sign', signRelayDir: RELAY }),
    ).toThrow(BuildError);
    expect(() =>
      createBuildPlan(
        {
          appDir: APP,
          bundleDir: BUNDLE,
          outDir: OUT,
          smoke: true,
          signRelay: 'record',
          signRelayDir: RELAY,
        },
        { platform: 'win32', arch: 'x64', cwd: '/' },
      ),
    ).toThrow(BuildError);
  });

  it('routes every Tauri signing call to the relay and signs nothing itself', async () => {
    const fixture = createFixture({ target: WIN });
    let overlay: Record<string, unknown> = {};
    const result = await runBuild(relayPlan('record'), {
      ...fixture.seams,
      async run(request) {
        if (request.command === 'tauri' && request.args[0] === 'build') {
          overlay = JSON.parse(
            new TextDecoder().decode(
              fixture.fs.files.get(`${request.cwd}/tauri.build.json`),
            ),
          );
          expect(request.args).not.toContain('--no-sign');
          // This host is not Windows, so Tauri cannot see that node.exe is
          // already signed.
          expect(request.env.TAURI_SKIP_SIDECAR_SIGNATURE_CHECK).toBe('true');
          // what the relay would have left behind
          fixture.fs.put(
            `${RELAY}/record.json`,
            JSON.stringify({ version: 1, entries: [UNINSTALLER] }),
          );
        }
        return fixture.seams.run(request);
      },
    });
    expect(result.signed).toBe(false);
    const signCommand = (
      overlay.bundle as {
        windows: { signCommand: { cmd: string; args: string[] } };
      }
    ).windows.signCommand;
    expect(signCommand.args.slice(1)).toEqual(['record', RELAY, '%1']);
    expect(signCommand.args[0]).toMatch(/scripts\/sign-relay\.mjs$/);
    expect(JSON.stringify(overlay)).not.toMatch(/AZURE|secret|token/i);
  });

  it('relays the PE resources (native addons, DLLs) before Tauri builds', async () => {
    const fixture = createFixture({
      target: WIN,
      extraResources: {
        'resources/app/node_modules/@libsql/index.node': 'addon',
        'resources/app/b.dll': 'dll',
        'resources/app/readme.txt': 'text',
      },
    });
    const calls: string[][] = [];
    await runBuild(relayPlan('record'), {
      ...fixture.seams,
      async run(request) {
        if (request.args[0]?.endsWith('sign-relay.mjs')) {
          calls.push(request.args.slice(1));
          return 0;
        }
        if (request.command === 'tauri' && request.args[0] === 'build') {
          expect(calls).toHaveLength(2);
          fixture.fs.put(
            `${RELAY}/record.json`,
            JSON.stringify({ version: 1, entries: [UNINSTALLER] }),
          );
        }
        return fixture.seams.run(request);
      },
    });
    expect(
      calls.map(([mode, dir, file]) => [mode, dir, file?.split('/').pop()]),
    ).toEqual([
      ['record', RELAY, 'b.dll'],
      ['record', RELAY, 'index.node'],
    ]);
  });

  it('fails closed when the uninstaller was not recorded', async () => {
    // makensis only warns when its signing command fails
    const fixture = createFixture({ target: WIN });
    const seams = {
      ...fixture.seams,
      async run(request: Parameters<typeof fixture.seams.run>[0]) {
        if (request.command === 'tauri' && request.args[0] === 'build') {
          fixture.fs.put(
            `${RELAY}/record.json`,
            JSON.stringify({ version: 1, entries: [{ index: 0 }] }),
          );
        }
        return fixture.seams.run(request);
      },
    };
    expect(await code(runBuild(relayPlan('record'), seams))).toBe(
      'relay_failed',
    );
  });

  it('fails closed when the relay recorded nothing', async () => {
    const fixture = createFixture({ target: WIN });
    expect(await code(runBuild(relayPlan('record'), fixture.seams))).toBe(
      'relay_failed',
    );
  });

  it('refuses a record directory that is not new or empty', async () => {
    const fixture = createFixture({ target: WIN });
    fixture.fs.put(`${RELAY}/old.json`, '{}');
    expect(await code(runBuild(relayPlan('record'), fixture.seams))).toBe(
      'output_exists',
    );
  });

  it('applies only from a recorded set and only when every binary was applied', async () => {
    const missing = createFixture({ target: WIN });
    expect(await code(runBuild(relayPlan('apply'), missing.seams))).toBe(
      'invalid_option',
    );
    const run = (applied: number) => {
      const fixture = createFixture({ target: WIN });
      fixture.fs.put(
        `${RELAY}/record.json`,
        JSON.stringify({ version: 1, entries: [{}, UNINSTALLER] }),
      );
      return runBuild(relayPlan('apply'), {
        ...fixture.seams,
        async run(request) {
          if (request.command === 'tauri' && request.args[0] === 'build') {
            fixture.fs.put(
              `${RELAY}/applied.json`,
              JSON.stringify({ applied }),
            );
          }
          return fixture.seams.run(request);
        },
      });
    };
    expect((await run(2)).installers.length).toBeGreaterThan(0);
    expect(await code(run(1))).toBe('relay_failed');
  });
});
