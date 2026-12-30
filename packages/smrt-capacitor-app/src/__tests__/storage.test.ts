import { describe, expect, it, vi } from 'vitest';
import {
  assertValidStorageKey,
  assertValidStorageValue,
  createBrowserTokenStore,
  createCapacitorTokenStore,
  createMemoryTokenStore,
  createSecureTokenStore,
  DEFAULT_SESSION_TOKEN_KEY,
  MAX_SECURE_STORAGE_VALUE_LENGTH,
  type SmrtSecureStoragePlugin,
} from '../storage.js';

function createFakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('secure token storage (#6569, slice U4)', () => {
  it('validates keys and values', () => {
    expect(assertValidStorageKey(DEFAULT_SESSION_TOKEN_KEY)).toBe(
      'session_token',
    );
    expect(() => assertValidStorageKey('')).toThrow(TypeError);
    expect(() => assertValidStorageKey('../escape')).toThrow(TypeError);
    expect(() => assertValidStorageKey('bad:key')).toThrow(TypeError);
    expect(() => assertValidStorageKey('a'.repeat(129))).toThrow(TypeError);

    expect(assertValidStorageValue('opaque-token')).toBe('opaque-token');
    expect(() => assertValidStorageValue('')).toThrow(TypeError);
    expect(() =>
      assertValidStorageValue('x'.repeat(MAX_SECURE_STORAGE_VALUE_LENGTH + 1)),
    ).toThrow(TypeError);
  });

  it('persists, reads, removes, and clears tokens in memory and browser fallback', async () => {
    const mem = createMemoryTokenStore();
    expect(mem.backend).toBe('memory');
    expect(await mem.get()).toBeNull();
    await mem.set('tok-1');
    expect(await mem.get()).toBe('tok-1');
    await mem.remove();
    expect(await mem.get()).toBeNull();
    await mem.set('tok-2', 'refresh_token');
    await mem.clear();
    expect(await mem.get('refresh_token')).toBeNull();

    const backing = createFakeStorage();
    backing.setItem('unrelated.key', 'keep-me');
    const browser = createBrowserTokenStore({ storage: backing });
    expect(browser.backend).toBe('browser');
    await browser.set('browser-tok');
    expect(backing.getItem('smrt.secure.session_token')).toBe('browser-tok');
    expect(await browser.get()).toBe('browser-tok');
    await browser.set('other-tok', 'aux');
    await browser.clear();
    expect(await browser.get()).toBeNull();
    expect(await browser.get('aux')).toBeNull();
    expect(backing.getItem('unrelated.key')).toBe('keep-me');
  });

  it('falls back cleanly when Web Storage throws', async () => {
    const broken = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const store = createBrowserTokenStore({ storage: broken });
    await store.set('fallback-tok');
    expect(await store.get()).toBe('fallback-tok');
    await store.remove();
    expect(await store.get()).toBeNull();
  });

  it('reads back the in-memory fallback token when setItem fails on a readable storage with a stale value', async () => {
    const backed = createFakeStorage();
    backed.setItem('smrt.secure.session_token', 'stale-tok');
    const writeFailing = {
      length: backed.length,
      key: (i: number) => backed.key(i),
      getItem: (k: string) => backed.getItem(k),
      removeItem: (k: string) => backed.removeItem(k),
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    const store = createBrowserTokenStore({ storage: writeFailing });
    await store.set('fresh-tok');
    expect(await store.get()).toBe('fresh-tok');
    await store.remove();
    expect(await store.get()).toBeNull();
  });

  it('tombstones keys when removeItem throws on a readable storage so old tokens are not resurrected', async () => {
    const backed = createFakeStorage();
    backed.setItem('smrt.secure.session_token', 'old-tok');
    backed.setItem('smrt.secure.aux_token', 'old-aux');
    const deleteFailing = {
      get length() {
        return backed.length;
      },
      key: (i: number) => backed.key(i),
      getItem: (k: string) => backed.getItem(k),
      setItem: (k: string, v: string) => backed.setItem(k, v),
      removeItem: () => {
        throw new Error('delete blocked');
      },
    };
    const store = createBrowserTokenStore({ storage: deleteFailing });

    await store.remove();
    expect(await store.get()).toBeNull();
    expect(await store.get('aux_token')).toBe('old-aux');

    await store.set('new-tok');
    expect(await store.get()).toBe('new-tok');

    await store.clear();
    expect(await store.get()).toBeNull();
    expect(await store.get('aux_token')).toBeNull();

    // Setting one key after a failed clear restores only that key, not siblings.
    await store.set('restored-tok');
    expect(await store.get()).toBe('restored-tok');
    expect(await store.get('aux_token')).toBeNull();
  });

  it('delegates to the native Capacitor plugin and clears on sign-out', async () => {
    const backing = new Map<string, string>();
    const plugin: SmrtSecureStoragePlugin = {
      get: vi.fn(async ({ key }) => ({ value: backing.get(key) ?? null })),
      set: vi.fn(async ({ key, value }) => {
        backing.set(key, value);
      }),
      remove: vi.fn(async ({ key }) => {
        backing.delete(key);
      }),
      clear: vi.fn(async () => {
        backing.clear();
      }),
    };

    const native = createCapacitorTokenStore(plugin);
    expect(native.backend).toBe('native');
    await native.set('secret-session-token');
    expect(await native.get()).toBe('secret-session-token');
    await native.remove();
    expect(await native.get()).toBeNull();
    await native.set('second-token', 'slot2');
    await native.clear();
    expect(await native.get('slot2')).toBeNull();
  });

  it('auto-selects native plugin only when running in a native Capacitor shell', async () => {
    const nativePlugin: SmrtSecureStoragePlugin = {
      get: async () => ({ value: 'native-tok' }),
      set: async () => {},
      remove: async () => {},
      clear: async () => {},
    };
    expect(createSecureTokenStore({ plugin: nativePlugin }).backend).toBe(
      'native',
    );
    expect(
      createSecureTokenStore({ storage: createFakeStorage() }).backend,
    ).toBe('browser');

    const globals = globalThis as { Capacitor?: unknown };
    const previous = globals.Capacitor;
    try {
      globals.Capacitor = {
        isNativePlatform: () => false,
        Plugins: { SmrtSecureStorage: nativePlugin },
      };
      expect(createSecureTokenStore().backend).toBe('browser');

      globals.Capacitor = {
        isNativePlatform: () => true,
        Plugins: { SmrtSecureStorage: nativePlugin },
      };
      expect(createSecureTokenStore().backend).toBe('native');
    } finally {
      if (previous === undefined) delete globals.Capacitor;
      else globals.Capacitor = previous;
    }
  });
});
