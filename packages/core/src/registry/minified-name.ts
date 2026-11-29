/**
 * Runtime class-identity disambiguation and collision diagnostics under
 * identifier minification (#5216).
 *
 * Bundlers with identifier minification rewrite `class BillingRelationship` to
 * `class a`, causing `ctor.name` to lose the declared model name and collide
 * across unrelated classes. Whenever declared or manifest-backed identity is
 * available (`config.name`, `config._manifestKey`, single-entry `_manifest`,
 * existing constructor registration, or an unambiguous entry in the class's
 * stamped/explicit package manifest), use that identity instead of `ctor.name`.
 * When two distinct unannotated classes still collide on a mangled runtime
 * `ctor.name`, fail fast with a `ConfigurationError` naming identifier
 * minification (`keepNames` or `@smrt({ name: '...' })`).
 */

import { ConfigurationError } from '../errors.js';
import {
  getManifestCache,
  loadExternalManifestSyncWithNode,
} from '../manifest/store.js';
import type {
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types.js';
import {
  createQualifiedName,
  isQualifiedName,
  parseQualifiedName,
} from '../utils/qualified-names.js';
import {
  getClasses,
  getConstructorFieldDecorators,
  getConstructorIndex,
  getMethodDecorators,
  getStampedPackageName,
} from './shared-state.js';
import type { SmartObjectConfig, SmrtObjectConstructor } from './types.js';

/**
 * Whether `name` looks like an identifier produced by a JS minifier (`''`,
 * single-character `'a'`..`'Z'`, `'a0'`, or short lowercase/sigil tokens like
 * `'ab'`, `'c1'`, `'_a'`, `'$0'`). Real unminified SMRT classes use PascalCase
 * (`Product`, `Ad`, `Ui`, `BillingRelationship`), so 2+ char PascalCase names
 * without trailing minifier digits return `false`.
 */
export function isMinifiedRuntimeClassName(name: string): boolean {
  if (!name) return true;
  if (/^[A-Za-z_$][0-9]?$/.test(name)) return true;
  return /^[a-z_$][a-z0-9_$]{0,2}$/.test(name);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isBundlerDeconflictedOf(
  runtimeName: string,
  declaredName: string,
): boolean {
  if (!runtimeName || !declaredName || runtimeName === declaredName) {
    return false;
  }
  return new RegExp(`^${escapeRegExp(declaredName)}\\$?\\d+$`).test(
    runtimeName,
  );
}

export function minifiedClassNameCollisionError(
  name: string,
  existingKey: string,
  details?: Record<string, unknown>,
): ConfigurationError {
  return new ConfigurationError(
    `SMRT Class Name Collision on "${name}" (already registered under "${existingKey}"): ` +
      'distinct classes resolved to the same mangled runtime constructor.name due to identifier minification. ' +
      "Bundle with `keepNames: true` (for example esbuild `keepNames: true`) or declare an explicit identity via `@smrt({ name: 'YourClassName' })`.",
    'CONFIG_MINIFIED_CLASS_NAME_COLLISION',
    { className: name, existingKey, ...details },
  );
}

export interface ResolvedConstructorIdentity {
  /** Resolved simple class name for registration. */
  name: string;
  /**
   * True when `name` came from an explicit declaration, constructor index, or
   * unambiguous package-manifest entry rather than an unverified `ctor.name`.
   */
  disambiguated: boolean;
}

interface PackageCandidate {
  className: string;
  qualifiedKey: string;
  entry: SmartObjectDefinition;
}

function collectPackageManifestCandidates(
  ctor: Function,
  explicitPackageName: string,
  config: SmartObjectConfig,
  isCollection: boolean,
): {
  declaresRuntimeName: boolean;
  candidates: PackageCandidate[];
} {
  const runtimeName = ctor.name;
  const runtimeQualifiedKey = runtimeName
    ? createQualifiedName(explicitPackageName, runtimeName)
    : undefined;

  if (runtimeQualifiedKey && getClasses().has(runtimeQualifiedKey)) {
    const existing = getClasses().get(runtimeQualifiedKey);
    if (
      existing &&
      (existing.constructor === ctor ||
        (existing.constructor as { _isManifestStub?: boolean })
          ._isManifestStub === true)
    ) {
      return { declaresRuntimeName: true, candidates: [] };
    }
  }

  let manifest: SmartObjectManifest | null | undefined =
    config._manifest ?? getManifestCache().get(explicitPackageName);
  if (!manifest && isMinifiedRuntimeClassName(ctor.name)) {
    try {
      manifest = loadExternalManifestSyncWithNode(explicitPackageName, {
        warn: false,
      });
    } catch {
      manifest = null;
    }
  }

  const rawEntries = new Map<string, SmartObjectDefinition>();
  if (manifest?.objects) {
    for (const [key, def] of Object.entries(manifest.objects)) {
      if (!def) continue;
      const entryPkg =
        def.packageName ??
        (isQualifiedName(key)
          ? parseQualifiedName(key).packageName
          : undefined) ??
        manifest.packageName;
      if (entryPkg && entryPkg !== explicitPackageName) continue;
      const clsName =
        def.className ||
        (isQualifiedName(key) ? parseQualifiedName(key).className : key);
      if (!clsName) continue;
      rawEntries.set(clsName, def);
    }
  }

  // Also include pre-registered manifest stubs for this package if the raw
  // manifest object was not stored in `__smrtManifestCache`.
  for (const [key, reg] of getClasses()) {
    if (reg.packageName !== explicitPackageName) continue;
    if (rawEntries.has(reg.name)) continue;
    if (
      reg.constructor !== ctor &&
      (reg.constructor as { _isManifestStub?: boolean })._isManifestStub !==
        true
    ) {
      continue;
    }
    rawEntries.set(reg.name, {
      name: reg.name.toLowerCase(),
      className: reg.name,
      qualifiedName: reg.qualifiedName,
      packageName: reg.packageName,
      collection: reg.collection || '',
      filePath: reg.sourceFilePath || '',
      fields: Object.fromEntries(reg.fields.entries()),
      methods: Object.fromEntries(reg.methods.entries()),
      decoratorConfig: reg.config,
      extends: reg.extends,
      collectionOf: reg.collectionOf,
      schema: reg.schema
        ? {
            tableName: reg.schema.tableName,
            ddl: reg.schema.ddl || '',
            columns: reg.schema.columns,
            indexes: reg.schema.indexes,
            version: reg.schema.version || '',
          }
        : undefined,
    });
  }

  if (runtimeName && rawEntries.has(runtimeName)) {
    return { declaresRuntimeName: true, candidates: [] };
  }

  const candidates: PackageCandidate[] = [];
  for (const [className, entry] of rawEntries) {
    if (Boolean(entry.collectionOf) !== isCollection) continue;
    // Only disambiguate when runtime `ctor.name` is minified or bundler-deconflicted
    // from `className` (`Foo2`, `Foo$1`). Never remap an unrelated unminified class.
    if (
      !isMinifiedRuntimeClassName(runtimeName) &&
      !isBundlerDeconflictedOf(runtimeName, className)
    ) {
      continue;
    }
    const qualifiedKey = createQualifiedName(explicitPackageName, className);
    const existing = getClasses().get(qualifiedKey);
    if (
      existing &&
      existing.constructor !== ctor &&
      (existing.constructor as { _isManifestStub?: boolean })
        ._isManifestStub !== true
    ) {
      // Already claimed by a different live constructor.
      continue;
    }
    candidates.push({ className, qualifiedKey, entry });
  }

  return { declaresRuntimeName: false, candidates };
}

function parentMatchesCandidate(
  ctor: Function,
  entry: SmartObjectDefinition,
): boolean {
  const proto = Object.getPrototypeOf(ctor) as Function | null;
  if (!proto || proto === Function.prototype) return true;
  const parentKey = getConstructorIndex().get(proto as SmrtObjectConstructor);
  const parentReg = parentKey ? getClasses().get(parentKey) : undefined;
  const declaredExtends = entry.extendsQualified ?? entry.extends;
  if (parentReg) {
    if (
      parentReg.name === 'SmrtObject' ||
      parentReg.name === 'SmrtClass' ||
      parentReg.name === 'SmrtCollection'
    ) {
      return (
        !declaredExtends ||
        declaredExtends === 'SmrtObject' ||
        declaredExtends === 'SmrtClass' ||
        declaredExtends === 'SmrtCollection'
      );
    }
    if (!declaredExtends) return false;
    return (
      declaredExtends === parentReg.qualifiedName ||
      declaredExtends === parentReg.name ||
      (isQualifiedName(declaredExtends) &&
        parseQualifiedName(declaredExtends).className === parentReg.name)
    );
  }
  return true;
}

/**
 * Resolve the declared class name for `ctor` before falling back to `ctor.name`.
 */
export function resolveDeclaredConstructorName(
  ctor: Function,
  config: SmartObjectConfig = {},
  options?: { isCollection?: boolean },
): ResolvedConstructorIdentity {
  if (typeof config.name === 'string' && config.name.length > 0) {
    return { name: config.name, disambiguated: true };
  }

  if (
    typeof config._manifestKey === 'string' &&
    config._manifestKey.length > 0
  ) {
    const className = isQualifiedName(config._manifestKey)
      ? parseQualifiedName(config._manifestKey).className
      : config._manifestKey;
    if (className) {
      return { name: className, disambiguated: true };
    }
  }

  if (config._manifest?.objects) {
    const entries = Object.entries(config._manifest.objects);
    if (entries.length === 1) {
      const [key, def] = entries[0];
      const className =
        def?.className ||
        (isQualifiedName(key) ? parseQualifiedName(key).className : key);
      if (className) {
        return { name: className, disambiguated: true };
      }
    }
  }

  const indexedKey = getConstructorIndex().get(ctor as SmrtObjectConstructor);
  if (indexedKey) {
    const existing = getClasses().get(indexedKey);
    if (existing?.name) {
      return {
        name: existing.name,
        disambiguated:
          existing.name !== ctor.name ||
          Boolean(existing.config?.name || existing.packageName),
      };
    }
  }

  if (Object.hasOwn(ctor, '_smrtQualifiedName')) {
    const tagged = (ctor as { _smrtQualifiedName?: unknown })
      ._smrtQualifiedName;
    if (typeof tagged === 'string' && tagged.length > 0) {
      const className = isQualifiedName(tagged)
        ? parseQualifiedName(tagged).className
        : tagged;
      if (className) {
        return { name: className, disambiguated: true };
      }
    }
  }

  const rawMinified = isMinifiedRuntimeClassName(ctor.name);
  const maybeDeconflicted = !rawMinified && /(\$\d+|\d+)$/.test(ctor.name);
  const explicitPackageName = config.packageName ?? getStampedPackageName(ctor);
  if (!rawMinified && !maybeDeconflicted) {
    return { name: ctor.name, disambiguated: true };
  }
  if (explicitPackageName) {
    const isCollection = Boolean(options?.isCollection);
    const { declaresRuntimeName, candidates } =
      collectPackageManifestCandidates(
        ctor,
        explicitPackageName,
        config,
        isCollection,
      );
    if (declaresRuntimeName) {
      return { name: ctor.name, disambiguated: true };
    }

    if (candidates.length > 0) {
      // 0. Bundler deconfliction (`SharedThing2` -> `SharedThing`) is an exact stem match.
      const deconflicted = candidates.filter((c) =>
        isBundlerDeconflictedOf(ctor.name, c.className),
      );
      if (deconflicted.length === 1) {
        return { name: deconflicted[0].className, disambiguated: true };
      }

      // 1. Collection `_itemClass` binding.
      if (isCollection) {
        const itemClass = (
          ctor as unknown as { _itemClass?: SmrtObjectConstructor }
        )._itemClass;
        const itemKey = itemClass
          ? getConstructorIndex().get(itemClass)
          : undefined;
        const itemReg = itemKey ? getClasses().get(itemKey) : undefined;
        if (itemReg) {
          const byItem = candidates.filter(
            (c) =>
              c.entry.collectionOf === itemReg.qualifiedName ||
              c.entry.collectionOf === itemReg.name,
          );
          if (byItem.length === 1) {
            return { name: byItem[0].className, disambiguated: true };
          }
        }
      }

      // 2. Explicit `tableName` match within the class's own package.
      const byParent = candidates.filter((c) =>
        parentMatchesCandidate(ctor, c.entry),
      );
      const pool = byParent.length > 0 ? byParent : candidates;

      if (config.tableName) {
        const tableMatches = pool.filter(
          (c) =>
            (c.entry.schema?.tableName ??
              c.entry.decoratorConfig?.tableName) === config.tableName,
        );
        if (tableMatches.length === 1) {
          return { name: tableMatches[0].className, disambiguated: true };
        }
        if (tableMatches.length > 1) {
          const narrowed = narrowByConstructorDecorators(ctor, tableMatches);
          if (narrowed.length === 1) {
            return { name: narrowed[0].className, disambiguated: true };
          }
        }
      }

      // 3. Own `@field()` / `@method()` decorator signature or single-model package.
      const narrowed = narrowByConstructorDecorators(ctor, pool);
      if (narrowed.length === 1) {
        return { name: narrowed[0].className, disambiguated: true };
      }
      if (!config.tableName && pool.length === 1 && candidates.length === 1) {
        return { name: pool[0].className, disambiguated: true };
      }
    }
  }

  return { name: ctor.name, disambiguated: false };
}

function narrowByConstructorDecorators(
  ctor: Function,
  candidates: PackageCandidate[],
): PackageCandidate[] {
  const fieldNames = [
    ...(getConstructorFieldDecorators().get(ctor)?.keys() ?? []),
  ];
  const methodNames = [...(getMethodDecorators().get(ctor)?.keys() ?? [])];
  if (fieldNames.length === 0 && methodNames.length === 0) {
    return [];
  }
  return candidates.filter((candidate) => {
    const manifestFields = candidate.entry.fields ?? {};
    const manifestMethods = candidate.entry.methods ?? {};
    return (
      fieldNames.every((field) => Object.hasOwn(manifestFields, field)) &&
      methodNames.every((method) => Object.hasOwn(manifestMethods, method))
    );
  });
}
