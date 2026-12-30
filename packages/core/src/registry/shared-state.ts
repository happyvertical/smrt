/**
 * Shared state accessors for the SMRT ObjectRegistry.
 *
 * All registry sub-modules share state via globalThis to ensure
 * cross-module consistency in monorepo environments.
 *
 * Extracted from registry.ts as part of issue #1006.
 * @see https://github.com/happyvertical/smrt/issues/1006
 * @see https://github.com/happyvertical/smrt/issues/543
 */

import { createLogger } from '@happyvertical/logger';
import type { SmrtCollection } from '../collection';
import {
  getSmrtModuleConfig,
  type SmrtGlobalConfig,
} from '../config/global-config.js';
import { LRUCache } from '../utils/lru-cache';
import {
  isDecoratorRuntimeFramePath,
  isSmrtCoreFramePath,
} from '../utils/stack-frames';
import {
  createGenerationTrackedMap,
  isGenerationTrackedMap,
} from './generation';
import type { RegisteredClass, SmrtObjectConstructor } from './types';

// Re-export the globalThis augmentation so it's visible everywhere
declare global {
  // eslint-disable-next-line no-var
  var __smrtRegistryClasses: Map<string, RegisteredClass> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryCollections: Map<string, typeof SmrtCollection> | undefined;
  // eslint-disable-next-line no-var
  // Heterogeneous cache: stores collections of many different item types keyed
  // by class name. `SmrtCollection` is invariant in its item type (it has
  // `create(options: SmrtCreateInput<ModelType>)`), so this cannot be narrowed
  // to `SmrtCollection<SmrtObject>` — the type argument stays `any` (read sites
  // cast back to the concrete collection type).
  var __smrtRegistryCollectionCache: // biome-ignore lint/suspicious/noExplicitAny: heterogeneous cache keyed by class name; `SmrtCollection` is invariant in `ModelType` so the type arg cannot narrow to `SmrtObject` (read sites cast back). S4 #1579.
  LRUCache<string, SmrtCollection<any>> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryDbInstanceIds: WeakMap<object, number> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryNextDbId: number | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryInheritanceChainCache:
    | LRUCache<string, string[]>
    | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryFieldDecorators:
    | Map<string, Map<string, Record<string, unknown>>>
    | undefined;
  var __smrtRegistryLegacyFieldDecorators:
    | Map<string, Map<string, Record<string, unknown>>>
    | undefined;
  // Constructor-keyed metadata is necessary for declarations which must not
  // cross package boundaries when two classes share a simple name.
  // eslint-disable-next-line no-var
  var __smrtRegistryConstructorFieldDecorators:
    | Map<Function, Map<string, Record<string, unknown>>>
    | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryConstructorTenantScopedDeclarations:
    | Map<Function, Record<string, unknown>>
    | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryMethodDecorators:
    | WeakMap<
        Function,
        Map<string, { options: Record<string, unknown>; isStatic: boolean }>
      >
    | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryStiSiblingsLoaded: Set<string> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryCollectionTableNames: Map<string, string> | undefined;
  // Release B (#1133) removed __smrtRegistryClassNameMap — case-insensitive
  // lookups now iterate the `classes` Map directly. The globalThis slot is
  // left undeclared so any leftover code that reaches for it gets a clean
  // TS error instead of silently stale data.
  // eslint-disable-next-line no-var
  var __smrtRegistrySchemasInitialized: WeakSet<object> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryConstructorIndex:
    | WeakMap<SmrtObjectConstructor, string>
    | undefined;
  // eslint-disable-next-line no-var
  var __smrtWrappedToRawConstructors: WeakMap<Function, Function> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRawToWrappedConstructors: WeakMap<Function, Function> | undefined;
  // eslint-disable-next-line no-var
  var __smrtRegistryDiscoveryAttemptCache: Map<string, boolean> | undefined;
}

/**
 * Cached verbose flag evaluated once at module load time.
 * Checks SMRT_VERBOSE=true or DEBUG containing 'smrt'.
 * Avoids repeated env var parsing on every log statement.
 * @see https://github.com/happyvertical/smrt/issues/782
 */
export const VERBOSE_ENABLED =
  globalThis.process?.env?.SMRT_VERBOSE === 'true' ||
  (globalThis.process?.env?.DEBUG?.includes('smrt') ?? false);

// verboseLog() is gated by VERBOSE_ENABLED, so the level must allow debug when
// it's set (a fixed 'info' would filter the trace out and break SMRT_VERBOSE).
const logger = createLogger({ level: VERBOSE_ENABLED ? 'debug' : 'info' });

/**
 * Log a message only when verbose mode is enabled.
 * Used throughout registry modules to reduce noise during normal operation.
 * @param args - Arguments to pass to console.log
 */
