/**
 * Web-safe bearer session storage interface (#6569, slice U4).
 *
 * Keeps zero Android-only assumptions in the web layer so an iOS Keychain
 * plugin can sit behind the exact same {@link SmrtSecureStoragePlugin} contract.
 */

/** Default storage slot for the active opaque bearer session token. */
export const DEFAULT_SESSION_TOKEN_KEY = 'session_token';

/** Maximum token length accepted by native and web stores (16 KiB UTF-8 chars). */
export const MAX_SECURE_STORAGE_VALUE_LENGTH = 16_384;

const VALID_STORAGE_KEY = /^[a-zA-Z0-9._-]{1,128}$/u;

/** Validate a secure-storage key (mirrors `SecureStoragePolicy.java`). */
export function assertValidStorageKey(key: string): string {
  if (typeof key !== 'string' || !VALID_STORAGE_KEY.test(key)) {
    throw new TypeError(
      `Invalid secure storage key ${JSON.stringify(key)}; expected 1..128 characters matching [a-zA-Z0-9._-].`,
    );
  }
  return key;
}

/** Validate a secret value before writing it to storage. */
export function assertValidStorageValue(value: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('Secure storage value must be a non-empty string.');
  }
  if (value.length > MAX_SECURE_STORAGE_VALUE_LENGTH) {
    throw new TypeError(
      `Secure storage value exceeds ${MAX_SECURE_STORAGE_VALUE_LENGTH} characters.`,
    );
  }
  return value;
}

/** Structural contract implemented by the native Capacitor `SmrtSecureStorage` plugin. */
export interface SmrtSecureStoragePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  clear(): Promise<void>;
}

/** Unified bearer-session store consumed by web apps and offline clients. */
export interface SecureTokenStore {
  readonly backend: 'native' | 'browser' | 'memory';
  get(key?: string): Promise<string | null>;
  set(token: string, key?: string): Promise<void>;
  remove(key?: string): Promise<void>;
  clear(): Promise<void>;
}

/** In-memory store for tests or environments without Web Storage. */
export function createMemoryTokenStore(): SecureTokenStore {
  const map = new Map<string, string>();
  return {
    backend: 'memory',
    async get(key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      return map.get(validKey) ?? null;
    },
    async set(token, key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      map.set(validKey, assertValidStorageValue(token));
    },
    async remove(key = DEFAULT_SESSION_TOKEN_KEY) {
      map.delete(assertValidStorageKey(key));
    },
    async clear() {
      map.clear();
    },
  };
}

/** Options for {@link createBrowserTokenStore}. */
export interface BrowserTokenStoreOptions {
  /** Backing Web Storage object (defaults to `globalThis.localStorage`). */
  storage?: Pick<
    Storage,
    'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
  >;
  /** Key namespace prefix (default: `'smrt.secure.'`). */
  prefix?: string;
}

/**
 * Browser fallback store for running the same bundled web app in a phone or
 * desktop browser. Falls back to memory if Web Storage is unavailable or throws.
 */
