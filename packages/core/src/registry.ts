import {
  GeneratedFieldError,
  generatedExpression,
  rejectGeneratedInput,
  validateGeneratedFields,
} from './generated-fields.js';
import {
  clearGeneratedClassState,
  forgetGeneratedClass,
  GeneratedFieldMap,
  generatedClasses,
  recordGeneratedClass,
  refreshGeneratedChildren,
} from './registry/generated-state.js';
import { writeThroughFields } from './write-through.js';
/**
 * Global object registry for SMRT classes
 *
 * Maintains a central registry of all @smrt decorated classes, enabling
 * module awareness, automatic API generation, and runtime introspection.
 * The registry tracks class definitions, field metadata, and configuration
 * options for code generation and runtime operations.
 *
 * @example Registering a class manually
 * ```typescript
 * import { ObjectRegistry } from '@happyvertical/smrt-core';
 *
 * ObjectRegistry.register(MyClass, {
 *   api: { exclude: ['delete'] },
 *   cli: true
 * });
 * ```
 *
 * @example Using the decorator (recommended)
 * ```typescript
 * import { smrt, field } from '@happyvertical/smrt-core';
 *
 * @smrt({ api: { exclude: ['delete'] } })
 * class Product extends SmrtObject {
 *   @field({ required: true })
 *   name: string = '';
 * }
 * ```
 */

import { createLogger } from '@happyvertical/logger';
import { buildCascadePlan } from './cascade.js';
import { applyOneToManyChildAccessors } from './child-accessors';
import {
  SmrtCollection,
  type SmrtCollectionItemClass,
  type SmrtCollectionOptions,
} from './collection';
import type { CollectionCacheConfig } from './collection-cache';
import { applyPendingDecoratorRegistrations } from './decorators/compatibility.js';
import type {
  FieldOptions,
  MethodOptions,
  RelationshipFieldOptions,
} from './decorators/index.js';
import type {
  ClassEmbeddingConfig,
  ProjectEmbeddingConfig,
  ResolvedEmbeddingConfig,
} from './embeddings/types';
import type { ValidationError } from './errors';
import { ConfigurationError } from './errors';
import { discoverInstalledSmrtPackages } from './host.js';
import { getPackageName } from './manifest/manifest-loader.js';
import { sameNameCoexistenceUnsupported } from './manifest/model-replacements.js';
import { getDefaultCompositeSource } from './manifest/sources/composite.js';
import { ExplicitPathsManifestSource } from './manifest/sources/explicit-paths.js';
import {
  cloneManifestSchemaColumns,
  discoverCachedManifestSync,
  getLocalTestManifestCache,
  getManifestCache,
  getNodeBuiltins,
  getStaticManifestCache,
  getTestManifestCache,
  loadExternalManifestSyncWithNode,
} from './manifest/store.js';
import {
  addCarriedRetiredTables,
  clearRegisteredRetiredTables,
  getRegisteredRetiredTables,
  type RetiredTable,
  readManifestRetiredTables,
  registerRetiredTables,
} from './migrations/retired-tables.js';
import type { SmrtObject } from './object';
// ── Extracted modules (Issue #1006) ──────────────────────────────────────
import { resolveCollectionCacheConfig as _resolveCollectionCacheConfig } from './registry/cache-config';
import {
  invalidateInheritanceEntries as _invalidateInheritanceEntries,
  register as _register,
  registerCollection as _registerCollection,
  registerFromManifest as _registerFromManifest,
  ensureTenantScopedField,
  isBundledOutputPath,
  isSameSourcePath,
  validateManifestEntry,
} from './registry/class-registration';
import {
  isInvokedThroughClassDecorator,
  wrapSmrtObjectConstructor,
} from './registry/constructor-hydration';

export { unwrapSmrtConstructor } from './registry/shared-state';

import {
  applyRuntimeOverrides,
  checkpointRuntimeOverrides,
  clearRuntimeOverrides,
  getRuntimeOverride,
  type RuntimeRegistrationOverride,
  registerRuntimeOverride,
} from './registry/runtime-overrides';
import {
  checkpointSubtypeLineage,
  clearSubtypeLineage,
  findReplacement,
  replacedDeclarations,
} from './registry/subtype-lineage';
import {
  isRuntimeModelEnabled,
  type RuntimeExposureContext,
} from './runtime-exposure.js';

export type { RuntimeRegistrationOverride } from './registry/runtime-overrides';

import {
  COLLECTION_CRUD_SURFACES,
  capCollectionCrudToModel,
  closeWildcardExclusions,
  inheritCollectionExposure,
  inheritedCollectionSurface,
  narrowInheritedCollectionSurface,
} from './registry/collection-exposure';
import {
  isCollectionRegistration,
  resolveCollectionItemClassName,
  resolveRelatedRegistration,
} from './registry/collection-resolution';
import { resolveCollectionDbCacheKey } from './registry/db-cache-key';
import {
  clearRegistryDiagnostics,
  flushRegistryDiagnostics,
  getRegistryDiagnostics,
  type RegistryDiagnostic,
  recordRegistryDiagnostic,
} from './registry/diagnostics';
import {
  getEmbeddingClasses as _getEmbeddingClasses,
  getEmbeddingConfig as _getEmbeddingConfig,
  getProjectEmbeddingConfig as _getProjectEmbeddingConfig,
  hasEmbeddings as _hasEmbeddings,
  resolveEmbeddingConfig as _resolveEmbeddingConfig,
} from './registry/embedding-manager';
import { isFrameworkBaseClass } from './registry/framework-base-classes';
import {
  bumpRegistryGeneration,
  getRegistryGeneration,
} from './registry/generation';
import {
  closeInheritanceOnlySurfaces,
  isInheritanceOnlyRegistration,
} from './registry/inheritance-only-model.js';
import {
  getAllFields as _getAllFields,
  getAllMethods as _getAllMethods,
  getInheritanceChain as _getInheritanceChain,
  mergeFieldConfigs as _mergeFieldConfigs,
  getEffectiveFieldsSync,
} from './registry/inheritance-resolver';
import {
  createFieldFromManifest,
  manifestFieldDiffers,
  mergeManifestField,
} from './registry/manifest-field-merge.js';
import { resolveDeclaredConstructorName } from './registry/minified-name';
import {
  findClass as _findClass,
  findClassesByName as _findClassesByName,
  getAllClasses as _getAllClasses,
  getCanonicalClassName as _getCanonicalClassName,
  getClass as _getClass,
  getClassByConstructor as _getClassByConstructor,
  getClassByQualifiedName as _getClassByQualifiedName,
  getClassesByPackage as _getClassesByPackage,
  getClassesByVisibility as _getClassesByVisibility,
  getClassInPackage as _getClassInPackage,
  getClassNames as _getClassNames,
  getPublicClasses as _getPublicClasses,
  getQualifiedClassNames as _getQualifiedClassNames,
  getReplacementClassByConstructor as _getReplacementClassByConstructor,
  hasClass as _hasClass,
  hasClassCaseInsensitive as _hasClassCaseInsensitive,
  hasClassForPackage as _hasClassForPackage,
  resolveType as _resolveType,
  findClassStrict,
} from './registry/name-resolver';
import {
  collectManifestAliasInventory,
  getQualifiedNameAliasMap,
  lookupQualifiedNameAlias,
  type ManifestAliasInventory,
  readPreviousQualifiedNames,
  resetQualifiedNameAliasWarnings,
  resolveManifestQualifiedNameAlias,
  warnDeprecatedQualifiedName,
} from './registry/qualified-name-aliases';
import {
  getDependencyGraph as _getDependencyGraph,
  getRelationshipMap as _getRelationshipMap,
  resolveRelationshipTarget as _resolveRelationshipTarget,
} from './registry/relationship-graph';
import {
  getAllSchemas as _getAllSchemas,
  getAllSchemasAsDefinitions as _getAllSchemasAsDefinitions,
  getSchema as _getSchema,
  getSchemaDDL as _getSchemaDDL,
  getTableName as _getTableName,
} from './registry/schema-builder';
import {
  getClasses,
  getCollectionCache,
  getCollections,
  getCollectionTableNames,
  getConstructorFieldDecorators,
  getConstructorIndex,
  getConstructorTenantScopedDeclarations,
  getDbInstanceIds,
  getDiscoveryAttemptCache,
  getFieldDecorators,
  getInheritanceCache,
  getLegacyFieldDecorators,
  getMethodDecorators,
  getNextDbId,
  getSourceFileFromStack,
  getStiSiblingsLoaded,
  setNextDbId,
  verboseLog,
} from './registry/shared-state';
import { inheritSubclassExposure } from './registry/subclass-exposure';
import type {
  RegisteredClass,
  RegisteredField,
  RelationshipMetadata,
  SmartObjectConfig,
  SmrtObjectConstructor,
  ValidatorFunction,
} from './registry/types';
import { compileValidators as _compileValidators } from './registry/validator';
import type {
  MethodDefinition,
  QualifiedClassName,
  SmartObjectDefinition,
  SmartObjectManifest,
  SmrtVisibility,
  ValidationRule,
} from './scanner/types.js';
import {
  defaultConflictColumns,
  resolveOwnershipTenantColumn,
  resolveTenantColumn,
} from './schema/conflict-target.js';
import type { DatabaseEngine } from './schema/ddl/types.js';
import type { ColumnDefinition, SchemaDefinition } from './schema/types.js';
import { isServiceOptionInput } from './service-options';
import { classnameToTablename, toSnakeCase } from './utils';
import { LRUCache } from './utils/lru-cache';
import {
  createQualifiedName,
  isQualifiedName,
  parseQualifiedName,
} from './utils/qualified-names.js';

const logger = createLogger({ level: 'info' });

// Re-export the canonical collection-base detector so downstream tooling
// (e.g. @happyvertical/smrt-vitest's manifest-based test-db builder) can share
// the single source of truth instead of maintaining a drift-prone copy. The
// junction-collection schema-drop bug (#1342) half-survived precisely because
// a second copy of this detector existed; exporting it publicly kills that
// drift class. See `./registry/collection-resolution.ts`.
export {
  isSmrtCollectionExtendsName,
  SMRT_COLLECTION_BASE_NAMES,
} from './registry/collection-resolution';
// Re-export the single shared framework-base-class identity check (#2642)
// so consumers outside this package (e.g. `@happyvertical/smrt-cli`'s live
// local `smrt` binary generator) can share it instead of hardcoding their
// own copy. See `./registry/framework-base-classes.ts`. Only the predicate
// is public — the backing map stays module-private so an external caller
// cannot mutate what the framework considers a base class at runtime.
export { isFrameworkBaseClass } from './registry/framework-base-classes';
// Re-export types for backward compatibility
export type {
  RelationshipMetadata,
  RelationshipType,
  SmartObjectConfig,
} from './registry/types';

// Types, utility functions, and globalThis declarations have been extracted
// to registry/types.ts and registry/shared-state.ts (Issue #1006).
// The SmartObjectConfig, RelationshipType, and RelationshipMetadata types
// are re-exported above for backward compatibility.

type ManifestLoaderModule = typeof import('./manifest/manifest-loader.js');

function getManifestLoaderSpecifier(): string {
  return import.meta.url.endsWith('.ts')
    ? './manifest/manifest-loader.ts'
    : './manifest/manifest-loader.js';
}

let manifestLoaderModule: Promise<ManifestLoaderModule> | undefined;

/**
 * The manifest loader, imported once per module instance (#3047).
 *
 * The import is dynamic to keep the loader out of the registry's static
 * graph, but it sits on every hydration path; under a Vite module runner an
 * uncached `import()` is a synchronous resolve per call. A rejected import is
 * not cached, so a transient failure is retried on the next call.
 */
function importManifestLoader(): Promise<ManifestLoaderModule> {
  if (!manifestLoaderModule) {
    // Downstream bundlers must be able to rewrite the emitted JS import.
    manifestLoaderModule = (
      import.meta.url.endsWith('.ts')
        ? (import(
            getManifestLoaderSpecifier()
          ) as Promise<ManifestLoaderModule>)
        : import('./manifest/manifest-loader.js')
    ).catch((error: unknown) => {
      manifestLoaderModule = undefined;
      throw error;
    });
  }
  return manifestLoaderModule;
}

/**
 * Lazy alias claim inventory (#3338), keyed to the registry generation it
 * was built at. See `ObjectRegistry.loadManifestAliasInventory()`.
 */
let manifestAliasInventory:
  | { generation: number; inventory: ManifestAliasInventory }
  | undefined;

/**
 * Registered classes whose manifest has been reconciled, keyed to the registry
 * generation it was reconciled at (#3047). `ensureManifestLoaded()` sits on
 * every hydration path; once a class agrees with its manifest there is nothing
 * to redo until the registry or manifest state changes, which bumps the
 * generation (see `registry/generation.ts`).
 */
const manifestEnsuredAtGeneration = new WeakMap<RegisteredClass, number>();

/**
 * The parent a manifest entry would set on `registered`, or `undefined` when
 * the registration already records it (#4176). The import-qualified
 * `extendsQualified` (#4145) wins over the bare `extends`. A bare name never
 * replaces a registered qualified parent of the same class name: once two
 * packages export that name the bare form is ambiguous, and the qualified one
 * is the parent the class was registered against (from its constructor or its
 * manifest). A qualified parent that names no registered class — a guess made
 * before the class's package identity was known — still yields to the bare
 * name, which resolves by simple name.
 */
function manifestParentUpdate(
  registered: RegisteredClass,
  manifestEntry: { extends?: string; extendsQualified?: string },
): string | undefined {
  const parent = manifestEntry.extendsQualified ?? manifestEntry.extends;
  if (!parent || registered.extends === parent) {
    return undefined;
  }
  if (
    !isQualifiedName(parent) &&
    registered.extends &&
    isQualifiedName(registered.extends) &&
    parseQualifiedName(registered.extends).className === parent &&
    (getClasses().has(registered.extends) ||
      replacedDeclarations().has(registered.extends))
  ) {
    return undefined;
  }
  return parent;
}

/**
 * Loose view of a stored field's option bag. Field entries are heterogeneous
 * (decorator options, manifest-derived shapes, tenancy markers), so the
 * accessed members are narrowed individually rather than asserting a single
 * concrete type.
 */
interface FieldOptionsView {
  type?: string;
  sqlType?: unknown;
  __tenancy?: { isTenantIdField?: boolean };
  _meta?: {
    sqlType?: unknown;
    __tenancy?: { isTenantIdField?: boolean };
  };
}

/**
 * Decorator-supplied field metadata bag (from `@field()`, `@foreignKey()`,
 * `@oneToMany()`, `@manyToMany()`, etc.). All concrete decorator option
 * interfaces extend `FieldOptions`; this adds the relationship/junction members
 * that the relationship and cross-package decorators store and that downstream
 * consumers (`SmrtObject` relationship resolution, schema builder) read back.
 */
interface FieldDecoratorOptions extends FieldOptions {
  onDelete?: RelationshipFieldOptions['onDelete'];
  onUpdate?: RelationshipFieldOptions['onUpdate'];
  /** Exact runtime target, retained until the target registers. */
  relatedConstructor?: Function;
  /** Related class name (foreignKey / crossPackageRef / oneToMany / manyToMany). */
  related?: string;
  /** Inverse foreign-key field name for relationship resolution. */
  foreignKey?: string;
  /** Join table name for many-to-many relationships. */
  through?: string;
  /** Source-side join column override for many-to-many relationships. */
  sourceKey?: string;
  /** Target-side join column override for many-to-many relationships. */
  targetKey?: string;
  // Opaque framework marker bags set by cross-package decorators
  // (`@TenantScoped` → __tenancy, `@report` → __report). Their concrete
  // shapes live in the downstream packages (e.g. reports' ReportFieldMetadata),
  // so the registry-input type stays `unknown` — core never reads these off the
  // decorator-options bag, it only stores/forwards them.
  __tenancy?: unknown;
  __report?: unknown;
}

/**
 * Decorator-supplied method metadata bag, from `@method()` (#2686).
 *
 * `MethodOptions` is the authoring type; this is the registry-input alias, kept
 * separate for the same reason {@link FieldDecoratorOptions} is: the registry
 * stores and forwards the bag without interpreting it, and a future method
 * decorator can add members here without widening the public authoring type.
 */
type MethodDecoratorOptions = MethodOptions;

/**
 * One stored `@method()` declaration: its options plus the receiver the
 * decorator observed. See {@link ObjectRegistry.registerMethodDecorator}.
 */
interface MethodDecoratorRecord {
  options: MethodDecoratorOptions;
  isStatic: boolean;
}

/**
 * Constructor shape for a registered collection class.
 *
 * The `SmrtCollection<any>` type argument is an intentional heterogeneous-
 * storage leave: the registry maps many different item types onto a single
 * constructor-map shape and invokes invariant methods (`create()`), so it
 * cannot be narrowed to `SmrtCollection<SmrtObject>`. The `options` param is
 * `any` (not `unknown`): consumers register CONCRETE collection constructors
 * (`new (options: ChatRoomCollectionOptions) => …`), and constructor params are
 * contravariant — `unknown` would reject those, `any` (like `SmrtObjectConstructor`)
 * stays assignable from any concrete options shape.
 */
// biome-ignore lint/suspicious/noExplicitAny: registers CONCRETE collection constructors whose contravariant `options` reject `unknown`, and `SmrtCollection` is invariant in `ModelType` so the type arg cannot narrow to `SmrtObject`. Mirrors `SmrtObjectConstructor`. S4 #1579.
type CollectionConstructor = new (options: any) => SmrtCollection<any>;

/**
 * AI-callable tool descriptor surfaced alongside class metadata. Mirrors the
 * `tools` shape on {@link RegisteredClass}.
 */
interface ObjectMetadataTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

/**
 * Aggregated, read-only metadata snapshot for a single registered class.
 * Returned by `getObjectMetadata` / `getAllObjectMetadata`.
 */
interface ObjectMetadata {
  name: string;
  constructor: typeof SmrtObject;
  collectionConstructor?: CollectionConstructor;
  config: SmartObjectConfig;
  fields: Map<string, RegisteredField>;
  methods: Map<string, MethodDefinition>;
  schema: SchemaDefinition | undefined;
  validators: ValidatorFunction[];
  relationships: RelationshipMetadata[];
  inverseRelationships: RelationshipMetadata[];
  tools?: ObjectMetadataTool[];
}

function getReferenceKindFromFieldOptions(
  fieldOptions: FieldOptionsView | undefined,
): ColumnDefinition['referenceKind'] | undefined {
  if (
    fieldOptions?.__tenancy?.isTenantIdField ||
    fieldOptions?._meta?.__tenancy?.isTenantIdField
  ) {
    return 'tenantId';
  }

  if (fieldOptions?.type === 'foreignKey') {
    return 'foreignKey';
  }

  if (fieldOptions?.type === 'crossPackageRef') {
    return 'crossPackageRef';
  }

  return undefined;
}

function applyManifestFieldColumnMetadata(
  columns: Record<string, ColumnDefinition>,
  fieldEntries: Iterable<[string, FieldOptionsView]> | undefined,
): void {
  if (!fieldEntries) {
    return;
  }

  for (const [fieldName, fieldOptions] of fieldEntries) {
    const sqlType = fieldOptions?.sqlType ?? fieldOptions?._meta?.sqlType;
    const referenceKind = getReferenceKindFromFieldOptions(fieldOptions);
    if (!sqlType && !referenceKind) {
      continue;
    }

    const columnName = toSnakeCase(fieldName);
    const existingColumn = columns[columnName];
    if (!existingColumn) {
      continue;
    }

    const column: ColumnDefinition = {
      ...existingColumn,
      ...(sqlType
        ? { type: String(sqlType).toUpperCase() as ColumnDefinition['type'] }
        : {}),
      ...(referenceKind ? { referenceKind } : {}),
    };
    // Same rule as the manifest generator: a uuid column never defaults to ''.
    // Manifest JSON carries `default`; runtime definitions carry `defaultValue`.
    if (String(column.type).toUpperCase() === 'UUID') {
      const loose = column as ColumnDefinition & { default?: unknown };
      if (loose.default === '') delete loose.default;
      if (loose.defaultValue === '') delete loose.defaultValue;
    }
    columns[columnName] = column;
  }
}

/**
 * Recover a package's `manifest.json` when the path derived from the
 * `__smrt-register__` shim's `import.meta.url` does not exist.
 *
 * The shim resolves the manifest with `new URL('./manifest.json',
 * import.meta.url)`, which assumes the compiled side-effect sits directly
 * next to `dist/manifest.json`. Vite chunk-splitting is non-deterministic and
 * occasionally hoists that side-effect into a `dist/chunks/<hash>.js` chunk,
 * so the URL resolves to a non-existent `dist/chunks/manifest.json`. This
 * walks up a bounded number of parent directories looking for a sibling
 * `manifest.json`, keeping self-registration working regardless of where the
 * bundler placed the shim (#1331).
 *
 * @param builtins - Node fs/path/url modules from `getNodeBuiltins()`.
 * @param missingPath - The non-existent manifest path the shim derived.
 * @returns The recovered manifest path, or `null` if none was found.
 */
