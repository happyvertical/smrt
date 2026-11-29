/**
 * Runtime class-identity disambiguation and collision diagnostics under
 * identifier minification (#5216).
 *
 * Bundlers with identifier minification rewrite `class BillingRelationship` to
 * `class a` or `class aB`, causing `ctor.name` to lose the declared model name
 * and collide across unrelated classes. Whenever declared or manifest-backed
 * identity is available (`config.name`, `config._manifestKey`, single-entry
 * `_manifest`, existing constructor registration, or an unambiguous entry in
 * the class's stamped/explicit package manifest), use that identity instead of
 * `ctor.name`. When two distinct unannotated classes still collide on a mangled
 * runtime `ctor.name`, fail fast with a `ConfigurationError` naming identifier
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
import { getReplacementClassByConstructor } from './name-resolver.js';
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
 * 1-2 character tokens like `'a'`..`'Z'`, `'a0'`, `'aB'`, `'Ab'`, `'AB'`, or
 * 1-3 character lowercase/sigil-leading tokens like `'abc'`, `'aBc'`, `'_a'`,
 * `'$0'`). Unminified SMRT classes use 3+ char PascalCase (`Product`,
 * `BillingRelationship`); any genuine 2-char PascalCase class in a manifest is
 * preserved first via `declaresRuntimeName`.
 */
export function isMinifiedRuntimeClassName(name: string): boolean {
  if (!name) return true;
  if (/^[A-Za-z_$][A-Za-z0-9_$]?$/.test(name)) return true;
  return /^[a-z_$][A-Za-z0-9_$]{0,2}$/.test(name);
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
  claimed: boolean;
}

