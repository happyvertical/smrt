import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRelayUrl as isRuntimeRelayUrl } from '@happyvertical/smrt-connection-ticket';
import { describe, expect, it } from 'vitest';
import { normalizeRelayUrl } from '../../../cli/src/app/backup-target-vault.js';
import { makeKey } from '../../wrapper/scripts/minisign-fixture.mjs';
import { isRelayUrl, vaultRelayOrigin } from '../internal/grammar.js';
import { isPackagePattern, matchPackageName } from './graph.js';
import {
  DEFAULT_SIDECAR_ARGS,
  FEATURE_CATALOG,
  parseProductConfig,
  readProductConfig,
  resolveFeatures,
  SIDECAR_NODE_FLAG_ALLOWLIST,
} from './product-config.js';
import { BundleTreeError, TREE_ERROR_MESSAGE_TABLE } from './tree-errors.js';

const valid = {
  version: 1,
  productId: 'smrt-start',
  bundleId: 'com.happyvertical.smrt-start',
  displayName: 'SMRT Start',
  bridge: { envPrefix: 'SMRT_START', mcpPath: '/api/mcp' },
  sidecar: {
    healthRoute: '/api/_runtime/health',
    dataDirectory: 'runtime',
  },
  features: { default: [], custom: {} },
  exclude: [],
  maxSizeMB: 350,
  nativeExceptions: [],
};

function parse(overrides: Record<string, unknown> | null) {
  return parseProductConfig(
    JSON.stringify(overrides === null ? valid : { ...valid, ...overrides }),
  );
}

function failure(run: () => unknown): BundleTreeError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BundleTreeError);
    return error as BundleTreeError;
  }
  throw new Error('expected a BundleTreeError');
}

