import { describe, expect, it } from 'vitest';
import { defineBundledAppConfig, isValidAppId } from '../config.js';

describe('defineBundledAppConfig (#6569, slice U1)', () => {
  it('builds a valid production bundled config with fail-closed defaults', () => {
    const config = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App',
      environment: 'production',
      apiBaseUrl: 'https://api.example.test/',
      appStartPath: '/app/',
      allowedPlugins: ['SmrtDevice', 'SmrtSecureStorage'],
      allowedPermissions: ['android.permission.INTERNET'],
    });

    expect(config.appId).toBe('com.example.fieldapp');
    expect(config.appName).toBe('Field App');
    expect(config.webDir).toBe('www');
    expect(config.server).toEqual({
      appStartPath: '/app/',
      cleartext: false,
      androidScheme: 'https',
      allowNavigation: ['api.example.test'],
    });
    expect(config.android).toEqual({
      allowMixedContent: false,
      webContentsDebuggingEnabled: false,
    });
    expect(config.plugins.CapacitorHttp).toEqual({ enabled: false });
    expect(config.plugins.CapacitorCookies).toEqual({ enabled: false });
    expect(config.plugins.SmrtBundledApp).toEqual({
      environment: 'production',
      apiBaseUrl: 'https://api.example.test',
      allowedPlugins: ['SmrtDevice', 'SmrtSecureStorage'],
      allowedPermissions: ['android.permission.INTERNET'],
      mode: 'bundled',
    });
  });

  it('validates reverse-domain app IDs', () => {
    expect(isValidAppId('com.example.fieldapp')).toBe(true);
    expect(isValidAppId('org.example.sub_app.v2')).toBe(true);
    expect(isValidAppId('not-an-id')).toBe(false);
    expect(isValidAppId('single')).toBe(false);
    expect(isValidAppId('com.example..bad')).toBe(false);
    expect(() =>
      defineBundledAppConfig({
        appId: 'bad',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://api.example.test',
      }),
    ).toThrow(TypeError);
  });

  it('forbids serverUrl and debugWebView in production and staging', () => {
    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://api.example.test',
        serverUrl: 'https://dev.example.test',
      }),
    ).toThrow(/forbidden in production/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'staging',
        apiBaseUrl: 'https://staging.example.test',
        serverUrl: 'https://dev.example.test',
      }),
    ).toThrow(/forbidden in staging/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://api.example.test',
        debugWebView: true,
      }),
    ).toThrow(/debugWebView/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'staging',
        apiBaseUrl: 'https://staging.example.test',
        debugWebView: true,
      }),
    ).toThrow(/debugWebView must be false in staging/iu);
  });

  it('forbids cleartext URLs outside explicit development loopback opt-in', () => {
    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'http://api.example.test',
        allowLocalHttp: true,
      }),
    ).toThrow(/https/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'development',
        apiBaseUrl: 'http://remote.example.test',
        allowLocalHttp: true,
      }),
    ).toThrow(/https/iu);

    const dev = defineBundledAppConfig({
      appId: 'com.example.fieldapp',
      appName: 'Field App Dev',
      environment: 'development',
      apiBaseUrl: 'http://127.0.0.1:5173',
      serverUrl: 'http://localhost:5173/app',
      allowLocalHttp: true,
      debugWebView: true,
    });
    expect(dev.server.url).toBe('http://localhost:5173/app');
    expect(dev.server.cleartext).toBe(true);
    expect(dev.server.allowNavigation).toEqual(['127.0.0.1', 'localhost']);
    expect(dev.android.webContentsDebuggingEnabled).toBe(true);
    expect(dev.plugins.SmrtBundledApp.mode).toBe('dev-server');
  });

  it('rejects wildcard navigation hosts, credentials, query strings, and invalid environments', () => {
    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://api.example.test',
        allowedNavigation: ['*.example.test'],
      }),
    ).toThrow(/allowedNavigation/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://user:pass@api.example.test',
      }),
    ).toThrow(/credentials/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'production',
        apiBaseUrl: 'https://api.example.test?foo=bar',
      }),
    ).toThrow(/query/iu);

    expect(() =>
      defineBundledAppConfig({
        appId: 'com.example.fieldapp',
        appName: 'Field App',
        environment: 'prod' as 'production',
        apiBaseUrl: 'https://api.example.test',
      }),
    ).toThrow(/environment/iu);
  });
});