function collectPackageManifestCandidates(
  ctor: Function,
  explicitPackageName: string,
  config: SmartObjectConfig,
  isCollection: boolean,
  allowExternalLoad: boolean,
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
      const existingTable =
        existing.schema?.tableName ?? existing.config?.tableName;
      const contradictsExplicitTable =
        Boolean(config.tableName) &&
        Boolean(existingTable) &&
        existingTable !== config.tableName;
      if (!contradictsExplicitTable) {
        return { declaresRuntimeName: true, candidates: [] };
      }
    }
  }

  let manifest: SmartObjectManifest | null | undefined =
    config._manifest ?? getManifestCache().get(explicitPackageName);
  if (!manifest && allowExternalLoad) {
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
  // manifest object was not stored in `__smrtManifestCache`. Never treat
  // ad-hoc live runtime registrations (when no manifest is loaded) as a
  // complete package manifest, or an unminified runtime subclass would see
  // only its already-registered base class.
  for (const [, reg] of getClasses()) {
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
    const runtimeEntry = rawEntries.get(runtimeName);
    const runtimeTable =
      runtimeEntry?.schema?.tableName ??
      runtimeEntry?.decoratorConfig?.tableName;
    const contradictsExplicitTable =
      Boolean(config.tableName) &&
      Boolean(runtimeTable) &&
      runtimeTable !== config.tableName;
    if (!contradictsExplicitTable) {
      return { declaresRuntimeName: true, candidates: [] };
    }
  }

  const candidates: PackageCandidate[] = [];
  for (const [className, entry] of rawEntries) {
    if (Boolean(entry.collectionOf) !== isCollection) continue;
    const qualifiedKey = createQualifiedName(explicitPackageName, className);
    const existing = getClasses().get(qualifiedKey);
    const claimed = Boolean(
      existing &&
        existing.constructor !== ctor &&
        (existing.constructor as { _isManifestStub?: boolean })
          ._isManifestStub !== true,
    );
    candidates.push({ className, qualifiedKey, entry, claimed });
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
  const parentReg =
    (parentKey ? getClasses().get(parentKey) : undefined) ??
    getReplacementClassByConstructor(proto as SmrtObjectConstructor);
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
    const existing =
      getClasses().get(indexedKey) ??
      getReplacementClassByConstructor(ctor as SmrtObjectConstructor);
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
  const stampedPackageName = getStampedPackageName(ctor);
  const explicitPackageName = config.packageName ?? stampedPackageName;
  const isCollection = Boolean(options?.isCollection);
  const hasStampedAuthoritativeAnchor =
    stampedPackageName !== undefined &&
    (isCollection || Boolean(config.tableName)) &&
    Boolean(config._manifest ?? getManifestCache().get(stampedPackageName));

  if (!rawMinified && !maybeDeconflicted && !hasStampedAuthoritativeAnchor) {
    return { name: ctor.name, disambiguated: true };
  }

  if (explicitPackageName) {
    const { declaresRuntimeName, candidates } =
      collectPackageManifestCandidates(
        ctor,
        explicitPackageName,
        config,
        isCollection,
        rawMinified,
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
      if (!rawMinified && !hasStampedAuthoritativeAnchor) {
        return { name: ctor.name, disambiguated: true };
      }

      // 1. Authoritative collection `_itemClass` binding (independent of spelling heuristic).
      if (isCollection) {
        const itemClass = (
          ctor as unknown as { _itemClass?: SmrtObjectConstructor }
        )._itemClass;
        const itemKey = itemClass
          ? getConstructorIndex().get(itemClass)
          : undefined;
        const itemReg =
          (itemKey ? getClasses().get(itemKey) : undefined) ??
          (itemClass ? getReplacementClassByConstructor(itemClass) : undefined);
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

      // Never fall back to `candidates` when `byParent` is empty: a subclass
      // extending a registered base class can never be that base class itself.
      const pool = candidates.filter((c) =>
        parentMatchesCandidate(ctor, c.entry),
      );

      // 2. Authoritative explicit `tableName` match within the class's own package
      // (never falls through to field-signature matching that would contradict
      // `config.tableName`). When `!rawMinified`, require an explicit
      // `decoratorConfig.tableName` match rather than an inherited STI table.
      if (config.tableName) {
        const tableMatches = pool.filter((c) =>
          rawMinified
            ? (c.entry.schema?.tableName ??
                c.entry.decoratorConfig?.tableName) === config.tableName
            : c.entry.decoratorConfig?.tableName === config.tableName,
        );
        if (tableMatches.length === 1) {
          return { name: tableMatches[0].className, disambiguated: true };
        }
        if (tableMatches.length > 1) {
          const narrowedTable = narrowByConstructorDecorators(
            ctor,
            tableMatches,
          );
          if (narrowedTable.length === 1) {
            return { name: narrowedTable[0].className, disambiguated: true };
          }
          const unclaimedTable = (
            narrowedTable.length > 0 ? narrowedTable : tableMatches
          ).filter((c) => !c.claimed);
          if (unclaimedTable.length === 1) {
            return { name: unclaimedTable[0].className, disambiguated: true };
          }
        }
        return { name: ctor.name, disambiguated: !rawMinified };
      }

      // 3. Heuristic-only `@field()` / `@method()` signature or single-model fallback
      // (restricted to minified runtime identifiers; checks ambiguity across ALL
      // candidates including live-claimed entries so HMR reloads never misbind to
      // an unclaimed sibling).
      if (rawMinified) {
        const compatiblePool = pool.filter(
          (c) => !c.entry.decoratorConfig?.tableName,
        );
        const candidatePool = compatiblePool.length > 0 ? compatiblePool : pool;
        const narrowed = narrowByConstructorDecorators(ctor, candidatePool);
        if (narrowed.length === 1) {
          return { name: narrowed[0].className, disambiguated: true };
        }
        if (
          narrowed.length === 0 &&
          candidatePool.length === 1 &&
          candidates.length === 1
        ) {
          return { name: candidatePool[0].className, disambiguated: true };
        }
      }
    }
  }

  return { name: ctor.name, disambiguated: !rawMinified };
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