describe('parseProductConfig', () => {
  it('parses the documented example and freezes the result', () => {
    const config = parse(null);
    expect(config).toMatchObject({
      version: 1,
      productId: 'smrt-start',
      bridge: { envPrefix: 'SMRT_START', mcpPath: '/api/mcp' },
      maxSizeMB: 350,
    });
    expect(config.sidecar.args).toEqual(DEFAULT_SIDECAR_ARGS);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.features.default)).toBe(true);
  });

  it('sorts and freezes exact package names for each declared target', () => {
    const target = 'aarch64-pc-windows-gnullvm';
    const parsed = parse({
      requiredNativePackages: {
        [target]: ['native-addon', '@example/binding'],
      },
    });
    expect(parsed.requiredNativePackages?.[target]).toEqual([
      '@example/binding',
      'native-addon',
    ]);
    expect(Object.isFrozen(parsed.requiredNativePackages?.[target])).toBe(true);
  });

  it.each([
    { 'win32-arm64': ['binding'] },
    { 'aarch64-pc-windows-gnullvm': '@example/binding' },
    { 'aarch64-pc-windows-gnullvm': ['@example/*'] },
    { 'aarch64-pc-windows-gnullvm': ['@example/..'] },
    { 'aarch64-pc-windows-gnullvm': ['binding', 'binding'] },
  ])('rejects invalid target-to-native package declarations (%j)', (value) => {
    expect(
      failure(() => parse({ requiredNativePackages: value })),
    ).toMatchObject({
      code: 'config_invalid_field',
      field: 'requiredNativePackages',
      subjects: [],
    });
  });

  it('accepts a product accent with a dark variant and a Help directory shipped as runtime files', () => {
    const config = parse({
      accent: '#0b6a5a',
      accentDark: '#6fd9be',
      manual: 'help',
      runtimeFiles: ['help/start.md'],
    });
    expect(config).toMatchObject({
      accent: '#0b6a5a',
      accentDark: '#6fd9be',
      manual: 'help',
    });
    expect(parse(null).accent).toBeUndefined();
  });

  it('accepts a built-in theme preset as the product default and refuses any other name', () => {
    expect(parse({ theme: 'material' }).theme).toEqual({
      preset: 'material',
      windowMaterial: 'none',
    });
    expect(parse(null).theme).toBeUndefined();
    for (const bad of ['neon', 'Material', '', 3, null])
      expect(() => parse({ theme: bad })).toThrow();
  });

  it('validates structured appearance and defaults to an opaque window', () => {
    expect(parse({ theme: {} }).theme).toEqual({ windowMaterial: 'none' });
    for (const palette of ['teal', 'charcoal-gold']) {
      expect(parse({ theme: { palette } }).theme).toEqual({
        palette,
        windowMaterial: 'none',
      });
    }
    for (const windowMaterial of [
      'none',
      'auto',
      'vibrancy',
      'mica',
      'acrylic',
    ]) {
      const theme = {
        preset: 'native',
        palette: 'teal',
        scheme: 'dark',
        density: 'compact',
        windowMaterial,
      };
      expect(parse({ theme }).theme).toEqual(theme);
      expect(Object.isFrozen(parse({ theme }).theme)).toBe(true);
    }
    for (const theme of [
      [],
      null,
      1,
      { unknown: true },
      { preset: 'nope' },
      { palette: 'nope' },
      { scheme: 'auto' },
      { density: 'touch' },
      { windowMaterial: 'blur' },
      { preset: 3 },
    ]) {
      expect(() => parse({ theme })).toThrow();
    }
  });

  it('refuses a malformed accent, a dark accent alone, and a manual that does not ship', () => {
    for (const bad of [
      { accent: 'teal' },
      { accent: '#0b6' },
      { accent: '#0b6a5a', accentDark: 'rgb(1,2,3)' },
      { accentDark: '#6fd9be' },
      { manual: 'help' },
      { manual: 'help', runtimeFiles: ['other/start.md'] },
      { manual: '../help', runtimeFiles: ['../help/start.md'] },
    ])
      expect(failure(() => parse(bad)).code).toBe('config_invalid_field');
  });

  it('accepts a relay URL, with an optional CA certificate that ships', () => {
    const url = 'wss://relay.example/';
    expect(parse({ relay: { url } }).relay).toEqual({ url });
    const relay = { url, caFile: 'certs/relay.crt' };
    const config = parse({ relay, runtimeFiles: ['certs/relay.crt'] });
    expect(config.relay).toEqual(relay);
    expect(Object.isFrozen(config.relay)).toBe(true);
    expect(parse(null).relay).toBeUndefined();
  });

  it('refuses any other relay shape', () => {
    const url = 'wss://relay.example/';
    for (const [field, relay, runtimeFiles] of [
      ['relay', url],
      ['relay', null],
      ['relay', []],
      ['relay', {}],
      ['relay', { url, token: 'x' }],
      ['relay.url', { url: 'https://relay.example/' }],
      ['relay.url', { url: 'ws://relay.example/' }],
      ['relay.url', { url: 'wss://relay.example' }],
      ['relay.url', { url: 'wss://user@relay.example/' }],
      ['relay.url', { url: `${url}?a=/` }],
      ['relay.url', { url: `${url}#/` }],
      ['relay.url', { url: 3 }],
      ['relay.caFile', { url, caFile: 'relay.crt' }],
      ['relay.caFile', { url, caFile: 'relay.crt' }, ['certs/relay.crt']],
      ['relay.caFile', { url, caFile: '../relay.crt' }, ['../relay.crt']],
      ['relay.caFile', { url, caFile: '/etc/relay.crt' }, ['/etc/relay.crt']],
      ['relay.caFile', { url, caFile: 'relay.pem' }, ['relay.pem']],
      ['relay.caFile', { url, caFile: 'ca.key/r.crt' }, ['ca.key/r.crt']],
      ['relay.caFile', { url, caFile: null }],
    ] as const) {
      const error = failure(() =>
        parse({ relay, ...(runtimeFiles ? { runtimeFiles } : {}) }),
      );
      expect(error.code, JSON.stringify(relay)).toBe('config_invalid_field');
      expect(error.field, JSON.stringify(relay)).toBe(field);
    }
  });

  it('accepts the same relay URLs as the desktop does at run time', () => {
    const urls = [
      'wss://relay.example/',
      'wss://relay.example:8443/phones/',
      'wss://127.0.0.1:9000/',
      'wss://[::1]/',
      'wss://relay.example',
      'wss://relay.example:443/',
      'wss://Relay.example/',
      'WSS://relay.example/',
      'wss://relay.example/a/../',
      'wss://relay.example/a b/',
      'wss://relay.example/\\/',
      'wss://relay.example/é/',
      'wss://u:p@relay.example/',
      'wss://relay.example/?q=/',
      'wss://relay.example/#/',
      `wss://relay.example/${'a'.repeat(2048)}/`,
      'https://relay.example/',
      'ws://relay.example/',
      'wss://',
      '',
    ];
    for (const url of urls)
      expect(isRelayUrl(url), url).toBe(isRuntimeRelayUrl(url));
    expect(urls.filter(isRelayUrl)).toHaveLength(4);
  });

  it('accepts a vault relay, kept as its origin', () => {
    const config = parse({ vault: { url: 'HTTPS://Vault.Example:443/' } });
    expect(config.vault).toEqual({ url: 'https://vault.example' });
    expect(Object.isFrozen(config.vault)).toBe(true);
    expect(parse(null).vault).toBeUndefined();
  });

  it('refuses any other vault shape', () => {
    const url = 'https://vault.example';
    for (const [field, vault] of [
      ['vault', url],
      ['vault', null],
      ['vault', []],
      ['vault', {}],
      ['vault', { url, caFile: 'certs/vault.crt' }],
      ['vault.url', { url: 'http://vault.example' }],
      ['vault.url', { url: `${url}/backups` }],
      ['vault.url', { url: [url] }],
    ] as const) {
      const error = failure(() => parse({ vault }));
      expect(error.code, JSON.stringify(vault)).toBe('config_invalid_field');
      expect(error.field, JSON.stringify(vault)).toBe(field);
    }
  });

  it('accepts a service account, and refuses any other shape of it', () => {
    const pair = generateKeyPairSync('ed25519');
    const pem = (key: KeyObject, type: 'spki' | 'pkcs8') =>
      key.export({ format: 'pem', type } as never).toString();
    const key = pem(pair.publicKey, 'spki');
    const origin = 'https://service.example';
    const good = { origin: `${origin}/`, entitlementKeys: { 'key-1': key } };
    expect(parse({ serviceAccount: good }).serviceAccount).toEqual({
      origin,
      entitlementKeys: { 'key-1': key },
    });
    expect(parse(null).serviceAccount).toBeUndefined();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
    const keys = 'serviceAccount.entitlementKeys';
    for (const [field, serviceAccount] of [
      ['serviceAccount', origin],
      ['serviceAccount', null],
      ['serviceAccount', { origin }],
      ['serviceAccount', { ...good, extra: true }],
      ['serviceAccount.origin', { ...good, origin: 'http://service.example' }],
      ['serviceAccount.origin', { ...good, origin: `${origin}/account` }],
      [keys, { origin, entitlementKeys: {} }],
      [keys, { origin, entitlementKeys: [key] }],
      [keys, { origin, entitlementKeys: { 'key 1': key } }],
      [keys, { origin, entitlementKeys: { 'key-1': 'not a key' } }],
      [keys, { origin, entitlementKeys: { 'key-1': pem(rsa, 'spki') } }],
      // A private key must never ship.
      [keys, { origin, entitlementKeys: { k: pem(pair.privateKey, 'pkcs8') } }],
    ] as const) {
      const error = failure(() => parse({ serviceAccount }));
      expect(error.code, field).toBe('config_invalid_field');
      expect(error.field).toBe(field);
    }
  });

  it('reads a vault relay URL as the app shell does at run time', () => {
    const runtime = (url: string) => {
      try {
        return normalizeRelayUrl(url);
      } catch {
        return undefined;
      }
    };
    const urls = [
      'https://vault.example',
      'https://vault.example/',
      'https://vault.example:8443',
      'HTTPS://Vault.Example:443',
      'https://vault.example/?',
      'https://vault.example/#',
      'https://:@vault.example',
      'https://vault.example/a/..',
      'https://vault.exa\tmple',
      'https://bücher.example',
      'http://localhost:8787',
      'http://127.0.0.1',
      'http://127.1',
      'http://[::1]:9000',
      'http://vault.example',
      'http://app.localhost',
      'https://u@vault.example',
      'https://u:p@vault.example',
      'https://vault.example/a',
      'https://vault.example//',
      'https://vault.example/?q=1',
      'https://vault.example/#part',
      'wss://vault.example/',
      'file:///vault',
      'vault.example',
      '',
    ];
    for (const url of urls)
      expect(vaultRelayOrigin(url), url).toBe(runtime(url));
    expect(urls.filter((url) => vaultRelayOrigin(url))).toHaveLength(14);
  });

  it('accepts the minimal document and fills defaults', () => {
    const config = parseProductConfig(
      JSON.stringify({
        version: 1,
        productId: 'notes',
        bundleId: 'com.example.notes',
        displayName: 'Notes',
      }),
    );
    expect(config.sidecar).toEqual({
      args: ['app/build/index.js'],
      healthRoute: '/api/_runtime/health',
      dataDirectory: 'runtime',
    });
    expect(config.features).toEqual({ default: [], custom: {} });
    expect(config.exclude).toEqual([]);
    expect(config.bridge).toBeUndefined();
    expect(config.maxSizeMB).toBeUndefined();
  });

  it('accepts a leading byte order mark', () => {
    expect(parseProductConfig(`﻿${JSON.stringify(valid)}`).productId).toBe(
      'smrt-start',
    );
  });

  it('accepts the full optional surface', () => {
    const config = parse({
      sidecar: {
        executable: 'smrt-start-node',
        args: ['--max-old-space-size=512', 'app/build/index.js'],
        healthRoute: '/health',
        dataDirectory: 'data/runtime',
        ownerClaimRoute: '/setup',
      },
      features: {
        default: ['images', 'reports'],
        custom: { reports: { packages: ['@acme/reports', 'chart-*'] } },
      },
      exclude: ['moment', '@types/*'],
      nativeExceptions: [
        { path: 'foo/prebuilds/*/foo.node', reason: 'Wrong arch is deleted' },
      ],
      acknowledgedDynamicImports: [{ from: 'ws', specifier: 'bufferutil' }],
    });
    expect(config.sidecar.ownerClaimRoute).toBe('/setup');
    expect(config.features.default).toEqual(['images', 'reports']);
    expect(config.acknowledgedDynamicImports).toEqual([
      { from: 'ws', specifier: 'bufferutil' },
    ]);
  });

  describe('document-level negatives', () => {
    it.each([
      ['not json', '{nope', 'config_invalid_json'],
      ['empty', '', 'config_invalid_json'],
      ['array', '[]', 'invalid_product_config'],
      ['null', 'null', 'invalid_product_config'],
      ['string', '"x"', 'invalid_product_config'],
      [
        'duplicate top-level key',
        '{"version":1,"version":1,"productId":"a","bundleId":"a.b","displayName":"A"}',
        'config_duplicate_keys',
      ],
      [
        'duplicate nested key',
        JSON.stringify(valid).replace(
          '"envPrefix":"SMRT_START"',
          '"envPrefix":"A","envPrefix":"B"',
        ),
        'config_duplicate_keys',
      ],
      [
        'unknown top-level key',
        JSON.stringify({ ...valid, extra: 1 }),
        'invalid_product_config',
      ],
      [
        'missing productId',
        JSON.stringify({ ...valid, productId: undefined }),
        'invalid_product_config',
      ],
      [
        'missing version',
        JSON.stringify({ ...valid, version: undefined }),
        'invalid_product_config',
      ],
      [
        'unsupported version',
        JSON.stringify({ ...valid, version: 2 }),
        'config_unsupported_version',
      ],
      [
        'string version',
        JSON.stringify({ ...valid, version: '1' }),
        'config_unsupported_version',
      ],
    ])('rejects %s', (_name, text, code) => {
      expect(failure(() => parseProductConfig(text)).code).toBe(code);
    });

    it('rejects a non-string argument', () => {
      expect(
        failure(() => parseProductConfig(undefined as unknown as string)).code,
      ).toBe('config_invalid_json');
    });
  });

  describe('field negatives', () => {
    const cases: [string, Record<string, unknown>][] = [
      ['productId', { productId: 'Smrt' }],
      ['productId', { productId: 'a_b' }],
      ['productId', { productId: '-x' }],
      ['productId', { productId: 'x'.repeat(65) }],
      ['productId', { productId: 7 }],
      ['bundleId', { bundleId: 'nodots' }],
      ['bundleId', { bundleId: 'aux.example.app' }],
      ['bundleId', { bundleId: 'com.example.app/..' }],
      ['displayName', { displayName: '' }],
      ['displayName', { displayName: ' padded ' }],
      ['displayName', { displayName: 'line\nbreak' }],
      ['displayName', { displayName: 'rtl‮override' }],
      ['bridge', { bridge: { envPrefix: 'A' } }],
      ['bridge', { bridge: { envPrefix: 'A', mcpPath: '/m', extra: 1 } }],
      ['bridge.envPrefix', { bridge: { envPrefix: 'lower', mcpPath: '/m' } }],
      ['bridge.mcpPath', { bridge: { envPrefix: 'A', mcpPath: 'no-slash' } }],
      ['sidecar', { sidecar: [] }],
      ['sidecar', { sidecar: { unknown: 1 } }],
      ['sidecar.healthRoute', { sidecar: { healthRoute: '/a b' } }],
      ['sidecar.healthRoute', { sidecar: { healthRoute: 'health' } }],
      ['sidecar.dataDirectory', { sidecar: { dataDirectory: '../x' } }],
      ['sidecar.dataDirectory', { sidecar: { dataDirectory: '/abs' } }],
      ['sidecar.ownerClaimRoute', { sidecar: { ownerClaimRoute: 'x' } }],
      ['sidecar.executable', { sidecar: { executable: 'node' } }],
      ['sidecar.executable', { sidecar: { executable: 'other-node' } }],
      ['sidecar.args', { sidecar: { args: [] } }],
      ['sidecar.args', { sidecar: { args: ['--max-old-space-size=1'] } }],
      ['sidecar.args', { sidecar: { args: ['-e', 'evil()'] } }],
      ['sidecar.args', { sidecar: { args: ['--require=./x.js', 'a.js'] } }],
      ['sidecar.args', { sidecar: { args: ['--import', 'x', 'a.js'] } }],
      ['sidecar.args', { sidecar: { args: ['--inspect=0.0.0.0', 'a.js'] } }],
      ['sidecar.args', { sidecar: { args: ['../escape.js'] } }],
      ['sidecar.args', { sidecar: { args: ['/abs.js'] } }],
      ['sidecar.args', { sidecar: { args: ['bad arg'] } }],
      ['sidecar.args', { sidecar: { args: 'app.js' } }],
      ['sidecar.args', { sidecar: { args: Array(17).fill('a') } }],
      ['features', { features: [] }],
      ['features', { features: { nope: 1 } }],
      ['features.default', { features: { default: ['nope'] } }],
      ['features.default', { features: { default: ['toolchain'] } }],
      ['features.default', { features: { default: ['Images'] } }],
      ['features.default', { features: { default: ['images', 'images'] } }],
      [
        'features.custom',
        { features: { custom: { images: { packages: ['a'] } } } },
      ],
      [
        'features.custom',
        { features: { custom: { Bad: { packages: ['a'] } } } },
      ],
      [
        'features.custom',
        { features: { custom: { ok: { packages: ['../x'] } } } },
      ],
      ['features.custom', { features: { custom: { ok: {} } } }],
      [
        'features.custom',
        { features: { custom: { ok: { packages: [], x: 1 } } } },
      ],
      ['exclude', { exclude: ['a b'] }],
      ['exclude', { exclude: ['x', 'x'] }],
      ['exclude', { exclude: 'x' }],
      ['maxSizeMB', { maxSizeMB: 0 }],
      ['maxSizeMB', { maxSizeMB: 1.5 }],
      ['maxSizeMB', { maxSizeMB: '350' }],
      ['maxSizeMB', { maxSizeMB: 100_001 }],
      ['nativeExceptions', { nativeExceptions: [{ path: 'a' }] }],
      [
        'nativeExceptions',
        { nativeExceptions: [{ path: '../a', reason: 'x' }] },
      ],
      ['nativeExceptions', { nativeExceptions: [{ path: '/a', reason: 'x' }] }],
      [
        'nativeExceptions',
        { nativeExceptions: [{ path: 'a b', reason: 'x' }] },
      ],
      ['nativeExceptions', { nativeExceptions: [{ path: 'a', reason: '' }] }],
      [
        'nativeExceptions',
        { nativeExceptions: [{ path: 'a', reason: 'x', y: 1 }] },
      ],
      ['nativeExceptions', { nativeExceptions: {} }],
      [
        'acknowledgedDynamicImports',
        { acknowledgedDynamicImports: [{ from: 'a' }] },
      ],
      [
        'acknowledgedDynamicImports',
        { acknowledgedDynamicImports: [{ from: 'a b', specifier: 'x' }] },
      ],
      [
        'acknowledgedDynamicImports',
        { acknowledgedDynamicImports: [{ from: '', specifier: 'x' }] },
      ],
    ];
    it.each(cases)('rejects an invalid %s', (field, overrides) => {
      const error = failure(() => parse(overrides));
      expect(error.code).toBe('config_invalid_field');
      expect(error.field).toBe(field);
    });
  });

  it('never echoes a value in the error message or JSON form', () => {
    const error = failure(() => parse({ productId: 'EVIL-VALUE-TOKEN' }));
    expect(error.message).toBe(TREE_ERROR_MESSAGE_TABLE.config_invalid_field);
    expect(JSON.stringify(error)).not.toContain('EVIL-VALUE-TOKEN');
    expect(error.stack ?? '').not.toContain('EVIL-VALUE-TOKEN');
  });

  it('does not let __proto__ keys through custom features', () => {
    const text =
      '{"version":1,"productId":"a","bundleId":"a.b","displayName":"A","features":{"custom":{"__proto__":{"packages":["x"]}}}}';
    expect(failure(() => parseProductConfig(text)).field).toBe(
      'features.custom',
    );
  });
});