export function verboseLog(...args: unknown[]): void {
  if (VERBOSE_ENABLED) {
    const [message, ...rest] = args;
    logger.debug(
      typeof message === 'string' ? message : String(message),
      rest.length > 0 ? { args: rest } : undefined,
    );
  }
}

/**
 * Get inheritance config synchronously.
 * Uses the config package's sync accessor which returns already-loaded config.
 */
export function getInheritanceConfig() {
  const config = getSmrtModuleConfig<SmrtGlobalConfig>('smrt', {});
  return {
    cacheSize: config.inheritance?.cacheSize ?? 200,
    onMissingAncestor:
      config.inheritance?.onMissingAncestor ?? ('warn' as 'warn' | 'error'),
  };
}

/**
 * Extract the source file path from the call stack.
 *
 * Used to identify where a class was defined for collision detection.
 * This allows the same class to be re-registered when modules are re-evaluated
 * (e.g., during vitest test file collection with isolation enabled).
 *
 * Frames from decorator-lowering runtime helpers (`@oxc-project/runtime` under
 * Vite 8, `tslib`/`@swc/helpers`/`@babel/runtime` elsewhere) are skipped too, so
 * the lowered `@smrt()` application resolves to the consumer module that declares
 * the class rather than the helper frame the compiler inserted (#1785).
 *
 * @param stackOverride - Optional stack string to parse instead of a fresh
 *   `Error().stack`. Used by tests to simulate a lowered call pattern.
 * @returns The file path where the @smrt() decorator was called, or undefined
 */
export function getSourceFileFromStack(
  stackOverride?: string,
): string | undefined {
  const stack = stackOverride ?? new Error().stack ?? '';
  const stackLines = stack.split('\n');

  // Look for the first file path that's NOT from smrt-core internal files
  // Stack trace format: "    at FunctionName (file:///path/to/file.ts:line:col)"
  // or "    at file:///path/to/file.ts:line:col"
  for (const line of stackLines) {
    // Match file paths in stack trace (include all JS/TS file extensions).
    // The path excludes parentheses: a named frame's `(file:///...)` must not
    // leave its opening parenthesis on the path, or it never equals the same
    // file reported elsewhere (#3109).
    const fileMatch = line.match(
      /(?:file:\/\/)?([^()\s]+\.(?:js|ts|mjs|mts|jsx|tsx|cjs|cts))(?::\d+:\d+)?/,
    );
    if (fileMatch) {
      const rawPath = fileMatch[1];
      // Normalize the path:
      // - remove any leading file:// or file:/// prefix
      // - convert Windows backslashes to POSIX-style forward slashes
      const normalizedPath = rawPath
        .replace(/^file:\/+/, '')
        .replace(/\\/g, '/');

      // Skip smrt-core's own frames (including source-mapped installed
      // paths, #3109) and decorator-lowering runtime helpers (#1785): the
      // class is declared in neither.
      if (
        isSmrtCoreFramePath(normalizedPath) ||
        isDecoratorRuntimeFramePath(normalizedPath)
      ) {
        continue;
      }
      return normalizedPath;
    }
  }
  return undefined;
}

// ── Shared state accessor functions ──────────────────────────────────────

export function getClasses(): Map<string, RegisteredClass> {
  const current = globalThis.__smrtRegistryClasses;
  if (current && isGenerationTrackedMap(current)) {
    return current;
  }
  // Every add/remove/replace of a registration invalidates the
  // generation-keyed registry memos (#3047). A plain map left by an older
  // smrt-core copy is adopted, entries intact.
  const tracked = createGenerationTrackedMap<string, RegisteredClass>(current);
  globalThis.__smrtRegistryClasses = tracked;
  return tracked;
}

export function getCollections(): Map<string, typeof SmrtCollection> {
  if (!globalThis.__smrtRegistryCollections) {
    globalThis.__smrtRegistryCollections = new Map<
      string,
      typeof SmrtCollection
    >();
  }
  return globalThis.__smrtRegistryCollections;
}

export function getCollectionTableNames(): Map<string, string> {
  if (!globalThis.__smrtRegistryCollectionTableNames) {
    globalThis.__smrtRegistryCollectionTableNames = new Map<string, string>();
  }
  return globalThis.__smrtRegistryCollectionTableNames;
}

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous cache; `SmrtCollection` is invariant in `ModelType` so the type arg cannot narrow to `SmrtObject` (read sites cast back). S4 #1579.
export function getCollectionCache(): LRUCache<string, SmrtCollection<any>> {
  if (!globalThis.__smrtRegistryCollectionCache) {
    globalThis.__smrtRegistryCollectionCache = new LRUCache<
      string,
      // biome-ignore lint/suspicious/noExplicitAny: same heterogeneous-cache invariance as the return type above. S4 #1579.
      SmrtCollection<any>
    >(100);
  }
  return globalThis.__smrtRegistryCollectionCache;
}

