import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defineBundledAppConfig } from '../config.js';
import { validateBundledApp } from '../validate.js';

const temps: string[] = [];

interface FixtureOverrides {
  config?: Record<string, unknown>;
  pluginsJson?: Array<Record<string, unknown>>;
  packageJson?: Record<string, unknown>;
  manifestXml?: string;
  networkSecurityXml?: string;
  buildGradle?: string;
}

const VALID_MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <application android:usesCleartextTraffic="false">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`;

const VALID_NSC = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
</network-security-config>`;

const VALID_GRADLE = `android {
  defaultConfig {
    applicationId "com.example.fieldapp"
    versionCode 1
    versionName "1.0.0"
  }
  signingConfigs {
    release {
      storeFile file(System.getenv("RELEASE_KEYSTORE"))
    }
  }
  buildTypes {
    release {
      debuggable false
      signingConfig signingConfigs.release
    }
  }
}`;

async function createShellFixture(
  overrides: FixtureOverrides = {},
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'smrt-cap-val-'));
  temps.push(dir);
  await mkdir(join(dir, 'android/app/src/main/assets'), { recursive: true });
  await mkdir(join(dir, 'android/app/src/main/res/xml'), { recursive: true });

  const defaultConfig = defineBundledAppConfig({
    appId: 'com.example.fieldapp',
    appName: 'Field App',
    environment: 'production',
    apiBaseUrl: 'https://api.example.test',
    allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
    allowedPermissions: ['android.permission.INTERNET'],
  });
  const config =
    overrides.config ?? (defaultConfig as unknown as Record<string, unknown>);
  await writeFile(
    join(dir, 'android/app/src/main/assets/capacitor.config.json'),
    JSON.stringify(config, null, 2),
  );
  await writeFile(
    join(dir, 'android/app/src/main/assets/capacitor.plugins.json'),
    JSON.stringify(
      overrides.pluginsJson ?? [
        {
          pkg: 'SmrtSecureStorage',
          classpath:
            'com.happyvertical.smrt.capacitor.app.SmrtSecureStoragePlugin',
        },
        {
          pkg: 'SmrtDevice',
          classpath: 'com.happyvertical.smrt.capacitor.app.SmrtDevicePlugin',
        },
      ],
      null,
      2,
    ),
  );
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify(
      overrides.packageJson ?? {
        name: 'example-field-shell',
        dependencies: {
          '@capacitor/core': '^8.0.0',
          '@capacitor/android': '^8.0.0',
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(dir, 'android/app/src/main/AndroidManifest.xml'),
    overrides.manifestXml ?? VALID_MANIFEST,
  );
  await writeFile(
    join(dir, 'android/app/src/main/res/xml/network_security_config.xml'),
    overrides.networkSecurityXml ?? VALID_NSC,
  );
  await writeFile(
    join(dir, 'android/app/build.gradle'),
    overrides.buildGradle ?? VALID_GRADLE,
  );
  return dir;
}

afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe('validateBundledApp (#6569, slice U1)', () => {
  it('passes a valid production bundled shell with zero errors', async () => {
    const dir = await createShellFixture({
      pluginsJson: [
        {
          pkg: 'SmrtSecureStorage',
          classpath:
            'com.happyvertical.smrt.capacitor.app.SmrtSecureStoragePlugin',
        },
      ],
      manifestXml: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.CAMERA" tools:node="remove" />
  <uses-permission android:name="android.permission.RECORD_AUDIO" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />
  <uses-permission android:name="android.permission.RUN_USER_INITIATED_JOBS" tools:node="remove" />
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS" tools:node="remove" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE" tools:node="remove" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" tools:node="remove" />
  <uses-permission android:name="android.permission.WAKE_LOCK" tools:node="remove" />
  <application android:usesCleartextTraffic="false">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`,
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
      environment: 'production',
    });
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('strips nested and unclosed XML comments before permission checks', async () => {
    const dir = await createShellFixture({
      pluginsJson: [],
      manifestXml: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <!<!--nested-->--<uses-permission android:name="android.permission.CAMERA" />-->
  <application android:usesCleartextTraffic="false">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`,
    });
    expect(
      validateBundledApp({
        projectDir: dir,
        expectedAppId: 'com.example.fieldapp',
        environment: 'production',
      }),
    ).toEqual({ ok: true, errors: [] });

    const unclosedDir = await createShellFixture({
      pluginsJson: [],
      manifestXml: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <!-- <uses-permission android:name="android.permission.CAMERA" />
  <application android:usesCleartextTraffic="false" />
</manifest>`,
    });
    expect(
      validateBundledApp({
        projectDir: unclosedDir,
        expectedAppId: 'com.example.fieldapp',
        environment: 'production',
      }).errors.some((e) => e.code === 'DISALLOWED_PERMISSION'),
    ).toBe(false);
  });

  it('fails permissions contributed by plugin manifests or mergedManifestPath unless removed or allowed', async () => {
    const dir = await createShellFixture();
    const fromPlugin = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
      environment: 'production',
    });
    expect(fromPlugin.ok).toBe(false);
    const missingPerms = fromPlugin.errors
      .filter((e) => e.code === 'DISALLOWED_PERMISSION')
      .map((e) => e.message);
    expect(missingPerms.some((m) => m.includes('CAMERA'))).toBe(true);
    expect(missingPerms.some((m) => m.includes('RECORD_AUDIO'))).toBe(true);
    expect(missingPerms.some((m) => m.includes('ACCESS_FINE_LOCATION'))).toBe(
      true,
    );

    const mergedPath = join(dir, 'merged-AndroidManifest.xml');
    await writeFile(
      mergedPath,
      VALID_MANIFEST.replace(
        '<uses-permission android:name="android.permission.INTERNET" />',
        '<uses-permission android:name="android.permission.INTERNET" />\n  <uses-permission android:name="android.permission.CAMERA" />',
      ),
    );
    const fromMerged = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
      mergedManifestPath: mergedPath,
    });
    expect(fromMerged.ok).toBe(false);
    expect(fromMerged.errors.map((e) => e.code)).toContain(
      'DISALLOWED_PERMISSION',
    );
  });

  it('fails wrong app ID in capacitor.config.json and build.gradle', async () => {
    const dir = await createShellFixture({
      buildGradle: VALID_GRADLE.replace(
        'com.example.fieldapp',
        'com.example.other',
      ),
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.wrong',
    });
    expect(result.ok).toBe(false);
    expect(result.errors.filter((e) => e.code === 'WRONG_APP_ID')).toHaveLength(
      2,
    );
  });

  it('fails server.url in a release/bundled build', async () => {
    const base = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
      allowedPermissions: ['android.permission.INTERNET'],
    });
    const dir = await createShellFixture({
      config: {
        ...base,
        server: { ...base.server, url: 'https://dev.example.test' },
      },
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
      environment: 'production',
    });
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain('SERVER_URL_IN_RELEASE');
  });

  it('fails cleartext traffic in config, AndroidManifest, and network_security_config', async () => {
    const base = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
      allowedPermissions: ['android.permission.INTERNET'],
    });
    const dir = await createShellFixture({
      config: {
        ...base,
        server: { ...base.server, cleartext: true, androidScheme: 'http' },
        android: { ...base.android, allowMixedContent: true },
      },
      manifestXml: VALID_MANIFEST.replace(
        'usesCleartextTraffic="false"',
        'usesCleartextTraffic="true"',
      ),
      networkSecurityXml: VALID_NSC.replace(
        'cleartextTrafficPermitted="false"',
        'cleartextTrafficPermitted="true"',
      ),
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(result.ok).toBe(false);
    const cleartext = result.errors.filter(
      (e) => e.code === 'CLEARTEXT_TRAFFIC',
    );
    expect(cleartext.length).toBeGreaterThanOrEqual(5);
  });

  it('fails plugins not on the declared allow-list across config, capacitor.plugins.json, and package.json', async () => {
    const base = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
      allowedPermissions: ['android.permission.INTERNET'],
    });
    const dir = await createShellFixture({
      config: {
        ...base,
        plugins: { ...base.plugins, RoguePlugin: { enabled: true } },
      },
      pluginsJson: [
        {
          pkg: 'SmrtSecureStorage',
          classpath:
            'com.happyvertical.smrt.capacitor.app.SmrtSecureStoragePlugin',
        },
        {
          pkg: '@capacitor/geolocation',
          classpath: 'com.capacitorjs.plugins.geolocation.GeolocationPlugin',
        },
      ],
      packageJson: {
        name: 'example-field-shell',
        dependencies: {
          '@capacitor/core': '^8.0.0',
          '@capacitor/contacts': '^8.0.0',
        },
      },
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(result.ok).toBe(false);
    expect(
      result.errors.filter((e) => e.code === 'DISALLOWED_PLUGIN'),
    ).toHaveLength(3);
  });

  it('fails Android permissions not on the declared allow-list and respects tools:node="remove"', async () => {
    const dir = await createShellFixture({
      manifestXml: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.READ_CONTACTS" />
  <uses-permission android:name="android.permission.CAMERA" tools:node="remove" />
  <uses-permission android:name="android.permission.RECORD_AUDIO" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />
  <uses-permission android:name="android.permission.RUN_USER_INITIATED_JOBS" tools:node="remove" />
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS" tools:node="remove" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE" tools:node="remove" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" tools:node="remove" />
  <uses-permission android:name="android.permission.WAKE_LOCK" tools:node="remove" />
  <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" tools:node="remove" />
  <application />
</manifest>`,
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(result.ok).toBe(false);
    const permErrors = result.errors.filter(
      (e) => e.code === 'DISALLOWED_PERMISSION',
    );
    expect(permErrors).toHaveLength(1);
    expect(permErrors[0].message).toContain('READ_CONTACTS');
  });

  it('fails debuggable release builds in config, AndroidManifest, and build.gradle', async () => {
    const base = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
      allowedPermissions: ['android.permission.INTERNET'],
    });
    const dir = await createShellFixture({
      config: {
        ...base,
        android: { ...base.android, webContentsDebuggingEnabled: true },
      },
      manifestXml: VALID_MANIFEST.replace(
        '<application ',
        '<application android:debuggable="true" ',
      ),
      buildGradle: VALID_GRADLE.replace('debuggable false', 'debuggable true'),
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(result.ok).toBe(false);
    expect(
      result.errors.filter((e) => e.code === 'DEBUGGABLE_BUILD'),
    ).toHaveLength(3);
  });

  it('fails unsigned release builds and release builds signed with debug key', async () => {
    const unsignedDir = await createShellFixture({
      buildGradle: VALID_GRADLE.replace(
        'signingConfig signingConfigs.release',
        '',
      ),
    });
    const unsigned = validateBundledApp({
      projectDir: unsignedDir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(unsigned.ok).toBe(false);
    expect(unsigned.errors.map((e) => e.code)).toContain('UNSIGNED_RELEASE');

    const debugSignedDir = await createShellFixture({
      buildGradle: VALID_GRADLE.replace(
        'signingConfigs.release',
        'signingConfigs.debug',
      ),
    });
    const debugSigned = validateBundledApp({
      projectDir: debugSignedDir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(debugSigned.ok).toBe(false);
    expect(debugSigned.errors.map((e) => e.code)).toContain('UNSIGNED_RELEASE');
  });

  it('fails missing config, native HTTP/cookie bridge enabled, and wildcard allowNavigation', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'smrt-cap-missing-'));
    temps.push(empty);
    expect(
      validateBundledApp({
        projectDir: empty,
        expectedAppId: 'com.example.fieldapp',
      }).errors.map((e) => e.code),
    ).toEqual(['MISSING_CONFIG']);

    const base = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
      allowedPermissions: ['android.permission.INTERNET'],
    });
    const dir = await createShellFixture({
      config: {
        ...base,
        server: { ...base.server, allowNavigation: ['*'] },
        plugins: {
          ...base.plugins,
          CapacitorHttp: { enabled: true },
          CapacitorCookies: { enabled: true },
        },
      },
    });
    const result = validateBundledApp({
      projectDir: dir,
      expectedAppId: 'com.example.fieldapp',
    });
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain('WILDCARD_NAVIGATION');
    expect(
      result.errors.filter((e) => e.code === 'NATIVE_BRIDGE_ENABLED'),
    ).toHaveLength(2);
  });
});
