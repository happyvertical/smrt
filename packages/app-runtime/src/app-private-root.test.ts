import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_PRIVATE_ROOT_ENV,
  appPrivateRoot,
  custodyPathComponents,
} from './app-private-root.js';
import { runWithCustodyContext } from './custody-context.js';
import {
  prepareLocalDatabaseStorage,
  resolveLocalRuntimePaths,
} from './index.js';
import {
  ensureApplicationSecret,
  platformSecureFileCustody,
  preflightLocalApplicationRoot,
  prepareLocalFilesystem,
} from './local-custody.js';
import {
  prepareApplicationStateRoot,
  resolveApplicationStateRoot,
} from './state-root.js';
import { createSmrtSvelteKitRuntime } from './sveltekit/runtime.js';
import type { WindowsCustodyRuntime } from './windows-custody.js';

const onAndroid = <T>(action: () => T): T =>
  runWithCustodyContext(
    { platform: 'android', windows: {} as WindowsCustodyRuntime },
    action,
  );

const onIos = <T>(action: () => T): T =>
  runWithCustodyContext(
    { platform: 'ios', windows: {} as WindowsCustodyRuntime },
    action,
  );

describe.skipIf(process.platform === 'win32')(
  'Android and iOS app-private custody boundaries',
  () => {
    let system: string;
    let app: string;
    let source: string;
    let data: string;

    beforeEach(() => {
      system = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-android-')));
      app = join(system, 'com.example.app');
      source = join(app, 'server');
      data = join(app, 'smrt', 'data');
      mkdirSync(app, { mode: 0o700 });
      mkdirSync(source, { mode: 0o700 });
      // What an app sees above its own directory: a group-writable parent the
      // ordinary walk refuses.
      chmodSync(system, 0o770);
      vi.stubEnv(APP_PRIVATE_ROOT_ENV, app);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(system, { recursive: true, force: true });
    });

    it('requires a canonical, current-user-owned mode-0700 iOS boundary', () => {
      onIos(() => {
        expect(appPrivateRoot()).toBe(app);
        expect(custodyPathComponents(data)).toEqual([
          app,
          join(app, 'smrt'),
          data,
        ]);
        for (const mode of [0o500, 0o710, 0o777]) {
          chmodSync(app, mode);
          expect(() => appPrivateRoot()).toThrow('canonical directory');
          expect(lstatSync(app).mode & 0o777).toBe(mode);
        }
        chmodSync(app, 0o700);
        const owner = process.getuid?.();
        const uid = vi
          .spyOn(process, 'getuid')
          .mockReturnValue((owner ?? 0) + 1);
        try {
          expect(() => appPrivateRoot()).toThrow('canonical directory');
        } finally {
          uid.mockRestore();
        }
        const alias = join(system, 'alias');
        symlinkSync(app, alias);
        for (const value of [alias, `${app}/`, `${app}/..`, '.', '/', '']) {
          vi.stubEnv(APP_PRIVATE_ROOT_ENV, value);
          expect(() => appPrivateRoot()).toThrow();
        }
        vi.stubEnv(APP_PRIVATE_ROOT_ENV, undefined);
        expect(() => appPrivateRoot()).toThrow('must name');
      });
    });

    it('does not let a desktop process opt into iOS custody through a platform option', () => {
      expect(() => appPrivateRoot('ios')).toThrow();
      expect(() =>
        prepareApplicationStateRoot({
          appId: 'demo',
          dataDirectory: data,
          sourceRoot: source,
          platformName: 'ios',
          homeDirectory: app,
          environment: {},
        }),
      ).toThrow();
      expect(readdirSync(app)).toEqual(['server']);
    });

    it('preflights iOS data and prepares state under the same boundary', async () => {
      await onIos(async () => {
        const options = {
          appId: 'demo',
          dataDirectory: data,
          sourceRoot: source,
          environment: { XDG_STATE_HOME: join(app, 'state') },
        };
        await preflightLocalApplicationRoot(data, source, 'demo');
        expect(
          platformSecureFileCustody({
            root: data,
            database: join(data, 'application.sqlite'),
          }),
        ).toEqual({ appPrivateRoot: app });
        const state = prepareApplicationStateRoot(options);
        expect(state.startsWith(`${join(app, 'state')}/`)).toBe(true);
        expect(statSync(state).mode & 0o777).toBe(0o700);
        for (const outside of [
          app,
          system,
          `${app}-other`,
          join(system, 'elsewhere'),
        ]) {
          await expect(
            preflightLocalApplicationRoot(outside, source, 'demo'),
          ).rejects.toThrow();
          expect(() =>
            prepareApplicationStateRoot({ ...options, dataDirectory: outside }),
          ).toThrow();
        }
        expect(() =>
          prepareApplicationStateRoot({
            ...options,
            platformName: 'darwin',
            homeDirectory: join(system, 'elsewhere'),
          }),
        ).toThrow();
        expect(existsSync(join(system, 'elsewhere'))).toBe(false);
        expect(existsSync(data)).toBe(false);
      });
    });

    it('retains the original installation and lock domain after an iOS sandbox move', async () => {
      await onIos(async () => {
        // The SDK on this branch refuses a simulated iOS host. Exercise the
        // real filesystem and record checks with just the bootstrap query stubbed.
        const boot = async (root: string, initialized: boolean) => {
          vi.stubEnv(APP_PRIVATE_ROOT_ENV, root);
          vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
          const options = {
            appId: 'demo',
            dataDirectory: join(root, 'smrt', 'data'),
            sourceRoot: join(root, 'server'),
          };
          const paths = resolveLocalRuntimePaths(options);
          if (!initialized) {
            mkdirSync(paths.root, { mode: 0o700, recursive: true });
            writeFileSync(join(paths.root, '.smrt-local-runtime-demo'), '', {
              mode: 0o600,
            });
          }
          await preflightLocalApplicationRoot(
            paths.root,
            options.sourceRoot,
            options.appId,
          );
          const db = {
            query: async () => ({
              rows: initialized ? [{ name: 'bootstrap' }] : [],
            }),
          } as unknown as DatabaseInterface;
          const identity = await prepareLocalFilesystem(
            paths,
            options.sourceRoot,
            db,
            options,
          );
          return { identity, stateRoot: resolveApplicationStateRoot(options) };
        };
        const installed = await boot(app, false);
        const relocated = join(system, 'new-container');
        renameSync(app, relocated);
        const upgraded = await boot(relocated, true);
        expect(upgraded.identity).toEqual(installed.identity);
        expect(upgraded.stateRoot).toBe(
          join(relocated, 'state', basename(installed.stateRoot)),
        );
        expect(readdirSync(join(relocated, 'state'))).toEqual([
          basename(upgraded.stateRoot),
        ]);

        // A valid record in another directory cannot stand in for the selected one.
        renameSync(upgraded.stateRoot, join(relocated, 'state', 'unrelated'));
        await expect(boot(relocated, true)).rejects.toMatchObject({
          code: 'installation_unverified',
        });
        expect(existsSync(join(upgraded.stateRoot, 'installation.json'))).toBe(
          false,
        );
      });
    });

    it('retains the iOS session cookie name across sandbox moves only', () => {
      onIos(() => {
        const cookieName = (
          root: string,
          appId = 'demo',
          directory = 'data',
        ) => {
          vi.stubEnv(APP_PRIVATE_ROOT_ENV, root);
          vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
          return createSmrtSvelteKitRuntime({
            appId,
            sourceRoot: join(root, 'server'),
            dataDirectory: join(root, 'smrt', directory),
            enableTenancy: false,
          }).sessionCookie.name;
        };
        const name = cookieName(app);
        const relocated = join(system, 'new-container');
        renameSync(app, relocated);
        expect(cookieName(relocated)).toBe(name);
        expect(cookieName(relocated, 'other')).not.toBe(name);
        expect(cookieName(relocated, 'demo', 'other')).not.toBe(name);
      });
    });

    it('isolates iOS state by app and contained data directory', () => {
      onIos(() => {
        const options = {
          appId: 'demo',
          dataDirectory: data,
          sourceRoot: source,
          environment: { XDG_STATE_HOME: join(app, 'state') },
        };
        const state = resolveApplicationStateRoot(options);
        expect(
          resolveApplicationStateRoot({ ...options, appId: 'other' }),
        ).not.toBe(state);
        expect(
          resolveApplicationStateRoot({
            ...options,
            dataDirectory: join(app, 'other', 'data'),
          }),
        ).not.toBe(state);
        for (const outside of [
          app,
          system,
          join(system, 'outside'),
          `${app}-other`,
        ]) {
          expect(() =>
            resolveApplicationStateRoot({ ...options, dataDirectory: outside }),
          ).toThrow();
        }
        expect(() =>
          resolveApplicationStateRoot({ ...options, platformName: 'darwin' }),
        ).toThrow();
        expect(() =>
          resolveApplicationStateRoot({
            ...options,
            environment: { XDG_STATE_HOME: system },
          }),
        ).toThrow("inside the app's private directory");
        chmodSync(app, 0o710);
        expect(() => resolveApplicationStateRoot(options)).toThrow(
          'canonical directory',
        );
      });
    });

    it('rejects linked and shared iOS descendants before creating data', async () => {
      const parent = join(app, 'smrt');
      mkdirSync(parent, { mode: 0o770 });
      chmodSync(parent, 0o770);
      await expect(
        onIos(() => preflightLocalApplicationRoot(data, source, 'demo')),
      ).rejects.toThrow('trusted-parent custody');
      rmSync(parent, { recursive: true });
      symlinkSync(system, parent);
      await expect(
        onIos(() => preflightLocalApplicationRoot(data, source, 'demo')),
      ).rejects.toThrow('must be a real directory');
      expect(existsSync(join(system, 'data'))).toBe(false);
    });

    it.skipIf(String(process.platform) === 'ios')(
      'fails closed when the protected SQLite lease refuses the platform',
      async () => {
        await expect(
          onIos(() =>
            prepareLocalDatabaseStorage({
              appId: 'demo',
              dataDirectory: data,
              sourceRoot: source,
            }),
          ),
        ).rejects.toThrow('initialization lease');
        expect(existsSync(data)).toBe(false);
        const [lease] = readdirSync(join(app, 'smrt'));
        expect(lease).toMatch(/^\.smrt-lease-/);
        expect(readdirSync(join(app, 'smrt', lease))).toEqual([]);
      },
    );

    it('starts the walk at the app directory', () => {
      onAndroid(() => {
        expect(appPrivateRoot()).toBe(app);
        expect(custodyPathComponents(data)).toEqual([
          app,
          join(app, 'smrt'),
          data,
        ]);
        expect(custodyPathComponents(app)).toEqual([app]);
      });
    });

    it('is required on Android and refused everywhere else', () => {
      expect(() => appPrivateRoot('linux')).toThrow(
        'only supported on Android and iOS',
      );
      expect(() => appPrivateRoot('darwin')).toThrow(
        'only supported on Android and iOS',
      );
      vi.stubEnv(APP_PRIVATE_ROOT_ENV, undefined);
      expect(appPrivateRoot('linux')).toBeUndefined();
      expect(() => appPrivateRoot('android')).toThrow('must name');
      vi.stubEnv(APP_PRIVATE_ROOT_ENV, '');
      expect(() => appPrivateRoot('android')).toThrow('must name');
    });

    it('refuses paths outside the app directory', () => {
      for (const path of [
        system,
        '/',
        `${app}-other/data`,
        join(app, '..', 'other'),
      ]) {
        expect(() => onAndroid(() => custodyPathComponents(path))).toThrow(
          "inside the app's private directory",
        );
      }
    });

    it('refuses a boundary that is shared, linked, relative or not a directory', () => {
      const refused = (value: string) => {
        vi.stubEnv(APP_PRIVATE_ROOT_ENV, value);
        expect(() => onAndroid(() => appPrivateRoot())).toThrow(
          'only the current user can access',
        );
      };
      const alias = join(system, 'alias');
      symlinkSync(app, alias);
      const file = join(app, 'file');
      writeFileSync(file, '', { mode: 0o600 });
      for (const value of [
        alias,
        file,
        `${app}/`,
        `${app}/../com.example.app`,
        'com.example.app',
        '/',
        join(system, 'missing'),
      ]) {
        refused(value);
      }
      chmodSync(app, 0o710);
      refused(app);
    });

    it('preflights a data root the ordinary walk refuses', async () => {
      await onAndroid(() =>
        preflightLocalApplicationRoot(data, source, 'demo'),
      );
      vi.stubEnv(APP_PRIVATE_ROOT_ENV, undefined);
      await expect(
        preflightLocalApplicationRoot(data, source, 'demo'),
      ).rejects.toThrow('trusted-parent custody');
    });

    it('keeps refusing shared and linked directories inside the app directory', async () => {
      const parent = join(app, 'smrt');
      mkdirSync(parent, { mode: 0o700 });
      chmodSync(parent, 0o770);
      await expect(
        onAndroid(() => preflightLocalApplicationRoot(data, source, 'demo')),
      ).rejects.toThrow('trusted-parent custody');
      rmSync(parent, { recursive: true });
      symlinkSync(source, parent);
      await expect(
        onAndroid(() => preflightLocalApplicationRoot(data, source, 'demo')),
      ).rejects.toThrow('must be a real directory');
    });

    it('publishes a complete secret once and never replaces it', async () => {
      const secrets = join(app, 'secrets');
      mkdirSync(secrets, { mode: 0o700 });
      const path = join(secrets, 'application.secret');
      await onAndroid(async () => {
        expect(await ensureApplicationSecret(path, source)).toBe(true);
        const first = readFileSync(path, 'utf8');
        expect(first).toHaveLength(44);
        expect(statSync(path).mode & 0o777).toBe(0o600);
        expect(statSync(path).nlink).toBe(1);
        expect(await ensureApplicationSecret(path, source)).toBe(false);
        expect(readFileSync(path, 'utf8')).toBe(first);
        expect(readdirSync(secrets)).toEqual(['application.secret']);
      });
    });

    it('prepares the state root inside the app directory only', () => {
      const options = {
        appId: 'demo',
        dataDirectory: data,
        sourceRoot: source,
        platformName: 'android',
        homeDirectory: join(app, 'home'),
        environment: {},
      };
      const stateRoot = prepareApplicationStateRoot(options);
      expect(stateRoot.startsWith(join(app, 'home', '.local', 'state'))).toBe(
        true,
      );
      expect(statSync(stateRoot).mode & 0o777).toBe(0o700);
      expect(() =>
        prepareApplicationStateRoot({
          ...options,
          homeDirectory: join(system, 'elsewhere'),
        }),
      ).toThrow("inside the app's private directory");
      expect(existsSync(join(system, 'elsewhere'))).toBe(false);
    });

    it('hands the boundary to the secure SQLite driver', () => {
      const paths = { root: data, database: join(data, 'application.sqlite') };
      expect(onAndroid(() => platformSecureFileCustody(paths))).toEqual({
        appPrivateRoot: app,
      });
      vi.stubEnv(APP_PRIVATE_ROOT_ENV, undefined);
      expect(platformSecureFileCustody(paths)).toEqual({});
    });
  },
);