describe('sidecar Node flags are an allowlist', () => {
  const args = (...items: string[]) => ({ sidecar: { args: items } });
  const parsed = (...items: string[]) => parse(args(...items)).sidecar.args;
  const rejected = (...items: string[]) => {
    const error = failure(() => parse(args(...items)));
    expect(error.code).toBe('config_invalid_field');
    expect(error.field).toBe('sidecar.args');
  };

  it('documents the one flag a product may set, exactly and only before the script', () => {
    expect(SIDECAR_NODE_FLAG_ALLOWLIST).toHaveLength(1);
    expect(Object.isFrozen(SIDECAR_NODE_FLAG_ALLOWLIST)).toBe(true);
    expect(parsed('--max-old-space-size=512', 'app/build/index.js')).toEqual([
      '--max-old-space-size=512',
      'app/build/index.js',
    ]);
    expect(parsed('--max-old-space-size=10', 'a.js')).toHaveLength(2);
    expect(parsed('--max-old-space-size=999999', 'a.js')).toHaveLength(2);
    expect(parsed('app/build/index.mjs')).toEqual(['app/build/index.mjs']);
    expect(parsed('app/build/index.js', '3000', 'data/x')).toEqual([
      'app/build/index.js',
      '3000',
      'data/x',
    ]);
  });

  const eachCase = (cases: string[][]) =>
    cases.map((flag) => [JSON.stringify(flag), flag] as const);

  it.each(
    eachCase([
      // The flags the denylist let through.
      ['--conditions=development'],
      ['--conditions', 'development'],
      ['-C', 'development'],
      ['-C=development'],
      ['--security-revert=CVE-2023-46809'],
      ['--insecure-http-parser'],
      ['--experimental-config-file=node.json'],
      ['--env-file-if-exists=.env'],
      // The ones it did block, still blocked.
      ['-e'],
      ['--eval=1'],
      ['-p'],
      ['-r'],
      ['--require=./x.js'],
      ['--import=./x.js'],
      ['--loader=./x.js'],
      ['--experimental-loader=./x.js'],
      ['--env-file=.env'],
      ['--inspect=0.0.0.0'],
      ['--inspect-brk'],
      ['--watch'],
      ['--test'],
      ['--interactive'],
      // Node options that were never on any list.
      ['--experimental-vm-modules'],
      ['--disable-proto=delete'],
      ['--allow-natives-syntax'],
      ['--expose-gc'],
      ['--openssl-config=x.cnf'],
      ['--use-openssl-ca'],
      ['--tls-min-v1.0'],
      ['--max-http-header-size=1'],
      ['--permission'],
      ['--stack-size=5000'],
      ['--experimental-default-type=module'],
    ]),
  )('rejects the Node flags %s before a valid script', (_label, flag) => {
    rejected(...flag, 'app/build/index.js');
  });

  it.each(
    eachCase([
      // Abbreviation, spelling and value forms of the one allowed flag.
      ['--max-old-space=512'],
      ['--max-old=512'],
      ['--max-old-space-s=512'],
      ['--max_old_space_size=512'],
      ['--Max-Old-Space-Size=512'],
      ['--max-old-space-size'],
      ['--max-old-space-size='],
      ['--max-old-space-size', '512'],
      ['--max-old-space-size=1'],
      ['--max-old-space-size=0512'],
      ['--max-old-space-size=512mb'],
      ['--max-old-space-size=1000000'],
      ['--max-old-space-size=-1'],
      ['--max-old-space-size=512,--require=./x.js'],
      ['--max-old-space-size=512 --require=./x.js'],
      ['--max-old-space-size=512\n--require=./x.js'],
      ['--max-old-space-size=512', '--max-old-space-size=1024'],
      ['-max-old-space-size=512'],
      ['---max-old-space-size=512'],
    ]),
  )('rejects the spelling %s of the allowed flag', (_label, flag) => {
    rejected(...flag, 'app/build/index.js');
  });

  it('rejects NODE_OPTIONS-style smuggling through the arguments', () => {
    rejected('NODE_OPTIONS=--require=./x.js', 'app/build/index.js');
    rejected('--node-options=--require=./x.js', 'app/build/index.js');
    rejected('--node-options', '--require=./x.js', 'app/build/index.js');
    rejected('--env-file=.env', 'app/build/index.js');
    // A plain first argument must be a script, not an assignment or a value.
    rejected('NODE_OPTIONS=--require=./x.js');
    rejected('3000');
    rejected('app/build/index');
    rejected('app/build/index.json');
    // Nothing after the script may be a flag (Node would not read it; the
    // allowlist stays the only place a dash is accepted).
    rejected('app/build/index.js', '--max-old-space-size=512');
    rejected('app/build/index.js', '--require=./x.js');
    rejected('app/build/index.js', '-e');
    rejected('app/build/index.js', 'NODE_OPTIONS=--require=./x.js');
  });

  it('rejects the -- terminator wherever it stands', () => {
    rejected('--', 'app/build/index.js');
    rejected('--max-old-space-size=512', '--', 'app/build/index.js');
    rejected('app/build/index.js', '--');
    rejected('-', 'app/build/index.js');
  });

  it('needs a script, and no argument may be empty or non-text', () => {
    rejected('--max-old-space-size=512');
    rejected('');
    rejected('app/build/index.js', '');
    expect(() => parse({ sidecar: { args: ['a.js', 3] } })).toThrow();
    expect(() => parse({ sidecar: { args: ['a.js', null] } })).toThrow();
  });
});

