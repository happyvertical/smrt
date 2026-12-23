import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_PRIVATE_ROOT_ENV,
  appPrivateRoot,
  custodyPathComponents,
} from './app-private-root.js';
import { runWithCustodyContext } from './custody-context.js';
import {
  ensureApplicationSecret,
  platformSecureFileCustody,
  preflightLocalApplicationRoot,
} from './local-custody.js';
import { prepareApplicationStateRoot } from './state-root.js';
import type { WindowsCustodyRuntime } from './windows-custody.js';

const onAndroid = <T>(action: () => T): T =>
  runWithCustodyContext(
    { platform: 'android', windows: {} as WindowsCustodyRuntime },
    action,
  );

describe.skipIf(process.platform === 'win32')(
  'Android custody boundary',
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
        'only supported on Android',
      );
      expect(() => appPrivateRoot('darwin')).toThrow(
        'only supported on Android',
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