export function getDbInstanceIds(): WeakMap<object, number> {
  if (!globalThis.__smrtRegistryDbInstanceIds) {
    globalThis.__smrtRegistryDbInstanceIds = new WeakMap<object, number>();
  }
  return globalThis.__smrtRegistryDbInstanceIds;
}

export function getNextDbId(): number {
  if (globalThis.__smrtRegistryNextDbId === undefined) {
    globalThis.__smrtRegistryNextDbId = 1;
  }
  return globalThis.__smrtRegistryNextDbId;
}

export function setNextDbId(value: number): void {
  globalThis.__smrtRegistryNextDbId = value;
}

export function getFieldDecorators(): Map<
  string,
  Map<string, Record<string, unknown>>
> {
  if (!globalThis.__smrtRegistryFieldDecorators) {
    globalThis.__smrtRegistryFieldDecorators = new Map<
      string,
      Map<string, Record<string, unknown>>
    >();
  }
  return globalThis.__smrtRegistryFieldDecorators;
}

function getWrappedToRawConstructors(): WeakMap<Function, Function> {
  if (!globalThis.__smrtWrappedToRawConstructors) {
    globalThis.__smrtWrappedToRawConstructors = new WeakMap();
  }
  return globalThis.__smrtWrappedToRawConstructors;
}

function getRawToWrappedConstructors(): WeakMap<Function, Function> {
  if (!globalThis.__smrtRawToWrappedConstructors) {
    globalThis.__smrtRawToWrappedConstructors = new WeakMap();
  }
  return globalThis.__smrtRawToWrappedConstructors;
}

/**
 * Record a `@smrt()` constructor wrapper pair (`rawCtor <-> wrappedCtor`) so
 * constructor-keyed registry maps resolve both identities to one canonical slot.
 */
export function registerSmrtConstructorWrapper(
  rawCtor: Function,
  wrappedCtor: Function,
): void {
  if (rawCtor === wrappedCtor) return;
  const root = unwrapSmrtConstructor(rawCtor);
  getWrappedToRawConstructors().set(wrappedCtor, root);
  getRawToWrappedConstructors().set(root, wrappedCtor);
}

/** Unwrap a `@smrt()` constructor proxy to its underlying class constructor. */
export function unwrapSmrtConstructor<T extends Function>(ctor: T): T {
  if (typeof ctor !== 'function') return ctor;
  return (getWrappedToRawConstructors().get(ctor) as T | undefined) ?? ctor;
}

/** Return the `@smrt()` constructor proxy for `ctor`, if one was registered. */
export function getWrappedSmrtConstructor<T extends Function>(
  ctor: T,
): T | undefined {
  if (typeof ctor !== 'function') return undefined;
  if (getWrappedToRawConstructors().has(ctor)) return ctor;
  return getRawToWrappedConstructors().get(ctor) as T | undefined;
}

/** True when `ctor` is a `@smrt()` constructor wrapper proxy. */
export function isWrappedSmrtConstructor(ctor: unknown): boolean {
  return typeof ctor === 'function' && getWrappedToRawConstructors().has(ctor);
}

class ConstructorAliasMap<V> extends Map<Function, V> {
  override get(key: Function): V | undefined {
    return super.get(unwrapSmrtConstructor(key));
  }
  override has(key: Function): boolean {
    return super.has(unwrapSmrtConstructor(key));
  }
  override set(key: Function, value: V): this {
    return super.set(unwrapSmrtConstructor(key), value);
  }
  override delete(key: Function): boolean {
    return super.delete(unwrapSmrtConstructor(key));
  }
}

class ConstructorAliasWeakMap<K extends Function, V> extends WeakMap<K, V> {
  override get(key: K): V | undefined {
    if (typeof key !== 'function') return undefined;
    return super.get(unwrapSmrtConstructor(key));
  }
  override has(key: K): boolean {
    if (typeof key !== 'function') return false;
    return super.has(unwrapSmrtConstructor(key));
  }
  override set(key: K, value: V): this {
    return super.set(unwrapSmrtConstructor(key), value);
  }
  override delete(key: K): boolean {
    if (typeof key !== 'function') return false;
    return super.delete(unwrapSmrtConstructor(key));
  }
}

/**
 * Field-decorator metadata keyed by the exact runtime constructor. This is
 * used for identity-sensitive declarations while the string-keyed map remains
 * the compatibility store for legacy decorator consumers.
 */
export function getConstructorFieldDecorators(): Map<
  Function,
  Map<string, Record<string, unknown>>