export function createBrowserTokenStore(
  options: BrowserTokenStoreOptions = {},
): SecureTokenStore {
  const prefix = options.prefix ?? 'smrt.secure.';
  const fallback = createMemoryTokenStore();
  // Tracks keys stored in the in-memory fallback after a Web Storage write error
  // so subsequent get() calls never return null or a stale persisted value.
  const fallbackKeys = new Set<string>();
  const removedKeys = new Set<string>();
  const restoredKeys = new Set<string>();
  let clearedAll = false;

  const resolveStorage = () => {
    if (options.storage) return options.storage;
    try {
      return typeof globalThis.localStorage === 'object'
        ? globalThis.localStorage
        : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    backend: 'browser',
    async get(key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      if (fallbackKeys.has(validKey)) return fallback.get(validKey);
      if (removedKeys.has(validKey)) return null;
      if (clearedAll && !restoredKeys.has(validKey)) return null;
      const storage = resolveStorage();
      if (!storage) return fallback.get(validKey);
      try {
        return storage.getItem(`${prefix}${validKey}`);
      } catch {
        return fallback.get(validKey);
      }
    },
    async set(token, key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      const validValue = assertValidStorageValue(token);
      removedKeys.delete(validKey);
      const storage = resolveStorage();
      if (!storage) {
        fallbackKeys.add(validKey);
        await fallback.set(validValue, validKey);
        return;
      }
      try {
        storage.setItem(`${prefix}${validKey}`, validValue);
        fallbackKeys.delete(validKey);
        if (clearedAll) restoredKeys.add(validKey);
        await fallback.remove(validKey);
      } catch {
        fallbackKeys.add(validKey);
        await fallback.set(validValue, validKey);
      }
    },
    async remove(key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      fallbackKeys.delete(validKey);
      restoredKeys.delete(validKey);
      await fallback.remove(validKey);
      const storage = resolveStorage();
      if (!storage) return;
      try {
        storage.removeItem(`${prefix}${validKey}`);
        removedKeys.delete(validKey);
      } catch {
        // Tombstone so subsequent get() cannot resurrect the persisted value.
        removedKeys.add(validKey);
      }
    },
    async clear() {
      fallbackKeys.clear();
      removedKeys.clear();
      restoredKeys.clear();
      await fallback.clear();
      const storage = resolveStorage();
      if (!storage) {
        clearedAll = false;
        return;
      }
      let failed = false;
      try {
        const toDelete: string[] = [];
        for (let i = 0; i < storage.length; i += 1) {
          const name = storage.key(i);
          if (name?.startsWith(prefix)) toDelete.push(name);
        }
        for (const name of toDelete) {
          try {
            storage.removeItem(name);
          } catch {
            failed = true;
          }
        }
      } catch {
        failed = true;
      }
      clearedAll = failed;
    },
  };
}

/** Wrap a native Capacitor `SmrtSecureStorage` plugin behind {@link SecureTokenStore}. */
export function createCapacitorTokenStore(
  plugin: SmrtSecureStoragePlugin,
): SecureTokenStore {
  return {
    backend: 'native',
    async get(key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      const result = await plugin.get({ key: validKey });
      return typeof result?.value === 'string' && result.value.length > 0
        ? result.value
        : null;
    },
    async set(token, key = DEFAULT_SESSION_TOKEN_KEY) {
      const validKey = assertValidStorageKey(key);
      await plugin.set({
        key: validKey,
        value: assertValidStorageValue(token),
      });
    },
    async remove(key = DEFAULT_SESSION_TOKEN_KEY) {
      await plugin.remove({ key: assertValidStorageKey(key) });
    },
    async clear() {
      await plugin.clear();
    },
  };
}

function detectNativeStoragePlugin(): SmrtSecureStoragePlugin | undefined {
  const cap = (
    globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
      };
    }
  ).Capacitor;
  if (!cap) return undefined;
  if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) {
    return undefined;
  }
  const candidate = cap.Plugins?.SmrtSecureStorage as
    | Partial<SmrtSecureStoragePlugin>
    | undefined;
  if (
    candidate &&
    typeof candidate.get === 'function' &&
    typeof candidate.set === 'function' &&
    typeof candidate.remove === 'function' &&
    typeof candidate.clear === 'function'
  ) {
    return candidate as SmrtSecureStoragePlugin;
  }
  return undefined;
}

/**
 * Select the native Keystore/Keychain plugin when running inside a Capacitor
 * native shell, falling back to browser storage otherwise.
 */
export function createSecureTokenStore(
  options: BrowserTokenStoreOptions & {
    plugin?: SmrtSecureStoragePlugin;
  } = {},
): SecureTokenStore {
  const plugin = options.plugin ?? detectNativeStoragePlugin();
  if (plugin) return createCapacitorTokenStore(plugin);
  return createBrowserTokenStore(options);
}