function resolveManifestByUpwardSearch(
  builtins: NonNullable<ReturnType<typeof getNodeBuiltins>>,
  missingPath: string,
): string | null {
  const { fs, path } = builtins;
  const fileName = path.basename(missingPath);
  // Bound the walk so a stray, deeply-nested path can never trigger a slow or
  // unbounded filesystem crawl. Chunks are normally one directory deep
  // (`dist/chunks/`), so a handful of levels is comfortably sufficient. The
  // package-root stop below is the authoritative guard; this is just a backstop.
  const MAX_LEVELS = 4;
  let dir = path.dirname(missingPath);
  for (let level = 0; level < MAX_LEVELS; level++) {
    const parent = path.dirname(dir);
    // Reached the filesystem root — `dirname` is now idempotent.
    if (parent === dir) {
      break;
    }
    const candidate = path.join(parent, fileName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    // Never search above the package root. The real manifest is always at
    // `<pkg>/dist/manifest.json`; once we have checked the directory that holds
    // `package.json` (the package root), stop. Otherwise a chunk whose
    // `dist/manifest.json` is genuinely absent could match an unrelated
    // `manifest.json` from a parent package, the monorepo root, or a
    // `node_modules` ancestor — registering the WRONG package's schema, which
    // is worse than a clean no-op.
    if (fs.existsSync(path.join(parent, 'package.json'))) {
      break;
    }
    dir = parent;
  }
  return null;
}

/**
 * The absolute filesystem path behind a Vite dev-server URL
 * (`http(s)://host/@fs/<absolute path>`), or `null` for any other string.
 */
function viteFsUrlToPath(urlString: string): string | null {
  if (!/^https?:\/\//i.test(urlString)) return null;
  let pathname: string;
  try {
    pathname = new URL(urlString).pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith('/@fs/')) return null;
  const decoded = decodeURIComponent(pathname.slice('/@fs'.length));
  // Windows: `/C:/dir/file` -> `C:/dir/file`.
  return /^\/[A-Za-z]:\//.test(decoded) ? decoded.slice(1) : decoded;
}

/**
 * A class's config with the generated-surface exposure it inherits: a
 * collection's from its model (`registry/collection-exposure.ts`), a model
 * subclass's from its parent model (`registry/subclass-exposure.ts`). Applied
 * here as well as in the manifest generator, so a class registered from a
 * manifest built before those rules, or by any other runtime path, still never
 * publishes more than its source. Returns the registered config object itself
 * when nothing is inherited.
 */
const effectiveConfigCache = new WeakMap<
  RegisteredClass,
  { generation: number; source: SmartObjectConfig; config: SmartObjectConfig }
>();

const collectionExposureLookup = {
  findClass: (className: string) => ObjectRegistry.getClass(className),
  findClassInPackage: (packageName: string, className: string) =>
    ObjectRegistry.getClassInPackage(packageName, className),
  // Walk `extends` directly: `getInheritanceChain()` memoizes, and this
  // lookup runs from `getConfig()` while classes are still registering, so a
  // chain cached here would miss ancestors registered later.
  getInheritanceChain: (className: string) => {
    const chain: string[] = [];
    let current = ObjectRegistry.getClass(className);
    const seen = new Set<string>();
    while (current?.extends && !seen.has(current.extends)) {
      seen.add(current.extends);
      chain.push(current.extends);
      current = ObjectRegistry.getClass(current.extends);
    }
    return chain;
  },
};

/**
 * Method names a model declares or inherits from its registered ancestors,
 * matching the merged method set the manifest generator compares against.
 */
function chainMethodNames(registered: RegisteredClass): Set<string> {
  const names = new Set(registered.methods.keys());
  for (const ancestor of collectionExposureLookup.getInheritanceChain(
    registered.qualifiedName || registered.name,
  )) {
    for (const name of ObjectRegistry.getClass(ancestor)?.methods.keys() ??
      []) {
      names.add(name);
    }
  }
  return names;
}

/**
 * The registered model a model class directly extends, or `undefined` when
 * its parent is a framework base, a collection, or not registered. Resolved
 * package-first, the way the inheritance chain is; an ambiguous simple name
 * resolves to nothing rather than to a guess.
 */
function resolveParentModel(
  registered: RegisteredClass,
): RegisteredClass | undefined {
  const parentName = registered.extends;
  if (!parentName) return undefined;
  let parent: RegisteredClass | undefined;
  try {
    parent = findClassStrict(parentName, registered.packageName);
  } catch {
    return undefined;
  }
  if (!parent || parent === registered) return undefined;
  if (isFrameworkBaseClass(parent.name, parent.packageName)) return undefined;
  if (
    isCollectionRegistration(
      parent.qualifiedName || parent.name,
      parent,
      collectionExposureLookup,
    )
  ) {
    return undefined;
  }
  return parent;
}

/**
 * A class's effective config: its registered config plus the
 * generated-surface exposure it inherits. A collection class takes it from
 * its model (`registry/collection-exposure.ts`); a model subclass takes it
 * from its parent model (`registry/subclass-exposure.ts`). Both resolve
 * against the source's own effective config, so a collection over an STI
 * child sees the restrictions the child inherits from its base.
 */
function resolveEffectiveConfig(
  name: string,
  registered: RegisteredClass,
  visiting: Set<RegisteredClass> = new Set(),
): SmartObjectConfig {
  const generation = getRegistryGeneration();
  const cached = effectiveConfigCache.get(registered);
  if (
    cached &&
    cached.generation === generation &&
    cached.source === registered.config
  ) {
    return cached.config;
  }
  if (visiting.has(registered))
    return closeWildcardExclusions(registered.config);
  visiting.add(registered);
  // `exclude: ['*']` closes the surface (#3468).
  const ownConfig = closeWildcardExclusions(registered.config);
  let config = ownConfig;
  const key = registered.qualifiedName || registered.name || name;
  if (!isFrameworkBaseClass(registered.name, registered.packageName)) {
    if (isCollectionRegistration(key, registered, collectionExposureLookup)) {
      const itemName = resolveCollectionItemClassName(
        key,
        registered,
        collectionExposureLookup,
      );
      const item = itemName
        ? resolveRelatedRegistration(
            itemName,
            registered,
            collectionExposureLookup,
          )
        : undefined;
      if (item && item !== registered) {
        const itemConfig = resolveEffectiveConfig(
          itemName as string,
          item,
          visiting,
        );
        const methods = {
          collection: new Set(registered.methods.keys()),
          item: chainMethodNames(item),
        };
        const inherited: SmartObjectConfig = inheritCollectionExposure(
          ownConfig,
          itemConfig,
          methods,
        );
        // Surfaces the scanner copied from the model follow the model's
        // effective config now (a consumer subclass or registerOverride may
        // have closed it), never opening more than the build did (#3468).
        for (const surface of registered.inheritedExposure ?? []) {
          const narrowed = narrowInheritedCollectionSurface(
            ownConfig[surface],
            inheritedCollectionSurface(surface, itemConfig, methods),
          );
          if (narrowed !== ownConfig[surface]) {
            (inherited as Record<string, unknown>)[surface] = narrowed;
          }
        }
        // A collection never publishes a generated CRUD operation its model
        // keeps closed, however its own surface reads (#3468).
        for (const surface of COLLECTION_CRUD_SURFACES) {
          const current =
            surface in inherited ? inherited[surface] : ownConfig[surface];
          const capped = capCollectionCrudToModel(surface, current, itemConfig);
          if (capped !== current) {
            (inherited as Record<string, unknown>)[surface] = capped;
          }
        }
        if (Object.keys(inherited).length > 0) {
          config = { ...ownConfig, ...inherited };
        }
      }
    } else {
      const parent = resolveParentModel(registered);
      if (parent) {
        const inherited = inheritSubclassExposure(
          ownConfig,
          resolveEffectiveConfig(
            parent.qualifiedName || parent.name,
            parent,
            visiting,
          ),
        );
        if (Object.keys(inherited).length > 0) {
          config = { ...ownConfig, ...inherited };
        }
      }
    }
  }
  visiting.delete(registered);
  if (isInheritanceOnlyRegistration(registered)) {
    config = closeInheritanceOnlySurfaces(config);
  }
  effectiveConfigCache.set(registered, {
    generation,
    source: registered.config,
    config,
  });
  return config;
}

/** A create choice uses the exact registry identity, never a simple-name lookup. */
export interface CreateTarget {
  name: string;
  label: string;
}

/** Static catalog without context; pass trusted context for a live offering. */
export interface CollectionCreateTargets {
  base: CreateTarget;
  subtypes: CreateTarget[];
  polymorphic: boolean;
}

/**
 * Central registry for all SMRT objects
 *
 * Uses globalThis for cross-module state sharing, ensuring all module instances
 * (even from different package resolution paths) share the same registry state.
 */
export class ObjectRegistry {
  /** Read stored state only. Ordinary models never enter generated validation. */
  static assertGeneratedAncestry(name: string): void {
    const error = ObjectRegistry.findClass(name)?.generatedFields?.error;
    if (error) throw error;
  }

  static recordGeneratedRegistration(
    entry: RegisteredClass,
    declaredFields?: Iterable<string>,
  ): void {
    recordGeneratedClass(entry, declaredFields);
  }

  static revalidateGeneratedDescendants(parent: RegisteredClass): void {
    refreshGeneratedChildren(parent);
  }

  static getGeneratedClasses(): ReadonlyMap<string, RegisteredClass> {
    return generatedClasses();
  }

  /**
   * Checkpoint the named runtime registrations before a transactional schema
   * edit. The caller serializes registry writers and gates these models until
   * commit/rollback; restoring never clears unrelated registrations or policy.
   */
  static checkpointRegistrations(names: Iterable<string>): () => void {
    const keys = new Set(names);
    for (const [key, entry] of ObjectRegistry.classes)
      if (entry.replacedQualifiedNames?.some((id) => keys.has(id)))
        keys.add(key);
    const copyEntry = (entry: RegisteredClass): RegisteredClass => ({
      ...entry,
      fields: new GeneratedFieldMap(entry.fields),
      methods: new Map(entry.methods),
      config: { ...entry.config },
      replacedQualifiedNames: entry.replacedQualifiedNames
        ? [...entry.replacedQualifiedNames]
        : undefined,
    });
    const saved = new Map(
      [...keys].map((key) => {
        const entry = ObjectRegistry.classes.get(key);
        return [key, entry ? copyEntry(entry) : undefined] as const;
      }),
    );
    const restoreLineage = checkpointSubtypeLineage(keys);
    const restorePolicies = checkpointRuntimeOverrides(keys);
    return () => {
      const installedCopies = new Map<string, RegisteredClass>();
      for (const [key, entry] of saved) {
        const current = ObjectRegistry.classes.get(key);
        if (current) forgetGeneratedClass(current);
        if (current && current.constructor !== entry?.constructor)
          getConstructorIndex().delete(
            current.constructor as SmrtObjectConstructor,
          );
        if (entry) {
          // A fresh copy on every restore: the registry mutates its entries
          // in place (field refresh), and the saved baseline must stay what
          // it was when checkpointed so a later restore is not contaminated.
          const installed = copyEntry(entry);
          installedCopies.set(key, installed);
          ObjectRegistry.classes.set(key, installed);
          getConstructorIndex().set(
            installed.constructor as SmrtObjectConstructor,
            key,
          );
        } else ObjectRegistry.classes.delete(key);
        // A default collection made meanwhile builds its records from the
        // class removed here: the next registration under this key needs its
        // own, or every row it reads comes back as the discarded class.
        const collection = ObjectRegistry.collections.get(key) as
          | { _itemClass?: unknown }
          | undefined;
        if (
          current &&
          current.constructor !== entry?.constructor &&
          collection?._itemClass === current.constructor
        )
          ObjectRegistry.collections.delete(key);
      }
      restoreLineage();
      restorePolicies();
      applyRuntimeOverrides();
      ObjectRegistry.collectionCache.clear();
      ObjectRegistry.invalidateAllInheritanceCaches();
      for (const entry of installedCopies.values())
        recordGeneratedClass(entry, entry.generatedFields?.declaredFields);
    };
  }
  /** Invalidation token for consumers caching generated definitions. */
  static getGeneration(): number {
    return getRegistryGeneration();
  }
  /**
   * Get the classes map from globalThis, initializing if needed
   */
  private static get classes(): Map<string, RegisteredClass> {
    return getClasses();
  }

  /**
   * Get the collections map from globalThis, initializing if needed
   */
  private static get collections(): Map<string, typeof SmrtCollection> {
    return getCollections();
  }

  /**
   * Get the collection table names map from globalThis, initializing if needed
   * Maps collection class name -> tableName for getTableName lookups
   */
  private static get collectionTableNames(): Map<string, string> {
    return getCollectionTableNames();
  }

  /**
   * Set the table name for a collection class
   * Used by @smrt() decorator to enable getTableName lookups for collections
   */
  static setCollectionTableName(
    collectionName: string,
    tableName: string,
  ): void {
    ObjectRegistry.collectionTableNames.set(collectionName, tableName);
  }

  /**
   * Get the collection cache from globalThis, initializing if needed
   */
  // biome-ignore lint/suspicious/noExplicitAny: heterogeneous cache of concrete collections; `SmrtCollection` is invariant in `ModelType`, so the type arg cannot narrow to `SmrtObject` (read sites cast back). S4 #1579.
  private static get collectionCache(): LRUCache<string, SmrtCollection<any>> {
    return getCollectionCache();
  }

  /**
   * Configure the collection cache size (for testing purposes)
   *
   * Resets the collection cache with a new maximum size.
   * Use this in tests to avoid creating many database files.
   *
   * @param maxSize - Maximum number of collections to cache (system default is 100)
   * @throws Error if maxSize is not a positive finite number
   * @example
   * ```typescript
   * // In test setup, use a small cache to test LRU eviction with fewer DBs
   * ObjectRegistry.configureCollectionCache(5);
   * ```
   */
  static configureCollectionCache(maxSize: number): void {
    if (!Number.isFinite(maxSize) || maxSize <= 0) {
      throw new Error(`maxSize must be a positive number, got: ${maxSize}`);
    }
    globalThis.__smrtRegistryCollectionCache = new LRUCache<
      string,
      // biome-ignore lint/suspicious/noExplicitAny: heterogeneous cache of concrete collections; `SmrtCollection` is invariant in `ModelType` so the type arg cannot narrow to `SmrtObject`. S4 #1579.
      SmrtCollection<any>
    >(maxSize);
  }

  /**
   * WeakMap to assign unique IDs to database instances for cache keys
   * Prevents cache key collisions when different db instances are used
   *
   * Read sites live in `registry/db-cache-key.ts` (via shared-state) since
   * #2306 moved the db-cache-key derivation out of `getCollection()`.
   */
  private static get dbInstanceIds(): WeakMap<object, number> {
    return getDbInstanceIds();
  }

  /**
   * Get/set the next database ID counter
   */
  private static get nextDbId(): number {
    return getNextDbId();
  }

  private static set nextDbId(value: number) {
    setNextDbId(value);
  }

  /**
   * Storage for field decorator metadata (decorator pattern)
   * Maps className → Map<propertyKey, FieldOptions>
   * Used by @field(), @foreignKey(), @oneToMany(), @manyToMany() decorators
   */
  private static get fieldDecorators(): Map<
    string,
    Map<string, FieldDecoratorOptions>
  > {
    // Shared state stores these as the looser `Record<string, unknown>` (it
    // can't import the registry-local `FieldDecoratorOptions`); this getter
    // exposes the precise decorator-options view. Documented narrowing cast.
    return getFieldDecorators() as Map<
      string,
      Map<string, FieldDecoratorOptions>
    >;
  }

  private static get constructorFieldDecorators(): Map<
    Function,
    Map<string, FieldDecoratorOptions>
  > {
    return getConstructorFieldDecorators() as Map<
      Function,
      Map<string, FieldDecoratorOptions>
    >;
  }

  private static get constructorTenantScopedDeclarations(): Map<
    Function,
    Record<string, unknown>
  > {
    return getConstructorTenantScopedDeclarations();
  }

  /**
   * Storage for `@method()` decorator metadata (#2686).
   * Maps className → Map<methodName, MethodOptions>.
   *
   * The manifest is the primary carrier of this metadata for BUILD-time
   * consumers (the scanner reads `@method()` into
   * `MethodDefinition.decoratorConfig`); this store serves the runtime paths
   * that have a live class but cannot reach a manifest entry for the method --
   * see `resolveRuntimeMethodDecoratorConfig` for the two such cases.
   */
  private static get methodDecorators(): WeakMap<
    Function,
    Map<string, MethodDecoratorRecord>
  > {
    // Same documented narrowing cast as `fieldDecorators` above: shared state
    // stores the looser `Record<string, unknown>`.
    return getMethodDecorators() as WeakMap<
      Function,
      Map<string, MethodDecoratorRecord>
    >;
  }

  /**
   * Track collections that have been processed for STI siblings
   * Prevents infinite recursion when loading siblings
   */
  private static get stiSiblingsLoaded(): Set<string> {
    return getStiSiblingsLoaded();
  }

  /**
   * Check if a class is already registered (case-insensitive)
   * Returns the canonical name if found, undefined otherwise.
   *
   * Release B (#1133): iteration over `classes` replaces the old eagerly-
   * maintained classNameMap index. Negligible cost at production scale and
   * removes an entire class of cache-sync bugs.
   */
  static getCanonicalClassName(name: string): string | undefined {
    return _getCanonicalClassName(name);
  }

  /**
   * Check if a class exists by name (case-insensitive)
   */
  static hasClassCaseInsensitive(name: string): boolean {
    return _hasClassCaseInsensitive(name);
  }

  /**
   * Global cache for inheritance chains (shared across all instances)
   * Maps className → full inheritance chain (base to child)
   * Performance optimization: ~100x faster than re-walking prototype chain
   * Cache size is configurable via smrt.inheritance.cacheSize (default: 200)
   */
  private static getInheritanceCache(): LRUCache<string, string[]> {
    return getInheritanceCache();
  }

  /**
   * Global cache for manifest discovery attempts (Issue #735 optimization)
   * Maps className → boolean (true = found and registered, false = not found)
   * Prevents repeated discoverManifestSync calls for the same class name
   */
  private static getDiscoveryAttemptCache(): Map<string, boolean> {
    return getDiscoveryAttemptCache();
  }

  /**
   * Register field decorator metadata
   *
   * Called by property decorators (@field, @foreignKey, etc.) to store
   * field configuration metadata. This enables the decorator pattern
   * where field metadata is attached at class definition time.
   *
   * @param className - Name of the class containing the field
   * @param propertyKey - Name of the property being decorated
   * @param options - Field options (type, constraints, etc.)
   * @param ctor - Exact declaring constructor; omit only for legacy string-only metadata
   * @example
   * ```typescript
   * // Called internally by decorators
   * ObjectRegistry.registerFieldDecorator('Product', 'name', {
   *   type: 'text',
   *   required: true
   * });
   * ```
   */
  static registerFieldDecorator(
    className: string,
    propertyKey: string,
    options: FieldDecoratorOptions,
    ctor?: Function,
  ): void {
    if (ctor) {
      ObjectRegistry.registerFieldDecoratorForConstructor(
        ctor,
        propertyKey,
        options,
      );
    } else {
      const legacy = getLegacyFieldDecorators();
      const fields = legacy.get(className) ?? new Map();
      fields.set(propertyKey, { ...fields.get(propertyKey), ...options });
      legacy.set(className, fields);
    }
    if (!ObjectRegistry.fieldDecorators.has(className)) {
      ObjectRegistry.fieldDecorators.set(className, new Map());
    }

    // Merge with existing decorator options to support multiple decorators on same field
    const classDecorators = ObjectRegistry.fieldDecorators.get(className);
    if (!classDecorators) {
      // Should not happen since we just set it above, but TypeScript doesn't know that
      return;
    }
    const existing = classDecorators.get(propertyKey);

    if (existing) {
      // Merge options, with new options taking precedence
      classDecorators.set(propertyKey, { ...existing, ...options });
    } else {
      classDecorators.set(propertyKey, options);
    }
  }

  /**
   * Register identity-sensitive field metadata for one exact constructor.
   * String-keyed metadata remains available to legacy decorators, but must not
   * be used to reconcile tenancy across package boundaries.
   */
  static registerFieldDecoratorForConstructor(
    ctor: Function,
    propertyKey: string,
    options: FieldDecoratorOptions,
  ): void {
    const decorators = ObjectRegistry.constructorFieldDecorators;
    const existing = decorators.get(ctor)?.get(propertyKey);
    const fields = decorators.get(ctor) ?? new Map();
    fields.set(propertyKey, existing ? { ...existing, ...options } : options);
    decorators.set(ctor, fields);
  }

  /**
   * Get field decorator metadata for a specific field
   *
   * @param className - Name of the class
   * @param propertyKey - Name of the property
   * @returns Field options or undefined if not decorated
   * @example
   * ```typescript
   * const options = ObjectRegistry.getFieldDecorator('Product', 'name');
   * // { type: 'text', required: true }
   * ```
   */
  static getFieldDecorator(
    className: string,
    propertyKey: string,
  ): FieldDecoratorOptions | undefined {
    return ObjectRegistry.fieldDecorators.get(className)?.get(propertyKey);
  }

  /**
   * Get all field decorator metadata for a class
   *
   * @param className - Name of the class
   * @returns Map of property names to field options
   * @example
   * ```typescript
   * const fields = ObjectRegistry.getFieldDecorators('Product');
   * // Map { 'name' => { type: 'text', required: true }, ... }
   * ```
   */
  static getFieldDecorators(
    className: string,
  ): Map<string, FieldDecoratorOptions> {
    return ObjectRegistry.fieldDecorators.get(className) || new Map();
  }

  /**
   * Register `@method()` decorator metadata, keyed by the decorated class's
   * CONSTRUCTOR.
   *
   * Constructor identity, not simple name: two packages may legitimately
   * declare a class with the same simple name (`Account` exists in both
   * `smrt-ledgers` and `smrt-messages`), and the kernel forbids inferring
   * ownership from simple names. A name-keyed store would let one package's
   * `@method({ expose: false })` withhold the other's identically-named
   * action -- silent, non-local, and invisible in the 404 it produces.
   *
   * Merges with any existing options for the same method, so repeated
   * decoration (or HMR re-evaluation) accumulates rather than replacing --
   * matching {@link registerFieldDecorator}.
   */
  static registerMethodDecorator(
    ctor: Function,
    methodName: string,
    options: MethodDecoratorOptions,
    isStatic = false,
  ): void {
    let classDecorators = ObjectRegistry.methodDecorators.get(ctor);
    if (!classDecorators) {
      classDecorators = new Map();
      ObjectRegistry.methodDecorators.set(ctor, classDecorators);
    }
    const existing = classDecorators.get(methodName);
    classDecorators.set(methodName, {
      options: existing ? { ...existing.options, ...options } : options,
      isStatic,
    });
  }

  /** `@method()` options for one method, or `undefined` when undecorated. */
  static getMethodDecorator(
    ctor: Function | undefined,
    methodName: string,
  ): MethodDecoratorOptions | undefined {
    return ObjectRegistry.getMethodDecoratorEntry(ctor, methodName)?.options;
  }

  /**
   * The stored `@method()` record, including the RECEIVER the decorator saw.
   *
   * `isStatic` cannot be recovered later in an unscanned runtime — there is no
   * manifest to read it from — and it is what tells the standalone REST
   * transport whether it can host the action at all (#2686).
   */
  private static getMethodDecoratorEntry(
    ctor: Function | undefined,
    methodName: string,
  ): MethodDecoratorRecord | undefined {
    return ctor
      ? ObjectRegistry.methodDecorators.get(ctor)?.get(methodName)
      : undefined;
  }

  /** All `@method()` options declared on a class, keyed by method name. */
  static getMethodDecorators(
    ctor: Function | undefined,
  ): Map<string, MethodDecoratorOptions> {
    const stored = ctor ? ObjectRegistry.methodDecorators.get(ctor) : undefined;
    return new Map(
      [...(stored ?? [])].map(([name, record]) => [name, record.options]),
    );
  }

  /**
   * Constructors whose `@method()` decorators can govern `objectName`'s runtime
   * REST surface: the model itself and its registered collection class, which
   * is where a collection-hosted custom action's decorator actually lands.
   *
   * Resolved through the registry's own qualified-name-safe lookups, so a
   * simple name never decides ownership.
   */
  private static methodDecoratorSources(objectName: string): Function[] {
    const sources: Function[] = [];
    const registered = ObjectRegistry.getClass(objectName);
    if (registered?.constructor) sources.push(registered.constructor);
    const canonical =
      ObjectRegistry.getCanonicalClassName(objectName) ?? objectName;
    for (const key of new Set([objectName, canonical, registered?.name])) {
      const collectionConstructor = key
        ? ObjectRegistry.collections.get(key)
        : undefined;
      if (collectionConstructor && !sources.includes(collectionConstructor)) {
        sources.push(collectionConstructor);
      }
    }
    return sources;
  }

  /**
   * The `@method()` config a RUNTIME transport must honor for
   * `objectName.methodName`.
   *
   * The manifest is the primary carrier, but it is not always reachable from
   * here. Two cases need the live store:
   *
   * - `startRestServer([Product], { db })` is a supported posture with NO
   *   manifest at all: `getMethods()` is empty while the decorators did run, so
   *   reading only the manifest drops `@method({ expose: false })` while a
   *   legacy `api.routes` entry alone still routes the withheld action.
   * - A COLLECTION-hosted action's manifest entry lives under the collection
   *   class, which the item-keyed `getMethods(objectName)` map never contains,
   *   even in a fully scanned project.
   *
   * Absent exposure metadata defaults OPEN in this framework, so either drop is
   * a widening (#2686).
   */
  static resolveRuntimeMethodDecoratorConfig(
    objectName: string,
    methodName: string,
  ): Record<string, unknown> | undefined {
    return ObjectRegistry.resolveRuntimeMethod(objectName, methodName).method
      ?.decoratorConfig;
  }

  /**
   * Whether the standalone REST transport can HOST `objectName.methodName`.
   *
   * That transport serves only collection-scoped custom actions: an instance
   * method on the collection class, or a static on the item class. An instance
   * method on the MODEL is item-scoped and has no receiver there, and the
   * browser-plane preflight prediction has to agree with dispatch about that,
   * or it reports a runnable step for an action that answers 404 (#2686).
   *
   * Resolution mirrors {@link resolveRuntimeMethodDecoratorConfig}: the item
   * class's manifest entry first, then the live decorator store, which records
   * the receiver the decorator saw precisely because an unscanned runtime has
   * no manifest to recover it from.
   */
  static isCollectionHostedMethod(
    objectName: string,
    methodName: string,
  ): boolean {
    return ObjectRegistry.resolveRuntimeMethod(objectName, methodName)
      .collectionHosted;
  }

  /**
   * The method view a RUNTIME transport should read for one action, and whether
   * this transport can host it.
   *
   * Three sources, in order, because no single one covers every posture:
   *
   * 1. The ITEM class's manifest entry — a static there is collection-hosted,
   *    an instance method is item-scoped.
   * 2. The registered COLLECTION class's manifest entry, which is where a
   *    collection-hosted action's parameters actually live. Without this the
   *    runtime transport sees no parameter metadata for them and silently
   *    degrades every one to the legacy options-bag contract.
   * 3. The live `@method()` store, for an unscanned project with no manifest at
   *    all. It records the receiver the decorator saw, which is the only place
   *    that fact survives there.
   *
   * `collectionHosted` defaults to true when nothing is known: that is the
   * legacy `api.routes`-only shape this transport has always attempted, and
   * predicting a denial dispatch may not issue would be its own false answer.
   */
  static resolveRuntimeMethod(
    objectName: string,
    methodName: string,
  ): { method?: MethodDefinition; collectionHosted: boolean } {
    const withConfig = (
      method: MethodDefinition,
      collectionHosted: boolean,
    ): { method: MethodDefinition; collectionHosted: boolean } => {
      if (method.decoratorConfig) return { method, collectionHosted };
      const declared = ObjectRegistry.resolveDeclaredMethodConfig(
        objectName,
        methodName,
      );
      return {
        method: declared ? { ...method, decoratorConfig: declared } : method,
        collectionHosted,
      };
    };

    const fromItem = ObjectRegistry.getMethods(objectName)?.get(methodName);
    if (fromItem) return withConfig(fromItem, fromItem.isStatic === true);

    for (const collectionName of ObjectRegistry.collectionClassNames(
      objectName,
    )) {
      const fromCollection =
        ObjectRegistry.getMethods(collectionName)?.get(methodName);
      if (fromCollection) return withConfig(fromCollection, true);
    }

    const itemConstructor = ObjectRegistry.getClass(objectName)?.constructor;
    for (const source of ObjectRegistry.methodDecoratorSources(objectName)) {
      const record = ObjectRegistry.getMethodDecoratorEntry(source, methodName);
      if (!record) continue;
      return {
        method: {
          decoratorConfig: record.options as Record<string, unknown>,
        } as MethodDefinition,
        // A declaration on the COLLECTION class is collection-hosted whatever
        // its receiver; on the ITEM class only a static is.
        collectionHosted: source === itemConstructor ? record.isStatic : true,
      };
    }

    return { collectionHosted: true };
  }

  /** Registered collection class names for `objectName`, qualified-name safe. */
  private static collectionClassNames(objectName: string): string[] {
    const names: string[] = [];
    const canonical =
      ObjectRegistry.getCanonicalClassName(objectName) ?? objectName;
    const registered = ObjectRegistry.getClass(objectName);
    for (const key of new Set([objectName, canonical, registered?.name])) {
      const collectionConstructor = key
        ? ObjectRegistry.collections.get(key)
        : undefined;
      if (collectionConstructor?.name) names.push(collectionConstructor.name);
    }
    return names;
  }

  /** `@method()` config from the live store alone, ignoring the manifest. */
  private static resolveDeclaredMethodConfig(
    objectName: string,
    methodName: string,
  ): Record<string, unknown> | undefined {
    for (const source of ObjectRegistry.methodDecoratorSources(objectName)) {
      const declared = ObjectRegistry.getMethodDecorator(source, methodName);
      if (declared) return declared as Record<string, unknown>;
    }
    return undefined;
  }

  /**
   * Every method name carrying a `@method()` declaration for `objectName`,
   * from the manifest and the live decorator store together. Runtime
   * transports enumerate this so a decorator-declared route survives in an
   * unscanned project.
   */
  static listDecoratedMethodNames(objectName: string): string[] {
    const names = new Set<string>();
    for (const [name, method] of ObjectRegistry.getMethods(objectName) ?? []) {
      if (method.decoratorConfig) names.add(name);
    }
    for (const source of ObjectRegistry.methodDecoratorSources(objectName)) {
      // The scanner DROPS a `private`/`protected` method, but TypeScript
      // visibility is erased at runtime, so its `@method()` still ran and
      // registered here. Unioning the live store in unconditionally therefore
      // resurrected exactly what the scanner withheld, and the standalone
      // `APIGenerator` then found the method on the constructor and dispatched
      // it -- letting `@method({ expose: true })` publish a non-public
      // operation, which inverts the documented precedence where non-public
      // outranks an explicit expose (#2686).
      //
      // Where this source's own manifest entry is available it is
      // authoritative: a name it omits was omitted deliberately. Where there is
      // none -- `startRestServer([Product], { db })`, the unscanned posture
      // this store exists for -- the decorator is the only signal there is, and
      // an empty method map is how that case presents.
      const manifestMethods =
        ObjectRegistry.manifestMethodsForConstructor(source);
      for (const name of ObjectRegistry.getMethodDecorators(source).keys()) {
        if (manifestMethods && !manifestMethods.has(name)) continue;
        names.add(name);
      }
    }
    return [...names];
  }

  /**
   * The manifest-derived method map for the class registered under EXACTLY
   * `source`, or `undefined` when no manifest described it.
   *
   * Matched on constructor identity, never on name: `Account` exists in both
   * `smrt-ledgers` and `smrt-messages`, and one package's manifest must not
   * decide what the other's live decorators may expose.
   */
  private static manifestMethodsForConstructor(
    source: Function,
  ): Map<string, MethodDefinition> | undefined {
    for (const registered of getClasses().values()) {
      if (registered.constructor !== source) continue;
      // `methods` is populated from the manifest; empty means unscanned. A
      // scanned class whose ONLY decorated methods are non-public also lands
      // here and stays permissive -- narrower than the unconditional union it
      // replaces, and it needs a manifest-presence flag to close properly.
      return registered.methods.size > 0 ? registered.methods : undefined;
    }
    return undefined;
  }

  /**
   * Check if a class has any field decorators registered
   *
   * @param className - Name of the class
   * @returns True if the class has field decorators, false otherwise
   * @example
   * ```typescript
   * if (ObjectRegistry.hasFieldDecorators('Product')) {
   *   // Class uses decorators - skip legacy field initialization
   * }
   * ```
   */
  static hasFieldDecorators(className: string): boolean {
    const decorators = ObjectRegistry.fieldDecorators.get(className);
    return decorators !== undefined && decorators.size > 0;
  }

  /**
   * Close package-owned generated surfaces or require existing tenancy.
   * Call after model registration, before constructing transports. Policy is
   * monotonic, survives re-registration, and resets only with clear().
   */
  static registerOverride(
    name: string,
    policy: RuntimeRegistrationOverride,
  ): void {
    registerRuntimeOverride(name, policy);
  }

  /** Read the immutable consumer policy for an exact qualified class. */
  static getRuntimeOverride(
    name: string,
  ): ReturnType<typeof getRuntimeOverride> {
    return getRuntimeOverride(name);
  }

  /**
   * Register a new SMRT object class with the global registry
   *
   * @param constructor - The class constructor extending SmrtObject
   * @param config - Configuration options for API/CLI/MCP generation
   * @throws {Error} If the class cannot be introspected for field definitions
   * @example
   * ```typescript
   * ObjectRegistry.register(Product, {
   *   api: { exclude: ['delete'] },
   *   cli: true,
   *   mcp: { include: ['list', 'get'] }
   * });
   * ```
   */
  static register(
    ctor: typeof SmrtObject,
    config: SmartObjectConfig = {},
  ): void {
    _register(ctor, config);
  }

  /**
   * Register a collection class for an object
   *
   * @param objectName - Name of the object class this collection manages
   * @param collectionConstructor - The collection class constructor
   * @example
   * ```typescript
   * ObjectRegistry.registerCollection('Product', ProductCollection);
   * ```
   */
  static registerCollection(
    objectName: string,
    collectionConstructor: CollectionConstructor,
  ): void {
    // Flush any decorator registrations TC39 standard decorators queued on this
    // class's metadata. `@smrt()` is the only other flush point, and a plain
    // `SmrtCollection` subclass registered through here carries no class
    // decorator at all — so under standard decorators its `@method()` config
    // was queued and never applied, leaving the runtime store empty while a
    // legacy `api.routes` entry still routed the action. Absent exposure
    // metadata defaults open, so that drop is a widening (#2686).
    //
    // Always taking `addInitializer` instead would not fix it: an instance
    // method's initializer does not run until the class is first constructed,
    // which is after the transports have already asked.
    applyPendingDecoratorRegistrations(
      collectionConstructor as unknown as Function,
    );
    _registerCollection(objectName, collectionConstructor);

    // A `getCollection()` before this registration cached a generic default
    // collection; drop it so later lookups get the package's own class
    // instead of one missing its methods (#3723).
    const { canonicalName } =
      ObjectRegistry.resolveCollectionRegistration(objectName);
    const cache = ObjectRegistry.collectionCache;
    for (const key of cache.keys()) {
      if (
        key.startsWith(`${canonicalName}:`) &&
        cache.get(key)?.constructor !== collectionConstructor
      ) {
        cache.delete(key);
      }
    }
  }
  /**
   * Register one manifest entry as a metadata-only stub.
   *
   * @param name - The entry's key, which may already be qualified
   *   (`@happyvertical/smrt-events:Event`) or a plain class name.
   * @param objectDef - The manifest entry.
   * @param manifestPackageName - The package that owns the manifest FILE this
   *   entry was read from. This is a FALLBACK, not an override: an entry that
   *   declares its own `packageName` is registered under that package (#2970),
   *   because a consumer's aggregated `.smrt/manifest.json` carries other
   *   packages' objects verbatim and must not re-attribute them to itself.
   *   Pass this for a local manifest whose entries name no package.
   */
  static registerFromManifest(
    name: string,
    objectDef: SmartObjectDefinition,
    manifestPackageName?: string,
  ): void {
    _registerFromManifest(name, objectDef, manifestPackageName);
  }

  /**
   * Helper method for class lookup with qualified name support.
   *
   * Lookup priority:
   * 1. Direct hit on classes map (works for qualified names as keys)
   * 2. If input contains ':', treat as qualified name — direct only, no fallback
   * 3. classNameMap lookup by simple name (lowercase)
   *    - Unambiguous (1 entry) → return it
   *    - Ambiguous (>1 entry) → throw descriptive error
   * 4. Case-insensitive iteration fallback (backward compat)
   *
   * @param name - Name of the class to find (simple or qualified)
   * @returns Registered class information or undefined if not found
   * @remarks When a simple name is ambiguous (multiple packages define it),
   *          logs a warning and returns the first match. Use qualified names
   *          or resolveType() for strict disambiguation.
   * @private
   */
  private static findClass(name: string): RegisteredClass | undefined {
    return _findClass(name);
  }

  // The private `findClassStrict` wrapper that used to live here was removed
  // with the inline inheritance-chain copy (#1378); strict, package-aware
  // resolution now lives solely in registry/inheritance-resolver, which calls
  // the name-resolver helper directly.

  /**
   * Get a registered class by name (case-insensitive)
   *
   * @param name - Name of the registered class
   * @returns Registered class information or undefined if not found
   * @example
   * ```typescript
   * const productInfo = ObjectRegistry.getClass('Product');
   * // Also works with: 'product', 'PRODUCT', etc.
   * if (productInfo) {
   *   console.log(productInfo.config.api?.exclude);
   * }
   * ```
   */
  static getClass(name: string): RegisteredClass | undefined {
    return _getClass(name);
  }

  /** True after a model's executable constructor replaces manifest-only metadata. */
  static hasRuntimeConstructor(name: string): boolean {
    const registered = ObjectRegistry.getClass(name);
    return (
      !!registered &&
      (
        registered.constructor as typeof SmrtObject & {
          _isManifestStub?: boolean;
        }
      )._isManifestStub !== true
    );
  }

  /**
   * What this collection can create. Same-name app replacements are effective
   * I/O identities; declared ancestry keeps provider children in their family.
   * Context-free calls describe the AOT superset; live callers MUST pass context.
   */
  static getCreateTargets(
    collectionName: string,
    context?: RuntimeExposureContext,
  ): CollectionCreateTargets {
    const base =
      ObjectRegistry.getExposureModel(collectionName) ??
      ObjectRegistry.resolveCollectionRegistration(collectionName).registered;
    if (!base) throw new Error(`Unknown create collection: ${collectionName}`);
    if (base.generatedFields?.error) throw base.generatedFields.error;
    const name = base.qualifiedName || base.name;
    const target = (info: RegisteredClass): CreateTarget => ({
      name: info.qualifiedName || info.name,
      label:
        ObjectRegistry.getConfig(info.qualifiedName || info.name).ui?.label ||
        info.name,
    });
    const polymorphic = ObjectRegistry.getTableStrategy(name) === 'sti';
    const subtypes = new Map<string, CreateTarget>();
    if (polymorphic) {
      const isStub = (info: RegisteredClass) =>
        (info.constructor as { _isManifestStub?: boolean })._isManifestStub ===
        true;
      for (const [key, info] of ObjectRegistry.getAllClasses()) {
        if (
          info.generatedFields?.error ||
          info === base ||
          info.config.abstract
        )
          continue;
        const descends =
          (!isStub(info) &&
            !isStub(base) &&
            info.constructor.prototype instanceof base.constructor) ||
          ObjectRegistry.getInheritanceChain(key).some(
            (ancestor) => ObjectRegistry.getClass(ancestor) === base,
          );
        if (
          !descends ||
          ObjectRegistry.getTableName(key) !== ObjectRegistry.getTableName(name)
        )
          continue;
        if (context && !isRuntimeModelEnabled(info, context)) continue;
        const choice = target(info);
        subtypes.set(choice.name, choice);
      }
    }
    return {
      base: target(base),
      subtypes: [...subtypes.values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      polymorphic,
    };
  }

  /**
   * Validate a create selector before filtering writable fields. `createType` is the
   * public selector on STI families; `_meta_type` remains a compatible alias.
   * The business `type` field is never interpreted as a selector.
   */
  static resolveCreateTarget(
    collectionName: string,
    input: unknown,
    context: RuntimeExposureContext,
  ): CreateTarget & { collectionName: string; data: Record<string, unknown> } {
    const catalog = ObjectRegistry.getCreateTargets(collectionName, context);
    let selected = catalog.base;
    let data =
      input && typeof input === 'object' && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    if (catalog.polymorphic) {
      const { createType, _meta_type, ...fields } = data;
      const selector = createType !== undefined ? createType : _meta_type;
      if (
        createType !== undefined &&
        _meta_type !== undefined &&
        createType !== _meta_type
      ) {
        throw Object.assign(new Error('Conflicting create type selectors'), {
          status: 400,
        });
      }
      if (selector !== undefined) {
        const choice = [catalog.base, ...catalog.subtypes].find(
          (candidate) => candidate.name === selector,
        );
        if (!choice) {
          const reason =
            typeof selector === 'string' && ObjectRegistry.getClass(selector)
              ? `is not a subtype of '${catalog.base.name}' or is unavailable`
              : 'is not registered';
          throw Object.assign(
            new Error(
              `Unknown STI discriminator: ${String(selector)} ${reason}`,
            ),
            { status: 400 },
          );
        }
        selected = choice;
      }
      data = fields;
    }
    if (
      !isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(catalog.base.name),
        context,
      ) ||
      !isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(selected.name),
        context,
      )
    ) {
      throw Object.assign(new Error('Create target is unavailable'), {
        status: 404,
      });
    }
    return {
      ...selected,
      collectionName:
        selected.name === catalog.base.name ? collectionName : selected.name,
      data,
    };
  }

  /** Effective model identity for runtime exposure, including collection-hosted actions. */
  static getExposureModel(name: string): RegisteredClass | undefined {
    const registered = _getClass(name);
    if (
      !registered ||
      !isCollectionRegistration(name, registered, collectionExposureLookup)
    )
      return registered;
    // A public export alias may differ from constructor.name (AppCustomer ->
    // Customer). Resolve the exact bound item constructor before textual names.
    const itemConstructor = (
      registered.constructor as unknown as {
        _itemClass?: SmrtObjectConstructor;
      }
    )._itemClass;
    const bound = itemConstructor
      ? ObjectRegistry.getEffectiveClassByConstructor(itemConstructor)
      : undefined;
    if (bound) return bound;
    const itemName = resolveCollectionItemClassName(
      name,
      registered,
      collectionExposureLookup,
    );
    return itemName
      ? resolveRelatedRegistration(
          itemName,
          registered,
          collectionExposureLookup,
        )
      : undefined;
  }

  /**
   * Get a registered class by its constructor reference.
   * This is the most reliable lookup method as it avoids name collision issues
   * that can occur when multiple packages define classes with the same name.
   *
   * Uses a WeakMap index for O(1) lookups.
   *
   * @param ctor - The class constructor to look up
   * @returns Registered class information or undefined if not found
   * @example
   * ```typescript
   * import { Meeting } from '@happyvertical/praeco';
   *
   * const info = ObjectRegistry.getClassByConstructor(Meeting);
   * if (info) {
   *   console.log(info.qualifiedName); // '@happyvertical/praeco:Meeting'
   * }
   * ```
   */
  static getClassByConstructor(
    ctor: SmrtObjectConstructor,
  ): RegisteredClass | undefined {
    return _getClassByConstructor(ctor);
  }

  /**
   * Get the class in effect for a constructor (#4921). Like
   * {@link ObjectRegistry.getClassByConstructor}, but when `ctor`'s entry was
   * replaced by a same-named subclass (an app class extending the smrt class
   * it shares a name with), returns the replacing entry. Memoized per registry
   * generation; never resolves by simple name.
   *
   * @param ctor - The class constructor to look up
   * @returns The live entry for `ctor`, else its same-named replacement, else undefined
   */
  static getEffectiveClassByConstructor(
    ctor: SmrtObjectConstructor,
  ): RegisteredClass | undefined {
    return (
      ObjectRegistry.getClassByConstructor(ctor) ??
      _getReplacementClassByConstructor(ctor)
    );
  }

  /**
   * The constructor a service should build for `ctor` (#4931): the app's
   * same-named subclass when one replaced it, else `ctor` itself. Use it where
   * a collection's `create()` does not fit; it applies the same rule as
   * `SmrtCollection.resolveItemConstructor()`. Only a true subclass substitutes.
   *
   * @param ctor - The model class the service imported
   * @returns The class to construct
   */
  static resolveEffectiveConstructor<T extends SmrtObjectConstructor>(
    ctor: T,
  ): T {
    const effective = ObjectRegistry.getEffectiveClassByConstructor(ctor)
      ?.constructor as unknown as T | undefined;
    return effective &&
      effective !== ctor &&
      (effective as { prototype: object }).prototype instanceof
        (ctor as unknown as { new (...args: never[]): object })
      ? effective
      : ctor;
  }

  /**
   * Get a registered class by its qualified name.
   * Qualified names are in format "@package/name:ClassName".
   *
   * @param qualifiedName - The fully qualified class name
   * @returns Registered class information or undefined if not found
   * @example
   * ```typescript
   * const product = ObjectRegistry.getClassByQualifiedName('@happyvertical/smrt-products:Product');
   * if (product) {
   *   console.log(`Found: ${product.name} from ${product.packageName}`);
   * }
   * ```
   */
  static getClassByQualifiedName(
    qualifiedName: string,
    options: { source?: string } = {},
  ): RegisteredClass | undefined {
    return _getClassByQualifiedName(qualifiedName, options.source);
  }

  /**
   * Every deprecated qualified name declared through
   * `@smrt({ previousQualifiedNames })`, mapped to its class's CURRENT
   * qualified name and sorted by old name (#3338). Aliases are lookup bridges
   * only: they never appear in {@link getAllClasses} or any other iteration.
   */
  static getQualifiedNameAliases(): Map<string, string> {
    return getQualifiedNameAliasMap();
  }

  /**
   * The current qualified name for `name` — itself when it is a live
   * qualified name, the class's current name when it is a deprecated alias
   * (logging the one-time deprecation warning), `undefined` otherwise —
   * including for every simple (unqualified) name (#3338).
   * Use it to normalize a stored or declared name before writing it.
   */
  static resolveQualifiedName(
    name: string,
    options: { source?: string } = {},
  ): string | undefined {
    if (!name.includes(':')) return undefined;
    const registered =
      _getClassByQualifiedName(name, options.source) ?? findReplacement(name);
    if (!registered) return undefined;
    return registered.qualifiedName ?? name;
  }

  /**
   * {@link resolveQualifiedName}, also covering a class that is not
   * registered yet: on a qualified miss it lazily loads the name from its
   * package's manifest — or, for a deprecated name, from the manifest of the
   * class that now declares it — before resolving (#3338). A genuinely
   * unknown name still returns `undefined`.
   */
  static async resolveQualifiedNameAsync(
    name: string,
    options: { source?: string } = {},
  ): Promise<string | undefined> {
    if (!name.includes(':')) return undefined;
    const resolved = ObjectRegistry.resolveQualifiedName(name, options);
    if (resolved) return resolved;
    if (!(await ObjectRegistry.tryLoadFromExternalPackage(name))) {
      return undefined;
    }
    return ObjectRegistry.resolveQualifiedName(name, options);
  }

  /**
   * {@link getEquivalentQualifiedNames}, lazily loading a qualified name's
   * class from its manifest first when it is not registered yet (#3338), so
   * stored-name filters see a moved class's old names before anything else
   * has registered it.
   */
  static async getEquivalentQualifiedNamesAsync(
    name: string,
    options: { source?: string } = {},
  ): Promise<string[]> {
    if (!name.includes(':')) return [name];
    await ObjectRegistry.resolveQualifiedNameAsync(name, options);
    return ObjectRegistry.getEquivalentQualifiedNames(name, options);
  }

  /**
   * Every qualified name stored data may use for the class `name` resolves
   * to: its current qualified name first, then its declared
   * `previousQualifiedNames` (#3338), then the upstream names a same-name
   * app subclass replaced and those declarations' own previous names. This
   * is the one equivalence set for persisted names: readers that match them
   * (a polymorphic `metaType` filter, STI child reads, delete cascades,
   * doctor and the qualified-name backfill) use it so rows written under any
   * of those names match. A simple (unqualified) or unresolvable `name` is
   * returned alone.
   */
  static getEquivalentQualifiedNames(
    name: string,
    options: { source?: string } = {},
  ): string[] {
    if (!name.includes(':')) return [name];
    const registered =
      _getClassByQualifiedName(name, options.source) ?? findReplacement(name);
    if (!registered?.qualifiedName) return [name];
    const names = new Set<string>([
      registered.qualifiedName,
      ...readPreviousQualifiedNames(registered.config),
    ]);
    for (const replaced of registered.replacedQualifiedNames ?? []) {
      names.add(replaced);
      for (const alias of readPreviousQualifiedNames(
        replacedDeclarations().get(replaced)?.config,
      )) {
        names.add(alias);
      }
    }
    return [...names];
  }

  /**
   * Get a registered class by package name and class name.
   * This is a convenience method for looking up classes by their namespace components.
   *
   * @param packageName - The package name (e.g., "@happyvertical/smrt-products")
   * @param className - The class name (e.g., "Product")
   * @returns Registered class information or undefined if not found
   * @example
   * ```typescript
   * const product = ObjectRegistry.getClassInPackage('@happyvertical/smrt-products', 'Product');
   * ```
   */
  static getClassInPackage(
    packageName: string,
    className: string,
  ): RegisteredClass | undefined {
    return _getClassInPackage(packageName, className);
  }

  /**
   * Find all registered classes with a given simple class name.
   * Useful for detecting collisions or when multiple packages have the same class name.
   *
   * @param className - The simple class name to search for
   * @returns Array of registered classes with matching name
   * @example
   * ```typescript
   * const products = ObjectRegistry.findClassesByName('Product');
   * if (products.length > 1) {
   *   console.log(`Found ${products.length} classes named "Product":`);
   *   for (const p of products) {
   *     console.log(`  - ${p.qualifiedName} from ${p.packageName}`);
   *   }
   * }
   * ```
   */
  static findClassesByName(className: string): RegisteredClass[] {
    return _findClassesByName(className);
  }

  /**
   * Resolve a short class name to its qualified name.
   * Throws an error if the name is ambiguous (multiple packages define the same class name).
   *
   * @param shortName - The simple class name to resolve (e.g., 'MeetingRecap')
   * @returns The qualified class name (e.g., '@happyvertical/praeco:MeetingRecap')
   * @throws {Error} If no class with that name is registered
   * @throws {Error} If multiple classes with that name exist (ambiguous)
   *
   * @example
   * ```typescript
   * // Unambiguous resolution
   * const qualified = ObjectRegistry.resolveType('MeetingRecap');
   * // Returns: '@happyvertical/praeco:MeetingRecap'
   *
   * // Already qualified names pass through
   * const same = ObjectRegistry.resolveType('@happyvertical/praeco:MeetingRecap');
   * // Returns: '@happyvertical/praeco:MeetingRecap'
   *
   * // Ambiguous names throw
   * ObjectRegistry.resolveType('Event');
   * // Error: "Event" is ambiguous. Found in multiple packages:
   * //   - @happyvertical/smrt-events:Event
   * //   - @happyvertical/calendar:Event
   * // Use the fully qualified name instead.
   * ```
   */
  static resolveType(shortName: string): QualifiedClassName {
    return _resolveType(shortName);
  }

  /**
   * Get all registered classes from a specific package.
   *
   * @param packageName - The package name to filter by
   * @returns Map of class names to registered class information
   * @example
   * ```typescript
   * const coreClasses = ObjectRegistry.getClassesByPackage('@happyvertical/smrt-core');
   * for (const [name, info] of coreClasses) {
   *   console.log(`  ${name}: ${info.qualifiedName}`);
   * }
   * ```
   */
  static getClassesByPackage(
    packageName: string,
  ): Map<string, RegisteredClass> {
    return _getClassesByPackage(packageName);
  }

  /**
   * Get all registered classes with a specific visibility level.
   *
   * @param visibility - The visibility level to filter by
   * @returns Map of class names to registered class information
   * @example
   * ```typescript
   * const publicClasses = ObjectRegistry.getClassesByVisibility('public');
   * console.log(`Found ${publicClasses.size} public classes`);
   * ```
   */
  static getClassesByVisibility(
    visibility: SmrtVisibility,
  ): Map<string, RegisteredClass> {
    return _getClassesByVisibility(visibility);
  }

  /**
   * Get all public registered classes (excludes 'internal' and 'test' visibility).
   * Useful for generating published manifests or public APIs.
   *
   * @returns Map of class names to registered class information
   * @example
   * ```typescript
   * const publicClasses = ObjectRegistry.getPublicClasses();
   * console.log(`Publishing ${publicClasses.size} public classes to manifest`);
   * ```
   */
  static getPublicClasses(): Map<string, RegisteredClass> {
    return _getPublicClasses();
  }

  /**
   * Get all registered classes
   *
   * @returns Map of class names to registered class information
   * @example
   * ```typescript
   * const allClasses = ObjectRegistry.getAllClasses();
   * for (const [name, info] of allClasses) {
   *   console.log(`Class: ${name}, Fields: ${info.fields.size}`);
   * }
   * ```
   */
  /** Declared ancestry metadata, before same-name replacement redirects I/O. */
  static getDeclaredClass(name: string): RegisteredClass | undefined {
    return replacedDeclarations().get(name) ?? getClasses().get(name);
  }

  static getAllClasses(): Map<string, RegisteredClass> {
    return _getAllClasses();
  }

  /**
   * Get class names, deduplicated by simple class name.
   *
   * This is useful for display and backwards compatibility. Use
   * `getQualifiedClassNames()` for schema/bootstrap loops that must preserve
   * cross-package collisions.
   */
  static getClassNames(): string[] {
    return _getClassNames();
  }

  /**
   * Get one lookup name per registered class, preserving cross-package
   * collisions by preferring qualified class names where available.
   */
  static getQualifiedClassNames(): string[] {
    return _getQualifiedClassNames();
  }

  /**
   * Old-name claims and defined class names across every manifest this
   * process can see: loaded caches AND every discoverable package's manifest, which this
   * also loads into the cache so registration-time checks see it (#3338).
   * Rebuilt only when the registry generation moves, so repeated lookups of
   * a stale or unknown old name do not rescan every installed manifest.
   */
  private static async loadManifestAliasInventory(
    loadExternalManifest: (
      packageName: string,
    ) => Promise<SmartObjectManifest | null>,
  ): Promise<ManifestAliasInventory> {
    if (manifestAliasInventory?.generation === getRegistryGeneration()) {
      return manifestAliasInventory.inventory;
    }
    let packages: string[] = [];
    try {
      packages = await discoverInstalledSmrtPackages();
    } catch (error) {
      verboseLog(
        `[ObjectRegistry] Package discovery failed while indexing qualified-name aliases: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    for (const packageName of packages) {
      await loadExternalManifest(packageName);
    }
    const inventory = collectManifestAliasInventory([
      ...getManifestCache().values(),
      getStaticManifestCache(),
      getTestManifestCache(),
      getLocalTestManifestCache(),
    ]);
    manifestAliasInventory = {
      generation: getRegistryGeneration(),
      inventory,
    };
    return inventory;
  }

  /**
   * Try to load and register a class from external SMRT packages
   *
   * This method attempts to auto-discover classes from @happyvertical/smrt-* packages
   * when they're referenced but not yet registered. Solves issue #343 where STI classes
   * from external packages (e.g., Person from smrt-profiles) weren't loading correctly.
   *
   * @param className - Name of the class to load
   * @returns Promise<boolean> - True if successfully loaded and registered, false otherwise
   * @private
   */
  static async tryLoadFromExternalPackage(className: string): Promise<boolean> {
    const requestedQualifiedName = isQualifiedName(className)
      ? parseQualifiedName(className)
      : null;
    const requestedClassName = requestedQualifiedName?.className || className;
    const requestedPackageName = requestedQualifiedName?.packageName;
    const smrtPackages = requestedPackageName
      ? [requestedPackageName]
      : await discoverInstalledSmrtPackages();
    const { loadExternalManifest } = await importManifestLoader();

    verboseLog(
      `[ObjectRegistry] Attempting to auto-load ${className} from ${smrtPackages.length} external packages...`,
    );

    const matches: Array<{
      manifest: SmartObjectManifest;
      packageName: string;
      objectDef: SmartObjectDefinition;
    }> = [];

    // Try each package
    for (const packageName of smrtPackages) {
      const manifest = await loadExternalManifest(packageName);

      if (!manifest?.objects) {
        continue;
      }

      // Look for the class in this manifest (case-insensitive)
      // Support both qualified keys (@pkg:Class) and simple class names
      const lowerClassName = requestedClassName.toLowerCase();
      let objectDef =
        manifest.objects[lowerClassName] ||
        manifest.objects[requestedClassName] ||
        (requestedPackageName
          ? manifest.objects[
              `${requestedPackageName}:${requestedClassName}` as string
            ]
          : undefined);

      // If not found by direct key lookup, search by className field (Issue #713)
      // This handles manifests with qualified keys while allowing simple name lookups
      if (!objectDef) {
        for (const [_key, def] of Object.entries(manifest.objects)) {
          if (
            def.className?.toLowerCase() === lowerClassName ||
            def.className === requestedClassName
          ) {
            objectDef = def;
            break;
          }
        }
      }

      if (!objectDef) {
        continue;
      }

      matches.push({
        manifest,
        packageName: manifest.packageName || packageName,
        objectDef,
      });
    }

    if (matches.length === 0) {
      // #3338: an old package identity resolves through the alias index the
      // NEW owner's manifest carries, even when the old package's manifest
      // no longer lists the class (or the package is no longer installed).
      if (requestedPackageName) {
        const current = resolveManifestQualifiedNameAlias(
          await ObjectRegistry.loadManifestAliasInventory(loadExternalManifest),
          className,
        );
        if (current && current !== className) {
          const loaded =
            await ObjectRegistry.tryLoadFromExternalPackage(current);
          if (loaded) {
            const registered = lookupQualifiedNameAlias(className);
            if (registered) {
              warnDeprecatedQualifiedName(
                className,
                registered.qualifiedName ?? current,
                'manifest alias index (lazy load)',
              );
            }
            return true;
          }
        }
      }
      verboseLog(
        `[ObjectRegistry] ❌ Could not find ${className} in any SMRT package`,
      );
      return false;
    }

    if (!requestedPackageName && matches.length > 1) {
      throw new ConfigurationError(
        `Ambiguous class name "${className}" — found in multiple external SMRT packages: ` +
          `${matches.map((match) => match.packageName).join(', ')}. ` +
          'Preserve package identity or use a qualified class name to disambiguate.',
        'CONFIG_AMBIGUOUS_CLASS',
        {
          className,
          candidates: matches.map((match) => match.packageName),
        },
      );
    }

    const { manifest, packageName, objectDef } = matches[0];

    verboseLog(
      `[ObjectRegistry] ✅ Found ${className} in ${packageName} manifest`,
    );

    // #3338: before publishing a lazy registration of a manifest that
    // declares `previousQualifiedNames`, load the full alias claim inventory
    // into the manifest cache, so registration's claim check sees every
    // installed competitor — whether the class was requested by its current
    // name or by an old one. Manifests without aliases skip the scan.
    if (
      Object.values(manifest.objects).some(
        (def) => readPreviousQualifiedNames(def?.decoratorConfig).length > 0,
      )
    ) {
      await ObjectRegistry.loadManifestAliasInventory(loadExternalManifest);
    }

    // Register the class from manifest
    ObjectRegistry.registerFromManifest(
      objectDef.className || requestedClassName,
      objectDef,
      manifest.packageName,
    );

    // If this is an STI class, also register the parent class
    // Skip if extends points to the same className (self-referential):
    // This happens when a child class in one package extends a parent with the
    // same name from another package (e.g., histrio:Performer extends smrt-video:Performer)
    // and only the child package is installed
    const childClassName = objectDef.className || requestedClassName;
    if (objectDef.extends && objectDef.extends !== childClassName) {
      // An import-qualified parent of another package is not in this
      // manifest; it registers from its own package, never as this
      // manifest's same-named class (#4176).
      const parentRef = objectDef.extendsQualified ?? objectDef.extends;
      const qualifiedParent = isQualifiedName(parentRef)
        ? parseQualifiedName(parentRef)
        : undefined;
      const parentInManifest =
        !qualifiedParent ||
        !packageName ||
        qualifiedParent.packageName === packageName;
      const parentName = qualifiedParent?.className ?? objectDef.extends;
      const lowerParentName = parentName.toLowerCase();
      let parentDef = parentInManifest
        ? manifest.objects[parentRef] ||
          manifest.objects[lowerParentName] ||
          manifest.objects[parentName]
        : undefined;

      // Search by className field if not found by key (Issue #713)
      if (!parentDef && parentInManifest) {
        for (const [_key, def] of Object.entries(manifest.objects)) {
          if (
            def.className?.toLowerCase() === lowerParentName ||
            def.className === parentName
          ) {
            parentDef = def;
            break;
          }
        }
      }

      // A parent named by its simple name is checked in its own package:
      // another package's same-named class (smrt-ledgers `Account`) must not
      // stand in for it (#4735).
      const parentRegistered =
        parentInManifest && manifest.packageName
          ? _hasClassForPackage(parentName, manifest.packageName)
          : ObjectRegistry.hasClass(parentRef);
      if (parentDef && !parentRegistered) {
        verboseLog(
          `[ObjectRegistry] Also registering parent class ${parentRef} for STI`,
        );
        ObjectRegistry.registerFromManifest(
          parentDef.className || parentName,
          parentDef,
          manifest.packageName,
        );
      }

      // Merge inherited fields from parent into child
      // This ensures STI child classes get all parent fields
      verboseLog(
        `[ObjectRegistry] Merging inherited fields for ${className}...`,
      );
      await ObjectRegistry.getAllFields(requestedClassName);
      const registered = ObjectRegistry.findClass(requestedClassName);
      if (registered?.inheritedFields) {
        verboseLog(
          `[ObjectRegistry] ✅ ${className} now has ${registered.inheritedFields.size} total fields (including inherited)`,
        );
      }
    }

    return true;
  }

  /**
   * Load all manifests upfront so inheritance queries are pure lookups.
   *
   * After this method completes, every class across all packages is
   * registered and `getInheritanceChain()` will never need to mutate
   * registry state.
   *
   * @param options - Optional configuration
   * @param options.manifestPaths - Explicit list of manifest.json file paths to load.
   *   When omitted the method discovers packages via `loadExternalManifestSync()`
   *   for every `@happyvertical` package found in `node_modules`.
   * @returns Summary statistics about the load operation
   *
   * @example
   * ```typescript
   * // At CLI / server startup
   * ObjectRegistry.loadAllManifests();
   * // All classes are now registered — inheritance lookups are side-effect free
   * ```
   *
   * @see https://github.com/happyvertical/smrt/issues/1007
   */
  static loadAllManifests(options?: { manifestPaths?: string[] }): {
    packagesLoaded: number;
    objectsRegistered: number;
  } {
    let packagesLoaded = 0;
    let objectsRegistered = 0;

    if (options?.manifestPaths) {
      // Explicit paths → ExplicitPathsManifestSource. Preserves the
      // full-registry-integration.test.ts:72-76 contract.
      const source = new ExplicitPathsManifestSource(options.manifestPaths);
      for (const entry of source.entries()) {
        // Package-aware (#4735): another package's same-named class does not
        // make this entry registered.
        if (!_hasClassForPackage(entry.className, entry.packageName)) {
          ObjectRegistry.registerFromManifest(
            entry.className,
            entry.def,
            entry.packageName,
          );
          objectsRegistered++;
        }
      }
      // Preserve historical semantics: packagesLoaded counts each
      // successfully-read manifest path (not distinct packageName values).
      // Two paths pointing at the same package counted as two before Release
      // B and must continue to do so.
      packagesLoaded = source.loadedCount;
    } else {
      // Auto-discover: seed the embedded cache from every installed
      // @happyvertical/smrt-* package, then iterate composite.entries() —
      // LocalTest/Test sources gate themselves on isTestEnvironment() and
      // NodeModulesFallback is a no-op on `.lookup()`, so the iteration
      // yields exactly the same set of entries as the old manual scan.
      const packagePrefixes = ['@happyvertical/smrt-'];
      try {
        const builtins = getNodeBuiltins();
        if (!builtins) {
          return { packagesLoaded, objectsRegistered };
        }

        const scopeDir = builtins.path.join(
          process.cwd(),
          'node_modules',
          '@happyvertical',
        );
        if (!builtins.fs.existsSync(scopeDir)) {
          return { packagesLoaded, objectsRegistered };
        }

        const packages = builtins.fs
          .readdirSync(scopeDir)
          .filter(
            (name) =>
              name === 'smrter' ||
              packagePrefixes.some((prefix) =>
                `@happyvertical/${name}`.startsWith(prefix),
              ),
          );

        const seenPackages = new Set<string>();
        for (const pkgDir of packages) {
          const packageName = `@happyvertical/${pkgDir}`;
          const manifest = loadExternalManifestSyncWithNode(packageName);
          if (!manifest?.objects) continue;
          seenPackages.add(packageName);
        }

        const composite = getDefaultCompositeSource();
        for (const entry of composite.entries()) {
          if (!entry.packageName || !seenPackages.has(entry.packageName)) {
            continue;
          }
          if (!_hasClassForPackage(entry.className, entry.packageName)) {
            ObjectRegistry.registerFromManifest(
              entry.className,
              entry.def,
              entry.packageName,
            );
            objectsRegistered++;
          }
        }
        packagesLoaded = seenPackages.size;
      } catch (err) {
        verboseLog(
          `[ObjectRegistry] Auto-discovery of manifests failed: ${err}`,
        );
      }
    }

    verboseLog(
      `[ObjectRegistry] loadAllManifests complete: ${packagesLoaded} packages, ${objectsRegistered} objects registered`,
    );

    return { packagesLoaded, objectsRegistered };
  }

  /**
   * Register a package's own bundled manifest, called by the package itself at
   * import time to eliminate the consumer-runtime field-drop bug (issue #1132).
   *
   * Packages ship a `dist/manifest.json` next to their compiled entry. A small
   * `__smrt-register__.js` side-effect module imports that file URL and calls
   * this method *before* any `@smrt()` decorator in the package fires, so the
   * decorator's synchronous manifest lookup hits a populated cache instead of
   * registering classes with zero fields.
   *
   * Silently no-ops if the URL can't be read — in dev/test the vitest plugin
   * populates manifests through a different path, and this fallback is expected
   * to miss in those contexts.
   *
   * Also accepts the manifest *object itself*. The smrtPlugin library build
   * inlines the scanned manifest into the compiled `__smrt-register__` module
   * (issues #1506/#1507): resolving `./manifest.json` relative to
   * `import.meta.url` breaks once a downstream bundler (e.g. a SvelteKit
   * server build) relocates the module into its own chunk directory, silently
   * dropping every plain field from INSERTs and WHERE validation. An inline
   * object needs no filesystem access, so bundling cannot break it.
   *
   * @param manifestOrUrl - File URL (or string) pointing to the package's
   *   manifest.json, or the manifest object itself. Typical call site:
   *   `new URL('./manifest.json', import.meta.url)`
   * @returns Summary with loaded status, package name, and object count
   *
   * @example
   * ```typescript
   * // packages/smrt-places/src/__smrt-register__.ts
   * import { ObjectRegistry } from '@happyvertical/smrt-core';
   * ObjectRegistry.registerPackageManifest(
   *   new URL('./manifest.json', import.meta.url),
   * );
   * ```
   *
   * @see https://github.com/happyvertical/smrt/issues/1132
   * @see https://github.com/happyvertical/smrt/issues/1507
   */
  static registerPackageManifest(
    manifestOrUrl: string | URL | SmartObjectManifest,
  ): {
    loaded: boolean;
    packageName?: string;
    objectsRegistered: number;
  } {
    // Inline manifest object: no filesystem access, works in any runtime and
    // survives any bundler layout (#1506/#1507).
    if (typeof manifestOrUrl === 'object' && !(manifestOrUrl instanceof URL)) {
      if (
        !manifestOrUrl?.objects ||
        typeof manifestOrUrl.objects !== 'object'
      ) {
        recordRegistryDiagnostic(
          'warn',
          'PACKAGE_MANIFEST_INVALID_SHAPE',
          'registerPackageManifest: inline manifest is missing an "objects" record',
          { manifestUrl: '[inline manifest object]' },
        );
        return { loaded: false, objectsRegistered: 0 };
      }
      return ObjectRegistry.seedAndRegisterManifest(
        manifestOrUrl,
        '[inline manifest object]',
      );
    }

    const manifestUrl = manifestOrUrl;
    const builtins = getNodeBuiltins();
    if (!builtins) {
      return { loaded: false, objectsRegistered: 0 };
    }

    let manifest: SmartObjectManifest | null = null;
    try {
      // Decode file URLs via fileURLToPath() rather than `new URL(...).pathname`:
      // pathname leaves percent-encoding intact and on Windows yields paths like
      // `/C:/foo` that fs rejects. Either failure mode would otherwise make
      // self-registration silently no-op and reintroduce #1132.
      const urlString =
        manifestUrl instanceof URL ? manifestUrl.href : manifestUrl;
      // Under a Vite dev server (and vitest's browser-like environments)
      // `import.meta.url` is `http://host/@fs/<absolute path>`, not a `file:`
      // URL; `fileURLToPath` rejects it ("The URL must be of scheme file"), so
      // read the absolute path the dev server is serving.
      const devServerPath = viteFsUrlToPath(urlString);
      let filePath: string;
      if (devServerPath) {
        filePath = devServerPath;
      } else if (manifestUrl instanceof URL) {
        filePath = builtins.url.fileURLToPath(manifestUrl);
      } else if (urlString.startsWith('file:')) {
        filePath = builtins.url.fileURLToPath(urlString);
      } else {
        filePath = urlString;
      }

      // The `__smrt-register__` shim resolves the manifest via
      // `new URL('./manifest.json', import.meta.url)`, which assumes the
      // compiled side-effect sits directly next to `dist/manifest.json`.
      // Vite chunk-splitting is non-deterministic and sometimes hoists that
      // side-effect into a `dist/chunks/<hash>.js` chunk (observed for
      // smrt-users / smrt-profiles), so the shim's URL resolves to a
      // non-existent `dist/chunks/manifest.json` and self-registration
      // silently no-ops — dropping every plain (undecorated) field from the
      // package's models in consumer runtimes (#1331). When the direct path
      // is missing, walk up a bounded number of parent directories to locate
      // the real `manifest.json`. This keeps resolution deterministic
      // regardless of where the bundler places the shim.
      if (!builtins.fs.existsSync(filePath)) {
        const recovered = resolveManifestByUpwardSearch(builtins, filePath);
        if (!recovered) {
          recordRegistryDiagnostic(
            'warn',
            'PACKAGE_MANIFEST_NOT_FOUND',
            `Package manifest not found at ${filePath}. Self-registration is a no-op; the vitest plugin may still populate this manifest via its own path.`,
            { manifestUrl: String(manifestUrl), filePath },
          );
          return { loaded: false, objectsRegistered: 0 };
        }
        filePath = recovered;
      }

      const parsed = JSON.parse(
        builtins.fs.readFileSync(filePath, 'utf-8'),
      ) as SmartObjectManifest;

      if (!parsed?.objects || typeof parsed.objects !== 'object') {
        recordRegistryDiagnostic(
          'warn',
          'PACKAGE_MANIFEST_INVALID_SHAPE',
          `Package manifest at ${String(manifestUrl)} is missing an "objects" record`,
          { manifestUrl: String(manifestUrl) },
        );
        return { loaded: false, objectsRegistered: 0 };
      }

      manifest = parsed;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      recordRegistryDiagnostic(
        'error',
        'PACKAGE_MANIFEST_READ_FAILED',
        `registerPackageManifest: failed to read manifest at ${String(manifestUrl)}: ${errorMessage}`,
        { manifestUrl: String(manifestUrl), errorMessage },
      );
      verboseLog(
        `[ObjectRegistry] registerPackageManifest: failed to read manifest at ${String(manifestUrl)}: ${errorMessage}`,
      );
      return { loaded: false, objectsRegistered: 0 };
    }

    return ObjectRegistry.seedAndRegisterManifest(
      manifest,
      String(manifestUrl),
    );
  }

  /**
   * Shared tail of {@link registerPackageManifest}: seed the global manifest
   * cache and merge the manifest's field definitions into the registry.
   *
   * @param manifest - Validated manifest (has an `objects` record)
   * @param sourceLabel - Human-readable origin for cache keys and logs when
   *   the manifest has no `packageName`
   */
  private static seedAndRegisterManifest(
    manifest: SmartObjectManifest,
    sourceLabel: string,
  ): { loaded: boolean; packageName?: string; objectsRegistered: number } {
    const packageName = manifest.packageName;

    // A package registers whole or not at all (#5143): every entry (declared
    // choices, same-name coexistence, replacement tables) and the package's
    // table retirements are checked against the registry before the first
    // entry registers or the manifest cache changes, so a refused package
    // changes nothing. What only registering can show (a sibling an earlier
    // entry discovers, a relation between two entries of the package) still
    // throws part-way; the cache entry is then not kept.
    for (const [key, def] of Object.entries(manifest.objects))
      validateManifestEntry(def.className || key, def, packageName);
    if (packageName)
      readManifestRetiredTables(
        { packageName, retiredTables: manifest.retiredTables },
        {
          source: sourceLabel,
          outside: 'refuse',
          ...(Array.isArray(manifest.smrtDependencies)
            ? { consumed: manifest.smrtDependencies }
            : {}),
        },
      );

    // Seed the manifest cache so discoverManifestSync() finds entries when
    // @smrt() decorators run for classes in this package.
    const cacheKey = packageName || sourceLabel;
    const cache = getManifestCache();
    const cachedBefore = cache.get(cacheKey);
    cache.set(cacheKey, manifest);

    // Merge manifest fields into any already-registered classes. This covers
    // the case where class modules were evaluated before the package's
    // self-register shim (e.g., a consumer imported a deep subpath that
    // bypassed the main entry).
    let objectsRegistered = 0;
    try {
      for (const [key, def] of Object.entries(manifest.objects)) {
        const className = def.className || key;
        ObjectRegistry.registerFromManifest(className, def, packageName);
        objectsRegistered++;
      }
    } catch (error) {
      if (cachedBefore) cache.set(cacheKey, cachedBefore);
      else cache.delete(cacheKey);
      throw error;
    }

    // The package's declared table retirements (#5005), which migrate reads
    // wherever the package is installed. A package built as an app
    // (app-shell) writes a merged manifest that also carries the entries of
    // the packages it depends on (`smrtDependencies`); each keeps its own
    // package. An entry of any other package is refused.
    if (packageName) {
      ObjectRegistry.registerManifestRetiredTables(manifest, {
        source: sourceLabel,
        outside: 'refuse',
      });
    }

    verboseLog(
      `[ObjectRegistry] registerPackageManifest: loaded ${objectsRegistered} objects from ${packageName || sourceLabel}`,
    );

    return { loaded: true, packageName, objectsRegistered };
  }

  /**
   * Snapshot of diagnostics collected from registry load paths.
   *
   * Registry paths that previously `console.warn(...); return null` also
   * record a structured diagnostic. Apps can inspect this buffer at startup
   * or from an error route to surface failures that would otherwise be silent.
   *
   * Strict mode is **on by default** since Release C (#1134): severity
   * `'error'` diagnostics throw at record time. Set
   * `SMRT_STRICT_REGISTRY=false` to restore the pre-Release-C permissive
   * behavior where only the diagnostic is recorded and nothing throws.
   *
   * @see https://github.com/happyvertical/smrt/issues/1132
   * @see https://github.com/happyvertical/smrt/issues/1134
   */
  static getDiagnostics(): readonly RegistryDiagnostic[] {
    return getRegistryDiagnostics();
  }

  /** Clear the diagnostic buffer. Primarily for tests. */
  static clearDiagnostics(): void {
    clearRegistryDiagnostics();
  }

  /**
   * Pretty-print the diagnostic buffer via `console.warn` / `console.error`.
   * No-op when the buffer is empty.
   */
  static flushDiagnostics(): void {
    flushRegistryDiagnostics();
  }

  /**
   * Check if a class is registered (case-insensitive)
   */
  static hasClass(name: string): boolean {
    return _hasClass(name);
  }

  /**
   * Tables a registered package declares retired (#5005), in stable order.
   * Migrate drops one only when it is listed here (or in the app's build), no
   * model declares it, and the run is a whole-schema migrate.
   */
  static getRetiredTables(): RetiredTable[] {
    return getRegisteredRetiredTables();
  }

  /**
   * Register the retirements a loaded manifest file carries (#5005), checked.
   * A package's manifest carries its own; an app's merged manifest also those
   * of the packages it depends on: `consumed`, or else the manifest's own
   * `smrtDependencies`. An entry of any other package is left out (stale), or
   * refused with `outside: 'refuse'`. Each entry keeps its own package. The
   * manifest's own list replaces what its package registered before; a
   * carried entry registers once per package and table and never replaces
   * the package's own list. `registerPackageManifest` does this for a
   * manifest it loads, refusing outside entries.
   */
  static registerManifestRetiredTables(
    manifest: {
      packageName?: string;
      retiredTables?: unknown;
      smrtDependencies?: readonly string[];
    },
    options: {
      consumed?: Iterable<string>;
      source?: string;
      outside?: 'leave-out' | 'refuse';
    } = {},
  ): void {
    const consumed =
      options.consumed ??
      (Array.isArray(manifest.smrtDependencies)
        ? manifest.smrtDependencies
        : undefined);
    const entries = readManifestRetiredTables(
      {
        packageName: manifest.packageName,
        retiredTables: manifest.retiredTables,
      },
      { ...options, ...(consumed ? { consumed } : {}) },
    );
    // The manifest's own package always replaces its list, empty or not.
    if (manifest.packageName)
      registerRetiredTables(
        manifest.packageName,
        entries.filter((entry) => entry.packageName === manifest.packageName),
      );
    addCarriedRetiredTables(
      entries.filter((entry) => entry.packageName !== manifest.packageName),
    );
  }

  /**
   * Clear all registered classes (mainly for testing)
   */
  static clear(): void {
    clearRegisteredRetiredTables();
    clearGeneratedClassState();
    clearRuntimeOverrides();
    clearSubtypeLineage();
    bumpRegistryGeneration();
    ObjectRegistry.classes.clear();
    ObjectRegistry.collections.clear();
    ObjectRegistry.collectionCache.clear();
    ObjectRegistry.collectionTableNames.clear();
    ObjectRegistry.getInheritanceCache().clear();
    ObjectRegistry.getDiscoveryAttemptCache().clear();
    ObjectRegistry.fieldDecorators.clear();
    ObjectRegistry.constructorFieldDecorators.clear();
    ObjectRegistry.constructorTenantScopedDeclarations.clear();
    getLegacyFieldDecorators().clear();
    ObjectRegistry.stiSiblingsLoaded.clear();
    resetQualifiedNameAliasWarnings();
    // Release B (#1133) dropped classNameMap — case-insensitive lookups
    // iterate the classes Map directly, so there's no secondary index to
    // clear here.
    // Note: dbInstanceIds WeakMap and constructorIndex WeakMap will be
    // garbage collected automatically when classes are no longer referenced
    // Reset the counter for clean test state
    ObjectRegistry.nextDbId = 1;
  }

  /**
   * Invalidate inheritance cache for a specific class
   *
   * Clears cached inheritance chain and merged fields/methods for the given class.
   * Call this when a class definition changes at runtime (e.g., hot module reload).
   *
   * @param className - The class name to invalidate cache for
   * @example
   * ```typescript
   * // After hot module reload of a parent class
   * ObjectRegistry.invalidateInheritanceCache('BentleyContent');
   * ```
   */
  static invalidateInheritanceCache(className: string): void {
    bumpRegistryGeneration();
    // Delegate to the stronger sweep in class-registration.ts. The previous
    // implementation here recursed via `childClass.extends === className`
    // — a simple-string exact match — so qualified-extends descendants
    // (e.g. a child whose `extends` is stored as `@pkg:Parent` after
    // `qualifyExtendsName`) were silently missed. The shared sweep checks
    // both `extends === existing.name` and `extends === existing.qualifiedName`,
    // plus transitive descendants via the inheritance-chain cache. See
    // #1139 Gap 1.
    const registered = ObjectRegistry.findClass(className);
    if (!registered) {
      // Class not found: still clear any stray chain-cache entry keyed on
      // this name so a future lookup rebuilds from scratch.
      ObjectRegistry.getInheritanceCache().delete(className);
      return;
    }
    _invalidateInheritanceEntries(registered);
  }

  /**
   * Invalidate all inheritance caches
   *
   * Clears all cached inheritance chains and merged fields/methods.
   * Call this when multiple classes change at runtime.
   *
   * @example
   * ```typescript
   * // After hot module reload of multiple classes
   * ObjectRegistry.invalidateAllInheritanceCaches();
   * ```
   */
  static invalidateAllInheritanceCaches(): void {
    bumpRegistryGeneration();
    ObjectRegistry.getInheritanceCache().clear();
    ObjectRegistry.getDiscoveryAttemptCache().clear();

    for (const registered of ObjectRegistry.classes.values()) {
      registered.inheritanceChain = undefined;
      registered.inheritedFields = undefined;
      registered.inheritedMethods = undefined;
    }
  }

  /**
   * Resolve a collection lookup name to the registered object metadata and
   * collection constructor that should back it.
   *
   * Accepts any supported collection identifier:
   * - simple class name (`FactRecord`)
   * - qualified class name (`@pkg:FactRecord`)
   * - explicit collection alias (`fact_records`) when registered
   *
   * Returns a canonical class identity so cache keys remain stable across
   * aliases that refer to the same underlying collection.
   */
  private static resolveCollectionRegistration(className: string): {
    canonicalName: string;
    registered?: RegisteredClass;
    collectionConstructor?: new (
      // biome-ignore lint/suspicious/noExplicitAny: concrete collection constructor with contravariant `options`; mirrors `CollectionConstructor`. S4 #1579.
      options: any,
      // biome-ignore lint/suspicious/noExplicitAny: invariant `ModelType` escape hatch; mirrors `CollectionConstructor`. S4 #1579.
    ) => SmrtCollection<any>;
  } {
    let registered = ObjectRegistry.findClass(className);
    let collectionConstructor = registered?.collectionConstructor;

    if (!collectionConstructor) {
      collectionConstructor = ObjectRegistry.collections.get(className);
    }

    // Constructor-only qualified resources have their own receiver identity;
    // their backing item metadata must not collapse the collection cache key.
    const qualifiedReceiver =
      !registered && !!collectionConstructor && className.includes(':');
    if (!registered && collectionConstructor) {
      const itemClass = (
        collectionConstructor as unknown as {
          _itemClass?: SmrtObjectConstructor;
        }
      )._itemClass;
      if (itemClass) {
        registered =
          ObjectRegistry.getClassByConstructor(itemClass) ||
          ObjectRegistry.findClass(itemClass.name);
      }
    }

    const canonicalName = qualifiedReceiver
      ? className
      : registered?.qualifiedName || registered?.name || className;

    return {
      canonicalName,
      registered,
      collectionConstructor,
    };
  }

  /**
   * Get or create a cached collection instance (Singleton pattern - Phase 4 optimization)
   *
   * Returns a cached collection if one exists for the given class and options,
   * otherwise creates, initializes, and caches a new instance. This significantly
   * improves performance by avoiding repeated collection initialization.
   *
   * **Performance Impact**: 60-80% reduction in collection initialization overhead
   *
   * **Cache Key Strategy**: Collections are cached based on:
   * - className
   * - persistence configuration (type, url, baseUrl)
   * - db presence (not full config)
   * - ai presence (not full config)
   *
   * Different persistence configurations create separate cached instances.
   *
   * @param className - Name of the object class
   * @param options - Configuration options for the collection
   * @returns Cached or newly created collection instance
   * @throws {Error} If the class is not registered or has no collection
   *
   * @example
   * ```typescript
   * // First call creates and caches the collection
   * const orders1 = await ObjectRegistry.getCollection('Order', {
   *   persistence: { type: 'sql', url: 'orders.db' }
   * });
   *
   * // Subsequent calls return the cached instance (much faster)
   * const orders2 = await ObjectRegistry.getCollection('Order', {
   *   persistence: { type: 'sql', url: 'orders.db' }
   * });
   * console.log(orders1 === orders2); // true (same instance)
   *
   * // Different configuration creates new instance
   * const orders3 = await ObjectRegistry.getCollection('Order', {
   *   persistence: { type: 'sql', url: 'orders-copy.db' }
   * });
   * console.log(orders1 === orders3); // false (different config)
   * ```
   *
   * @see {@link https://github.com/happyvertical/sdk/blob/main/packages/core/CLAUDE.md#singleton-collection-management-phase-4|Phase 4 Documentation}
   */
  static async getCollection<T extends SmrtObject>(
    className: string,
    options: SmrtCollectionOptions = {},
  ): Promise<SmrtCollection<T>> {
    let { canonicalName, registered, collectionConstructor } =
      ObjectRegistry.resolveCollectionRegistration(className);

    if (!registered && !collectionConstructor) {
      // Try to auto-load from external SMRT packages before throwing error
      // This handles cases where classes from @happyvertical/smrt-* packages
      // are used without explicitly importing them (e.g., Person from smrt-profiles)
      const loaded = await ObjectRegistry.tryLoadFromExternalPackage(className);

      if (loaded) {
        ({ canonicalName, registered, collectionConstructor } =
          ObjectRegistry.resolveCollectionRegistration(className));
      }

      if (!registered && !collectionConstructor) {
        throw new Error(
          `Class ${className} not found in ObjectRegistry. Make sure to register it with @smrt() decorator or ObjectRegistry.register()`,
        );
      }
    }

    // Create a cache key from className and relevant options
    // We use a simplified key that includes only persistence config
    // to avoid cache misses from transient options

    // CRITICAL FIX for issue #384: initialized db instances stay keyed by
    // object identity so different tests with different db instances never
    // share a cached collection and hit the wrong database. #2306: plain
    // config objects are now value-keyed instead — equivalent fresh
    // `{ type, url }` objects resolve to the same cached collection, with
    // `:memory:` and live instances still isolated per call site.
    const dbCacheKey = resolveCollectionDbCacheKey(options.db);

    const cacheKey = `${canonicalName}:${JSON.stringify({
      persistence: options.persistence,
      db: dbCacheKey,
      ai: options.ai ? 'present' : undefined,
    })}`;

    // Return cached instance if available
    if (ObjectRegistry.collectionCache.has(cacheKey)) {
      return ObjectRegistry.collectionCache.get(cacheKey) as SmrtCollection<T>;
    }

    // Auto-create default collection if not registered
    if (!collectionConstructor) {
      if (!registered) {
        throw new Error(
          `Collection ${className} is registered without a backing object class, which is not supported.`,
        );
      }

      // Lazy-load SmrtCollection to avoid circular dependency
      const { SmrtCollection: SmrtCollectionClass } = await import(
        './collection'
      );

      // Create a default collection class dynamically. The item class is the
      // registered object constructor; it is structurally an
      // `SmrtCollectionItemClass<T>` (a constructor plus the inherited static
      // `create()` factory) but TypeScript can't see that statically, so the
      // backing constructor is narrowed through an `unknown` view.
      const itemConstructor =
        registered.constructor as unknown as SmrtCollectionItemClass<T>;
      class DefaultCollection extends SmrtCollectionClass<T> {
        static readonly _itemClass = itemConstructor;
      }

      // Register it for future use. The `collections` map is keyed to the
      // abstract `typeof SmrtCollection`; the concrete generic subclass differs
      // only in its invariant `_itemClass` static, so it is stored through a
      // documented `unknown` view.
      collectionConstructor = DefaultCollection;
      registered.collectionConstructor = DefaultCollection;
      ObjectRegistry.collections.set(
        canonicalName,
        DefaultCollection as unknown as typeof SmrtCollection,
      );
    }

    // Create and initialize new collection instance using static factory method.
    // collectionConstructor is guaranteed to be defined here. The constructor
    // carries an inherited static `create()` factory that the constructor-map
    // type does not surface, so it is reached through a documented `unknown`
    // view rather than `any`.
    const collection = (await (
      collectionConstructor as unknown as {
        create(options: SmrtCollectionOptions): Promise<SmrtCollection<T>>;
      }
    ).create(options)) as SmrtCollection<T>;

    // Cache the initialized instance
    ObjectRegistry.collectionCache.set(cacheKey, collection);

    return collection;
  }

  /**
   * Get field definitions for a registered class.
   * Supports both qualified names and simple class names.
   */
  /** Reject caller values for database-owned fields before writable-policy filtering. */
  static assertWritableInput(name: string, data: object): void {
    const own = this.findClass(name)?.generatedFields;
    if (!own) return;
    if (own.error) throw own.error;
    rejectGeneratedInput(own.fields, data);
  }

  static getFields(name: string): Map<string, RegisteredField> {
    // Issue #951: Use findClass for multi-strategy lookup (qualified key, classNameMap, case-insensitive)
    const registered = ObjectRegistry.findClass(name);
    if (registered?.generatedFields?.error)
      throw registered.generatedFields.error;
    return registered ? registered.fields : new Map();
  }

  /**
   * Whether a registered class, or one of its ancestors, declares a field
   * with this name.
   */
  static declaresField(name: string, fieldName: string): boolean {
    const registered = ObjectRegistry.findClass(name);
    if (!registered) return false;
    if (registered.fields.has(fieldName)) return true;
    return ObjectRegistry.getInheritanceChain(
      registered.qualifiedName ?? registered.name,
    ).some(
      (ancestor) =>
        ObjectRegistry.findClass(ancestor)?.fields.has(fieldName) === true,
    );
  }

  /**
   * Whether a key of a create or update request body must be dropped before
   * it reaches a model of this class.
   *
   * True for a service option key (`SMRT_SERVICE_OPTION_KEYS`) the class does
   * not declare as a field, and always for `options`. Every generated and
   * request-facing write path applies it, so a request body can set fields
   * and nothing else: not the database, the AI client or any other service of
   * the object it creates or updates. An unknown or missing class declares no
   * fields, so all of those keys are dropped.
   */
  static isServiceOptionInput(name: string | undefined, key: string): boolean {
    return isServiceOptionInput(
      key,
      (fieldName) =>
        name !== undefined && ObjectRegistry.declaresField(name, fieldName),
    );
  }

  /**
   * Get method definitions for a registered class
   *
   * Returns method metadata extracted from the manifest during AST scanning.
   * This enables code generators (CLI, API, MCP) to discover custom methods
   * and automatically generate corresponding commands/endpoints/tools.
   *
   * @param name - Name of the registered class
   * @returns Map of method names to MethodDefinition objects
   * @example
   * ```typescript
   * const methods = ObjectRegistry.getMethods('Agent');
   * for (const [name, methodDef] of methods) {
   *   console.log(`Method: ${name}`);
   *   console.log(`  Async: ${methodDef.async}`);
   *   console.log(`  Public: ${methodDef.isPublic}`);
   *   console.log(`  Params: ${methodDef.parameters.map(p => p.name).join(', ')}`);
   * }
   * ```
   */
  static getMethods(name: string): Map<string, MethodDefinition> {
    // Issue #951: Use findClass for multi-strategy lookup (qualified key, classNameMap, case-insensitive)
    const registered = ObjectRegistry.findClass(name);
    if (registered) {
      return registered.methods;
    }

    return new Map();
  }

  static compileValidators(
    className: string,
    fields: Map<string, RegisteredField>,
  ): ValidatorFunction[] {
    return _compileValidators(className, fields);
  }

  /**
   * Ensure manifest is loaded for external package classes
   *
   * For classes from external packages, the manifest may not be loaded during
   * initial registration (which must be synchronous for decorator support).
   * This method loads the manifest asynchronously when needed.
   *
   * @param className - Name of the class to ensure manifest is loaded for
   * @returns Promise that resolves when manifest is loaded (or already loaded)
   * @throws {Error} If manifest cannot be found
   *
   * @example
   * ```typescript
   * // Before using fields from external package
   * await ObjectRegistry.ensureManifestLoaded('Place');
   * const fields = ObjectRegistry.getFields('Place'); // Now has fields
   * ```
   */
  static async ensureManifestLoaded(requestedName: string): Promise<void> {
    let className = requestedName;
    const startGeneration = getRegistryGeneration();
    let registered = ObjectRegistry.findClass(className);
    if (
      registered &&
      manifestEnsuredAtGeneration.get(registered) === startGeneration
    ) {
      // Already reconciled against the current registry/manifest state.
      return;
    }
    // Record a reconciliation only when it observed a stable state: if
    // anything (including this call's own hydration) changed the registry
    // meanwhile, the next call re-checks once and records then.
    const markEnsured = (target: RegisteredClass) => {
      if (getRegistryGeneration() === startGeneration) {
        manifestEnsuredAtGeneration.set(target, startGeneration);
      }
    };
    if (!registered) {
      const loaded = await ObjectRegistry.tryLoadFromExternalPackage(className);
      if (loaded) {
        registered = ObjectRegistry.findClass(className);
      }
    }

    if (!registered) {
      // Detect if running in test environment. `describe`/`it` are injected by
      // the test runner onto the global, so they are read through a documented
      // structural view rather than `any`.
      const testGlobals = globalThis as unknown as {
        describe?: unknown;
        it?: unknown;
      };
      const isTestEnv =
        globalThis.process?.env?.NODE_ENV === 'test' ||
        globalThis.process?.env?.VITEST === 'true' ||
        typeof testGlobals.describe !== 'undefined' ||
        typeof testGlobals.it !== 'undefined';

      const testHint = isTestEnv
        ? `\n\n⚠️  Are you using 'smrt test'? ` +
          `Tests require manifest generation.\n` +
          `   ✅ Use: smrt test\n` +
          `   ❌ NOT:  npx vitest\n`
        : '';

      throw new Error(
        `Class '${className}' is not registered. ` +
          `Ensure the class is decorated with @smrt() before using it.` +
          testHint,
      );
    }

    // A deprecated alias resolved to its class (#3338): reconcile the
    // manifest under the class's CURRENT name, which is what its manifest
    // is keyed by.
    if (
      registered.qualifiedName &&
      registered.qualifiedName !== className &&
      lookupQualifiedNameAlias(className) === registered
    ) {
      className = registered.qualifiedName;
    }

    // Try to load manifest from external package (even if some fields exist)
    // This handles cases where AST scanner missed optional fields without initializers
    const existingFieldCount = registered.fields.size;

    const { discoverManifestEntry } = await importManifestLoader();
    const manifestEntry = await discoverManifestEntry(
      registered.constructor,
      className,
    );

    if (!manifestEntry) {
      // Bundled consumers can register external classes without preserving the
      // package identity we normally use for direct manifest discovery. In
      // that case, fall back to class-name package scans and merge any fields
      // found into the existing registration instead of leaving a sparse entry.
      if (!registered.packageName || !registered.qualifiedName) {
        const loaded =
          await ObjectRegistry.tryLoadFromExternalPackage(className);
        if (loaded) {
          ObjectRegistry.invalidateInheritanceCache(className);
        }
      }
      markEnsured(registered);
      return;
    }

    if (manifestEntry?.fields) {
      const manifestFieldCount = Object.keys(manifestEntry.fields).length;
      let didHydrate = false;
      const needsFieldHydration = Object.entries(manifestEntry.fields).some(
        ([fieldName, fieldDef]) => {
          const existingField = registered.fields.get(fieldName);
          if (!existingField) {
            return true;
          }

          return manifestFieldDiffers(existingField, fieldDef);
        },
      );
      const needsMethodHydration =
        !!manifestEntry.methods &&
        Object.entries(manifestEntry.methods).some(
          ([methodName, methodDef]) => {
            return (
              JSON.stringify(registered.methods.get(methodName)) !==
              JSON.stringify(methodDef)
            );
          },
        );
      const needsRegistrationHydration =
        (!!manifestEntry.packageName &&
          registered.packageName !== manifestEntry.packageName) ||
        manifestParentUpdate(registered, manifestEntry) !== undefined;

      if (
        existingFieldCount > 0 &&
        existingFieldCount >= manifestFieldCount &&
        !needsFieldHydration &&
        !needsMethodHydration &&
        !needsRegistrationHydration
      ) {
        markEnsured(registered);
        return;
      }

      // Convert FieldDefinition to Field objects and merge with existing
      for (const [fieldName, fieldDef] of Object.entries(
        manifestEntry.fields,
      )) {
        const existingField = registered.fields.get(fieldName);

        if (!existingField) {
          registered.fields.set(fieldName, createFieldFromManifest(fieldDef));
          didHydrate = true;
          continue;
        }

        if (manifestFieldDiffers(existingField, fieldDef)) {
          registered.fields.set(
            fieldName,
            mergeManifestField(existingField, fieldDef),
          );
          didHydrate = true;
        }
      }

      // Load method definitions from manifest
      if (manifestEntry.methods) {
        for (const [methodName, methodDef] of Object.entries(
          manifestEntry.methods,
        )) {
          registered.methods.set(methodName, methodDef);
        }
        didHydrate = true;
      }

      if (manifestEntry.schema) {
        const columns = cloneManifestSchemaColumns(
          manifestEntry.schema.columns,
        );
        applyManifestFieldColumnMetadata(columns, registered.fields.entries());

        registered.schema = {
          ddl: manifestEntry.schema.ddl,
          tableName:
            manifestEntry.schema.tableName ||
            registered.schema?.tableName ||
            classnameToTablename(registered.name),
          columns,
          indexes:
            manifestEntry.schema.indexes?.map((indexDef) => ({
              ...indexDef,
              columns: [...(indexDef.columns || [])],
            })) || [],
          triggers: [],
          // Shared-table class rules (#4932).
          ...(manifestEntry.schema.checks?.length
            ? {
                checks: manifestEntry.schema.checks.map((check) => ({
                  ...check,
                })),
              }
            : {}),
          foreignKeys: [],
          dependencies: [],
          version: manifestEntry.schema.version || '',
          packageName: manifestEntry.packageName,
          baseClass: registered.schema?.baseClass,
        };
        didHydrate = true;
      }

      // Extract and store package name from manifest entry (for getPackageName() lookup)
      if (manifestEntry.packageName) {
        registered.packageName = manifestEntry.packageName;
        registered.qualifiedName = createQualifiedName(
          manifestEntry.packageName,
          registered.name,
        ) as QualifiedClassName;
        didHydrate = true;
      }

      // #3468: surfaces the scanner copied from a collection's model.
      if (
        manifestEntry.inheritedExposure &&
        registered.inheritedExposure?.join() !==
          manifestEntry.inheritedExposure.join()
      ) {
        registered.inheritedExposure = manifestEntry.inheritedExposure;
        didHydrate = true;
      }
      // #3956: the manifest classifies collection classes explicitly.
      if (
        manifestEntry.collectionOf &&
        registered.collectionOf !== manifestEntry.collectionOf
      ) {
        registered.collectionOf = manifestEntry.collectionOf;
        didHydrate = true;
      }

      // Store extends info for getAllFields() to use (if present)
      const manifestParent = manifestParentUpdate(registered, manifestEntry);
      if (manifestParent) {
        registered.extends = manifestParent;
        didHydrate = true;
      }

      if (didHydrate) {
        ObjectRegistry.invalidateInheritanceCache(className);
      }

      verboseLog(
        `📦 Loaded manifest for external package class: ${className} (${registered.fields.size} fields, ${registered.methods.size} methods)`,
      );
    } else {
      // Manifest not found - throw helpful error
      throw new Error(
        `Cannot find manifest for class '${className}'.\n\n` +
          `SMRT classes require a manifest generated at build time by the AST scanner.\n\n` +
          `If this is an external package class, verify:\n` +
          `  1. Package exports manifest: Check package.json has:\n` +
          `     "exports": { "./manifest": "./dist/manifest.json" }\n` +
          `  2. Package is built: Run npm run build in the package\n` +
          `  3. Manifest exists: Confirm dist/manifest.json exists\n\n` +
          `See: https://github.com/happyvertical/smrt/issues/131`,
      );
    }
  }

  /**
   * Whether `name` is a registered collection class (a `SmrtCollection`,
   * junction or report collection subclass) rather than a model.
   */
  static isCollectionClass(name: string): boolean {
    const registered = ObjectRegistry.findClass(name);
    if (!registered) return false;
    return isCollectionRegistration(
      registered.qualifiedName || registered.name || name,
      registered,
      collectionExposureLookup,
    );
  }

  /**
   * Get configuration for a registered class. A collection class's
   * api/mcp/cli surfaces it leaves unset come from its model (see
   * `registry/collection-exposure.ts`).
   */
  /** Virtual writable fields; these never enter the persistence registry/schema. */
  static getWriteThroughFields(name: string) {
    if (!ObjectRegistry.getConfig(name).writeThrough) return {};
    const fields = Object.fromEntries(ObjectRegistry.getFields(name));
    return writeThroughFields(
      fields,
      ObjectRegistry.getConfig(name).writeThrough,
      (via) => {
        const related = fields[via]?.related;
        if (typeof related !== 'string')
          throw new Error(`writeThrough target for ${via} is unavailable`);
        const target = ObjectRegistry.getClass(related);
        if (!target)
          throw new Error(`writeThrough target ${related} is unavailable`);
        return Object.fromEntries(
          ObjectRegistry.getFields(target.qualifiedName ?? target.name),
        );
      },
    );
  }

  static getConfig(name: string): SmartObjectConfig {
    // Issue #951: Use findClass for multi-strategy lookup
    const registered = ObjectRegistry.findClass(name);
    if (!registered) return {};
    return resolveEffectiveConfig(name, registered);
  }

  /**
   * Get cached schema definition for a registered class
   */
  static getSchema(name: string): SchemaDefinition | undefined {
    return _getSchema(name);
  }

  /**
   * Get SQL DDL statement for a registered class
   */
  static getSchemaDDL(
    name: string,
    engine?: DatabaseEngine,
  ): string | undefined {
    return _getSchemaDDL(name, engine);
  }

  /**
   * Get table name for a registered class
   */
  static getTableName(name: string): string | undefined {
    return _getTableName(name);
  }

  /**
   * Get all pre-generated schemas for passing to database adapters
   */
  static getAllSchemas(
    engine?: DatabaseEngine,
  ): Record<string, { tableName: string; ddl: string; indexes?: string[] }> {
    return _getAllSchemas(engine);
  }

  /**
   * Get all registered schemas as SchemaDefinition objects
   */
  static getAllSchemasAsDefinitions(
    options?: Parameters<typeof _getAllSchemasAsDefinitions>[0],
  ): Record<string, SchemaDefinition> {
    return _getAllSchemasAsDefinitions(options);
  }
  /**
   * Get compiled validation functions for a registered class
   *
   * Returns pre-compiled validation functions that can be executed
   * at runtime for efficient validation without repeated setup.
   *
   * @param name - Name of the registered class
   * @returns Array of validation functions or undefined if not found
   * @example
   * ```typescript
   * const validators = ObjectRegistry.getValidators('Product');
   * for (const validator of validators || []) {
   *   const error = await validator(productInstance);
   *   if (error) console.error(error);
   * }
   * ```
   */
  static getValidators(name: string): ValidatorFunction[] | undefined {
    // Issue #951: Use findClass for multi-strategy lookup
    const registered = ObjectRegistry.findClass(name);
    return registered?.validators;
  }

  /**
   * Get pre-computed validation rules for a registered class
   *
   * Returns serializable validation rules that can be evaluated at runtime
   * without needing pre-compiled validator closures. This significantly
   * reduces CLI startup time for projects with many SMRT objects.
   *
   * @param name - Name of the registered class
   * @returns Array of validation rules or undefined if not found
   * @see https://github.com/happyvertical/smrt/issues/782
   */
  static getValidationRules(name: string): ValidationRule[] | undefined {
    // Issue #951: Use findClass for multi-strategy lookup
    const registered = ObjectRegistry.findClass(name);
    return registered?.validationRules;
  }

  /**
   * Validate an instance using pre-computed validation rules
   *
   * This method evaluates validation rules without creating closures,
   * providing faster validation than compiled validator functions.
   *
   * @param instance - The object instance to validate
   * @param rules - Array of validation rules to apply
   * @param className - Name of the class for error messages
   * @returns Array of validation errors (empty if valid)
   * @see https://github.com/happyvertical/smrt/issues/782
   */
  static async validateWithRules(
    instance: object,
    rules: ValidationRule[],
    className: string,
  ): Promise<ValidationError[]> {
    // Import ValidationError lazily to avoid circular dependency at module load
    const { ValidationError } = await import('./errors');
    const errors: ValidationError[] = [];
    // Field values are read by dynamic key; the instance may be a SmrtObject
    // (no string index signature) or a plain record, so it is viewed as a
    // string-keyed record for the lookup.
    const record = instance as Record<string, unknown>;

    for (const rule of rules) {
      const value = record[rule.field];

      switch (rule.rule) {
        case 'required':
          if (value === null || value === undefined || value === '') {
            errors.push(ValidationError.requiredField(rule.field, className));
          }
          break;

        case 'min':
          // Casts mirror the historical loose comparison: the runtime relies on
          // JS abstract relational comparison, so casting only narrows types.
          if (
            value !== null &&
            value !== undefined &&
            (value as number) < (rule.value as number)
          ) {
            errors.push(
              ValidationError.rangeError(
                rule.field,
                value as number,
                rule.value as number,
                undefined,
              ),
            );
          }
          break;

        case 'max':
          if (
            value !== null &&
            value !== undefined &&
            (value as number) > (rule.value as number)
          ) {
            errors.push(
              ValidationError.rangeError(
                rule.field,
                value as number,
                undefined,
                rule.value as number,
              ),
            );
          }
          break;

        case 'minLength':
          if (
            value &&
            typeof value === 'string' &&
            value.length < (rule.value as number)
          ) {
            errors.push(
              ValidationError.invalidValue(
                rule.field,
                value,
                `string with minimum length ${rule.value}`,
              ),
            );
          }
          break;

        case 'maxLength':
          if (
            value &&
            typeof value === 'string' &&
            value.length > (rule.value as number)
          ) {
            errors.push(
              ValidationError.invalidValue(
                rule.field,
                value,
                `string with maximum length ${rule.value}`,
              ),
            );
          }
          break;

        case 'pattern':
          // Note: Creates regex on each validation call, trading runtime efficiency
          // for faster startup time (no closure compilation needed)
          if (value && typeof value === 'string') {
            const regex = new RegExp(rule.value as string);
            if (!regex.test(value)) {
              errors.push(
                ValidationError.invalidValue(
                  rule.field,
                  value,
                  `string matching pattern ${rule.value}`,
                ),
              );
            }
          }
          break;
      }
    }

    return errors;
  }

  /**
   * Build dependency graph from foreignKey relationships
   *
   * Returns a map where keys are class names and values are arrays
   * of class names that the key depends on (via foreignKey fields).
   *
   * @returns Map of class name to array of dependency class names
   * @example
   * ```typescript
   * const deps = ObjectRegistry.getDependencyGraph();
   * // { 'Order': ['Customer', 'Product'], 'Customer': [], 'Product': ['Category'] }
   * ```
   */
  static getDependencyGraph(): Map<string, string[]> {
    return _getDependencyGraph();
  }

  /**
   * Get initialization order for classes based on dependency graph
   *
   * Uses topological sort to ensure that classes are initialized in
   * an order that respects foreignKey dependencies (dependencies first).
   *
   * Foreign-key cycles (e.g. smrt-chat's ChatMessage.threadId -> ChatThread
   * and ChatThread.rootMessageId -> ChatMessage) are BROKEN rather than
   * treated as a fatal error: when a back-edge is encountered the recursion
   * stops there, so every class still appears in the returned order. The schema
   * creation planner then handles physical constraints per engine: SQLite
   * keeps cyclic constraints inline, PostgreSQL defers them until both tables
   * exist, and DuckDB refuses unsupported cycles with actionable guidance.
   * See issues #1333 and #2413.
   *
   * @returns Array of class names in initialization order. Every registered
   *   class appears exactly once; cycle back-edges are dropped from the
   *   ordering constraints.
   * @example
   * ```typescript
   * const order = ObjectRegistry.getInitializationOrder();
   * // ['Category', 'Product', 'Customer', 'Order']
   * // Tables are created in this order to avoid foreign key errors
   * ```
   */
  static getInitializationOrder(): string[] {
    const graph = ObjectRegistry.getDependencyGraph();
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const order: string[] = [];
    const cycleMembers = new Set<string>();

    function visit(className: string): void {
      // Back-edge: this class is already on the current DFS path, so following
      // it would close a foreign-key cycle. Break the cycle by stopping here
      // instead of throwing — the class is created earlier on the path and the
      // cyclic reference resolves once both tables exist (#1333).
      if (visiting.has(className)) {
        cycleMembers.add(className);
        return;
      }

      // Already processed
      if (visited.has(className)) {
        return;
      }

      visiting.add(className);

      // Visit all dependencies first
      const dependencies = graph.get(className) || [];
      for (const dep of dependencies) {
        visit(dep);
      }

      visiting.delete(className);
      visited.add(className);
      order.push(className);
    }

    // Visit all classes
    for (const className of graph.keys()) {
      if (!visited.has(className)) {
        visit(className);
      }
    }

    if (cycleMembers.size > 0) {
      // Informational only — cycles are handled, not fatal. Surfacing the
      // involved classes helps operators understand why strict FK ordering
      // could not be honored for these tables.
      logger.warn(
        `[ObjectRegistry] Foreign-key cycle(s) detected and broken for ordering: ${[
          ...cycleMembers,
        ].join(', ')}. Tables are created without strict cyclic ordering; ` +
          'the schema creation planner will apply engine-specific cycle handling.',
      );
    }

    return order;
  }

  /**
   * Build comprehensive relationship map from all field types
   *
   * Returns a map containing all relationships (foreignKey, oneToMany, manyToMany)
   * discovered in registered classes. This enables runtime relationship traversal
   * and eager/lazy loading of related objects.
   *
   * @returns Map of class name to array of relationship metadata
   * @example
   * ```typescript
   * const relationships = ObjectRegistry.getRelationshipMap();
   * // {
   * //   'Order': [
   * //     { sourceClass: 'Order', fieldName: 'customerId', targetClass: 'Customer',
   * //       type: 'foreignKey', options: { onDelete: 'restrict' } }
   * //   ],
   * //   'Customer': [
   * //     { sourceClass: 'Customer', fieldName: 'orders', targetClass: 'Order',
   * //       type: 'oneToMany', options: {} }
   * //   ]
   * // }
   * ```
   */
  static getRelationshipMap(): Map<string, RelationshipMetadata[]> {
    return _getRelationshipMap();
  }

  /** Resolve an FK target without changing its public display-name metadata. */
  static resolveRelationshipTarget(
    className: string,
    fieldName: string,
  ): string | null | undefined {
    return _resolveRelationshipTarget(className, fieldName);
  }

  /**
   * Get relationships for a specific class
   *
   * @param className - Name of the class to get relationships for
   * @returns Array of relationship metadata for the class
   * @example
   * ```typescript
   * const orderRelationships = ObjectRegistry.getRelationships('Order');
   * // [{ sourceClass: 'Order', fieldName: 'customerId', ... }]
   * ```
   */
  static getRelationships(className: string): RelationshipMetadata[] {
    const registered = ObjectRegistry.getClass(className);
    const key = registered?.qualifiedName || className;
    return _getRelationshipMap(key).get(key) || [];
  }

  /**
   * Get full inheritance chain for a class
   *
   * Returns array of registered ancestor class names from the oldest
   * registered ancestor down to the input class. Framework base classes
   * (`SmrtObject`, `SmrtClass`, `SmrtCollection`) are **NOT** included
   * because they are never registered — the walk terminates one step
   * before them.
   *
   * Chain entries are **qualified names** (`@package/name:ClassName`)
   * whenever the corresponding registration has one — i.e. for every
   * class loaded via a manifest or `@smrt()` decorator with a package
   * context. Classes registered without a package (some tests) fall
   * back to their simple name.
   *
   * Results are cached globally for performance (~100x faster than re-walking).
   *
   * @param className - Name of the registered class (simple or qualified)
   * @returns Array of class names from oldest registered ancestor to
   *   the input class, or empty array if not found
   * @example
   * ```typescript
   * const chain = ObjectRegistry.getInheritanceChain(
   *   '@happyvertical/smrt-content:BentleyContent',
   * );
   * // [
   * //   '@happyvertical/smrt-content:Content',
   * //   '@happyvertical/smrt-content:PraecoContent',
   * //   '@happyvertical/smrt-content:BentleyContent',
   * // ]
   * ```
   */
  static getInheritanceChain(
    className: string,
    pending?: RegisteredClass,
  ): string[] {
    // Delegate to the single source of truth in registry/inheritance-resolver.
    // The inline copy that used to live here drifted from the module (it lacked
    // the SmrtHierarchical `parentId` normalization in field merging), so the
    // duplication was removed (#1378). The module shares the same name-resolver
    // and shared-state helpers this class delegates to, so behavior is
    // identical aside from the drift fix.
    return _getInheritanceChain(className, pending);
  }

  /**
   * Get all fields including inherited ones from parent classes
   *
   * **Hybrid approach (v0.17+):**
   * - External packages: Use build-time merged fields from manifests
   * - Local classes: Use runtime merging by walking inheritance chain
   *
   * @param className - Name of the registered class
   * @returns Map of all fields (including inherited)
   */
  static async getAllFields(
    className: string,
  ): Promise<Map<string, RegisteredField>> {
    // Delegate to registry/inheritance-resolver (#1378). The inline copy
    // omitted the SmrtHierarchical `parentId` normalization the module applies,
    // so inherited self-FK fields could surface with the wrong shape. Removing
    // the duplicate keeps field merging consistent everywhere.
    const fields = await _getAllFields(className);
    // Runtime decorators keep presentation hints in _meta; manifests can
    // provide them top-level. Clone the public result without rewriting the
    // registry's merged descriptors or their schema/security metadata.
    return new Map(
      [...fields].map(([name, field]) => {
        const normalized = { ...field };
        for (const key of [
          'description',
          'descriptionKey',
          'labelKey',
        ] as const) {
          const isValid = (value: unknown) =>
            value === null ||
            (typeof value === 'string' &&
              (key === 'description' || value.trim().length > 0));
          const value = isValid(field[key]) ? field[key] : field._meta?.[key];
          if (typeof value === 'string' && isValid(value)) {
            normalized[key] = value;
          } else if (
            key !== 'description' &&
            (value === null ||
              (field[key] === undefined &&
                field._meta?.[key] === undefined &&
                Array.isArray(field._meta?.__statedOptions) &&
                field._meta.__statedOptions.includes(key)))
          ) {
            normalized[key] = null;
          } else {
            delete normalized[key];
          }
        }
        return [name, normalized];
      }),
    );
  }

  /**
   * Resolve one field redeclared by a child over its parent's declaration.
   *
   * Thin wrapper over the shared field-inheritance rule
   * (`schema/field-inheritance.ts`, #4940) via registry/inheritance-resolver.
   * Kept as a private static so existing reach-in tests (issue #841
   * field-merge coverage) still resolve it.
   */
  // biome-ignore lint/correctness/noUnusedPrivateClassMembers: reached in by issue #841 field-merge tests via `(ObjectRegistry as any).mergeFieldConfigs`; kept as the registry-side surface delegating to the shared resolver impl.
  private static mergeFieldConfigs(
    parentField: RegisteredField,
    childField: RegisteredField,
    fieldName: string,
  ): RegisteredField {
    return _mergeFieldConfigs(parentField, childField, fieldName);
  }

  /**
   * Get all methods including inherited ones from parent classes
   *
   * Walks the full inheritance chain and merges methods:
   * - Parent methods are added first
   * - Child methods override parent methods (no config merging for methods)
   *
   * Results are cached per-class for performance.
   *
   * **Note:** This is an async method that ensures manifests are loaded for external package classes.
   *
   * @param className - Name of the registered class
   * @returns Promise resolving to Map of all methods (own + inherited)
   * @example
   * ```typescript
   * // Given: Content → PraecoContent → BentleyContent
   * const allMethods = await ObjectRegistry.getAllMethods('BentleyContent');
   * // Includes: generateSummary() (from PraecoContent) + analyzeLocal() (from BentleyContent)
   * ```
   */
  static async getAllMethods(
    className: string,
  ): Promise<Map<string, MethodDefinition>> {
    // Delegate to registry/inheritance-resolver (#1378) — single source of
    // truth for inheritance-chain method merging.
    return _getAllMethods(className);
  }

  /**
   * Get complete metadata for a single object (convenience method)
   *
   * Returns all available metadata for an object in a single call, including:
   * - Class information
   * - Field definitions
   * - Configuration
   * - Schema definition
   * - Validators
   * - Relationships
   * - Tools (AI-callable methods)
   *
   * This is a convenience method that aggregates multiple registry queries
   * into a single comprehensive metadata object.
   *
   * @param className - Name of the class to get metadata for
   * @returns Complete metadata object or null if class not found
   * @example
   * ```typescript
   * const productMeta = ObjectRegistry.getObjectMetadata('Product');
   * if (productMeta) {
   *   console.log('Name:', productMeta.name);
   *   console.log('Table:', productMeta.schema.tableName);
   *   console.log('Fields:', productMeta.fields.size);
   *   console.log('API config:', productMeta.config.api);
   *   console.log('Relationships:', productMeta.relationships.length);
   * }
   * ```
   */
  static getObjectMetadata(className: string): ObjectMetadata | null {
    const registered = ObjectRegistry.findClass(className);
    if (!registered) {
      return null;
    }

    return ObjectRegistry.buildObjectMetadata(registered, className);
  }

  /**
   * Metadata for one already-resolved registration. `lookupName` is what the
   * relationship queries resolve the class by; callers holding a registration
   * pass its qualified name so a same-named class in another package is never
   * substituted.
   */
  private static buildObjectMetadata(
    registered: RegisteredClass,
    lookupName: string,
  ): ObjectMetadata {
    return {
      name: registered.name,
      constructor: registered.constructor,
      collectionConstructor: registered.collectionConstructor,
      config: registered.config,
      fields: new Map(registered.fields), // Return copy to prevent mutations
      methods: new Map(registered.methods), // Return copy to prevent mutations
      schema: registered.schema,
      validators: registered.validators || [],
      relationships: ObjectRegistry.getRelationships(lookupName),
      inverseRelationships: ObjectRegistry.getInverseRelationships(lookupName),
      tools: registered.tools,
    };
  }

  /**
   * Get metadata for all registered objects (convenience method)
   *
   * Returns comprehensive metadata for every registered object, combining
   * multiple registry queries into a single convenient data structure.
   *
   * This is particularly useful for:
   * - Admin dashboards showing all objects
   * - Documentation generation
   * - Schema visualization
   * - Debugging and introspection
   *
   * @returns Array of complete metadata objects for all registered classes
   * @example
   * ```typescript
   * const allMetadata = ObjectRegistry.getAllObjectMetadata();
   *
   * // Generate admin dashboard
   * for (const meta of allMetadata) {
   *   console.log(`${meta.name}:`);
   *   console.log(`  Table: ${meta.schema?.tableName}`);
   *   console.log(`  Fields: ${meta.fields.size}`);
   *   console.log(`  API: ${meta.config.api ? 'enabled' : 'disabled'}`);
   *   console.log(`  Relationships: ${meta.relationships.length}`);
   * }
   *
   * // Generate schema documentation
   * const schemaDoc = allMetadata.map(meta => ({
   *   name: meta.name,
   *   table: meta.schema?.tableName,
   *   fields: Array.from(meta.fields.entries()).map(([name, field]) => ({
   *     name,
   *     type: field.type,
   *     required: field._meta?.required || false
   *   })),
   *   relationships: meta.relationships.map(rel => ({
   *     field: rel.fieldName,
   *     target: rel.targetClass,
   *     type: rel.type
   *   }))
   * }));
   * ```
   */
  static getAllObjectMetadata(): ObjectMetadata[] {
    const allMetadata: ObjectMetadata[] = [];

    // Build each entry's metadata from the entry itself: resolving by simple
    // name would return the first of two same-named classes for both. One
    // entry per registration, as getQualifiedClassNames() does: a manifest
    // merge can leave a simple key and a qualified key pointing at the same
    // RegisteredClass, which is still one class.
    const seen = new Set<RegisteredClass>();
    for (const [key, entry] of ObjectRegistry.classes) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      allMetadata.push(
        ObjectRegistry.buildObjectMetadata(
          entry,
          entry.qualifiedName || entry.name || key,
        ),
      );
    }

    return allMetadata;
  }

  /**
   * Get inverse relationships (relationships where this class is the target)
   *
   * @param className - Name of the class to find inverse relationships for
   * @returns Array of relationship metadata where this class is the target
   * @example
   * ```typescript
   * const customerInverseRels = ObjectRegistry.getInverseRelationships('Customer');
   * // [{ sourceClass: 'Order', fieldName: 'customerId', targetClass: 'Customer', ... }]
   * ```
   */
  static getInverseRelationships(className: string): RelationshipMetadata[] {
    const allRelationships = ObjectRegistry.getRelationshipMap();
    const inverseRelationships: RelationshipMetadata[] = [];
    const visitedBuckets = new Set<RelationshipMetadata[]>();

    for (const [_sourceClass, relationships] of allRelationships) {
      if (visitedBuckets.has(relationships)) continue;
      visitedBuckets.add(relationships);
      for (const rel of relationships) {
        if (
          rel.targetQualifiedClass !== undefined
            ? rel.targetQualifiedClass ===
              (ObjectRegistry.getClass(className)?.qualifiedName ?? className)
            : rel.targetClass === className
        ) {
          inverseRelationships.push(rel);
        }
      }
    }

    return inverseRelationships;
  }

  /**
   * Names by which an instance of `className` can be referenced by an inverse
   * foreign key: its own (simple) class name plus every registered ancestor in
   * its inheritance chain.
   *
   * Used by oneToMany resolution so an STI subclass can resolve a relationship
   * declared on its base — the inverse `@foreignKey` is declared against the
   * base class name, while the runtime instance may be a subclass.
   *
   * @param className - Simple or qualified class name
   * @returns Set of names (simple and, where available, qualified) the
   *   instance is assignable to
   */
  static getSelfReferableNames(className: string): Set<string> {
    const names = new Set<string>([className]);
    const registered = ObjectRegistry.getClass(className);
    if (registered?.name) {
      names.add(registered.name);
    }
    if (registered?.qualifiedName) {
      names.add(registered.qualifiedName);
    }
    for (const ancestor of ObjectRegistry.getInheritanceChain(className)) {
      names.add(ancestor);
      const simple = ObjectRegistry.getClass(ancestor)?.name;
      if (simple) {
        names.add(simple);
      }
    }
    return names;
  }

  /**
   * Inverse relationships targeting `className` OR any (STI) ancestor it
   * inherits from.
   *
   * `getInverseRelationships` matches the target class name exactly. This
   * variant also matches inverse foreign keys declared against an ancestor,
   * so an STI subclass instance can resolve a `@oneToMany` declared on its
   * base — whose inverse `@foreignKey` points at the base class name.
   *
   * @param className - Name of the class to find inverse relationships for
   * @returns Relationship metadata whose target is the class or one of its
   *   registered ancestors
   */
  static getInverseRelationshipsForSelf(
    className: string,
  ): RelationshipMetadata[] {
    const names = ObjectRegistry.getSelfReferableNames(className);
    const result: RelationshipMetadata[] = [];
    const visitedBuckets = new Set<RelationshipMetadata[]>();
    for (const [, relationships] of ObjectRegistry.getRelationshipMap()) {
      if (visitedBuckets.has(relationships)) continue;
      visitedBuckets.add(relationships);
      for (const rel of relationships) {
        if (
          rel.targetQualifiedClass !== undefined
            ? rel.targetQualifiedClass !== null &&
              names.has(rel.targetQualifiedClass)
            : names.has(rel.targetClass)
        ) {
          result.push(rel);
        }
      }
    }
    return result;
  }

  /**
   * Get table inheritance strategy for a class
   *
   * Returns the table strategy (CTI or STI) for a class, with automatic
   * inheritance from parent classes. If not explicitly configured,
   * walks up the inheritance chain to find the strategy.
   *
   * **Strategy Inheritance:**
   * - Set once on base class, children inherit automatically
   * - Children can explicitly override (not recommended)
   * - Default is 'cti' if not found in hierarchy
   *
   * @param className - Name of the class to get strategy for
   * @returns 'cti' (Class Table Inheritance) or 'sti' (Single Table Inheritance)
   * @example
   * ```typescript
   * @smrt({ tableStrategy: 'sti' })
   * class Event extends SmrtObject { }
   *
   * @smrt() // Inherits 'sti'
   * class Meeting extends Event { }
   *
   * ObjectRegistry.getTableStrategy('Meeting'); // 'sti'
   * ObjectRegistry.getTableStrategy('Event'); // 'sti'
   * ```
   */
  static getTableStrategy(
    className: string,
    pending?: RegisteredClass,
  ): 'cti' | 'sti' {
    const registered = pending ?? ObjectRegistry.findClass(className);
    if (!registered) {
      return 'cti'; // Default for unregistered classes
    }

    // Explicit config wins
    if (registered.config?.tableStrategy) {
      return registered.config.tableStrategy;
    }

    // Inherit from ancestors
    const chain = ObjectRegistry.getInheritanceChain(className, pending);
    for (const ancestorName of chain) {
      const ancestor =
        pending && ancestorName === (pending.qualifiedName ?? pending.name)
          ? pending
          : ObjectRegistry.findClass(ancestorName);
      if (ancestor?.config?.tableStrategy) {
        return ancestor.config.tableStrategy;
      }
    }

    return 'cti'; // Default strategy
  }

  /**
   * Get the conflict columns for UPSERT operations on a class
   *
   * The conflict target is a property of the TABLE, resolved from its
   * schema-owning class — the STI root for a single-table hierarchy, the
   * class itself otherwise — so every class sharing a table upserts on the
   * same key the schema indexes. In order:
   *
   * 1. explicit `@smrt({ conflictColumns })` on the schema owner;
   * 2. `@report` classes: `[tenant column, ...group/bucket columns]`, or
   *    `['id']` when the report declares no grouping;
   * 3. a custom primary key (`@field({ primaryKey: true })`): the declared
   *    primary-key column(s) — the only unique key such a table has;
   * 4. the strategy default — CTI `['slug', 'context']`, STI
   *    `['slug', 'context', '_meta_type']` — led by the tenant column when
   *    the schema owner is tenant-scoped (#2360) or carries an undeclared
   *    `tenantId` field ({@link ObjectRegistry.getOwnershipTenantColumn}):
   *    tenant-owned rows are unique per tenant, and without the tenant column
   *    a second tenant's `save()` of the same natural key updated the first
   *    tenant's row through `DO UPDATE SET`.
   *
   * STI subclasses share a table, so the discriminator participates in
   * identity — two subtypes can coexist with the same (slug, context). The
   * matching unique index must exist in the live schema; if a deployment
   * carries a stale shape, `smrt db:migrate` swaps it in place (issue #1165,
   * #2360). NULL-tenant rows dedup through the SDK's null-aware upsert
   * (`IS NOT DISTINCT FROM`), see `schema/conflict-target.ts`.
   *
   * @param className - Name of the class to get conflict columns for
   * @returns Array of column names to use for conflict detection
   *
   * @example
   * ```typescript
   * // Junction table with custom conflict columns
   * @smrt({ conflictColumns: ['event_id', 'profile_id'] })
   * class EventParticipant extends SmrtObject {}
   *
   * ObjectRegistry.getConflictColumns('EventParticipant');
   * // Returns: ['event_id', 'profile_id']
   *
   * @smrt({ tenantScoped: true })
   * class Document extends SmrtObject {}
   *
   * ObjectRegistry.getConflictColumns('Document');
   * // Returns: ['tenant_id', 'slug', 'context']
   * ```
   */
  static getConflictColumns(
    className: string,
    pending?: RegisteredClass,
  ): string[] {
    if (!pending) ObjectRegistry.assertTenantScopedRegistrationValid(className);
    const registered = pending ?? ObjectRegistry.findClass(className);
    if (!registered) {
      return defaultConflictColumns('cti'); // Default for unregistered classes
    }

    // The table's key is the schema owner's key: for an STI hierarchy that
    // is the root, whatever class the caller named.
    const tableStrategy = ObjectRegistry.getTableStrategy(className, pending);
    const ownerName =
      tableStrategy === 'sti'
        ? ObjectRegistry.getSTIBase(className, pending)
        : null;
    const owner =
      ownerName && ownerName !== className
        ? (ObjectRegistry.findClass(ownerName) ?? registered)
        : registered;

    // A child may own a discriminator-scoped key on the shared table.
    if (registered !== owner && registered.config?.conflictColumns?.length) {
      return registered.config.conflictColumns;
    }

    // Explicit config wins
    if (owner.config?.conflictColumns) {
      return owner.config.conflictColumns;
    }

    if (owner.config?.report) {
      const reportConflictColumns = Array.from(owner.fields.entries())
        .filter(([, field]) => {
          const kind = field?._meta?.__report?.kind ?? field?.__report?.kind;
          return kind === 'group' || kind === 'bucket';
        })
        .map(([fieldName]) => toSnakeCase(fieldName));
      const tenantColumn = ObjectRegistry.getTenantColumn(className, pending);

      return reportConflictColumns.length > 0
        ? [...(tenantColumn ? [tenantColumn] : []), ...reportConflictColumns]
        : ['id'];
    }

    // A custom primary key replaces `id`/`slug`/`context` on the registry
    // schema path; the primary key is then the table's only unique key.
    const primaryKeyColumns = Array.from(owner.fields.entries())
      .filter(([, field]) => field?._meta?.primaryKey === true)
      .map(([fieldName]) => toSnakeCase(fieldName));
    if (primaryKeyColumns.length > 0) {
      return primaryKeyColumns;
    }

    return defaultConflictColumns(
      tableStrategy,
      ObjectRegistry.getOwnershipTenantColumn(className, pending),
    );
  }

  /**
   * Validate an unpublished declaration with the SAME ownership/conflict
   * resolvers used by saves. Pending declarations never enter the registry or
   * its inheritance caches, so rejection cannot publish invalid metadata.
   */
  static validateGeneratedRegistration(
    pending: RegisteredClass,
    declaredFields?: Iterable<string>,
    requireResolved = false,
  ): void {
    const key = pending.qualifiedName ?? pending.name;
    let inherited = new Map<string, RegisteredField>();
    try {
      const parent = pending.generatedParentConstructor
        ? ObjectRegistry.getClassByConstructor(
            pending.generatedParentConstructor,
          )
        : pending.extends
          ? findClassStrict(pending.extends, pending.packageName)
          : undefined;
      if (parent) inherited = getEffectiveFieldsSync(parent);
    } catch (error) {
      // Keep main's deferred ambiguous-parent diagnostic for declarations with
      // no own generated fields. Ancestry reads still refuse before any save;
      // never select an arbitrary same-named parent to validate against.
      if (
        error instanceof ConfigurationError &&
        error.code === 'CONFIG_AMBIGUOUS_CLASS' &&
        ![...pending.fields.values()].some(
          (field) => generatedExpression(field) !== undefined,
        )
      )
        return;
      throw error;
    }
    const effective = new Map([...inherited, ...pending.fields]);
    if (
      ![...effective.values()].some(
        (field) => generatedExpression(field) !== undefined,
      )
    )
      return;
    const chain = ObjectRegistry.getInheritanceChain(key, pending);
    const oldest =
      chain[0] === key ? pending : ObjectRegistry.findClass(chain[0]);
    if (
      requireResolved &&
      oldest?.extends &&
      !['SmrtObject', 'SmrtClass', 'SmrtCollection'].includes(oldest.extends) &&
      !(oldest.generatedParentConstructor
        ? ObjectRegistry.getClassByConstructor(
            oldest.generatedParentConstructor,
          )
        : findClassStrict(oldest.extends, oldest.packageName))
    ) {
      throw new GeneratedFieldError(
        `${key}: generated-field ancestry unresolved (${oldest.extends})`,
      );
    }
    if (requireResolved) {
      // Validate each declaration too: an effective field map alone hides a
      // forbidden override by an intermediate class beneath this reader.
      for (const ancestorKey of chain) {
        if (ancestorKey === key) continue;
        const ancestor = ObjectRegistry.findClass(ancestorKey);
        if (ancestor?.generatedFields)
          this.validateGeneratedRegistration(ancestor);
      }
    }
    const owners = new Set<string>();
    for (const ancestor of chain) {
      const column = ObjectRegistry.getOwnershipTenantColumn(
        ancestor,
        ancestor === key ? pending : undefined,
      );
      if (column) owners.add(column);
    }
    try {
      validateGeneratedFields(effective, pending.tenantScopedConfig?.field, {
        inheritedFields: inherited,
        declaredFields: declaredFields ? new Set(declaredFields) : undefined,
        ownershipColumns: [...owners],
        conflictColumns: ObjectRegistry.getConflictColumns(key, pending),
      });
    } catch (error) {
      if (error instanceof GeneratedFieldError)
        throw new GeneratedFieldError(
          `${key}: ${error.message}`,
          error.code,
          error.details?.field as string | undefined,
        );
      throw error;
    }
  }

  /** Subtypes with their own partial unique conflict index. */
  static getSTIConflictOverrides(className: string): string[] {
    if (ObjectRegistry.getTableStrategy(className) !== 'sti') return [];
    const root = ObjectRegistry.getSTIBase(className);
    if (!root) return [];
    return ObjectRegistry.getDescendants(root)
      .filter((name) =>
        Boolean(
          ObjectRegistry.findClass(name)?.config?.conflictColumns?.length,
        ),
      )
      .sort();
  }

  /** SQL predicate shared by partial conflict indexes and atomic insert targets. */
  static getConflictPredicate(className: string): string | undefined {
    const overrides = ObjectRegistry.getSTIConflictOverrides(className);
    const qualified =
      ObjectRegistry.findClass(className)?.qualifiedName ?? className;
    const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
    if (overrides.includes(qualified))
      return `_meta_type = ${quote(qualified)}`;
    return overrides.length
      ? overrides.map((name) => `_meta_type <> ${quote(name)}`).join(' AND ')
      : undefined;
  }

  /**
   * The column that owns a table's rows for natural-key identity: the
   * declared tenant column ({@link ObjectRegistry.getTenantColumn}), else
   * `tenant_id` when the schema owner has a `tenantId` field but declares no
   * tenancy — the shape a consumer registers with the tenancy interceptor at
   * runtime. The default conflict target and unique index lead with it, so a
   * second tenant's same-slug row is a second row rather than an upsert onto
   * the first tenant's. See `resolveOwnershipTenantColumn()`.
   *
   * @param className - Name of the class (simple or qualified)
   * @returns The snake_case ownership column, or `undefined`
   */
  static getOwnershipTenantColumn(
    className: string,
    pending?: RegisteredClass,
  ): string | undefined {
    const declared = ObjectRegistry.getTenantColumn(className, pending);
    const registered = pending ?? ObjectRegistry.findClass(className);
    if (!registered) return declared;
    const ownerName =
      ObjectRegistry.getTableStrategy(className, pending) === 'sti'
        ? ObjectRegistry.getSTIBase(className, pending)
        : null;
    const owner =
      ownerName && ownerName !== className
        ? (ObjectRegistry.findClass(ownerName) ?? registered)
        : registered;
    return resolveOwnershipTenantColumn(declared, (columnName) =>
      [...owner.fields.entries()].some(
        ([fieldName, field]) =>
          field?.type !== 'oneToMany' &&
          field?.type !== 'manyToMany' &&
          toSnakeCase(fieldName) === columnName,
      ),
    );
  }

  /**
   * Every typed reference (`@foreignKey` / `@crossPackageRef`) that points at
   * `className`, resolved the same way `SmrtObject.delete()` resolves them for
   * cascades: the referencing class, its table and column, and the resolved
   * `onDelete` action. Use it to re-point references before replacing one row
   * with another (a tag merge) instead of letting a delete cascade them away.
   *
   * @param className - Name of the referenced class (simple or qualified)
   */
  static getIncomingReferences(className: string): Array<{
    className: string;
    tableName: string;
    column: string;
    onDelete: string;
  }> {
    return buildCascadePlan(ObjectRegistry, className).references.map(
      (reference) => ({
        className: reference.className,
        tableName: reference.tableName,
        column: reference.column,
        onDelete: reference.action,
      }),
    );
  }

  /**
   * Runtime ownership-column sources (see
   * {@link ObjectRegistry.registerOwnershipColumnSource}).
   */
  private static ownershipColumnSources = new Set<
    (qualifiedName: string) => readonly string[] | undefined
  >();

  /**
   * Register a source of RUNTIME ownership columns: columns that record a
   * row's owner for a class whose manifest does not say so — the tenancy
   * package's `registerTenantScopedClass('Team', { field: 'organizationId' })`
   * is the canonical producer.
   *
   * Core reads these to protect ownership on save and record audit ownership
   * ({@link ObjectRegistry.getOwnershipColumns}); they never change the
   * conflict target or the schema, which are build-time contracts a runtime
   * registration cannot alter without breaking `ON CONFLICT` binding. The
   * source is consulted on every lookup, so registrations that bind later (a
   * selector registered before its class) or are removed take effect
   * immediately.
   *
   * @param source - maps a qualified class name to its runtime ownership
   *   columns (snake_case), or `undefined` when it has none
   * @returns a disposer that removes the source
   */
  static registerOwnershipColumnSource(
    source: (qualifiedName: string) => readonly string[] | undefined,
  ): () => void {
    ObjectRegistry.ownershipColumnSources.add(source);
    return () => {
      ObjectRegistry.ownershipColumnSources.delete(source);
    };
  }

  /**
   * Every column that records a row's owner for natural-key save protection:
   * `tenant_id`, the declared tenant column, each `@tenantId`-marked field's
   * column, and every runtime ownership column a registered source reports
   * ({@link ObjectRegistry.registerOwnershipColumnSource}) — so a runtime
   * tenancy registration on a custom field (`organizationId`) is compared like
   * `tenant_id`.
   *
   * @param className - Name of the class (simple or qualified)
   */
  static getOwnershipColumns(className: string): Set<string> {
    const columns = new Set<string>(['tenant_id']);
    const declared = ObjectRegistry.getTenantColumn(className);
    if (declared) columns.add(declared);
    for (const [name, field] of ObjectRegistry.getFields(className)) {
      if (
        field.__tenancy?.isTenantIdField ||
        field._meta?.__tenancy?.isTenantIdField
      ) {
        columns.add(toSnakeCase(name));
      }
    }
    for (const column of ObjectRegistry.getRuntimeOwnershipColumns(className)) {
      columns.add(column);
    }
    return columns;
  }

  /** Runtime ownership sources only; fresh, qualified and independent of schema/conflict targets. */
  static getRuntimeOwnershipColumns(className: string): Set<string> {
    const columns = new Set<string>();
    const registered = ObjectRegistry.findClass(className);
    const qualifiedName = registered?.qualifiedName ?? className;
    for (const source of ObjectRegistry.ownershipColumnSources) {
      for (const column of source(qualifiedName) ?? []) {
        if (column) columns.add(column);
      }
    }
    return columns;
  }

  /**
   * The tenant column of the table a class writes to, or `undefined` when its
   * schema owner (the STI root for a single-table hierarchy, the class itself
   * otherwise) is not tenant-scoped (#2360).
   *
   * Resolved from the owner's normalized `tenantScoped` configuration
   * using precedence: explicit `@smrt`, a manifest (including a silent
   * manifest), `@TenantScoped()` reconciliation, then marked-field fallback.
   * It never reads the standalone tenancy registry, so schema generation and
   * `getConflictColumns()` agree before any interceptor is enabled.
   *
   * @param className - Name of the class (simple or qualified)
   * @returns The snake_case tenant column name, e.g. `tenant_id`
   */
  static getTenantColumn(
    className: string,
    pending?: RegisteredClass,
  ): string | undefined {
    if (!pending) ObjectRegistry.assertTenantScopedRegistrationValid(className);
    const registered = pending ?? ObjectRegistry.findClass(className);
    if (!registered) return undefined;
    const ownerName =
      ObjectRegistry.getTableStrategy(className, pending) === 'sti'
        ? ObjectRegistry.getSTIBase(className, pending)
        : null;
    const owner =
      ownerName && ownerName !== className
        ? (ObjectRegistry.findClass(ownerName) ?? registered)
        : registered;
    return resolveTenantColumn(
      owner.tenantScopedConfig?.field,
      (fieldName) => owner.fields.has(fieldName),
      toSnakeCase,
    );
  }

  /**
   * Get the tenant scoping configuration for a class (Issue #688)
   *
   * Returns the normalized tenant scoping configuration if the class
   * was registered with `tenantScoped: true` or a tenantScoped config object.
   *
   * @param className - Name of the class to check
   * @returns Tenant scoping config or undefined if not tenant-scoped
   *
   * @example
   * ```typescript
   * @smrt({ tenantScoped: true })
   * class Document extends SmrtObject { }
   *
   * const config = ObjectRegistry.getTenantScopedConfig('Document');
   * // { mode: 'required', field: 'tenantId', autoFilter: true, autoPopulate: true, allowSuperAdminBypass: false }
   * ```
   */
  static getTenantScopedConfig(
    className: string,
  ): RegisteredClass['tenantScopedConfig'] | undefined {
    ObjectRegistry.assertTenantScopedRegistrationValid(className);
    const registered = ObjectRegistry.findClass(className);
    if (!registered) return undefined;
    const key = registered.qualifiedName || registered.name || className;

    if (ObjectRegistry.getTableStrategy(key) === 'sti') {
      const stiBaseName = ObjectRegistry.getSTIBase(key);
      const stiBaseReg = stiBaseName
        ? ObjectRegistry.findClass(stiBaseName)
        : undefined;
      const chain = ObjectRegistry.getInheritanceChain(key);
      let nearestScopedAncestor: RegisteredClass | undefined;
      let sawOptOut = registered.config?.tenantScoped === false;
      for (let i = chain.length - 2; i >= 0; i--) {
        const ancestorName = chain[i];
        ObjectRegistry.assertTenantScopedRegistrationValid(ancestorName);
        const ancestor = ObjectRegistry.findClass(ancestorName);
        if (ancestor?.config?.tenantScoped === false) {
          sawOptOut = true;
        }
        if (ancestor?.tenantScopedConfig && !nearestScopedAncestor) {
          nearestScopedAncestor = ancestor;
        }
        // Stop at the STI root: separate-table ancestors above `stiBase` do not
        // share storage with this STI family.
        if (stiBaseReg && ancestor === stiBaseReg) {
          break;
        }
      }
      if (nearestScopedAncestor?.tenantScopedConfig) {
        if (sawOptOut) {
          throw new ConfigurationError(
            `STI subclass '${key}' cannot set or inherit tenantScoped: false when shared-table ancestor '${nearestScopedAncestor.qualifiedName || nearestScopedAncestor.name}' is tenant-scoped.`,
            'CONFIG_STI_MIXED_TENANCY',
          );
        }
        if (!registered.tenantScopedConfig) {
          return { ...nearestScopedAncestor.tenantScopedConfig };
        }
      }
    }

    return registered.tenantScopedConfig;
  }

  /**
   * Refuse an object whose generated manifest silently contradicts its exact
   * runtime `@TenantScoped()` declaration. This remains observable after a
   * caller catches the registration-time error, so no global conflict target
   * or interceptor path can be used from the partially loaded class.
   */
  static assertTenantScopedRegistrationValid(className: string): void {
    const registered = ObjectRegistry.findClass(className);
    if (
      registered?.tenantScopedConfigSource ===
      'invalid-runtime-manifest-conflict'
    ) {
      throw new ConfigurationError(
        `Manifest for '${registered.qualifiedName || registered.name}' omits or disables tenantScoped but its runtime constructor is decorated with @TenantScoped(). Regenerate the manifest so tenancy schema and runtime enforcement agree.`,
        'CONFIG_TENANT_MANIFEST_CONFLICT',
      );
    }
  }

  /**
   * Reconcile an external class-level tenancy declaration without allowing it
   * to replace explicit core or manifest policy. Before `@smrt()` runs, carry
   * the declaration through the marked tenant field so registration consumes it
   * in either class-decorator order.
   */
  static reconcileTenantScopedConfig(
    ctor: Function,
    config: NonNullable<RegisteredClass['tenantScopedConfig']>,
  ): void {
    ObjectRegistry.constructorTenantScopedDeclarations.set(ctor, { ...config });
    const registered = ObjectRegistry.getClassByConstructor(
      ctor as SmrtObjectConstructor,
    );
    if (registered) {
      if (
        registered.tenantScopedConfigSource ===
        'invalid-runtime-manifest-conflict'
      ) {
        throw new ConfigurationError(
          `Manifest for '${registered.qualifiedName || registered.name}' omits or disables tenantScoped but its runtime constructor is decorated with @TenantScoped(). Regenerate the manifest so tenancy schema and runtime enforcement agree.`,
          'CONFIG_TENANT_MANIFEST_CONFLICT',
        );
      }
      if (
        registered.tenantScopedConfigSource === 'manifest' &&
        !registered.tenantScopedConfig
      ) {
        registered.tenantScopedConfigSource =
          'invalid-runtime-manifest-conflict';
        throw new ConfigurationError(
          `Manifest for '${registered.qualifiedName || registered.name}' omits or disables tenantScoped but its runtime constructor is decorated with @TenantScoped(). Regenerate the manifest so tenancy schema and runtime enforcement agree.`,
          'CONFIG_TENANT_MANIFEST_CONFLICT',
        );
      }
      if (
        registered.tenantScopedConfigSource === 'explicit' ||
        registered.tenantScopedConfigSource === 'manifest'
      ) {
        return;
      }
      registered.tenantScopedConfig = { ...config };
      applyRuntimeOverrides();
      registered.tenantScopedConfigSource = 'tenant-decorator';
      ensureTenantScopedField(registered.fields, registered.tenantScopedConfig);
      // Schema assembly reads the registered fields on every generation pass;
      // invalidate all inherited-field caches that can otherwise retain the
      // pre-injection shape (including descendants).
      _invalidateInheritanceEntries(registered);
      return;
    }

    const reconcileDeclaration = (
      decorators: Map<string, FieldDecoratorOptions> | undefined,
    ): boolean => {
      if (!decorators) return false;
      for (const [fieldName, fieldOptions] of decorators) {
        const tenancy = fieldOptions.__tenancy as
          | { isTenantIdField?: unknown; [key: string]: unknown }
          | undefined;
        if (tenancy?.isTenantIdField !== true) continue;
        decorators.set(fieldName, {
          ...fieldOptions,
          __tenancy: { ...tenancy, ...config, isTenantIdField: true },
        });
        return true;
      }
      return false;
    };

    // The constructor store drives registration. Mirror to the legacy
    // string-keyed view only for its established public inspection contract;
    // subsequent registration overlays the exact constructor metadata.
    reconcileDeclaration(ObjectRegistry.constructorFieldDecorators.get(ctor));
    // Legacy callers can only provide a simple-name declaration. They keep
    // the historic behavior; decorator paths overlay the exact metadata above.
    reconcileDeclaration(ObjectRegistry.fieldDecorators.get(ctor.name));
  }

  /**
   * Check if a class is tenant-scoped (Issue #688)
   *
   * @param className - Name of the class to check
   * @returns true if the class has tenantScoped configuration
   */
  static isTenantScoped(className: string): boolean {
    return ObjectRegistry.getTenantScopedConfig(className) !== undefined;
  }

  /**
   * Get the base class for an STI hierarchy
   *
   * Walks up the inheritance chain to find the first class configured
   * with `tableStrategy: 'sti'`. This is the class that owns the shared table.
   *
   * **Returns:**
   * - The base class's **qualified name** (`@package/name:ClassName`) when
   *   the registration has one — same convention as
   *   `getInheritanceChain`. Falls back to the simple name only for
   *   registrations without a package context (some test classes).
   * - `null` if the class uses CTI strategy.
   *
   * Accepts either a simple or a qualified name on input.
   *
   * @param className - Name of the class to find STI base for
   * @returns Qualified base class name or null if CTI
   * @example
   * ```typescript
   * @smrt({ tableStrategy: 'sti' })
   * class Event extends SmrtObject { }
   *
   * @smrt()
   * class Meeting extends Event { }
   *
   * ObjectRegistry.getSTIBase('@happyvertical/smrt-events:Meeting');
   * // '@happyvertical/smrt-events:Event'
   * ObjectRegistry.getSTIBase('@happyvertical/smrt-events:Event');
   * // '@happyvertical/smrt-events:Event'
   * ```
   */
  static getSTIBase(
    className: string,
    pending?: RegisteredClass,
  ): string | null {
    const strategy = ObjectRegistry.getTableStrategy(className, pending);
    if (strategy === 'cti') {
      return null; // Not using STI
    }

    // Find the OLDEST/ROOT class in the chain with explicit tableStrategy: 'sti'
    // (Issue #703 fix: don't rely on tableName matching)
    //
    // In multi-level STI hierarchies (e.g., Council → Organization → Profile),
    // we need to return the oldest ancestor (Profile), not the first one found (Organization)
    //
    // IMPORTANT: Don't rely on tableName matching because:
    // 1. STI subclasses loaded from external manifests may have tableName: null
    // 2. registerFromManifest() derives a tableName from class name when null
    // 3. This causes tableName mismatch ('meetings' vs 'events')
    // 4. Instead, find the oldest ancestor with EXPLICIT tableStrategy: 'sti'
    //
    // R5-canon: chain entries are qualified names (when the class has a
    // package context), so the returned STI base is also qualified —
    // ambiguity across packages with same-simple-name STI roots is gone.
    const chain = ObjectRegistry.getInheritanceChain(className, pending);

    // Walk the chain (ordered [root, ..., className]) to find oldest STI base
    for (const ancestorName of chain) {
      const ancestor =
        pending && ancestorName === (pending.qualifiedName ?? pending.name)
          ? pending
          : ObjectRegistry.findClass(ancestorName);
      if (!ancestor) continue;

      // Check if this ancestor EXPLICITLY declares tableStrategy: 'sti'
      // (not inherited via getTableStrategy(), but set directly in config)
      if (ancestor.config?.tableStrategy === 'sti') {
        // Found the OLDEST ancestor with explicit STI - this is the base
        // All descendants inherit from this table regardless of their tableName
        return ancestor.qualifiedName ?? ancestor.name;
      }
    }

    // If no explicit STI ancestor found but we detected STI strategy,
    // this class is its own STI base (it must have declared tableStrategy: 'sti').
    // Return its qualified name when available.
    const self = pending ?? ObjectRegistry.findClass(className);
    return self?.qualifiedName ?? self?.name ?? className;
  }

  /**
   * Get all descendant classes of a base class
   *
   * Returns all registered classes that inherit from the specified base class.
   * Uses the `extends` field from manifest to build the descendant tree.
   *
   * **Use cases:**
   * - Schema generation: Aggregate fields from all children for STI table
   * - Polymorphic queries: Find all types to instantiate
   * - Documentation: Show class hierarchy
   *
   * Accepts either a simple or a qualified name on input. The returned
   * descendant names are **qualified** (`@package/name:ClassName`) when
   * the registration has one — same convention as `getInheritanceChain`
   * and `getSTIBase`.
   *
   * @param className - Name of the base class (simple or qualified)
   * @returns Array of qualified descendant class names (direct and indirect)
   * @example
   * ```typescript
   * @smrt({ tableStrategy: 'sti' })
   * class Event extends SmrtObject { }
   *
   * @smrt()
   * class Meeting extends Event { }
   *
   * @smrt()
   * class HockeyGame extends Event { }
   *
   * ObjectRegistry.getDescendants('@happyvertical/smrt-events:Event');
   * // [
   * //   '@happyvertical/smrt-events:Meeting',
   * //   '@happyvertical/smrt-events:HockeyGame',
   * // ]
   * ```
   */
  static getDescendants(className: string): string[] {
    const descendants: string[] = [];
    // main: dedup by RegisteredClass identity so a class registered under
    // multiple map keys (simple + qualified) is only emitted once.
    const seenRegistrations = new Set<RegisteredClass>();

    // R5-canon: inheritance chains are emitted with qualified names when
    // available, so the comparison against `className` must accept either
    // a qualified or simple input from the caller. Resolve once up-front
    // to whichever form actually appears in the chain.
    const target = ObjectRegistry.findClass(className);
    const targetKey = target?.qualifiedName ?? target?.name ?? className;

    // Find all classes that extend the given class
    for (const [_key, childClass] of ObjectRegistry.classes) {
      // main: skip classes already visited under another map key so the same
      // descendant isn't pushed twice (simple + qualified registrations point
      // at the same RegisteredClass object).
      if (seenRegistrations.has(childClass)) {
        continue;
      }
      seenRegistrations.add(childClass);

      // R5-canon: compare and emit qualified-when-available names so the
      // chain membership test (the chain holds qualified names) and the
      // returned descendants stay unambiguous across packages.
      const childKey = childClass.qualifiedName ?? childClass.name ?? _key;
      if (childKey === targetKey) continue;

      const chain = ObjectRegistry.getInheritanceChain(childKey);
      if (
        chain.includes(targetKey) ||
        target?.replacedQualifiedNames?.some((name) => chain.includes(name))
      ) {
        descendants.push(childKey);
      }
    }

    return descendants;
  }

  // ============================================================================
  // Embedding Configuration Methods
  // ============================================================================

  /**
   * Get embedding configuration for a class
   *
   * Returns the class-specific embedding config if embeddings are enabled.
   * This includes the fields to embed, provider override, and generation options.
   *
   * @param className - Name of the class to get embedding config for
   * @returns Class embedding config or undefined if not configured
   * @example
   * ```typescript
   * @smrt({
   *   embeddings: {
   *     fields: ['title', 'body'],
   *     autoGenerate: true
   *   }
   * })
   * class Article extends SmrtObject { }
   *
   * const config = ObjectRegistry.getEmbeddingConfig('Article');
   * // { fields: ['title', 'body'], autoGenerate: true }
   * ```
   */
  static getEmbeddingConfig(
    className: string,
  ): ClassEmbeddingConfig | undefined {
    return _getEmbeddingConfig(className);
  }

  /**
   * Check if a class has embeddings enabled
   *
   * @param className - Name of the class to check
   * @returns True if the class has embedding configuration
   * @example
   * ```typescript
   * if (ObjectRegistry.hasEmbeddings('Article')) {
   *   await article.generateEmbeddings();
   * }
   * ```
   */
  static hasEmbeddings(className: string): boolean {
    return _hasEmbeddings(className);
  }

  /**
   * Get all registered classes that have embeddings enabled
   *
   * @returns Array of class names with embedding configuration
   * @example
   * ```typescript
   * const embeddableClasses = ObjectRegistry.getEmbeddingClasses();
   * // ['Article', 'Profile', 'Event']
   * ```
   */
  static getEmbeddingClasses(): string[] {
    return _getEmbeddingClasses();
  }

  /**
   * Get project-level embedding configuration
   *
   * Returns the global embedding settings from smrt.config (or defaults).
   * These settings apply to all classes unless overridden at the class level.
   *
   * @returns Project embedding configuration with defaults applied
   * @example
   * ```typescript
   * const projectConfig = ObjectRegistry.getProjectEmbeddingConfig();
   * // {
   * //   dimensions: 768,
   * //   provider: 'local',
   * //   localModel: 'Xenova/bge-base-en-v1.5',
   * //   aiModel: 'text-embedding-3-small',
   * //   fallbackToAI: false
   * // }
   * ```
   */
  static getProjectEmbeddingConfig(): ProjectEmbeddingConfig {
    return _getProjectEmbeddingConfig();
  }

  /**
   * Resolve complete embedding configuration for a class
   *
   * Merges project-level config with class-level overrides.
   * Returns undefined if the class doesn't have embeddings enabled.
   *
   * @param className - Name of the class to resolve config for
   * @returns Fully resolved embedding config or undefined
   * @example
   * ```typescript
   * const config = ObjectRegistry.resolveEmbeddingConfig('Article');
   * // Merges project defaults with class-specific settings
   * // {
   * //   fields: ['title', 'body'],
   * //   dimensions: 768,
   * //   provider: 'local',
   * //   localModel: 'Xenova/bge-base-en-v1.5',
   * //   autoGenerate: true,
   * //   regenerateOnChange: true,
   * //   ...
   * // }
   * ```
   */
  static resolveEmbeddingConfig(
    className: string,
  ): ResolvedEmbeddingConfig | undefined {
    return _resolveEmbeddingConfig(className);
  }

  /**
   * Resolve the effective collection read-cache config for a class (issue #1498)
   *
   * Walks the inheritance chain nearest-first so an STI base class opt-in
   * covers its children, while a child can opt back out with `cache: false`.
   *
   * @param className - Simple or qualified class name
   * @returns Effective cache config, or undefined when caching is not opted in
   */
  static resolveCollectionCacheConfig(
    className: string,
  ): CollectionCacheConfig | undefined {
    return _resolveCollectionCacheConfig(className);
  }
}

/** Whether `ctor` directly extends a framework base, i.e. is its own STI base. */
function isOwnStiBase(ctor: unknown): boolean {
  const parent = Object.getPrototypeOf(ctor) as { name?: string } | null;
  return (
    !parent?.name || parent.name === 'SmrtObject' || parent.name === 'SmrtClass'
  );
}

/** Whether a registered ancestor of `ctor` uses single-table inheritance. */
function extendsStiClass(ctor: unknown): boolean {
  for (
    let parent = Object.getPrototypeOf(ctor);
    parent && parent !== Function.prototype;
    parent = Object.getPrototypeOf(parent)
  ) {
    const registered = ObjectRegistry.getClassByConstructor(
      parent as typeof SmrtObject,
    );
    if (registered?.config?.tableStrategy === 'sti') return true;
  }
  return false;
}

/**
 * Registers a `SmrtObject` or `SmrtCollection` subclass with the global `ObjectRegistry`.
 *
 * This decorator is the primary entry point for the SMRT framework. Applying it to a class:
 *
 * 1. Captures the original class name before minification and stores it as the
 *    `SMRT_TABLE_NAME` static property — ensuring table names are stable in production builds.
 * 2. Registers class metadata (fields, schema, config) in the singleton `ObjectRegistry`.
 * 3. Enables automatic code generation: REST API endpoints (`api`), CLI commands (`cli`),
 *    and MCP server tools (`mcp`) are generated at build time from the registered config.
 * 4. Activates lifecycle hooks (`hooks.beforeSave`, `hooks.afterDelete`, etc.).
 * 5. Configures AI-callable methods exposed to `is()` / `do()` via function calling (`ai`).
 * 6. Enables automatic vector embedding generation (`embeddings`).
 *
 * `SmrtCollection` subclasses do **not** require `@smrt()` for `Collection.create()`
 * or build-time scanner discovery (`SmrtCollection` auto-registers on first
 * construction and the scanner discovers undecorated collection subclasses
 * automatically). Add `@smrt()` to a `SmrtCollection` subclass only when you
 * need eager module-load registration (so `ObjectRegistry.getCollection('Item')`
 * resolves your subclass before `MyCollection.create()` runs) or collection-level
 * surface/action overrides.
 *
 * For Single Table Inheritance (STI), set `tableStrategy: 'sti'` on the base class only.
 * Child classes inherit the strategy automatically.
 *
 * @param config - Optional configuration for the class. All fields are optional; defaults
 *   are derived from the class name and framework conventions.
 * @returns A class decorator that registers the class (wrapping `SmrtObject`
 *   subclasses so constructor `options` survive ES2022 field initializers)
 *
 * @example
 * ```typescript
 * // Basic usage — convention-based defaults
 * @smrt()
 * class Product extends SmrtObject {
 *   @field({ required: true, requiredFor: 'identity' })
 *   name: string = '';
 *   priceMinor: number = 0; // 0 → INTEGER column (minor units)
 *   taxRate: number = 0.0; // 0.0 → DECIMAL column
 * }
 *
 * // Paired collection (`@smrt()` is optional; add only for eager registration or surface config)
 * class Products extends SmrtCollection<Product> {
 *   static readonly _itemClass = Product;
 * }
 *
 * // STI base class
 * @smrt({ tableStrategy: 'sti' })
 * class Content extends SmrtObject {
 *   title: string = '';
 * }
 *
 * // STI child — inherits strategy, adds @meta() fields stored in _meta_data JSON
 * @smrt()
 * class Article extends Content {
 *   @meta() wordCount: number = 0;
 * }
 *
 * // Restrict generated API surface
 * @smrt({ api: { exclude: ['delete'] }, mcp: true, cli: false })
 * class Invoice extends SmrtObject {}
 *
 * // Junction/upsert table with natural key
 * @smrt({ conflictColumns: ['event_id', 'profile_id'] })
 * class EventParticipant extends SmrtObject {
 *   eventId: string = '';
 *   profileId: string = '';
 * }
 * ```
 *
 * @see {@link SmartObjectConfig} for all available configuration options
 * @see {@link field} / {@link meta} / {@link foreignKey} for field decorators
 */
export function smrt(config: SmartObjectConfig = {}) {
  // The `(...args: any[])` spread is the idiomatic class-decorator constraint
  // (every class constructor — including ones with specific parameter lists —
  // must satisfy it), so it is left as-is. Only the instance/return type is
  // narrowed from `any` to `object`.
  // biome-ignore lint/suspicious/noExplicitAny: `(...args: any[])` is the idiomatic class-decorator constraint — every class constructor (incl. specific param lists) must satisfy it; `unknown[]`/`never[]` would reject concrete ctors. S4 #1579.
  return <T extends abstract new (...args: any[]) => object>(
    ctor: T,
    decoratorContext?: ClassDecoratorContext<T>,
  ): T => {
    // Check if this is a SmrtCollection class
    const isCollection = ctor.prototype instanceof SmrtCollection;

    // `replaceParent: false` would keep a same-named subclass registered
    // next to its parent; generation refuses it on any entry (#5143), so the
    // decorator refuses it on a collection too, before the class's pending
    // field registrations, the item or any collection binding change.
    if (isCollection && config.replaceParent === false) {
      throw sameNameCoexistenceUnsupported(
        config.name ?? ctor.name,
        (Object.getPrototypeOf(ctor) as { name?: string })?.name ||
          'the class it extends',
      );
    }

    applyPendingDecoratorRegistrations(ctor, decoratorContext);

    if (isCollection) {
      // Handle SmrtCollection registration. `_itemClass` is the paired model
      // constructor declared statically on the collection subclass; it is read
      // through a documented `unknown` view since the decorator's generic
      // constructor type does not surface it.
      const itemClass = (ctor as unknown as { _itemClass?: typeof SmrtObject })
        ._itemClass;
      if (itemClass) {
        // Register the item class (SmrtObject) with metadata
        // For STI: Check if this class uses STI and get the base class's table name
        let tableName = config.tableName;

        if (!tableName) {
          // Check if this class or any parent uses STI.
          // R5-canon: resolve the item class to its qualified
          // registration first, then pass that qualified key to
          // `getSTIBase` / `getTableStrategy` so a colliding simple
          // name in another package can't yield the wrong base.
          // Falls back to the simple name when no registration exists
          // yet. Feeding a qualified string straight into
          // `classnameToTablename` would yield a garbled identifier —
          // route through the registered class's actual `schema.tableName`
          // when present.
          const itemReg = ObjectRegistry.getClassByConstructor(itemClass);
          const itemClassName =
            itemReg?.name ?? resolveDeclaredConstructorName(itemClass, {}).name;
          const itemQualified = itemReg?.qualifiedName ?? itemClassName;
          const stiBase = ObjectRegistry.getSTIBase(itemQualified);

          if (stiBase && stiBase !== itemQualified) {
            // Use STI base's table name
            const baseReg = ObjectRegistry.getClass(stiBase);
            tableName =
              baseReg?.schema?.tableName ??
              classnameToTablename(baseReg?.name ?? stiBase);
          } else if (ObjectRegistry.getTableStrategy(itemQualified) === 'sti') {
            // This is the STI base - use its own table name
            tableName = classnameToTablename(itemClassName);
          } else {
            // CTI: Use own table name
            tableName = classnameToTablename(itemClassName);
          }
        }

        // The derived name above is the COLLECTION's (routes and lookups key
        // off it). Re-registering the item must not move an item that already
        // resolved its own table (an explicit `@smrt({ tableName })`) onto that
        // derived name, which any same-named class also derives (#3098).
        const itemTableName = config.tableName
          ? tableName
          : ObjectRegistry.getClassByConstructor(itemClass)?.schema
              ?.tableName || tableName;
        // `replaceParent`, `name`, and `_manifestKey` / `_manifest` are the
        // collection's own identity declarations; they must never rename or
        // re-key the paired item model (#5143, #5216).
        const {
          replaceParent: _collectionChoice,
          name: _collectionName,
          _manifestKey: _collectionManifestKey,
          _manifest: _collectionManifest,
          ...itemConfig
        } = config;
        ObjectRegistry.register(itemClass, {
          ...itemConfig,
          // The collection may belong to a different package. Its config must
          // not move an already-registered item out of its declaring package.
          packageName:
            ObjectRegistry.getClassByConstructor(itemClass)?.packageName ??
            config.packageName,
          tableName: itemTableName,
        });

        // By constructor: the simple name can resolve to another package's
        // same-named class and register this collection under its key (#3098).
        const registeredItemClass =
          ObjectRegistry.getClassByConstructor(itemClass);

        // Register the collection constructor under the item class identity first.
        // This ensures ObjectRegistry.getCollection('ItemClass') uses the explicit
        // collection subclass rather than falling back to a generated default.
        // The decorator target is typed as an abstract constructor; coerce it
        // through `unknown` to the concrete collection-constructor shape the
        // registry stores.
        const collectionCtor = ctor as unknown as CollectionConstructor;
        ObjectRegistry.registerCollection(
          registeredItemClass?.name ?? itemClass.name,
          collectionCtor,
        );
        if (registeredItemClass?.qualifiedName) {
          ObjectRegistry.registerCollection(
            registeredItemClass.qualifiedName,
            collectionCtor,
          );
        }

        // Also register the collection constructor using tableName.
        // This preserves existing CLI/introspection lookups by table name
        // (e.g., "meetings") and keeps backward compatibility.
        ObjectRegistry.registerCollection(tableName, collectionCtor);

        // Store collection class name -> tableName mapping for getTableName lookups
        // This enables ObjectRegistry.getTableName('CollectionClassName') to work
        const collectionClassName = resolveDeclaredConstructorName(
          ctor,
          config,
          { isCollection: true },
        ).name;
        ObjectRegistry.setCollectionTableName(collectionClassName, tableName);
      }
    } else {
      // Handle SmrtObject registration (existing behavior)
      const declaredIdentity = resolveDeclaredConstructorName(ctor, config);
      const declaredName = declaredIdentity.name;
      let tableName = config.tableName;

      if (!tableName && config.replaceParent === true) {
        // A declared replacement stores rows in the table of the same-named
        // class it extends (#5143); a name derived from this class could
        // differ from a parent's explicit one.
        const ownName = declaredName;
        for (
          let proto = Object.getPrototypeOf(ctor);
          typeof proto === 'function' && proto !== Function.prototype;
          proto = Object.getPrototypeOf(proto)
        ) {
          const parent = ObjectRegistry.getEffectiveClassByConstructor(
            proto as SmrtObjectConstructor,
          );
          if (parent?.name === ownName && parent.schema?.tableName) {
            tableName = parent.schema.tableName;
            break;
          }
        }
      }

      if (!tableName) {
        // First, check manifest for tableName (manifest generator correctly handles STI inheritance)
        // This handles the case where a child class sets tableStrategy: 'sti' explicitly
        // but should still inherit the parent's table name
        // A class whose own package already declared it (manifest stub under
        // the qualified key) resolves by that identity: a simple-name lookup
        // could return another package's same-named class (#3098).
        const ownPackage =
          config.packageName ??
          getPackageName(ctor as unknown as SmrtObjectConstructor, true) ??
          undefined;
        const ownQualifiedKey =
          ownPackage && declaredName
            ? createQualifiedName(ownPackage, declaredName)
            : undefined;
        const lookedUp = discoverCachedManifestSync(
          ownQualifiedKey && getClasses().has(ownQualifiedKey)
            ? ownQualifiedKey
            : declaredName,
        );
        // Another package's same-named entry (its manifest loaded before its
        // classes register) is not this class's table unless it describes
        // this very file (#3106). Bundled output with a stack-derived package
        // keeps it only when nothing else can resolve the table: a declared
        // STI subtype whose STI base is not registered yet (an inlined subtype
        // evaluated before its base). Every other class resolves its own table
        // below — its explicit or derived name, or its registered STI base's —
        // so an inlined copy of a dependency's class resolves the same table
        // and a consumer's same-named class a different one.
        // A class whose own package is unknown cannot claim a packaged entry
        // either; the same-file and STI exceptions below still apply.
        const foreignEntry =
          !!lookedUp?.packageName && lookedUp.packageName !== ownPackage;
        const sourceFile = foreignEntry ? getSourceFileFromStack() : undefined;
        const keepForeignEntry =
          !foreignEntry ||
          isSameSourcePath(sourceFile, lookedUp?.filePath) ||
          (!config.packageName &&
            isBundledOutputPath(sourceFile) &&
            config.tableStrategy === 'sti' &&
            !isOwnStiBase(ctor) &&
            !extendsStiClass(ctor));
        const manifestEntry = keepForeignEntry ? lookedUp : undefined;
        if (
          manifestEntry?.decoratorConfig?.tableName ||
          manifestEntry?.schema?.tableName
        ) {
          tableName =
            manifestEntry.decoratorConfig?.tableName ??
            manifestEntry.schema?.tableName;
        } else if (config.replaceParent === true) {
          // A declared replacement whose parent has not registered yet takes
          // that parent's table when it does (#5143); a name derived here
          // would read as declared and contradict it.
        } else if (config.tableStrategy === 'sti') {
          // Fallback: Runtime prototype chain walking for STI detection
          // This is used when:
          // 1. Class is dynamically registered (not in manifest)
          // 2. Development mode without a build
          // 3. Test scenarios without manifest generation
          // Note: This relies on parents being registered first, which is why
          // the manifest check above is preferred (it has correct build-time data).
          //
          // R5-canon: `getSTIBase` now returns the qualified name. We
          // resolve back to the registered class and prefer its actual
          // `schema.tableName` when present; otherwise fall back to the
          // simple-name-derived table name. Deriving directly from a
          // qualified string would produce a garbled identifier.
          let proto = Object.getPrototypeOf(ctor);
          let stiBaseName: string | null = null;

          while (
            typeof proto === 'function' &&
            proto !== Function.prototype &&
            !Object.hasOwn(proto, Symbol.for('smrt.frameworkBase')) &&
            proto.name !== 'SmrtObject'
          ) {
            // R5-canon: walk via constructor identity (qualified name
            // from registration) rather than `proto.name`, so a
            // colliding simple name in another package can't yield the
            // wrong STI base. Falls through to simple `proto.name` for
            // unregistered prototypes.
            const protoReg = ObjectRegistry.getClassByConstructor(
              proto as SmrtObjectConstructor,
            );
            const protoKey =
              protoReg?.qualifiedName ?? protoReg?.name ?? proto.name;
            if (
              protoKey &&
              ObjectRegistry.getTableStrategy(protoKey) === 'sti'
            ) {
              stiBaseName = ObjectRegistry.getSTIBase(protoKey);
              break;
            }
            proto = Object.getPrototypeOf(proto);
          }

          if (stiBaseName) {
            // This is an STI child - use parent's table name. Resolve the
            // qualified stiBaseName to its registration to pick the
            // correct table identifier.
            const baseReg = ObjectRegistry.getClass(stiBaseName);
            tableName =
              baseReg?.schema?.tableName ??
              classnameToTablename(baseReg?.name ?? stiBaseName);
          } else {
            // This is the actual STI base - use its own table name
            tableName = classnameToTablename(declaredName);
          }
        } else {
          // Fallback: Check if any parent uses STI (implicit STI inheritance)
          // Same caveats as above - used only when manifest data unavailable.
          let proto = Object.getPrototypeOf(ctor);
          let stiBaseName: string | null = null;

          while (
            typeof proto === 'function' &&
            proto !== Function.prototype &&
            !Object.hasOwn(proto, Symbol.for('smrt.frameworkBase')) &&
            proto.name !== 'SmrtObject'
          ) {
            // Use getTableStrategy() to properly detect inherited STI strategy.
            // R5-canon: walk via constructor identity (qualified name
            // from registration) rather than `proto.name`, so a
            // colliding simple name in another package can't yield the
            // wrong STI base. Falls through to simple `proto.name` for
            // unregistered prototypes. Mirrors the sibling branch above.
            const protoReg = ObjectRegistry.getClassByConstructor(
              proto as SmrtObjectConstructor,
            );
            const protoKey =
              protoReg?.qualifiedName ?? protoReg?.name ?? proto.name;
            if (
              protoKey &&
              ObjectRegistry.getTableStrategy(protoKey) === 'sti'
            ) {
              // Get the actual STI base (may be higher up the chain)
              stiBaseName = ObjectRegistry.getSTIBase(protoKey);
              break;
            }
            proto = Object.getPrototypeOf(proto);
          }

          if (stiBaseName) {
            // Use STI base's table name. (R5-canon: see above — qualified
            // stiBaseName resolves to its registration's tableName.)
            const baseReg = ObjectRegistry.getClass(stiBaseName);
            tableName =
              baseReg?.schema?.tableName ??
              classnameToTablename(baseReg?.name ?? stiBaseName);
          } else {
            // CTI: Use own table name
            tableName = classnameToTablename(declaredName);
          }
        }
      }

      // Wrap `@smrt()`-decorated SmrtObject subclass constructors so constructor
      // `options` survive ES2022 class field initializers without per-model
      // boilerplate (#6626), while leaving imperative `smrt(cfg)(Ctor)` calls
      // unwrapped when no decorator helper reassigns the class binding (#4931).
      const effectiveCtor = isInvokedThroughClassDecorator(decoratorContext)
        ? wrapSmrtObjectConstructor(ctor)
        : ctor;

      // The decorator target is typed as an abstract constructor; coerce it
      // through `unknown` to the concrete `SmrtObject` constructor `register`
      // expects.
      ObjectRegistry.register(effectiveCtor as unknown as typeof SmrtObject, {
        ...config,
        ...(declaredIdentity.disambiguated &&
        !config.name &&
        declaredName !== ctor.name
          ? { name: declaredName }
          : {}),
        tableName,
      });

      // R10: install a consistent `getX()` child accessor for every
      // `@oneToMany` field, delegating to `loadRelatedMany`. Runs after
      // registration so the relationship metadata is populated. Additive —
      // never overrides a hand-rolled accessor of the same name. The decorator
      // target's abstract constructor type does not surface `.prototype`
      // structurally, so it is passed through a documented prototype view.
      const registeredSelf = ObjectRegistry.getClassByConstructor(
        effectiveCtor as unknown as SmrtObjectConstructor,
      );
      applyOneToManyChildAccessors(
        effectiveCtor as unknown as { prototype?: unknown },
        ObjectRegistry.getRelationships(
          registeredSelf?.qualifiedName ?? registeredSelf?.name ?? declaredName,
        ),
      );

      return effectiveCtor;
    }

    return ctor;
  };
}