describe('feature catalog', () => {
  it('uses only valid, non-overlapping-by-name package patterns', () => {
    for (const [name, definition] of Object.entries(FEATURE_CATALOG)) {
      expect(definition.packages.length, name).toBeGreaterThan(0);
      for (const pattern of definition.packages) {
        expect(isPackagePattern(pattern), `${name}: ${pattern}`).toBe(true);
      }
    }
  });

  it('names exactly the catalogued features and keeps the toolchain out', () => {
    expect(Object.keys(FEATURE_CATALOG).sort()).toEqual([
      'ai-anthropic',
      'ai-google',
      'ai-openai',
      'ai-providers',
      'browser',
      'documents',
      'duckdb',
      'google-apis',
      'images',
      'local-ml',
      'ocr',
      'pdf',
      'toolchain',
      'vector-sqlite',
    ]);
    expect(FEATURE_CATALOG.toolchain?.enableable).toBe(false);
    expect(Object.isFrozen(FEATURE_CATALOG)).toBe(true);
    expect(Object.isFrozen(FEATURE_CATALOG['google-apis']?.packages)).toBe(
      true,
    );
  });
});

describe('resolveFeatures', () => {
  const base = parse(null);

  it('disables every feature that is not enabled, sorted by name', () => {
    const resolved = resolveFeatures(base, []);
    expect(resolved.enabled).toEqual([]);
    expect(resolved.disabled.map((group) => group.label)).toEqual([
      'feature:ai-anthropic',
      'feature:ai-google',
      'feature:ai-openai',
      'feature:ai-providers',
      'feature:browser',
      'feature:documents',
      'feature:duckdb',
      'feature:google-apis',
      'feature:images',
      'feature:local-ml',
      'feature:ocr',
      'feature:pdf',
      'feature:toolchain',
      'feature:vector-sqlite',
    ]);
  });

  it('keeps what the PDF reader loads when OCR itself is left out', () => {
    const { disabled } = resolveFeatures(base, ['pdf']);
    expect(
      disabled.find(({ label }) => label === 'feature:ocr')?.patterns,
    ).toEqual(['@gutenye/ocr-models', 'tesseract.js*', 'onnxruntime-*']);
    expect(disabled.flatMap(({ patterns }) => patterns)).not.toContain(
      '@happyvertical/ocr',
    );
  });

  it('removes an enabled feature from the disabled groups', () => {
    const resolved = resolveFeatures(base, ['images', 'duckdb', 'images']);
    expect(resolved.enabled).toEqual(['duckdb', 'images']);
    const labels = resolved.disabled.map((group) => group.label);
    expect(labels).not.toContain('feature:images');
    expect(labels).not.toContain('feature:duckdb');
    expect(labels).toContain('feature:google-apis');
  });

  it('keeps the runtime helpers of compiled models out of the toolchain', () => {
    const toolchain = FEATURE_CATALOG.toolchain?.packages ?? [];
    expect(
      toolchain.some((p) => matchPackageName(p, '@oxc-project/runtime')),
    ).toBe(false);
    expect(toolchain.some((p) => matchPackageName(p, 'oxc-transform'))).toBe(
      true,
    );
    expect(
      toolchain.some((p) => matchPackageName(p, '@oxc-project/types')),
    ).toBe(true);
    expect(
      toolchain.some((p) =>
        matchPackageName(p, '@oxc-parser/binding-darwin-arm64'),
      ),
    ).toBe(true);
  });

  it('keeps a single provider SDK when only that provider is enabled', () => {
    const resolved = resolveFeatures(base, ['ai-anthropic']);
    const providers = resolved.disabled.find(
      (group) => group.label === 'feature:ai-providers',
    );
    expect(providers?.patterns).toEqual(['@google/genai', 'openai']);
    expect(resolved.disabled.map((group) => group.label)).not.toContain(
      'feature:ai-anthropic',
    );
  });

  it('drops the provider groups entirely when every provider is enabled', () => {
    const labels = resolveFeatures(base, ['ai-providers']).disabled.map(
      (group) => group.label,
    );
    expect(labels).not.toContain('feature:ai-providers');
    expect(labels).not.toContain('feature:ai-anthropic');
    expect(labels).not.toContain('feature:ai-openai');
    expect(labels).not.toContain('feature:ai-google');
  });

  it('combines config defaults with requested features', () => {
    const config = parse({
      features: {
        default: ['ai-providers'],
        custom: { reports: { packages: ['@acme/reports'] } },
      },
      exclude: ['moment'],
    });
    const resolved = resolveFeatures(config, ['reports']);
    expect(resolved.enabled).toEqual(['ai-providers', 'reports']);
    const labels = resolved.disabled.map((group) => group.label);
    expect(labels).not.toContain('feature:reports');
    expect(labels.at(-1)).toBe('exclude');
    expect(resolved.disabled.at(-1)?.patterns).toEqual(['moment']);
  });

  it('includes a custom feature as disabled when it is not enabled', () => {
    const config = parse({
      features: { custom: { reports: { packages: ['@acme/reports'] } } },
    });
    const group = resolveFeatures(config, []).disabled.find(
      (item) => item.label === 'feature:reports',
    );
    expect(group?.patterns).toEqual(['@acme/reports']);
  });

  it('refuses unknown features and the toolchain', () => {
    for (const requested of [['nope'], ['toolchain'], ['__proto__']]) {
      const error = failure(() => resolveFeatures(base, requested));
      expect(error.code).toBe('invalid_option');
      expect(error.field).toBe('features');
    }
  });
});

