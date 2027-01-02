import { describe, expect, it } from 'vitest';
import { installers as linux } from '../../../smrt-linux/src/installers.js';
import { installers as macos } from '../../../smrt-macos/src/installers.js';
import { installers as windows } from '../../../smrt-windows/src/installers.js';
import { SUPPORTED_TARGET_TRIPLES } from '../bundler/targets.js';
import {
  createFixture as createBundleFixture,
  NODE_VERSION,
} from '../bundler/testing/run-fixtures.js';
import { createDesktopPlatform } from './platform.js';
import { APP, BUNDLE, createFixture, OUT } from './testing/fixtures.js';

const platforms = [
  { bundles: 'app', installers: macos, filename: 'Demo App.app' },
  { bundles: 'nsis', installers: windows, filename: 'Demo App-setup.exe' },
  { bundles: 'deb', installers: linux, filename: 'demo.deb' },
] as const;

describe('peer desktop platform contracts', () => {
  it('assigns each supported triple to one target package', () => {
    const targets = platforms.flatMap(
      ({ installers }) => createDesktopPlatform(installers).supportedTargets,
    );
    expect(targets.sort()).toEqual([...SUPPORTED_TARGET_TRIPLES].sort());
  });

  it.each(
    platforms,
  )('bundles an independent app and creates a $bundles installer for its targets', async ({
    bundles,
    installers,
    filename,
  }) => {
    const platform = createDesktopPlatform(installers);
    for (const target of platform.supportedTargets) {
      const app = createBundleFixture({
        config: {
          productId: 'demo',
          bundleId: 'com.example.demo',
          displayName: 'Demo App',
        },
        packages: [{ name: 'a' }],
        dependencies: { a: '^1.0.0' },
      });
      try {
        const plan = await platform.createBundlePlan({
          appDir: app.appDir,
          outDir: app.outDir,
          bridgeFile: app.bridgeFile,
          nodeVersion: NODE_VERSION,
          target,
        });
        const bundle = await platform.runBundle(plan, app.seams());
        expect(bundle.report).toMatchObject({
          target,
          product: { bundleId: 'com.example.demo' },
        });
        expect(bundle.report.node.version).toBe(NODE_VERSION);
      } finally {
        app.cleanup();
      }

      const fixture = createFixture({ target });
      const build = platform.createBuildPlan({
        appDir: APP,
        bundleDir: BUNDLE,
        outDir: OUT,
        target,
      });
      const installer = await platform.runBuild(build, fixture.seams);
      expect(installer.installers).toEqual([filename]);
      expect(installer.signed).toBe(false);
      expect(fixture.calls.at(-1)?.args).toContain(bundles);
      expect(platform.capabilities(target)).toMatchObject({
        installer: bundles,
        shell: {
          packagedUI: true,
          hostedUI: false,
          local: true,
          cloud: true,
          paired: false,
          offline: false,
        },
        cloudWindowShell:
          target === 'aarch64-apple-darwin'
            ? {
                packagedUI: false,
                hostedUI: true,
                local: false,
                cloud: true,
                paired: false,
                offline: false,
              }
            : null,
        folderPicker: 'available',
        camera: 'unsupported',
      });
    }
  });

  it('rejects another peer target and MSVC before touching the bundle or builder', async () => {
    const platform = createDesktopPlatform(windows);
    const fixture = createFixture();
    const options = { appDir: APP, outDir: OUT };
    for (const target of ['aarch64-apple-darwin', 'x86_64-pc-windows-msvc']) {
      await expect(
        platform.createBundlePlan({ ...options, target }),
      ).rejects.toMatchObject({ code: 'unsupported_target', exitCode: 2 });
      expect(() =>
        platform.createBuildPlan({ ...options, target, bundleDir: BUNDLE }),
      ).toThrow(
        expect.objectContaining({ code: 'unsupported_target', exitCode: 2 }),
      );
    }
    const macPlan = createDesktopPlatform(macos).createBuildPlan({
      ...options,
      bundleDir: BUNDLE,
      target: 'aarch64-apple-darwin',
    });
    await expect(
      platform.runBuild(macPlan, fixture.seams),
    ).rejects.toMatchObject({ code: 'unsupported_target', exitCode: 2 });
    expect(fixture.calls).toHaveLength(0);
  });

  it('exposes the optional native cloud companion on Apple Silicon only', () => {
    const platform = createDesktopPlatform(macos);
    expect(platform.capabilities('aarch64-apple-darwin')).toMatchObject({
      cloudCompanion: 'available',
      privateDocuments: true,
      appleFoundationModels: true,
    });
    expect(platform.capabilities('x86_64-apple-darwin')).toMatchObject({
      cloudCompanion: 'unsupported',
      privateDocuments: false,
      appleFoundationModels: false,
    });
  });
});
