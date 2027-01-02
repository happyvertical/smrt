import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseNativeSessionConfig } from '../lib/native-session-config.mjs';

const auth = {
  authorizeUrl: 'https://issuer.example/authorize',
  tokenUrl: 'https://issuer.example/token',
  redirectUrl: 'https://client.example/android/callback',
  clientId: 'android.client',
  scope: 'profile upload:write',
  upload: { scope: 'upload:write', origin: 'https://upload.example' },
};
const updates = { manifestUrl: 'https://release.example/app/latest.json', apkPathPrefix: '/app/apks/' };

test('native authorization and updating require explicit validated build settings', () => {
  assert.deepEqual(parseNativeSessionConfig({}), {});
  assert.deepEqual(parseNativeSessionConfig({ auth, updates }), { auth, updates });
  const invalid = [
    { auth: false },
    { auth: { ...auth, redirectUrl: 'app://client.example/callback' } },
    { auth: { ...auth, redirectUrl: 'https://client.example:443/callback' } },
    { auth: { ...auth, redirectUrl: 'https://client.example/../callback' } },
    { auth: { ...auth, redirectUrl: 'https://client.example/%63allback' } },
    { auth: { ...auth, tokenUrl: 'https://user@issuer.example/token' } },
    { auth: { ...auth, authorizeUrl: 'https://issuer.example/authorize?state=app' } },
    { auth: { ...auth, clientSecret: 'invalid-public-client-option' } },
    { auth: { ...auth, upload: { ...auth.upload, scope: 'other' } } },
    { auth: { ...auth, upload: { ...auth.upload, origin: 'https://upload.example/path' } } },
    { updates: { ...updates, manifestUrl: 'http://release.example/app/latest.json' } },
    { updates: { ...updates, apkPathPrefix: '/' } },
    { updates: { ...updates, apkPathPrefix: '/app/../apks/' } },
    { updates: { ...updates, apkPathPrefix: '/app/apks' } },
  ];
  for (const input of invalid) assert.throws(() => parseNativeSessionConfig(input), /Invalid Android native configuration/);
});