describe('readProductConfig', () => {
  it('reads a regular file and refuses links and oversize files', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-bundler-cfg-')));
    try {
      const file = join(dir, 'smrt-desktop.json');
      writeFileSync(file, JSON.stringify(valid));
      expect((await readProductConfig(file)).productId).toBe('smrt-start');

      symlinkSync(file, join(dir, 'link.json'));
      await expect(
        readProductConfig(join(dir, 'link.json')),
      ).rejects.toMatchObject({ code: 'symlink_refused' });

      const big = join(dir, 'big.json');
      writeFileSync(big, ' '.repeat(65 * 1024));
      await expect(readProductConfig(big)).rejects.toMatchObject({
        code: 'file_too_large',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('installer inputs (smrt desktop build)', () => {
  const text = (extra: Record<string, unknown>) =>
    JSON.stringify({ ...valid, ...extra });

  it('accepts app-relative icons and an updater public key, and defaults neither', () => {
    expect(parseProductConfig(text({})).icons).toBeUndefined();
    expect(parseProductConfig(text({})).updaterPublicKey).toBeUndefined();
    const parsed = parseProductConfig(
      text({
        icons: ['icons/icon.png', 'icons/icon.ico', 'icons/icon.icns'],
        updaterPublicKey: 'dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=',
      }),
    );
    expect(parsed.icons).toEqual([
      'icons/icon.png',
      'icons/icon.ico',
      'icons/icon.icns',
    ]);
    expect(parsed.updaterPublicKey).toBe('dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=');
  });

  const endpoint = 'https://releases.consumer.example/desktop/latest.json';
  const { pubkey } = makeKey();

  it('only sets an endpoint when the consumer supplies one with a minisign key', () => {
    expect(
      parseProductConfig(text({ updaterPublicKey: pubkey })).updaterEndpoint,
    ).toBeUndefined();
    expect(
      parseProductConfig(
        text({ updaterEndpoint: endpoint, updaterPublicKey: pubkey }),
      ),
    ).toMatchObject({
      updaterEndpoint: endpoint,
      updaterPublicKey: pubkey,
    });
  });

  it('requires explicit Linux updater opt-in with an approved feed and key', () => {
    expect(parseProductConfig(text({})).linuxUpdater).toBeUndefined();
    expect(parseProductConfig(text({ linuxUpdater: false })).linuxUpdater).toBe(
      false,
    );
    expect(
      parseProductConfig(
        text({
          linuxUpdater: true,
          updaterEndpoint: endpoint,
          updaterPublicKey: pubkey,
        }),
      ).linuxUpdater,
    ).toBe(true);
    for (const value of [true, 'true', null]) {
      expect(() => parseProductConfig(text({ linuxUpdater: value }))).toThrow(
        expect.objectContaining({ field: 'linuxUpdater' }),
      );
    }
  });

  it.each([
    null,
    '',
    [endpoint],
    '/desktop/latest.json',
    'http://releases.consumer.example/desktop/latest.json',
    'https://',
    'https:///releases.consumer.example/desktop/latest.json',
    'https://-bad.example/desktop/latest.json',
    'https://bad_host.example/desktop/latest.json',
    'https://localhost/desktop/latest.json',
    'https://updates.localhost/desktop/latest.json',
    'https://updates.local/desktop/latest.json',
    'https://127.0.0.1/desktop/latest.json',
    'https://[::1]/desktop/latest.json',
    'https://name:CANARY_SECRET@releases.consumer.example/latest.json',
    'https://@releases.consumer.example/latest.json',
    `${endpoint}?token=CANARY_SECRET`,
    `${endpoint}#`,
    `${endpoint} `,
    'https://releases.consumer.example/{{target}}/latest.json',
    'https://releases.consumer.example/%7B%7Btarget%7D%7D/latest.json',
    'https://releases.consumer.example/malformed%escape/latest.json',
    'https://releases.consumer.example:65536/latest.json',
  ])('rejects an invalid updater endpoint without echoing it (%j)', (updaterEndpoint) => {
    expect(() =>
      parseProductConfig(text({ updaterEndpoint, updaterPublicKey: pubkey })),
    ).toThrow(
      expect.objectContaining({
        code: 'config_invalid_field',
        field: 'updaterEndpoint',
      }),
    );
    expect(
      failure(() =>
        parseProductConfig(text({ updaterEndpoint, updaterPublicKey: pubkey })),
      ).message,
    ).not.toContain('CANARY_SECRET');
  });

  const [keyComment, body] = Buffer.from(pubkey, 'base64')
    .toString('utf8')
    .split('\n') as [string, string];
  const wrongAlgorithm = Buffer.from(body, 'base64');
  wrongAlgorithm.write('ED');
  const asKey = (bytes: Buffer) =>
    Buffer.from(
      `${keyComment}
${bytes.toString('base64')}
`,
    ).toString('base64');

  it.each([
    undefined,
    'dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=',
    `${pubkey}=`,
    asKey(wrongAlgorithm),
    asKey(Buffer.from(body, 'base64').subarray(0, -1)),
  ])('requires the real minisign public key format for an active endpoint', (updaterPublicKey) => {
    expect(() =>
      parseProductConfig(text({ updaterEndpoint: endpoint, updaterPublicKey })),
    ).toThrow(
      expect.objectContaining({
        code: 'config_invalid_field',
        field: 'updaterPublicKey',
      }),
    );
  });

  it.each([
    [{ icons: ['../icon.png'] }, 'icons'],
    [{ icons: ['icons/icon.svg'] }, 'icons'],
    [{ icons: ['/abs/icon.png'] }, 'icons'],
    [{ icons: ['a.png', 'a.png'] }, 'icons'],
    [{ icons: 'icon.png' }, 'icons'],
    [{ updaterPublicKey: 'short' }, 'updaterPublicKey'],
    [
      { updaterPublicKey: 'has space in it is not base64!!' },
      'updaterPublicKey',
    ],
    [{ updaterPublicKey: 7 }, 'updaterPublicKey'],
  ])('rejects %j', (extra, field) => {
    expect(() => parseProductConfig(text(extra))).toThrow(
      expect.objectContaining({ code: 'config_invalid_field', field }),
    );
  });
});

describe('private PDF document policy', () => {
  it('is opt-in, closed, bounded and exports the frozen product policy', () => {
    expect(parse(null).privateDocuments).toBeUndefined();
    const policy = parse({
      privateDocuments: { routes: ['/admin/resume-assets/:id/pdf'] },
    }).privateDocuments;
    expect(policy?.routes).toEqual(['/admin/resume-assets/:id/pdf']);
    expect(Object.isFrozen(policy?.routes)).toBe(true);
    for (const value of [
      null,
      true,
      {},
      { routes: [] },
      { routes: ['/documents/:id/pdf'], unsafe: true },
      { routes: ['/documents/:id/pdf', '/documents/:id/pdf'] },
    ]) {
      expect(() => parse({ privateDocuments: value })).toThrow(BundleTreeError);
    }
  });
  it.each([
    '/auth/:id',
    '/api/_runtime/pdf',
    '/owner-claim/pdf',
    '/documents/./pdf',
    '/documents/%2e/pdf',
    '/documents/:other/pdf',
    '/documents//pdf',
    '/documents/id/pdf?x',
    '/documents/proof/pdf',
  ])('rejects reserved or noncanonical route %s', (route) => {
    expect(() => parse({ privateDocuments: { routes: [route] } })).toThrow(
      BundleTreeError,
    );
  });
});

it('matches the shared TypeScript/Rust canonical private document route cases', () => {
  const cases = JSON.parse(
    readFileSync(
      new URL(
        '../../examples/private-documents-policy-cases.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as { valid: string[]; invalid: string[] };
  for (const route of cases.valid)
    expect(
      parse({ privateDocuments: { routes: [route] } }).privateDocuments?.routes,
    ).toEqual([route]);
  for (const route of cases.invalid)
    expect(() => parse({ privateDocuments: { routes: [route] } })).toThrow(
      BundleTreeError,
    );
});

describe('appleFoundationModels', () => {
  it('is opt-in for local products', () => {
    expect(parse(null).appleFoundationModels).toBeUndefined();
    expect(parse({ appleFoundationModels: false }).appleFoundationModels).toBe(
      false,
    );
    expect(parse({ appleFoundationModels: true }).appleFoundationModels).toBe(
      true,
    );
    expect(
      failure(() => parse({ appleFoundationModels: 'true' })),
    ).toMatchObject({
      field: 'appleFoundationModels',
    });
    expect(
      failure(() =>
        parse({
          appleFoundationModels: true,
          cloudOrigin: 'https://work.example',
        }),
      ),
    ).toMatchObject({
      field: 'appleFoundationModels',
    });
  });
});

describe('cloudOrigin', () => {
  it('leaves local mode as the default and normalizes an optional trailing slash', () => {
    expect(parse(null).cloudOrigin).toBeUndefined();
    expect(parse({ cloudOrigin: 'https://work.example/' }).cloudOrigin).toBe(
      'https://work.example',
    );
    expect(
      parse({ cloudOrigin: 'https://work.example:8443' }).cloudOrigin,
    ).toBe('https://work.example:8443');
  });

  it.each([
    null,
    { url: 'https://work.example' },
    'http://work.example',
    'https://WORK.example',
    'https://work.example:443',
    'https://work.example:0',
    'https://work.example/path',
    'https://work.example/other/..',
    'https://work.example?',
    'https://work.example#',
    'https://user:password@work.example',
    'https://@work.example',
    'https://work.example ',
    'https://*.work.example',
    'https://work.example.',
    'https://local',
    'https://work.localhost',
    'https://127.0.0.1',
    'https://[::1]',
  ])('rejects an invalid origin (%j)', (cloudOrigin) => {
    expect(failure(() => parse({ cloudOrigin }))).toMatchObject({
      code: 'config_invalid_field',
      field: 'cloudOrigin',
    });
  });

  it('rejects duplicate origins and local private document capabilities', () => {
    const text = JSON.stringify({
      ...valid,
      cloudOrigin: 'https://work.example',
    });
    expect(
      failure(() =>
        parseProductConfig(
          text.replace(/}$/, ',"cloudOrigin":"https://other.example"}'),
        ),
      ),
    ).toMatchObject({ code: 'config_duplicate_keys' });
    expect(
      failure(() =>
        parse({
          cloudOrigin: 'https://work.example',
          privateDocuments: { routes: ['/documents/:id/pdf'] },
        }),
      ),
    ).toMatchObject({
      code: 'config_invalid_field',
      field: 'privateDocuments',
    });
  });
});