> {
  if (!globalThis.__smrtRegistryConstructorFieldDecorators) {
    globalThis.__smrtRegistryConstructorFieldDecorators =
      new ConstructorAliasMap();
  }
  return globalThis.__smrtRegistryConstructorFieldDecorators;
}

/** Explicit string-only registrations, excluding constructor-owned mirrors. */
export function getLegacyFieldDecorators(): Map<
  string,
  Map<string, Record<string, unknown>>
> {
  if (!globalThis.__smrtRegistryLegacyFieldDecorators) {
    globalThis.__smrtRegistryLegacyFieldDecorators = new Map();
  }
  return globalThis.__smrtRegistryLegacyFieldDecorators;
}

/**
 * Class-level tenancy declarations keyed by their exact constructor.
 *
 * Unlike method metadata, these declarations participate in the registry's
 * explicit clear and test snapshot lifecycle, so they use an iterable Map.
 */
export function getConstructorTenantScopedDeclarations(): Map<
  Function,
  Record<string, unknown>
> {
  if (!globalThis.__smrtRegistryConstructorTenantScopedDeclarations) {
    globalThis.__smrtRegistryConstructorTenantScopedDeclarations =
      new ConstructorAliasMap();
  }
  return globalThis.__smrtRegistryConstructorTenantScopedDeclarations;
}

/**
 * `@method()` decorator metadata,
 * `constructor -> methodName -> { options, isStatic }`.
 *
 * Stored on `globalThis` for the same reason as {@link getFieldDecorators}:
 * registration must survive HMR and multiple module instances. Keyed by the
 * CONSTRUCTOR rather than the class name, unlike the field store, because two
 * packages may declare the same simple name and the kernel forbids inferring
 * ownership from one; a `WeakMap` also lets a discarded class's metadata be
 * collected (#2686).
 */
export function getMethodDecorators(): WeakMap<
  Function,
  Map<string, { options: Record<string, unknown>; isStatic: boolean }>
> {
  if (!globalThis.__smrtRegistryMethodDecorators) {
    globalThis.__smrtRegistryMethodDecorators = new ConstructorAliasWeakMap<
      Function,
      Map<string, { options: Record<string, unknown>; isStatic: boolean }>
    >();
  }
  return globalThis.__smrtRegistryMethodDecorators;
}

export function getStiSiblingsLoaded(): Set<string> {
  if (!globalThis.__smrtRegistryStiSiblingsLoaded) {
    globalThis.__smrtRegistryStiSiblingsLoaded = new Set<string>();
  }
  return globalThis.__smrtRegistryStiSiblingsLoaded;
}

// getClassNameMap removed in Release B (#1133). The eagerly-maintained
// lowercase-simple-name → qualified-key[] index was replaced by on-demand
// iteration over the `classes` Map in name-resolver.ts. Any remaining
// consumer should switch to `findClassesByName`, `getCanonicalClassName`,
// or `findClass`.

export function getSchemasInitialized(): WeakSet<object> {
  if (!globalThis.__smrtRegistrySchemasInitialized) {
    globalThis.__smrtRegistrySchemasInitialized = new WeakSet<object>();
  }
  return globalThis.__smrtRegistrySchemasInitialized;
}

export function getConstructorIndex(): WeakMap<SmrtObjectConstructor, string> {
  if (!globalThis.__smrtRegistryConstructorIndex) {
    globalThis.__smrtRegistryConstructorIndex = new ConstructorAliasWeakMap<
      SmrtObjectConstructor,
      string
    >();
  }
  return globalThis.__smrtRegistryConstructorIndex;
}

/**
 * The package a library build stamped on this exact constructor (#3490).
 * Own property only: a subclass declared elsewhere inherits the static but is
 * not that package's class.
 */
export function getStampedPackageName(ctor: unknown): string | undefined {
  if (typeof ctor !== 'function') return undefined;
  if (!Object.hasOwn(ctor, '__smrtPackage__')) {
    return undefined;
  }
  const value = (ctor as { __smrtPackage__?: unknown }).__smrtPackage__;
  return typeof value === 'string' && value.startsWith('@') ? value : undefined;
}

export function getInheritanceCache(): LRUCache<string, string[]> {
  if (!globalThis.__smrtRegistryInheritanceChainCache) {
    const config = getInheritanceConfig();
    globalThis.__smrtRegistryInheritanceChainCache = new LRUCache<
      string,
      string[]
    >(config.cacheSize);
  }
  return globalThis.__smrtRegistryInheritanceChainCache;
}

export function getDiscoveryAttemptCache(): Map<string, boolean> {
  if (!globalThis.__smrtRegistryDiscoveryAttemptCache) {
    globalThis.__smrtRegistryDiscoveryAttemptCache = new Map<string, boolean>();
  }
  return globalThis.__smrtRegistryDiscoveryAttemptCache;
}
