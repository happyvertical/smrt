/**
 * Vite plugin for consuming SMRT packages
 * Solves virtual module resolution in downstream projects
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type {
  DomainKnowledgeAgentSurface,
  RecipeDefinition,
} from '@happyvertical/smrt-types';
import { resolve as resolveImport } from 'import-meta-resolve';
import { generateActivationRegistration } from '../activation/generate.js';
import {
  loadVerifiedSmrtGenerationSnapshot,
  type SmrtGenerationSnapshotOptions,
} from '../generation-snapshot.js';
import { buildDomainKnowledgeManifest } from '../knowledge.js';
import { resolveFileKnowledgeConfig } from '../knowledge-config.js';
import {
  findInstalledPackageJson,
  legacyStaticManifestPath,
  packageManifestCandidates,
  retainInstalledCarriedEntries,
} from '../manifest/installed-package-manifest.js';
import { annotateModelReplacements } from '../manifest/model-replacements';
import { selectObjectDeclarations } from '../manifest/object-declarations.js';
import {
  groupPackageSpecs,
  packageEntryManifestPath,
  parsePackageSpec,
} from '../manifest/package-entry.js';

export {
  type PackageDescriptorDiagnostic,
  type PackageDescriptorValidationResult,
  satisfiesCoreSemverRange,
  type ValidatePackageDescriptorOptions,
  validatePackageDescriptor,
} from '../manifest/package-descriptor.js';
export { isGeneratedRouteFile } from '../vite-plugin/generated-route-files.js';

import {
  canonicalManifestObjects,
  localKnowledgeRecipes,
  mergeManifestRecipes,
  readLocalRecipeManifest,
  setConsumedRecipes,
  stableKnowledgeTimestamp,
} from '../manifest/recipe-producer-context.js';
import { isTestArtifactManifest } from '../manifest/test-artifacts.js';
import {
  BUILD_SCHEMA_MODULE,
  generateBuildSchemaModule,
} from '../migrations/build-schema.js';
import {
  mergeRetiredTables,
  type RetiredTable,
  RetiredTableDeclarationError,
  readManifestRetiredTables,
} from '../migrations/retired-tables.js';
import { tryComputeManifestSchemaFingerprint } from '../migrations/schema-fingerprint.js';
import { generateDeclarations } from '../prebuild/index.js';
import type {
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types.js';
import { MANIFEST_TIMESTAMP } from '../scanner/types.js';
import { generateClientModule } from '../vite-plugin/generated-client.js';
import type { SmrtPluginApi } from '../vite-plugin/index.js';
import { createDevNativeSsrModules } from '../vite-plugin/native-ssr.js';
import type {
  SmrtConfigEnv,
  SmrtVitePlugin,
} from '../vite-plugin/plugin-contract.js';
import {
  clearGeneratedSvelteKitRouteFiles,
  reconcileSvelteKitRouteGitignore,
  resolveApiActionSet,
  type SvelteKitOptions,
} from '../vite-plugin/sveltekit-generator.js';
import { canonicalSvelteKitPath } from '../vite-plugin/sveltekit-path.js';
import {
  activeProducerKnowledgeRoutePaths,
  activeSvelteKitRouteParticipants,
  assertNoSvelteKitRouteRootSymlinkConflict,
  assertSvelteKitRouteCoordinationComplete,
  contributeSvelteKitRoutes,
  expectedSvelteKitRouteOwners,
  markSvelteKitRouteParticipant,
  producerKnowledgeRoutePaths,
  revokeSvelteKitRoutes,
} from '../vite-plugin/sveltekit-route-coordinator.js';
import {
  generateWebModule,
  isCollectionManifestClass,
  renderRecipeSurfaceDeclarations,
  resolveCollectionItemObject,
} from '../vite-plugin/web-collections.js';
import {
  publishArtifactFiles,
  publishArtifactIfChanged,
} from './artifact-publication.js';
import { separateHostedStiCollections } from './hosted-sti-collections.js';

export {
  loadVerifiedSmrtGenerationSnapshot,
  type SerializeSmrtGenerationSnapshotOptions,
  type SmrtGenerationSnapshotArtifact,
  type SmrtGenerationSnapshotOptions,
  type SmrtGenerationSnapshotView,
  serializeSmrtGenerationSnapshot,
  sha256SmrtGenerationSnapshot,
} from '../generation-snapshot.js';
export {
  aliasHostedCollections,
  separateHostedStiCollections,
} from './hosted-sti-collections.js';
// Kept on this entry for its existing importers; implemented beside the
// manifest readers that share it.
export { findInstalledPackageJson };

/**
 * Loosely-typed view of an object definition as carried by an external
 * package's static manifest. The static manifests are read from JSON at the
 * package boundary, so only the fields this plugin consumes are typed; the
 * index signature preserves any additional fields (e.g. for spreads). This is
 * a structural superset of a manifest `SmartObjectDefinition` plus the
 * consumer-only `hasCollection` marker.
 */
interface ConsumerObjectDefinition {
  className?: string;
  packageName?: string;
  packageVersion?: string;
  qualifiedName?: string;
  importPath?: string;
  exportName?: string;
  collectionExportName?: string;
  hasCollection?: boolean;
  collection?: string;
  extends?: string;
  extendsQualified?: string;
  extendsTypeArg?: string;
  /** Configured app dependency whose manifest contributed this object. */
  providerPackageName?: string;
  /** Set when consumed through a package manifest entry, not the package. */
  manifestEntry?: string;
  [key: string]: unknown;
}

class AmbiguousProviderGraphError extends Error {}

/**
 * Aggregated manifest assembled by the consumer plugin from one or more
 * external package manifests. Loosely typed because the inputs originate from
 * JSON read at the package boundary.
 */
interface ConsumerManifest {
  browser?: SmartObjectManifest['browser'];
  schemaFingerprint?: string;
  recipes?: RecipeDefinition[];
  /** Retirements the consumed packages declare, merged (#5005). */
  retiredTables?: RetiredTable[];
  version: string;
  timestamp: number;
  packageName?: string;
  packageVersion?: string;
  smrtDependencies?: string[];
  objects: Record<string, ConsumerObjectDefinition>;
}

/**
 * Minimal structural shape of a parsed `package.json` consumed here (name,
 * version, and the export map used to derive import paths). The index
 * signature keeps the remaining fields accessible.
 */
interface ConsumerPackageJson {
  name?: string;
  version?: string;
  main?: string;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, unknown>;
  optionalDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
  [key: string]: unknown;
}

interface SelectiveSsrPackage {
  packageJson: ConsumerPackageJson;
  packageRoot: string;
}

function packageNameFromImportPath(importPath: string): string {
  const parts = importPath.split('/');
  return importPath.startsWith('@')
    ? parts.slice(0, 2).join('/')
    : (parts[0] ?? importPath);
}

function sameInstalledPackage(
  left: string | undefined,
  right: string | undefined,
): boolean {
  return Boolean(
    left && right && fs.realpathSync(left) === fs.realpathSync(right),
  );
}

/**
 * Locate the package.json of the installed instance that actually owns a
 * resolved file. Vite's resolution is the authority on which pnpm peer-context
 * variant is bundled; the importer-relative lookup can name a different one.
 */
function findOwningPackageJson(
  packageName: string,
  resolvedFile: string,
): string | undefined {
  if (!path.isAbsolute(resolvedFile) || !fs.existsSync(resolvedFile)) {
    return undefined;
  }
  let currentDir = path.dirname(fs.realpathSync(resolvedFile));
  while (true) {
    const candidate = path.join(currentDir, 'package.json');
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (parsed?.name === packageName) return candidate;
      } catch {
        // Ignore unreadable manifests and keep walking.
      }
    }
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) return undefined;
    currentDir = parentDir;
  }
}

function readInstalledPackageJson(
  packageJsonPath: string | undefined,
): ConsumerPackageJson | undefined {
  if (!packageJsonPath) return undefined;
  try {
    return JSON.parse(
      fs.readFileSync(packageJsonPath, 'utf8'),
    ) as ConsumerPackageJson;
  } catch {
    return undefined;
  }
}

const TYPESCRIPT_SOURCE_PATTERN = /(?<!\.d)\.(?:[cm]?ts|tsx)$/;

/**
 * Whether `specifier` resolves, under Node's ESM `import` conditions from
 * `fromDir`, to a TypeScript source file (#3092). Workspace packages often
 * publish `"import": "./src/index.ts"` for an app that only runs them through
 * Vite. Plain Node cannot evaluate such a module as a SMRT provider: it does
 * not rewrite `./x.js` specifiers to `./x.ts`, never strips types inside
 * `node_modules`, and cannot strip `@smrt()` decorators at all. An
 * unresolvable specifier answers `false`, leaving the existing import (and its
 * existing failure mode) unchanged.
 *
 * @internal Exported for tests.
 */
export function resolvesToTypeScriptSource(
  specifier: string,
  fromDir: string,
): boolean {
  try {
    const target = resolveImport(
      specifier,
      pathToFileURL(path.join(fromDir, 'package.json')).href,
    );
    return (
      target.startsWith('file:') &&
      TYPESCRIPT_SOURCE_PATTERN.test(fileURLToPath(target))
    );
  } catch {
    return false;
  }
}

/**
 * Whether an `exports` target (or any condition under it) needs Vite to
 * compile it: a `.svelte`/`.css` file or a `svelte` resolution condition.
 */
function exportTargetNeedsViteCompilation(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.endsWith('.svelte') || value.endsWith('.css');
  }
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([condition, target]) =>
      condition === 'svelte' || exportTargetNeedsViteCompilation(target),
  );
}

/**
 * A component-bearing package publishes Svelte entries (a `svelte` field, a
 * `svelte` condition, or a `.svelte`/`.css` export target). Plain Node cannot
 * evaluate such a package's root: it may re-export `.svelte` files directly or
 * through another component library (#4219).
 */
function isComponentBearingPackage(
  packageJson: ConsumerPackageJson | undefined,
): boolean {
  return (
    typeof packageJson?.svelte === 'string' ||
    exportTargetNeedsViteCompilation(packageJson?.exports)
  );
}

/**
 * The package.json fields the Svelte-root rule reads. `exports` is `unknown`
 * because npm allows a bare string target as well as a conditions map.
 */
interface ProviderPackageShape {
  svelte?: unknown;
  exports?: unknown;
  [key: string]: unknown;
}

/**
 * Whether the package declares its ROOT as a Svelte entry: a `svelte` field or
 * a `.` export carrying a `svelte` condition (at any nesting) or a
 * `.svelte`/`.css` target. Such a root (e.g. `@happyvertical/smrt-products`,
 * which re-exports its components) cannot be evaluated by plain Node (#4219).
 * A package that only publishes Svelte under a subpath keeps a Node-safe root,
 * as the standards require.
 *
 * A `svelte` condition counts even when its target is plain `.js`: that is
 * what svelte-package and Vite library builds emit for a root that re-exports
 * components (the `.svelte` files sit one import deeper), and it is exactly
 * the shape of every Svelte root in this workspace. Reading the condition as
 * the package's declaration is deliberate — the trade-off is that a Node-safe
 * root that nevertheless declares `svelte` loses its optional provider-context
 * import, which costs nothing when its objects are imported from a subpath.
 *
 * A missing `exports` map, a `.` key absent from it, or an unreadable
 * package.json (`undefined`) all answer `false`: the register then keeps the
 * root import #4187 chose, as before.
 *
 * @internal Exported for tests.
 */
export function isComponentBearingRoot(
  packageJson: ProviderPackageShape | undefined,
): boolean {
  if (typeof packageJson?.svelte === 'string') return true;
  const exports = packageJson?.exports;
  if (typeof exports === 'string') {
    return exportTargetNeedsViteCompilation(exports);
  }
  if (!exports || typeof exports !== 'object') return false;
  const exportsMap = exports as Record<string, unknown>;
  const hasSubpathKeys = Object.keys(exportsMap).some((key) =>
    key.startsWith('.'),
  );
  return exportTargetNeedsViteCompilation(
    hasSubpathKeys ? exportsMap['.'] : exportsMap,
  );
}

/**
 * Pick the module the generated register imports so a configured provider is
 * evaluated in Node's installed package context (#4187): the package root,
 * unless the package declares that root as a Svelte entry, in which case
 * nothing is imported for the provider (#4219). Its object entries, imported
 * from their manifest `importPath`, already evaluate it in that context, and
 * the transitive loader needs only `import.meta.resolve(provider)`, not an
 * import. No substitute subpath is chosen: one that reaches `.svelte` would
 * re-create the failure this avoids.
 *
 * @internal Exported for tests.
 */
export function resolveProviderContextImport(
  packageName: string,
  packageJson: ProviderPackageShape | undefined,
): string | undefined {
  return isComponentBearingRoot(packageJson) ? undefined : packageName;
}

/**
 * SvelteKit route-hosting options for dependency models. Unlike `packages`,
 * `objects` is an HTTP exposure boundary: every entry must be an exact,
 * provider-qualified manifest key (for example, `@acme/widgets:Widget`).
 */
export interface SmrtConsumerSvelteKitOptions
  extends Partial<
    Pick<
      SvelteKitOptions,
      | 'routesDir'
      | 'objectsDir'
      | 'configPath'
      | 'configFileName'
      | 'kebabRoutes'
      | 'changesRoute'
      | 'eventsRoute'
      | 'resourcesRoute'
    >
  > {
  objects: readonly string[];
}

export interface SmrtConsumerOptions {
  /** Opt-in data-only registration and deferred model loaders (SQLite hosts). */
  lazyActivation?: boolean;
  /** SMRT packages to scan (e.g., ['@my-org/products', '@my-org/content']) */
  packages?: string[];
  /** Generate TypeScript declarations */
  generateTypes?: boolean;
  /** Output directory for generated types */
  typesDir?: string;
  /** Project root path (defaults to Vite root, then the current working directory). */
  projectRoot?: string;
  /**
   * Reuse an immutable, verified aggregated manifest instead of discovering
   * packages or writing `.smrt/manifest.json`. Registration and generated
   * types still consume the verified manifest.
   */
  generationSnapshot?: SmrtGenerationSnapshotOptions;
  /**
   * Consumer SvelteKit integration. `true` retains the historical compatibility
   * mode and does not generate dependency routes. Route hosting requires an
   * explicit, provider-qualified object allowlist.
   */
  svelteKit?: boolean | SmrtConsumerSvelteKitOptions;
  /**
   * Apply kebab-case to generated custom-method URL segments. This must match
   * the producer plugin's `svelteKit.kebabRoutes` setting. When explicit
   * consumer SvelteKit hosting is configured, its `kebabRoutes` value takes
   * precedence, including an explicit `false`.
   */
  kebabRoutes?: boolean;
  /** Use static types only (for federation builds) */
  staticTypes?: boolean;
  /** Disable file scanning */
  disableScanning?: boolean;
}

// Distinct resolved ids per plugin (#1795). smrtPlugin resolves
// `@happyvertical/smrt-virt-*` to `\0smrt:*`; if this consumer plugin also
// resolved its `@smrt/*` specifiers to `\0smrt:*` the two virtual modules would
// share a rollup id, and in standalone/federation builds the consumer's
// fallback `load` would non-deterministically win and shadow smrtPlugin's real
// module. Namespacing the consumer ids (`\0smrt-consumer:*`) keeps them
// separate so each plugin only ever loads its own module.
const VIRTUAL_MODULES = {
  '@smrt/routes': 'smrt-consumer:routes',
  '@smrt/client': 'smrt-consumer:client',
  '@smrt/mcp': 'smrt-consumer:mcp',
  '@smrt/types': 'smrt-consumer:types',
  '@smrt/manifest': 'smrt-consumer:manifest',
  '@smrt/web': 'smrt-consumer:web',
};

const CONSUMER_SVELTEKIT_ROUTES_ARTIFACT_VERSION = 1;
const CONSUMER_SVELTEKIT_ROUTES_ARTIFACT = 'consumer-sveltekit-routes.json';

interface ConsumerSvelteKitRoutesArtifact {
  version: number;
  routesDir: string[];
}

function consumerSvelteKitRoutesArtifactPath(projectRoot: string): string {
  return path.join(projectRoot, '.smrt', CONSUMER_SVELTEKIT_ROUTES_ARTIFACT);
}

/** Persist only project-relative consumer route roots, never an output file list. */
function canonicalConsumerRouteRoot(
  projectRoot: string,
  routesDir: string,
): string {
  const root = path.resolve(projectRoot);
  const relative = path.relative(root, path.resolve(root, routesDir));
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `[smrt:consumer] svelteKit.routesDir must be a project-relative subdirectory (received ${JSON.stringify(routesDir)})`,
    );
  }
  return relative.split(path.sep).join('/');
}

function loadConsumerSvelteKitRouteRoots(projectRoot: string): string[] {
  const artifactPath = consumerSvelteKitRoutesArtifactPath(projectRoot);
  if (!fs.existsSync(artifactPath)) return [];
  let parsed: ConsumerSvelteKitRoutesArtifact;
  try {
    parsed = JSON.parse(fs.readFileSync(artifactPath, 'utf-8'));
  } catch {
    throw new Error(
      `[smrt:consumer] Cannot read ${CONSUMER_SVELTEKIT_ROUTES_ARTIFACT}; refusing to leave hosted routes unreconciled`,
    );
  }
  if (
    parsed?.version !== CONSUMER_SVELTEKIT_ROUTES_ARTIFACT_VERSION ||
    !Array.isArray(parsed.routesDir) ||
    parsed.routesDir.some((routesDir) => typeof routesDir !== 'string')
  ) {
    throw new Error(
      `[smrt:consumer] Invalid ${CONSUMER_SVELTEKIT_ROUTES_ARTIFACT}; refusing to leave hosted routes unreconciled`,
    );
  }
  return [...new Set(parsed.routesDir)].map((routesDir) =>
    canonicalConsumerRouteRoot(projectRoot, routesDir),
  );
}

function publishConsumerSvelteKitRouteRoots(
  projectRoot: string,
  routesDir: string[],
): void {
  const artifactPath = consumerSvelteKitRoutesArtifactPath(projectRoot);
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  publishArtifactFiles([
    {
      path: artifactPath,
      content: JSON.stringify(
        {
          version: CONSUMER_SVELTEKIT_ROUTES_ARTIFACT_VERSION,
          routesDir: [...new Set(routesDir)].sort(),
        } satisfies ConsumerSvelteKitRoutesArtifact,
        null,
        2,
      ),
    },
  ]);
}

function removeConsumerSvelteKitRouteRoots(projectRoot: string): void {
  const artifactPath = consumerSvelteKitRoutesArtifactPath(projectRoot);
  if (fs.existsSync(artifactPath)) fs.unlinkSync(artifactPath);
}

/**
 * A hosting-to-hosting move can replace one configured root with another in a
 * fresh lifecycle. Validate every durable former root before the new target
 * journals or clears anything, otherwise a rejected move could alter the
 * prior generated surface before reconciliation notices the conflict.
 */
async function assertConsumerSvelteKitFormerRouteRootsAreSafe(
  userConfig: unknown,
  projectRoot: string,
  routesDir: readonly string[],
  env?: SmrtConfigEnv,
): Promise<void> {
  if (routesDir.length === 0) return;
  const activeParticipants = await activeSvelteKitRouteParticipants(
    userConfig,
    projectRoot,
    env,
  );
  const activeRoots = activeParticipants.map(
    (participant) => participant.routesDir,
  );
  for (const priorRoutesDir of routesDir) {
    assertNoSvelteKitRouteRootSymlinkConflict(
      canonicalSvelteKitPath(path.resolve(projectRoot, priorRoutesDir)),
      activeRoots,
    );
  }
}

async function reconcileConsumerSvelteKitRouteRoots(
  lifecycle: object,
  userConfig: unknown,
  projectRoot: string,
  routesDir: string[],
  afterReconciled: () => void,
  env?: SmrtConfigEnv,
): Promise<void> {
  const remaining = new Set(routesDir);
  const reconcileOne = (routesDir: string) => {
    remaining.delete(routesDir);
    if (remaining.size === 0) afterReconciled();
  };

  if (remaining.size === 0) {
    afterReconciled();
    return;
  }

  for (const routesDir of [...remaining]) {
    const routeRoot = canonicalSvelteKitPath(
      path.resolve(projectRoot, routesDir),
    );
    const activeParticipants = await activeSvelteKitRouteParticipants(
      userConfig,
      projectRoot,
      env,
    );
    // The durable consumer inventory names roots, not individual handlers.
    // Check before every reconciliation branch, including an active parent
    // consumer that would otherwise compact a nested former root without a
    // sweep. A child symlink into a foreign active root makes that ownership
    // ambiguous, so retaining the inventory makes retry safe.
    assertNoSvelteKitRouteRootSymlinkConflict(
      routeRoot,
      activeParticipants.map((participant) => participant.routesDir),
    );
    const containingConsumer = activeParticipants.find(
      (participant) =>
        participant.owner === 'consumer' &&
        (routeRoot === participant.routesDir ||
          routeRoot.startsWith(`${participant.routesDir}${path.sep}`)),
    );
    // A current parent consumer root has already swept and regenerated this
    // former child root. Sweeping it again would remove the newly selected
    // handler before SvelteKit inventories it.
    if (containingConsumer) {
      reconcileOne(routesDir);
      continue;
    }
    const containingProducer = activeParticipants.find(
      (participant) =>
        participant.owner === 'producer' &&
        (routeRoot === participant.routesDir ||
          routeRoot.startsWith(`${participant.routesDir}${path.sep}`)),
    );
    if (containingProducer) {
      await revokeSvelteKitRoutes(
        lifecycle,
        await expectedSvelteKitRouteOwners(
          userConfig,
          containingProducer.projectRoot,
          containingProducer.routesDir,
          env,
        ),
        containingProducer.projectRoot,
        containingProducer.routesDir,
        () => reconcileOne(routesDir),
      );
      continue;
    }
    const owners = await expectedSvelteKitRouteOwners(
      userConfig,
      projectRoot,
      routesDir,
      env,
    );
    if (owners.includes('producer')) {
      await revokeSvelteKitRoutes(
        lifecycle,
        owners,
        projectRoot,
        routesDir,
        () => reconcileOne(routesDir),
      );
      continue;
    }
    clearGeneratedSvelteKitRouteFiles(
      routeRoot,
      producerKnowledgeRoutePaths(lifecycle),
      new Set(
        activeParticipants
          .map((participant) => participant.routesDir)
          .filter((activeRoot) => activeRoot !== routeRoot),
      ),
    );
    reconcileSvelteKitRouteGitignore(projectRoot, routesDir);
    reconcileOne(routesDir);
  }
}

function consumerRouteOptions(
  value: SmrtConsumerOptions['svelteKit'],
): SmrtConsumerSvelteKitOptions | undefined {
  if (!value || value === true) return undefined;
  if (!Array.isArray(value.objects) || value.objects.length === 0) {
    throw new Error(
      '[smrt:consumer] svelteKit.objects must list at least one provider-qualified object reference',
    );
  }
  for (const objectRef of value.objects) {
    if (typeof objectRef !== 'string' || !objectRef.includes(':')) {
      throw new Error(
        `[smrt:consumer] svelteKit.objects entries must be provider-qualified (received ${JSON.stringify(objectRef)})`,
      );
    }
  }
  return value;
}

function consumerUtilityOption<T extends { enabled?: boolean }>(
  value: T | undefined,
): T | { enabled: false } {
  return value?.enabled === true ? value : { enabled: false };
}

function consumerObjectRef(
  manifestKey: string,
  objectDef: ConsumerObjectDefinition,
): string | undefined {
  if (manifestKey.includes(':')) return manifestKey;
  if (objectDef.qualifiedName?.includes(':')) return objectDef.qualifiedName;
  if (objectDef.packageName && objectDef.className) {
    return `${objectDef.packageName}:${objectDef.className}`;
  }
  return undefined;
}

/**
 * Select exactly the dependency objects that a consumer explicitly hosts.
 * Validation completes before the generator clears its managed files, so an
 * invalid deployment cannot erase a previously generated route surface.
 */
function selectConsumerRouteManifest(
  manifest: ConsumerManifest,
  options: SmrtConsumerSvelteKitOptions,
): SmartObjectManifest {
  const entriesByRef = new Map<string, [string, ConsumerObjectDefinition]>();
  for (const [manifestKey, objectDef] of Object.entries(manifest.objects)) {
    const objectRef = consumerObjectRef(manifestKey, objectDef);
    if (objectRef) entriesByRef.set(objectRef, [manifestKey, objectDef]);
  }

  const selected = new Set<string>();
  const objects: Record<string, ConsumerObjectDefinition> = {};
  for (const objectRef of options.objects) {
    const entry = entriesByRef.get(objectRef);
    if (!entry) {
      throw new Error(
        `[smrt:consumer] svelteKit.objects references unknown dependency object ${JSON.stringify(objectRef)}`,
      );
    }
    if (selected.has(objectRef)) {
      throw new Error(
        `[smrt:consumer] svelteKit.objects contains duplicate object ${JSON.stringify(objectRef)}`,
      );
    }
    selected.add(objectRef);
    const [, objectDef] = entry;
    objects[objectRef] = { ...objectDef, qualifiedName: objectRef };
  }

  const sourceManifest = manifest as unknown as SmartObjectManifest;
  const collectionBySlot = new Map<
    string,
    { ref: string; className: string }
  >();
  // Use the generator's canonical ancestry resolver so a collection subclass
  // inherits the selected item's identity through any number of ancestors.
  for (const [manifestKey, objectDef] of Object.entries(manifest.objects)) {
    const candidate = objectDef as unknown as SmartObjectDefinition;
    if (!isCollectionManifestClass(sourceManifest, candidate)) continue;
    const item = resolveCollectionItemObject(sourceManifest, candidate);
    const itemEntry = item
      ? Object.entries(manifest.objects).find(
          ([, value]) => (value as unknown) === item,
        )
      : undefined;
    const itemRef = itemEntry
      ? consumerObjectRef(itemEntry[0], itemEntry[1])
      : undefined;
    if (!itemRef || !selected.has(itemRef)) continue;
    const collectionRef = consumerObjectRef(manifestKey, objectDef);
    if (!collectionRef) continue;
    // A collection class that inherits another's item type (`MaterialCollection
    // extends ProductCollection`, whose `SmrtCollection<Product>` generic is
    // authoritative) resolves to the SAME item and collection, so hosting both
    // would write the same custom-action routes twice (#3749). The class named
    // for the item stands for it, else the first in qualified order.
    const slot = `${itemRef}\0${candidate.collection}`;
    const rival = collectionBySlot.get(slot);
    if (rival) {
      const conventional = `${item?.className}Collection`;
      if (
        candidate.className !== conventional ||
        rival.className === conventional
      ) {
        continue;
      }
      delete objects[rival.ref];
    }
    collectionBySlot.set(slot, {
      ref: collectionRef,
      className: candidate.className,
    });
    objects[collectionRef] = { ...objectDef, qualifiedName: collectionRef };
  }

  return {
    ...manifest,
    // The generated route config imports this full registration entry point so
    // SSR retains every consumer provider, while only `objects` reach routing.
    // `smrtDependencies` is optional in verified snapshots, so derive this
    // generator signal from the immutable full manifest rather than treating
    // absent metadata as an empty provider inventory.
    smrtDependencies: [
      ...new Set([
        ...(manifest.smrtDependencies ?? []),
        ...Object.values(manifest.objects)
          .map((objectDef) => objectDef.packageName)
          .filter(
            (packageName): packageName is string =>
              typeof packageName === 'string' &&
              packageName !== manifest.packageName,
          ),
      ]),
    ].sort(),
    objects,
  } as unknown as SmartObjectManifest;
}

/**
 * Consumer plugin for projects that use SMRT packages
 */
export function smrtConsumer(
  options: SmrtConsumerOptions = {},
): SmrtVitePlugin {
  const hasExplicitPackages = options.packages !== undefined;
  const {
    packages = [],
    generateTypes = true,
    typesDir = 'src/types/smrt-generated',
    generationSnapshot,
    disableScanning = false,
    kebabRoutes = false,
  } = options;
  let projectRoot = options.projectRoot ?? process.cwd();
  const consumerSvelteKit = consumerRouteOptions(options.svelteKit);
  // Hosted routes, the generated client, and web tool definitions must expose
  // the same custom-action URLs. Nested consumer SvelteKit hosting owns this
  // policy when present, including an explicit false override.
  const effectiveKebabRoutes = consumerSvelteKit?.kebabRoutes ?? kebabRoutes;

  let smrtPackages: string[] = [];
  let typeManifest: ConsumerManifest | null = null;
  let typesGenerated = false;
  let producerApi: SmrtPluginApi | undefined;
  let routeLifecycleConfig: object | undefined;
  let isBuild = false;
  const devNativeSsrModules = createDevNativeSsrModules();
  let selectiveSsrPackages = new Map<string, SelectiveSsrPackage>();

  function loadGenerationSnapshot(): ConsumerManifest {
    if (!generationSnapshot) {
      throw new Error('[smrt:consumer] Generation snapshot is not configured');
    }
    return withHostedStiCollections(
      loadVerifiedSmrtGenerationSnapshot<ConsumerManifest>(
        generationSnapshot,
        projectRoot,
        'dependencies',
      ),
    );
  }

  /**
   * Hosted STI subclasses get their own route collection (#3749), in every
   * manifest view the plugin derives, so routes, the generated client, the
   * `@smrt/web` definitions and the registration agree on the endpoint.
   */
  function withHostedStiCollections(manifest: ConsumerManifest) {
    const hosted = consumerSvelteKit
      ? separateHostedStiCollections(
          manifest,
          consumerSvelteKit.objects,
          (key, def) =>
            consumerObjectRef(key, def as unknown as ConsumerObjectDefinition),
        )
      : manifest;
    const providers = aggregatedProviders.get(manifest);
    if (providers && hosted !== manifest) {
      aggregatedProviders.set(hosted, providers);
    }
    return hosted;
  }

  async function aggregateHosted(
    ...args: Parameters<typeof aggregateTypeManifests>
  ): Promise<ConsumerManifest> {
    return withHostedStiCollections(await aggregateTypeManifests(...args));
  }

  /**
   * Resolve the packages to aggregate, and whether that list was asserted by
   * the consumer's config. An explicit list fails closed when a package
   * yields no manifest; a heuristically discovered one only warns.
   */
  async function resolveConsumerPackages(): Promise<{
    names: string[];
    explicit: boolean;
  }> {
    if (!hasExplicitPackages && packages.length === 0 && !disableScanning) {
      return {
        names: await discoverSmrtPackages(projectRoot),
        explicit: false,
      };
    }
    return {
      names: packages,
      explicit: hasExplicitPackages || packages.length > 0,
    };
  }

  /**
   * Keep consumed providers and their SMRT runtime graph in Node's installed
   * package context during SSR. Native-backed dependencies (such as sharp)
   * resolve relative to that context, and keeping core/tenancy alongside the
   * provider prevents the server bundle from creating a second registry or
   * AsyncLocalStorage instance.
   */
  function resolveConsumerSsrExternalPackages(
    providerPackages: readonly string[],
  ): {
    external: string[];
    selective: Map<string, SelectiveSsrPackage>;
  } {
    const external = new Set<string>();
    const selective = new Map<string, SelectiveSsrPackage>();
    const visited = new Set<string>();
    const pending = [...groupPackageSpecs(providerPackages).keys()].map(
      (packageName) => ({ packageName, searchFrom: projectRoot }),
    );
    while (pending.length > 0) {
      const candidate = pending.pop();
      if (!candidate) continue;
      const { packageName, searchFrom } = candidate;

      const packageJsonPath = findInstalledPackageJson(packageName, searchFrom);
      const visitKey = packageJsonPath ?? `${searchFrom}\0${packageName}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      // Manifest loading reports an unavailable or unreadable declared
      // provider with the actionable package context. Keep the root external
      // here so Vite does not inline a partial substitute while reporting
      // that error.
      const packageJson = readInstalledPackageJson(packageJsonPath);

      const needsSvelteCompilation = isComponentBearingPackage(packageJson);
      const projectPackageJson = findInstalledPackageJson(
        packageName,
        projectRoot,
      );
      const isAppResolvable = sameInstalledPackage(
        packageJsonPath,
        projectPackageJson,
      );

      // The preset owns app-runtime's finer split: its root and native runtime
      // stay external while ./sveltekit remains bundled with the app's Kit.
      // Component-bearing packages need an export-level boundary: their server
      // entries stay external while Svelte/CSS entries remain in Vite's graph.
      // A nested-only dependency cannot be emitted as a bare external import
      // because Node would resolve it from the app root, where pnpm has no link.
      if (
        packageName !== '@happyvertical/smrt-app-runtime' &&
        isAppResolvable
      ) {
        if (needsSvelteCompilation && packageJson) {
          selective.set(packageName, {
            packageJson,
            packageRoot: path.dirname(packageJsonPath as string),
          });
        } else {
          external.add(packageName);
        }
      }

      if (!packageJsonPath || !packageJson) continue;
      for (const dependencies of [
        packageJson.dependencies,
        packageJson.optionalDependencies,
        packageJson.peerDependencies,
      ]) {
        for (const dependency of Object.keys(dependencies ?? {})) {
          if (
            dependency.startsWith('@happyvertical/smrt-') ||
            dependency === '@happyvertical/smrter'
          ) {
            pending.push({
              packageName: dependency,
              searchFrom: path.dirname(packageJsonPath),
            });
          }
        }
      }
    }
    return { external: [...external].sort(), selective };
  }

  function matchingExportTarget(
    exports: unknown,
    exportKey: string,
  ): { target: unknown; wildcard?: string } | undefined {
    if (!exports) return undefined;
    if (typeof exports === 'string') {
      return exportKey === '.' ? { target: exports } : undefined;
    }
    if (typeof exports !== 'object') return undefined;
    const exportMap = exports as Record<string, unknown>;
    if (exportKey in exportMap) return { target: exportMap[exportKey] };
    if (
      exportKey === '.' &&
      !Object.keys(exportMap).some((key) => key.startsWith('.'))
    ) {
      return { target: exportMap };
    }
    for (const [pattern, target] of Object.entries(exportMap)) {
      const wildcardIndex = pattern.indexOf('*');
      if (wildcardIndex < 0) continue;
      const prefix = pattern.slice(0, wildcardIndex);
      const suffix = pattern.slice(wildcardIndex + 1);
      if (exportKey.startsWith(prefix) && exportKey.endsWith(suffix)) {
        return {
          target,
          wildcard: exportKey.slice(
            prefix.length,
            exportKey.length - suffix.length,
          ),
        };
      }
    }
  }

  function svelteConditionTargets(value: unknown): string[] {
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([condition, target]) => {
      if (condition === 'svelte') {
        if (typeof target === 'string') return [target];
        return svelteConditionTargets(target);
      }
      return svelteConditionTargets(target);
    });
  }

  function resolvesToSvelteCondition(
    packageName: string,
    packageJson: ConsumerPackageJson,
    packageRoot: string,
    id: string,
    resolvedId: string | undefined,
  ): boolean {
    if (!resolvedId) return false;
    const exportKey =
      id === packageName ? '.' : `./${id.slice(packageName.length + 1)}`;
    const matched = matchingExportTarget(packageJson.exports, exportKey);
    const targets = matched ? svelteConditionTargets(matched.target) : [];
    if (exportKey === '.' && typeof packageJson.svelte === 'string') {
      targets.push(packageJson.svelte);
    }
    const normalizedResolved = resolvedId.split('?')[0];
    const canonical = (candidate: string): string =>
      fs.existsSync(candidate)
        ? fs.realpathSync(candidate)
        : path.resolve(candidate);
    return targets.some((target) => {
      const substituted = matched?.wildcard
        ? target.replaceAll('*', matched.wildcard)
        : target;
      return (
        canonical(path.resolve(packageRoot, substituted)) ===
        canonical(normalizedResolved)
      );
    });
  }

  async function generateConfigTypes(
    manifest?: ConsumerManifest,
  ): Promise<void> {
    if (!generateTypes || typesGenerated) return;

    if (manifest) {
      typeManifest = manifest;
    } else if (generationSnapshot) {
      typeManifest = loadGenerationSnapshot();
    } else {
      const resolved = await resolveConsumerPackages();
      typeManifest = await aggregateHosted(resolved.names, projectRoot, {
        explicit: resolved.explicit,
      });
    }
    await generateProjectTypes(typeManifest, typesDir, projectRoot);
    typesGenerated = true;
  }

  const plugin: SmrtVitePlugin = {
    name: 'smrt-consumer',

    // SvelteKit inventories routes in its config hook. Run before it so a
    // clean consumer build sees the explicit dependency routes on its first
    // invocation, even when sveltekit() appears first in vite.config.
    enforce: 'pre',

    config: {
      order: 'pre',
      async handler(userConfig, env) {
        projectRoot =
          options.projectRoot ??
          path.resolve(process.cwd(), userConfig.root ?? '.');
        const routeLifecycle = env ?? userConfig;
        routeLifecycleConfig = routeLifecycle;
        const consumerPackages = await resolveConsumerPackages();
        isBuild = env?.command === 'build';
        const ssrResolution = resolveConsumerSsrExternalPackages(
          consumerPackages.names,
        );
        selectiveSsrPackages = ssrResolution.selective;
        const previousConsumerRouteRoots =
          loadConsumerSvelteKitRouteRoots(projectRoot);
        if (consumerSvelteKit) {
          await assertConsumerSvelteKitFormerRouteRootsAreSafe(
            userConfig,
            projectRoot,
            previousConsumerRouteRoots,
            env,
          );
          const routeManifest = generationSnapshot
            ? loadGenerationSnapshot()
            : await aggregateHosted(consumerPackages.names, projectRoot, {
                explicit: consumerPackages.explicit,
              });
          const hostedManifest = selectConsumerRouteManifest(
            routeManifest,
            consumerSvelteKit,
          );
          const routesDir = canonicalConsumerRouteRoot(
            projectRoot,
            consumerSvelteKit.routesDir ?? 'src/routes/api',
          );
          const reservedRoutePaths = await activeProducerKnowledgeRoutePaths(
            userConfig,
            projectRoot,
            env,
          );
          const routeOptions = {
            lazyActivation: options.lazyActivation,
            enabled: true,
            routesDir,
            // Must equal the producer's, or the shared routesDir is refused.
            objectsDir: consumerSvelteKit.objectsDir ?? 'src/lib/objects',
            configPath: consumerSvelteKit.configPath ?? 'src/lib/server',
            configFileName: consumerSvelteKit.configFileName ?? 'smrt.ts',
            kebabRoutes: effectiveKebabRoutes,
            // These span a model set rather than one selected object, so new
            // consumer hosting starts fail-closed. Callers can opt in with the
            // generator's established option shapes.
            changesRoute: consumerUtilityOption(consumerSvelteKit.changesRoute),
            eventsRoute: consumerUtilityOption(consumerSvelteKit.eventsRoute),
            resourcesRoute: consumerUtilityOption(
              consumerSvelteKit.resourcesRoute,
            ),
            rejectRouteCollisions: true,
          };
          let ownershipJournaled = false;
          let reconciliationScheduled = false;
          await contributeSvelteKitRoutes(
            routeLifecycle,
            await expectedSvelteKitRouteOwners(
              userConfig,
              projectRoot,
              routeOptions.routesDir,
              env,
            ),
            projectRoot,
            {
              owner: 'consumer',
              routeManifest: hostedManifest,
              semanticManifest: routeManifest as unknown as SmartObjectManifest,
              options: routeOptions,
              reservedRoutePaths,
              beforeCleanup: async () => {
                // Route selection and collision checks have succeeded, but no
                // generated output has changed. SvelteKit type checking still
                // runs after this config hook and needs these declarations.
                await generateConfigTypes(routeManifest);
                // The generated TS registration imports this runtime module.
                // SvelteKit sync must resolve it before Vite buildStart runs.
                await generateRegistrationFile(
                  routeManifest,
                  projectRoot,
                  options.lazyActivation,
                );
                if (ownershipJournaled) return;
                ownershipJournaled = true;
                // Preflight has succeeded but no generated output has changed.
                // Keep both roots until old-root reconciliation commits.
                publishConsumerSvelteKitRouteRoots(projectRoot, [
                  ...previousConsumerRouteRoots,
                  routesDir,
                ]);
              },
              afterGenerate: async () => {
                if (reconciliationScheduled) return;
                reconciliationScheduled = true;
                const priorRoots = previousConsumerRouteRoots.filter(
                  (previousRoot) => previousRoot !== routesDir,
                );
                await reconcileConsumerSvelteKitRouteRoots(
                  routeLifecycle,
                  userConfig,
                  projectRoot,
                  priorRoots,
                  () =>
                    publishConsumerSvelteKitRouteRoots(projectRoot, [
                      routesDir,
                    ]),
                  env,
                );
              },
            },
          );
        } else {
          // Legacy/non-hosting SvelteKit consumers have no route preflight,
          // but still need physical virtual-module declarations before their
          // SvelteKit typecheck reaches Vite's later buildStart lifecycle.
          await generateConfigTypes();
          if (options.svelteKit && typeManifest) {
            await generateRegistrationFile(
              typeManifest,
              projectRoot,
              options.lazyActivation,
            );
          }
          if (previousConsumerRouteRoots.length > 0) {
            await reconcileConsumerSvelteKitRouteRoots(
              routeLifecycle,
              userConfig,
              projectRoot,
              previousConsumerRouteRoots,
              () => removeConsumerSvelteKitRouteRoots(projectRoot),
              env,
            );
          }
        }
        return {
          // This applies only to SSR. Client and Svelte-component builds still
          // compile provider exports normally, while Node keeps provider JS and
          // every shared SMRT runtime dependency in one pnpm package context.
          ssr: {
            external: ssrResolution.external,
            noExternal: [...selectiveSsrPackages.keys()].sort(),
          },
          build: {
            rollupOptions: {
              // Runtime registration evaluates provider entry points so their
              // exact constructors can be registered. Leave optional native
              // provider binaries to Node instead of parsing them as JavaScript.
              external: [/\.node$/],
            },
          },
        };
      },
    },

    configResolved(resolvedConfig) {
      if (consumerSvelteKit && routeLifecycleConfig) {
        assertSvelteKitRouteCoordinationComplete(routeLifecycleConfig);
      }
      producerApi = (resolvedConfig.plugins ?? []).find(
        (plugin) => plugin?.name === 'smrt-auto-service',
      )?.api as SmrtPluginApi | undefined;
    },

    configureServer(server) {
      devNativeSsrModules.configureServer(server);
    },

    async buildStart() {
      console.log('[smrt:consumer] Initializing SMRT consumer plugin');

      if (generationSnapshot) {
        typeManifest = loadGenerationSnapshot();
        console.log(
          `[smrt:consumer] Reusing verified generation snapshot (${generationSnapshot.provenance})`,
        );
        await generateRegistrationFile(
          typeManifest,
          projectRoot,
          options.lazyActivation,
        );
        if (generateTypes && !typesGenerated) {
          await generateProjectTypes(typeManifest, typesDir, projectRoot);
          typesGenerated = true;
        }
        return;
      }

      // Discover SMRT packages if not explicitly specified
      const resolvedPackages = await resolveConsumerPackages();
      smrtPackages = resolvedPackages.names;

      if (smrtPackages.length > 0) {
        console.log(
          `[smrt:consumer] Found SMRT packages: ${smrtPackages.join(', ')}`,
        );

        // Aggregate type manifests from discovered packages
        typeManifest = await aggregateHosted(smrtPackages, projectRoot, {
          explicit: resolvedPackages.explicit,
        });
        setConsumedRecipes(producerApi, typeManifest.recipes ?? []);
        // Wait before reading .smrt/manifest.json: a producer's parallel
        // buildStart writes its current local manifest after scanning. Reading
        // first could merge an older local manifest with a newer surface.
        const agentSurface = producerApi
          ? await producerApi.resolveKnowledgeAgentSurface()
          : undefined;

        // Save aggregated manifest for CLI discovery
        await saveAggregatedManifest(
          typeManifest,
          projectRoot,
          producerApi?.resolveKnowledgeConfig,
          agentSurface,
          await readLocalRecipeManifest(producerApi),
          resolvedPackages.explicit,
        );

        // Generate registration file for CLI class loading
        await generateRegistrationFile(
          typeManifest,
          projectRoot,
          options.lazyActivation,
        );

        // Generate types if requested
        if (generateTypes && !typesGenerated) {
          await generateProjectTypes(typeManifest, typesDir, projectRoot);
          typesGenerated = true;
        }
      } else {
        console.log('[smrt:consumer] No SMRT packages found');
        typeManifest = {
          version: '1.0.0',
          timestamp: MANIFEST_TIMESTAMP,
          objects: {},
        };
        setConsumedRecipes(producerApi, []);
        const staleRegisterPath = path.join(
          projectRoot,
          '.smrt',
          'register.js',
        );
        if (resolvedPackages.explicit && fs.existsSync(staleRegisterPath)) {
          fs.unlinkSync(staleRegisterPath);
        }
        if (producerApi) {
          const surface = await producerApi.resolveKnowledgeAgentSurface();
          await saveAggregatedManifest(
            typeManifest,
            projectRoot,
            producerApi.resolveKnowledgeConfig,
            surface,
            await readLocalRecipeManifest(producerApi),
            resolvedPackages.explicit,
          );
        }
      }
    },

    async resolveId(id, importer, resolveOptions) {
      // Resolve before selective native-SSR externalization. Without this
      // plugin the real package export is an empty, browser-safe fallback.
      if (id === '@happyvertical/smrt-svelte/cookbook/surfaces')
        return '\0smrt-consumer:web';
      if (resolveOptions?.ssr) {
        for (const [packageName, selectivePackage] of selectiveSsrPackages) {
          if (id !== packageName && !id.startsWith(`${packageName}/`)) {
            continue;
          }
          const resolved = await this.resolve(id, importer, {
            ...resolveOptions,
            skipSelf: true,
          });
          const compile =
            resolved?.id.endsWith('.svelte') || resolved?.id.endsWith('.css');
          // pnpm can install the same package in multiple peer contexts.
          // Compare against the export map/root visible to this importer,
          // rather than a different instance discovered from the app root.
          const importerPath = importer?.split('?')[0];
          const packageJsonPath =
            importerPath && path.isAbsolute(importerPath)
              ? findInstalledPackageJson(
                  packageName,
                  path.dirname(importerPath),
                )
              : undefined;
          const packageJson = packageJsonPath
            ? readInstalledPackageJson(packageJsonPath)
            : selectivePackage.packageJson;
          // The importer-relative instance can differ from the one Vite
          // resolved (duplicate pnpm peer contexts, virtual importers), so
          // also judge the resolved file against its own owning package.
          const owningPackageJsonPath = resolved
            ? findOwningPackageJson(packageName, resolved.id.split('?')[0])
            : undefined;
          const owningPackageJson = owningPackageJsonPath
            ? readInstalledPackageJson(owningPackageJsonPath)
            : undefined;
          const compileSvelteBarrel =
            (packageJson &&
              resolvesToSvelteCondition(
                packageName,
                packageJson,
                packageJsonPath
                  ? path.dirname(packageJsonPath)
                  : selectivePackage.packageRoot,
                id,
                resolved?.id,
              )) ||
            (owningPackageJsonPath &&
              owningPackageJson &&
              resolvesToSvelteCondition(
                packageName,
                owningPackageJson,
                path.dirname(owningPackageJsonPath),
                id,
                resolved?.id,
              ));
          if (!compile && !compileSvelteBarrel) {
            if (isBuild) return { id, external: true };
            if (!resolved) return;
            const filename = resolved.id.split('?')[0];
            if (!path.isAbsolute(filename)) return resolved;
            devNativeSsrModules.register(
              filename,
              filename.endsWith('.mjs') ||
                (!filename.endsWith('.cjs') && packageJson?.type === 'module')
                ? 'module'
                : 'commonjs',
            );
            return resolved;
          }
          break;
        }
      }
      // Resolve virtual modules to generated type declarations
      if (id in VIRTUAL_MODULES) {
        // Generated declarations are ambient TypeScript declarations, not
        // executable JavaScript. Vite must always load the consumer runtime
        // module after default type generation writes them.
        if (id !== '@smrt/types') {
          return `\0${VIRTUAL_MODULES[id as keyof typeof VIRTUAL_MODULES]}`;
        }

        const typeFileName = getTypeFileName(id);
        const typePath = path.join(projectRoot, typesDir, typeFileName);

        // If types file exists, resolve to it
        if (fs.existsSync(typePath)) {
          return typePath;
        }

        // Otherwise use virtual module ID for runtime resolution
        return `\0${VIRTUAL_MODULES[id as keyof typeof VIRTUAL_MODULES]}`;
      }
      return null;
    },

    async load(id, loadOptions) {
      // Handle virtual modules if types aren't available
      const cleanId = id.startsWith('\0') ? id.slice(1) : id;

      if (!typeManifest) {
        typeManifest = generationSnapshot
          ? loadGenerationSnapshot()
          : {
              version: '1.0.0',
              timestamp: MANIFEST_TIMESTAMP,
              objects: {},
            };
      }

      switch (cleanId) {
        case 'smrt-consumer:routes':
          return generateFallbackRoutesModule();

        case 'smrt-consumer:client':
          return generateFallbackClientModule(typeManifest, {
            kebabRoutes: effectiveKebabRoutes,
          });

        case 'smrt-consumer:mcp':
          return generateFallbackMcpModule();

        case 'smrt-consumer:types':
          return generateFallbackTypesModule(typeManifest);

        case 'smrt-consumer:manifest':
          return generateFallbackManifestModule(typeManifest);

        case 'smrt-consumer:web':
          return generateWebModule(
            typeManifest as unknown as SmartObjectManifest,
            {
              kebabRoutes: effectiveKebabRoutes,
              ssr: loadOptions?.ssr,
              lazyActivation: options.lazyActivation,
            },
          );

        default:
          return null;
      }
    },
  };
  markSvelteKitRouteParticipant(
    plugin,
    'consumer',
    Boolean(consumerSvelteKit),
    consumerSvelteKit?.routesDir ?? 'src/routes/api',
    undefined,
    () => projectRoot,
  );
  return plugin;
}

/**
 * Discover SMRT packages from a consumer app's dependencies.
 *
 * Intentional split (#1579): this **consumer-plugin** path is async and
 * resolves SMRT packages from the downstream app's `package.json` dependency
 * names (`@have/`/`smrt` heuristic + `hasSmrtManifest` probe) inside the Vite
 * consumer plugin. It is deliberately separate from the build-time
 * `discoverSmrtPackages()` in `src/manifest/discover-smrt-packages.ts` — a
 * synchronous, lockfile-cached `node_modules` manifest scan used for manifest
 * generation. Different inputs, contexts, and lifecycles, not duplicated logic.
 */
async function discoverSmrtPackages(projectRoot: string): Promise<string[]> {
  const packages: string[] = [];
  const nodeModulesPath = path.join(projectRoot, 'node_modules');

  if (!fs.existsSync(nodeModulesPath)) {
    return packages;
  }

  try {
    // Check package.json for workspace dependencies
    const packageJsonPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
      const allDeps = {
        ...packageJson.dependencies,
        ...packageJson.devDependencies,
        ...packageJson.peerDependencies,
      };

      // Look for packages that likely contain SMRT objects
      for (const [name, version] of Object.entries(allDeps)) {
        if (
          typeof version === 'string' &&
          (name.includes('smrt') ||
            name.includes('@have/') ||
            (await hasSmrtManifest(nodeModulesPath, name)))
        ) {
          packages.push(name);
        }
      }
    }
  } catch (error) {
    console.warn('[smrt:consumer] Error discovering packages:', error);
  }

  return packages;
}

/**
 * Entries of the existing `.smrt/manifest.json` that this write keeps beside
 * the fresh aggregation. The local project's entries belong to `smrtPlugin()`
 * and are kept as written. Another package's entry the aggregation did not
 * produce is carried only while it still describes what is installed: its
 * provider is installed, declares it, and has its recorded version (#5035).
 */
function carriedExistingObjects(
  existing: ConsumerManifest['objects'],
  localPackageName: string | undefined,
  aggregated: ConsumerManifest['objects'],
  authoritativeProviders: ReadonlySet<string>,
  projectRoot: string,
  explicitProviders = false,
): ConsumerManifest['objects'] {
  const kept: ConsumerManifest['objects'] = {};
  const carried: ConsumerManifest['objects'] = {};
  for (const [key, entry] of Object.entries(existing ?? {})) {
    if (Object.hasOwn(aggregated, key)) continue;
    const { packageName: owner, providerPackageName } = (entry ?? {}) as {
      packageName?: unknown;
      providerPackageName?: unknown;
    };
    if (typeof owner !== 'string' || !owner || owner === localPackageName) {
      kept[key] = entry;
      continue;
    }
    // When consumer packages are explicitly configured, any external entry
    // whose provider is not in the current aggregation was removed from
    // `consumer.packages` and must be dropped (#6625).
    const provider =
      typeof providerPackageName === 'string' && providerPackageName
        ? providerPackageName
        : owner;
    if (explicitProviders || authoritativeProviders.has(provider)) continue;
    carried[key] = entry;
  }
  return {
    ...kept,
    ...retainInstalledCarriedEntries(carried, projectRoot).retained,
  };
}

/**
 * Whether a dependency looks like a SMRT package, for the name-heuristic
 * discovery path only.
 *
 * This decides whether a package this framework knows nothing about is pulled
 * into aggregation at all, so mere existence of a manifest-shaped file is not
 * enough: `manifest.json` at a package root or `dist/manifest.json` is a
 * common artifact of unrelated tooling (Vite build manifests, PWA and
 * extension manifests). A false positive would announce a stranger under
 * "Found SMRT packages", tell the user to publish a manifest for a package
 * that has nothing to do with SMRT, and — for a JS candidate — evaluate that
 * dependency's module inside the build.
 *
 * A JSON candidate is therefore confirmed by parsing it and requiring
 * `moduleType: 'smrt'`, matching what build-time discovery requires. A JS
 * candidate cannot be identified without importing it, which is the thing
 * being avoided, so only the historical `dist/manifest/static-manifest.js`
 * location counts — exactly the probe this function used before #2923.
 */
async function hasSmrtManifest(
  nodeModulesPath: string,
  packageName: string,
): Promise<boolean> {
  const packagePath = path.join(nodeModulesPath, packageName);
  const legacyStaticManifest = legacyStaticManifestPath(packagePath);

  for (const manifestPath of packageManifestCandidates(packagePath)) {
    if (!fs.existsSync(manifestPath)) continue;

    if (!manifestPath.endsWith('.json')) {
      if (manifestPath === legacyStaticManifest) return true;
      continue;
    }

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
        moduleType?: string;
      };
      if (manifest?.moduleType === 'smrt') return true;
    } catch {
      // Not a readable SMRT manifest; keep probing the remaining candidates.
    }
  }

  return false;
}

/**
 * Aggregate type manifests from multiple packages.
 *
 * A package that yields no usable manifest is never dropped silently
 * (issue #2923): an explicitly listed package fails the build, and a
 * heuristically discovered one warns by name. Silence here surfaces much
 * later as missing tables, routes, and generated types with nothing in the
 * build log to connect them to the package that was skipped.
 *
 * @param packages - Package names to aggregate.
 * @param projectRoot - Consumer project root containing `node_modules`.
 * @param options - `explicit` marks a caller-supplied `packages` list, whose
 *   entries are assertions rather than guesses and therefore fail closed.
 */
async function aggregateTypeManifests(
  packages: string[],
  projectRoot: string,
  options: { explicit?: boolean } = {},
): Promise<ConsumerManifest> {
  // `@scope/pkg/entry` consumes only that entry's manifest; everything keyed
  // by package (dependencies, retirements, providers) uses the package name.
  const groups = groupPackageSpecs(packages);
  const packageNames = [...groups.keys()];
  const selections = [...groups].flatMap<{
    packageName: string;
    entry?: string;
  }>(([packageName, entries]) =>
    entries.length
      ? entries.map((entry) => ({ packageName, entry }))
      : [{ packageName }],
  );
  const aggregatedManifest: ConsumerManifest = {
    version: '1.0.0',
    timestamp: MANIFEST_TIMESTAMP,
    smrtDependencies: [...packageNames],
    objects: {},
  };

  const unresolvedPackages: string[] = [];
  const objectSources = new Map<string, string>();
  const recipes = new Map<string, RecipeDefinition>();
  const retiredTables: RetiredTable[] = [];

  for (const { packageName, entry } of selections) {
    const spec = entry ? `${packageName}/${entry}` : packageName;
    let loadedManifest = false;
    try {
      // Load package.json for version and export information
      const packageJsonPath = findInstalledPackageJson(
        packageName,
        projectRoot,
      );
      if (!packageJsonPath) {
        console.warn(
          `[smrt:consumer] Could not read package.json for ${packageName}`,
        );
        unresolvedPackages.push(packageName);
        continue;
      }
      const packageDir = path.dirname(packageJsonPath);
      let packageJson: ConsumerPackageJson;
      try {
        const packageJsonContent = fs.readFileSync(packageJsonPath, 'utf-8');
        packageJson = JSON.parse(packageJsonContent) as ConsumerPackageJson;
      } catch {
        console.warn(
          `[smrt:consumer] Could not read package.json for ${packageName}`,
        );
        unresolvedPackages.push(packageName);
        continue;
      }

      // Try the package's declared manifest export first, then convention.
      const entryPath = entry
        ? packageEntryManifestPath(packageDir, packageJson, entry)
        : undefined;
      const manifestCandidates = entry
        ? entryPath
          ? [entryPath]
          : []
        : packageManifestCandidates(packageDir, packageJson);

      for (const manifestPath of manifestCandidates) {
        if (fs.existsSync(manifestPath)) {
          // Import or read the manifest. A candidate that exists but cannot be
          // read, parsed, or imported must not end the search: the export map
          // is probed before the conventional paths, so letting one stale or
          // malformed exported target throw out of this loop would take away
          // the `dist/manifest.json` fallback a package used to load through.
          let manifest: Partial<ConsumerManifest> | undefined;
          try {
            if (manifestPath.endsWith('.js')) {
              const manifestModule = await import(
                executableManifestUrl(manifestPath)
              );
              manifest =
                manifestModule.staticManifest || manifestModule.default;
            } else {
              const manifestContent = fs.readFileSync(manifestPath, 'utf-8');
              manifest = JSON.parse(
                manifestContent,
              ) as Partial<ConsumerManifest>;
            }
          } catch (error) {
            console.warn(
              `[smrt:consumer] Could not load manifest candidate ${manifestPath} for ${packageName}; trying the next location:`,
              error,
            );
            continue;
          }

          if (manifest?.objects) {
            console.log(
              `[smrt:consumer] Loaded manifest from ${packageName} (${Object.keys(manifest.objects).length} objects)`,
            );

            // Checked (#5005): a package's manifest carries its own entries
            // and, when it was built as an app (app-shell), those of the
            // packages it depends on (its `smrtDependencies`), each labelled
            // with its own package. An entry of any other package is refused.
            retiredTables.push(
              ...readManifestRetiredTables(
                { packageName, retiredTables: manifest.retiredTables },
                {
                  source: `the manifest of ${packageName}`,
                  consumed: Array.isArray(manifest.smrtDependencies)
                    ? manifest.smrtDependencies
                    : [],
                  outside: 'refuse',
                },
              ),
            );

            for (const recipe of manifest.recipes ?? []) {
              const prior = recipes.get(recipe.id);
              if (prior && !isDeepStrictEqual(prior, recipe)) {
                throw new AmbiguousProviderGraphError(
                  `[smrt:consumer] Conflicting recipe ${recipe.id}`,
                );
              }
              recipes.set(recipe.id, recipe);
            }

            // ENHANCED: Preserve package metadata for each object
            for (const [objectName, objectDef] of Object.entries(
              manifest.objects,
            )) {
              const def = objectDef;
              const importPath =
                def.importPath || determineImportPath(packageJson);
              const importPackageName = importPath.startsWith('@')
                ? importPath.split('/').slice(0, 2).join('/')
                : importPath.split('/')[0];
              const sourcePackageJson =
                importPackageName === packageName ? packageJsonPath : undefined;
              const resolvedSourcePackageJson =
                sourcePackageJson ??
                findInstalledPackageJson(importPackageName, packageDir);
              const sourceIdentity = resolvedSourcePackageJson
                ? fs.realpathSync(resolvedSourcePackageJson)
                : `${packageName}\0${importPackageName}`;
              const priorSource = objectSources.get(objectName);
              if (priorSource && priorSource !== sourceIdentity) {
                throw new AmbiguousProviderGraphError(
                  `[smrt:consumer] ${objectName} is contributed by multiple installed provider graphs; refusing ambiguous constructor identity`,
                );
              }
              if (priorSource) continue;
              objectSources.set(objectName, sourceIdentity);

              aggregatedManifest.objects[objectName] = {
                ...def,
                // Ensure package metadata is preserved/set
                packageName:
                  def.packageName || manifest.packageName || packageName,
                packageVersion:
                  def.packageVersion ||
                  manifest.packageVersion ||
                  packageJson.version,
                // Add fallback import paths if missing
                importPath,
                providerPackageName: packageName,
                ...(entry ? { manifestEntry: entry } : {}),
                exportName: def.exportName || def.className || objectName,
                collectionExportName:
                  def.collectionExportName ||
                  `${def.className || objectName}Collection`,
              };
            }

            loadedManifest = true;
            break; // Use first found manifest for this package
          }
        }
      }
    } catch (error) {
      if (error instanceof AmbiguousProviderGraphError) throw error;
      // A malformed or mislabelled retirement fails the build by name (#5005).
      if (error instanceof RetiredTableDeclarationError) throw error;
      console.warn(
        `[smrt:consumer] Error loading manifest from ${packageName}:`,
        error,
      );
    }

    if (!loadedManifest) {
      unresolvedPackages.push(spec);
    }
  }

  if (unresolvedPackages.length > 0) {
    const named = unresolvedPackages.join(', ');
    if (options.explicit) {
      throw new Error(
        `[smrt:consumer] No SMRT manifest could be resolved for ${named}. ` +
          'Listed packages must publish a manifest through ' +
          'package.json#exports ("./manifest.json") or at dist/manifest.json, ' +
          'dist/manifest/static-manifest.js, or manifest.json. Build the ' +
          'package, or remove it from smrtConsumer({ packages }).',
      );
    }
    // Discovery matches on dependency name, so a hit here is a guess: some
    // matched packages (UI/runtime helpers) legitimately have no objects.
    // Name them anyway — a missing manifest is otherwise invisible until the
    // objects turn up absent from routes and schema.
    console.warn(
      `[smrt:consumer] No SMRT manifest could be resolved for ${named}; ` +
        'contributing 0 objects. If the package provides SMRT objects, ' +
        'publish its manifest through package.json#exports ("./manifest.json").',
    );
  }

  aggregatedManifest.recipes = [...recipes.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  // Only entries of the packages this build depends on: what the build
  // description and stamp honour (`honouredRetiredTables`, by
  // `smrtDependencies`), and so all that registration accepts. A carried
  // entry of a package reached only through another package is left out.
  const consumedPackages = new Set(packageNames);
  const consumedRetired = mergeRetiredTables(
    retiredTables.filter((entry) => consumedPackages.has(entry.packageName)),
  );
  if (consumedRetired.length > 0)
    aggregatedManifest.retiredTables = consumedRetired;
  aggregatedProviders.set(
    aggregatedManifest,
    new Set(
      packageNames.filter(
        (name) =>
          !unresolvedPackages.some(
            (spec) => parsePackageSpec(spec).packageName === name,
          ),
      ),
    ),
  );
  return aggregatedManifest;
}

/**
 * Module URL of an executable manifest at its current revision. Node caches a
 * module per URL for the life of the process, so a provider rebuilt in place
 * between two aggregations would otherwise answer with its old declarations
 * (and a deleted model would be written back). The query names the file's
 * mtime, ctime, size and inode, so an unchanged file reuses one module.
 */
function executableManifestUrl(manifestPath: string): string {
  const stats = fs.statSync(manifestPath);
  const revision = [stats.mtimeMs, stats.ctimeMs, stats.size, stats.ino].join(
    '-',
  );
  return `${pathToFileURL(manifestPath).href}?smrt-manifest=${revision}`;
}

/**
 * The providers whose manifest an aggregation actually loaded, by the
 * aggregated manifest object (kept beside it rather than written into it).
 * Their declarations are authoritative when the aggregated manifest is
 * saved over the previous file.
 */
const aggregatedProviders = new WeakMap<object, ReadonlySet<string>>();

/**
 * Determine import path from package.json
 */
function determineImportPath(packageJson: ConsumerPackageJson): string {
  const packageName = packageJson.name;

  if (!packageName) {
    throw new Error('Package name not found in package.json');
  }

  // Strategy 1: Check for specific exports
  if (packageJson.exports) {
    // Check for objects export
    if (packageJson.exports['./objects']) {
      return `${packageName}/objects`;
    }

    // Check for main export
    const mainExport = packageJson.exports['.'];
    if (mainExport) {
      // Handle conditional exports
      if (typeof mainExport === 'object' && mainExport !== null) {
        const conditional = mainExport as Record<string, unknown>;
        if (conditional.import) {
          return packageName;
        }
        if (conditional.default) {
          return packageName;
        }
      }
      return packageName;
    }
  }

  // Strategy 2: Check main field
  if (packageJson.main) {
    return packageName;
  }

  // Strategy 3: Fallback to package name
  return packageName;
}

/**
 * Save aggregated manifest to .smrt/manifest.json for CLI discovery.
 *
 * Merge-preserving: `smrtPlugin()` writes the project's own scanned objects
 * to the same file (`writeLocalManifest`, issue #963), and both writes happen
 * in parallel `buildStart` hooks — so a plain overwrite here would clobber
 * the local objects whenever this plugin's write lands last (issue #1760
 * review). Local field metadata would then silently vanish from CLI schema
 * commands and from server runtimes that seed `.smrt/manifest.json`, dropping
 * domain columns on write. This function therefore only ADDS/refreshes the
 * external-package entries it owns and preserves everything else already in
 * the file (including the top-level `packageName` the local write sets).
 */
async function saveAggregatedManifest(
  manifest: ConsumerManifest,
  projectRoot: string,
  resolveKnowledgeConfig?: SmrtPluginApi['resolveKnowledgeConfig'],
  agentSurface?: DomainKnowledgeAgentSurface,
  localManifest: SmartObjectManifest | null = null,
  explicitProviders = false,
): Promise<void> {
  const smrtDir = path.join(projectRoot, '.smrt');
  const manifestPath = path.join(smrtDir, 'manifest.json');

  try {
    // Create .smrt directory if it doesn't exist
    if (!fs.existsSync(smrtDir)) {
      fs.mkdirSync(smrtDir, { recursive: true });
    }

    // Merge with whatever is on disk: existing entries (typically the local
    // project's objects written by smrtPlugin) are preserved; aggregated
    // external entries win for the qualified names this plugin owns.
    let merged: ConsumerManifest = {
      ...manifest,
      objects: { ...manifest.objects },
    };
    if (fs.existsSync(manifestPath)) {
      try {
        const existing = JSON.parse(
          fs.readFileSync(manifestPath, 'utf-8'),
        ) as Partial<ConsumerManifest>;
        // A test-run manifest left here by an older test runner describes
        // inline test fixtures, not the local project (#2760): replace it
        // rather than carrying its objects and marker into a build output.
        if (
          existing &&
          typeof existing.objects === 'object' &&
          !isTestArtifactManifest(existing)
        ) {
          merged = {
            ...existing,
            ...manifest,
            // The aggregated manifest carries no packageName; keep the local
            // project's (used as the manifest cache key at runtime).
            ...(existing.packageName
              ? { packageName: existing.packageName }
              : {}),
            objects: {
              ...carriedExistingObjects(
                existing.objects as ConsumerManifest['objects'],
                existing.packageName,
                manifest.objects,
                aggregatedProviders.get(manifest) ?? new Set(),
                projectRoot,
                explicitProviders,
              ),
              ...manifest.objects,
            },
          };
          // Rebuilt from the current dependencies each time (#5005): only the
          // local package's own entries (written by smrtPlugin) stay from the
          // file, so a package the app no longer depends on drops out.
          const local = existing.packageName;
          const unioned = mergeRetiredTables(
            local
              ? readManifestRetiredTables(
                  {
                    packageName: local,
                    retiredTables: (existing.retiredTables ?? []).filter(
                      (entry) => entry?.packageName === local,
                    ),
                  },
                  { source: manifestPath },
                )
              : [],
            manifest.retiredTables,
          );
          if (unioned.length > 0) merged.retiredTables = unioned;
          else delete merged.retiredTables;
        }
      } catch {
        // Unreadable/corrupt existing file — fall back to a plain write.
      }
    }

    merged.objects = canonicalManifestObjects(merged.objects);
    if (localManifest) {
      const dependencies = new Set([
        ...(localManifest.smrtDependencies ?? []),
        ...(manifest.smrtDependencies ?? []),
      ]);
      if (dependencies.size) merged.smrtDependencies = [...dependencies].sort();
      else delete merged.smrtDependencies;
    }
    const recipes = mergeManifestRecipes(
      localManifest?.recipes,
      manifest.recipes,
    );
    if (recipes.length) merged.recipes = recipes;
    else delete merged.recipes;
    if (localManifest) {
      if (localManifest.browser) merged.browser = localManifest.browser;
      else delete merged.browser;
    }
    merged = annotateModelReplacements(merged);

    // Stamp after the replacement annotation so the stamp describes the
    // manifest that is written (#4929).
    merged.schemaFingerprint = tryComputeManifestSchemaFingerprint(
      merged as unknown as SmartObjectManifest,
      (error) =>
        console.warn(`[smrt] No schema fingerprint written: ${error.message}`),
    );

    // smrtPlugin writes the local knowledge artifact before this consumer
    // plugin merges external package entries into the same manifest. Refresh
    // the artifact from the merged manifest so its source hash always names
    // the manifest that CLI discovery and server runtimes actually consume.
    // The consumer deliberately does not load the scanner. Only carry a
    // surface from the current producer scan: a prior artifact can describe
    // declarations that have since changed while retaining the same path.
    // Re-hashing that current path under a stale declaration would make an
    // incorrect agent contract look fresh.
    const knowledgePath = path.join(smrtDir, 'smrt-knowledge.json');
    const packageJsonPath = path.join(projectRoot, 'package.json');
    const packageJson = fs.existsSync(packageJsonPath)
      ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
      : undefined;
    const knowledgeConfig = resolveKnowledgeConfig
      ? await resolveKnowledgeConfig(merged as unknown as SmartObjectManifest)
      : await resolveFileKnowledgeConfig(
          projectRoot,
          merged.packageName ?? packageJson?.name,
        );
    // The app's build module, from the same merged manifest in the same
    // publish, so its description is the one migrate reads (#4929).
    const buildSchemaModule = {
      path: path.join(smrtDir, BUILD_SCHEMA_MODULE),
      content: generateBuildSchemaModule(
        merged as unknown as SmartObjectManifest,
      ),
    };
    if (knowledgeConfig.enabled === false) {
      publishArtifactFiles([
        buildSchemaModule,
        { path: manifestPath, content: JSON.stringify(merged, null, 2) },
      ]);
      return;
    }
    let knowledge = localKnowledgeRecipes(
      buildDomainKnowledgeManifest({
        manifest: merged as unknown as SmartObjectManifest,
        rootDir: projectRoot,
        packageJson,
        manifestPath,
        config: knowledgeConfig,
        agentSurface,
      }),
      localManifest,
    );
    if (fs.existsSync(knowledgePath)) {
      try {
        const previous = JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));
        knowledge = stableKnowledgeTimestamp(
          localKnowledgeRecipes(knowledge, localManifest, previous),
          previous,
        );
      } catch {
        /* Replace malformed knowledge. */
      }
    }
    // Stage both artifacts before replacing either. Renames are individually
    // atomic; if a synchronous later rename fails, restore every earlier
    // replacement. A process crash between renames cannot be made pair-atomic
    // with ordinary filesystem operations, so the next generation remains the
    // freshness repair path for that distinct failure mode.
    publishArtifactFiles([
      buildSchemaModule,
      { path: knowledgePath, content: JSON.stringify(knowledge, null, 2) },
      { path: manifestPath, content: JSON.stringify(merged, null, 2) },
    ]);

    console.log(
      `[smrt:consumer] Saved aggregated manifest to .smrt/manifest.json (${Object.keys(merged.objects).length} objects)`,
    );
  } catch (error) {
    throw new Error('[smrt:consumer] Failed to save aggregated manifest', {
      cause: error,
    });
  }
}

/**
 * Generate registration file for CLI class loading
 *
 * Creates .smrt/register.js with static imports and registrations
 * for all external SMRT objects discovered during build.
 */
async function generateRegistrationFile(
  manifest: ConsumerManifest,
  projectRoot: string,
  lazyActivation = false,
): Promise<void> {
  const smrtDir = path.join(projectRoot, '.smrt');
  const registerPath = path.join(smrtDir, 'register.js');
  if (lazyActivation) {
    const manifestPath = path.join(smrtDir, 'manifest.json');
    const existing = fs.existsSync(manifestPath)
      ? (JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ConsumerManifest)
      : undefined;
    const full = {
      ...manifest,
      ...(existing?.packageName ? { packageName: existing.packageName } : {}),
      objects: { ...existing?.objects, ...manifest.objects },
    };
    const generated = generateActivationRegistration(
      full as unknown as SmartObjectManifest,
      { projectRoot, outputDir: smrtDir, splitDeclarations: true },
    );
    fs.mkdirSync(smrtDir, { recursive: true });
    for (const file of Object.keys(generated.files))
      fs.mkdirSync(path.dirname(path.join(smrtDir, file)), { recursive: true });
    publishArtifactFiles([
      ...Object.entries(generated.files).map(([file, content]) => ({
        path: path.join(smrtDir, file),
        content,
      })),
      {
        path: registerPath,
        // This app build's schema first, as in the eager register (#4929).
        content: `import './${BUILD_SCHEMA_MODULE}';\n${generated.source}`,
      },
      {
        path: path.join(smrtDir, 'activation-manifest.json'),
        content: JSON.stringify(generated.manifest, null, 2),
      },
    ]);
    return;
  }

  // Bind every imported symbol to a generated local name. Aggregated manifests
  // may contain same-named exports from different packages (and may list a
  // collection both beside its object and as its own manifest entry), so using
  // provider export names as local bindings can produce invalid duplicate
  // imports in a production consumer bundle.
  const importBindings = new Map<string, string>();
  const importsByPath = new Map<string, Map<string, string>>();
  const transitiveNamespaces = new Map<
    string,
    {
      binding: string;
      providerPackageName: string;
      importPath: string;
      viteOnly: boolean;
    }
  >();
  // Modules that resolve to TypeScript source (#3092): Vite SSR compiles
  // them, plain Node cannot. The register imports them only under Vite.
  const typeScriptSourceMemo = new Map<string, boolean>();
  const isTypeScriptSource = (specifier: string, fromDir: string): boolean => {
    const key = `${fromDir}\0${specifier}`;
    let answer = typeScriptSourceMemo.get(key);
    if (answer === undefined) {
      answer = resolvesToTypeScriptSource(specifier, fromDir);
      typeScriptSourceMemo.set(key, answer);
    }
    return answer;
  };
  const viteOnlyImportPaths = new Set<string>();
  const markViteOnlyImport = (importPath: string): void => {
    if (isTypeScriptSource(importPath, projectRoot)) {
      viteOnlyImportPaths.add(importPath);
    }
  };
  const transitiveBindings = new Map<
    string,
    { binding: string; namespaceBinding: string; exportName: string }
  >();
  const transitiveCollectionChecks: Array<{
    collectionBinding: string;
    itemBinding: string;
    viteOnly: boolean;
  }> = [];
  let nextImportBinding = 0;
  const getImportBinding = (importPath: string, exportName: string): string => {
    const key = `${importPath}\0${exportName}`;
    const existing = importBindings.get(key);
    if (existing) return existing;
    const binding = `__smrt_consumer_${nextImportBinding++}`;
    importBindings.set(key, binding);
    const specifiers =
      importsByPath.get(importPath) ?? new Map<string, string>();
    specifiers.set(exportName, binding);
    importsByPath.set(importPath, specifiers);
    markViteOnlyImport(importPath);
    return binding;
  };
  const getTransitiveBinding = (
    importPath: string,
    providerPackageName: string,
    exportName: string,
  ): string => {
    const namespaceKey = `${providerPackageName}\0${importPath}`;
    let namespace = transitiveNamespaces.get(namespaceKey);
    if (!namespace) {
      const providerPackageJson = findInstalledPackageJson(
        providerPackageName,
        projectRoot,
      );
      namespace = {
        binding: `__smrt_transitive_provider_${transitiveNamespaces.size}`,
        providerPackageName,
        importPath,
        viteOnly: Boolean(
          providerPackageJson &&
            isTypeScriptSource(importPath, path.dirname(providerPackageJson)),
        ),
      };
      transitiveNamespaces.set(namespaceKey, namespace);
    }
    const key = `${namespaceKey}\0${exportName}`;
    const existing = transitiveBindings.get(key);
    if (existing) return existing.binding;
    const binding = `__smrt_consumer_${nextImportBinding++}`;
    transitiveBindings.set(key, {
      binding,
      namespaceBinding: namespace.binding,
      exportName,
    });
    return binding;
  };
  const isSameProjectAndProviderImport = (
    importPath: string,
    providerPackageName?: string,
  ): boolean => {
    const importPackageName = packageNameFromImportPath(importPath);
    const projectPackageJson = findInstalledPackageJson(
      importPackageName,
      projectRoot,
    );
    if (!providerPackageName) return Boolean(projectPackageJson);

    const providerPackageJson = findInstalledPackageJson(
      providerPackageName,
      projectRoot,
    );
    if (!providerPackageJson) return false;
    const providerImportPackageJson =
      importPackageName === providerPackageName
        ? providerPackageJson
        : findInstalledPackageJson(
            importPackageName,
            path.dirname(providerPackageJson),
          );
    return sameInstalledPackage(projectPackageJson, providerImportPackageJson);
  };

  const registrations: string[] = [];
  const registrationManifests: Record<string, Partial<ConsumerManifest>> = {};
  let importedEntryCount = 0;
  let registeredObjectCount = 0;

  const manifestObjects = manifest.objects;
  const manifestObjectLookup = new Map<string, ConsumerObjectDefinition>();
  for (const [key, def] of Object.entries(manifestObjects)) {
    const candidate = def;
    const lookupKeys = [
      key,
      key.includes(':') ? key.split(':').pop() : undefined,
      candidate.qualifiedName,
      candidate.className,
      candidate.exportName,
    ];

    for (const lookupKey of lookupKeys) {
      if (lookupKey && !manifestObjectLookup.has(lookupKey)) {
        manifestObjectLookup.set(lookupKey, candidate);
      }
    }
  }

  const collectionClassMemo = new WeakMap<object, boolean>();
  const svelteRootImportWarnings = new Set<string>();
  // External objects imported from a package ROOT, grouped by package, so the
  // Svelte-root warning below can name every affected object once per package.
  const rootImportedObjects = new Map<string, string[]>();
  for (const [objectName, def] of Object.entries(manifestObjects)) {
    if (!def.packageName || def.packageName === manifest.packageName) continue;
    const objectImportPath = def.importPath || def.packageName;
    if (objectImportPath !== packageNameFromImportPath(objectImportPath)) {
      continue;
    }
    const names = rootImportedObjects.get(objectImportPath) ?? [];
    names.push(def.className || def.exportName || objectName);
    names.sort((left, right) => left.localeCompare(right));
    rootImportedObjects.set(objectImportPath, names);
  }

  const isCollectionClass = (
    def: ConsumerObjectDefinition | undefined,
    seen = new Set<string>(),
  ): boolean => {
    if (!def || typeof def !== 'object') {
      return false;
    }

    const cached = collectionClassMemo.get(def);
    if (cached !== undefined) {
      return cached;
    }

    if (
      def?.extends === 'SmrtCollection' ||
      def?.extendsTypeArg !== undefined
    ) {
      collectionClassMemo.set(def, true);
      return true;
    }

    const parentName = def?.extendsQualified || def?.extends;
    if (!parentName || seen.has(parentName)) {
      collectionClassMemo.set(def, false);
      return false;
    }
    seen.add(parentName);

    const parentDef = manifestObjectLookup.get(parentName);
    const isCollection = parentDef ? isCollectionClass(parentDef, seen) : false;
    collectionClassMemo.set(def, isCollection);

    return isCollection;
  };

  for (const [objectName, objectDef] of Object.entries(manifestObjects)) {
    const def = objectDef;

    // Skip local objects (they're imported from local entry point)
    if (!def.packageName || def.packageName === manifest.packageName) {
      continue;
    }

    const importPath = def.importPath || def.packageName;
    const exportName = def.exportName || def.className || objectName;
    const collectionExportName = def.collectionExportName;
    const hasCollection = def.hasCollection; // Check if collection class actually exists
    const tableName = def.collection || objectName.toLowerCase();
    const qualifiedName =
      def.qualifiedName ||
      (objectName.includes(':')
        ? objectName
        : `${def.packageName}:${def.className || exportName}`);

    const providerPackageName = def.providerPackageName;
    const appResolvable = isSameProjectAndProviderImport(
      importPath,
      providerPackageName,
    );
    if (!appResolvable && !providerPackageName) {
      throw new Error(
        `[smrt:consumer] ${objectName} has no configured provider provenance for ${importPath}`,
      );
    }
    // An object exported only from a root the package declares as a Svelte
    // entry leaves the register no server-safe module to import: the root
    // import (static, or transitive through the owning provider's context)
    // is the only way to reach the constructor, so it is kept. Vite SSR
    // works; plain Node (`smrt db:migrate`, workers) can load it only when
    // that root really is Node-safe, which the declaration cannot prove
    // either way. Say so once per package rather than failing a build whose
    // consumer may never run outside Vite (#4219).
    if (
      importPath === packageNameFromImportPath(importPath) &&
      !svelteRootImportWarnings.has(importPath)
    ) {
      svelteRootImportWarnings.add(importPath);
      const providerPackageJsonPath = appResolvable
        ? undefined
        : findInstalledPackageJson(providerPackageName as string, projectRoot);
      const rootPackageJsonPath = appResolvable
        ? findInstalledPackageJson(importPath, projectRoot)
        : providerPackageJsonPath &&
          findInstalledPackageJson(
            importPath,
            path.dirname(providerPackageJsonPath),
          );
      if (
        isComponentBearingRoot(readInstalledPackageJson(rootPackageJsonPath))
      ) {
        console.warn(
          `[smrt:consumer] ${importPath} declares a Svelte root entry (a "svelte" field, or a "svelte" condition or a .svelte/.css target on its "." export) and exports ${(rootImportedObjects.get(importPath) ?? [objectName]).join(', ')} only from that root; .smrt/register.js keeps the root import${appResolvable ? '' : ` (loaded through ${providerPackageName})`}. Verify that root loads under plain Node (smrt db:migrate, task/schedule workers), or publish the package's @smrt() objects from a ./models or ./objects export.`,
        );
      }
    }
    const exportBinding = appResolvable
      ? getImportBinding(importPath, exportName)
      : getTransitiveBinding(
          importPath,
          providerPackageName as string,
          exportName,
        );
    const collectionBinding =
      hasCollection && collectionExportName
        ? appResolvable
          ? getImportBinding(importPath, collectionExportName)
          : getTransitiveBinding(
              importPath,
              providerPackageName as string,
              collectionExportName,
            )
        : undefined;
    if (!appResolvable && collectionBinding) {
      transitiveCollectionChecks.push({
        collectionBinding,
        itemBinding: exportBinding,
        viteOnly:
          transitiveNamespaces.get(
            `${providerPackageName as string}\0${importPath}`,
          )?.viteOnly ?? false,
      });
    }
    importedEntryCount++;

    if (isCollectionClass(def)) {
      // Consumer registration owns external import provenance. Bind REST
      // receivers here without adding object/discovery metadata.
      if (
        resolveApiActionSet(
          def as unknown as SmartObjectDefinition,
          manifest as unknown as SmartObjectManifest,
        ).size > 0
      ) {
        registrations.push(
          `if (${exportBinding}) ObjectRegistry.registerCollection(${JSON.stringify(qualifiedName)}, ${exportBinding});`,
        );
      }
      continue;
    }

    const logicalName = def.className || exportName;
    // The build's stamp stays in .smrt/manifest.json only (#4929).
    // Aggregate-level fields (recipes, smrtDependencies, ...) are emitted once
    // as smrtRegistrationShared and merged by reference at load (#5028).
    registrationManifests[objectName] = {
      packageName: def.packageName,
      packageVersion: def.packageVersion || manifest.packageVersion,
      objects: { [objectName]: def },
    };

    // Import evaluation triggers the provider decorator first. The explicit
    // constructor/package/key tuple then promotes that exact constructor with
    // its isolated manifest, which is stable across Rollup name deconfliction.
    registrations.push(
      `if (${exportBinding}) ObjectRegistry.register(${exportBinding}, { name: ${JSON.stringify(logicalName)}, packageName: ${JSON.stringify(def.packageName)}, _manifest: smrtRegistrationManifests[${JSON.stringify(objectName)}], _manifestKey: ${JSON.stringify(objectName)} });`,
    );

    // Only register collection if it exists
    if (collectionBinding) {
      registrations.push(
        `if (${collectionBinding}) {
  ObjectRegistry.registerCollection(${JSON.stringify(qualifiedName)}, ${collectionBinding});
  ObjectRegistry.registerCollection(${JSON.stringify(tableName)}, ${collectionBinding});
}`,
      );
    }

    registeredObjectCount++;
  }

  // Configured providers remain ordinary static imports so each is evaluated
  // in Node's installed package context (#4187); transitive-only object
  // modules are loaded below through their owning provider context. The
  // register must stay loadable under plain Node (`smrt db:migrate`, workers,
  // `.smrt/runtime/register.js`), so a root the provider declares as a Svelte
  // entry is never imported: its object entries already imported above
  // establish the context (#4219).
  // A package consumed through an entry is never imported by its root, which
  // would register (and so migrate) every model it has.
  const entryOnly = new Set(
    Object.values(manifest.objects).flatMap((def) =>
      def.manifestEntry && def.packageName ? [def.packageName] : [],
    ),
  );
  for (const packageName of manifest.smrtDependencies ?? []) {
    if (entryOnly.has(packageName)) continue;
    if (!isSameProjectAndProviderImport(packageName, packageName)) continue;
    const contextImport = resolveProviderContextImport(
      packageName,
      readInstalledPackageJson(
        findInstalledPackageJson(packageName, projectRoot),
      ),
    );
    if (!contextImport || importsByPath.has(contextImport)) continue;
    importsByPath.set(contextImport, new Map());
    markViteOnlyImport(contextImport);
  }

  // Skip generation if no external entries
  if (importedEntryCount === 0) {
    console.log('[smrt:consumer] No external entries - skipping register.js');
    return;
  }

  const registeredObjectLabel =
    registeredObjectCount === 1 ? 'object' : 'objects';
  const sortedImports = Array.from(importsByPath.entries()).sort(
    ([left], [right]) => left.localeCompare(right),
  );
  const imports = sortedImports.flatMap(([importPath], index) =>
    viteOnlyImportPaths.has(importPath)
      ? []
      : [`import * as __smrt_provider_${index} from '${importPath}';`],
  );
  // A TypeScript-source module is imported only when Vite evaluates the
  // register (`import.meta.env` exists only there). Under plain Node its
  // namespace is empty, so its objects stay unregistered while their
  // manifests still reach `.smrt/manifest.json` (#3092).
  const viteOnlyImports = sortedImports.flatMap(([importPath], index) =>
    viteOnlyImportPaths.has(importPath)
      ? [
          `const __smrt_provider_${index} = SMRT_VITE_RUNTIME ? await import(${JSON.stringify(importPath)}) : {};`,
        ]
      : [],
  );
  const viteOnlyModules = [
    ...viteOnlyImportPaths,
    ...Array.from(transitiveNamespaces.values())
      .filter(({ viteOnly }) => viteOnly)
      .map(({ importPath }) => importPath),
  ].sort((left, right) => left.localeCompare(right));
  const uniqueViteOnlyModules = [...new Set(viteOnlyModules)];
  if (uniqueViteOnlyModules.length > 0) {
    console.warn(
      `[smrt:consumer] ${uniqueViteOnlyModules.join(', ')} resolve${uniqueViteOnlyModules.length === 1 ? 's' : ''} to TypeScript source; .smrt/register.js imports ${uniqueViteOnlyModules.length === 1 ? 'it' : 'them'} only under Vite. Plain Node (smrt db:migrate, CLIs) keeps their manifests but does not register their constructors; the compiled worker artifact (.smrt/runtime/register.js) still imports them and cannot start under plain Node. Publish a compiled JavaScript export to register them outside Vite (#3092).`,
    );
  }
  const viteRuntimePrelude =
    uniqueViteOnlyModules.length > 0
      ? `const SMRT_VITE_RUNTIME = Boolean(import.meta.env);
if (!SMRT_VITE_RUNTIME) {
  console.warn(${JSON.stringify(`[smrt:register] Skipped TypeScript-source modules under plain Node: ${uniqueViteOnlyModules.join(', ')}. Their manifests remain available; their constructors are registered only under Vite (#3092).`)});
}
`
      : '';
  const importDeclarations = sortedImports.flatMap(([, specifiers], index) =>
    Array.from(specifiers.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(
        ([exportName, binding]) =>
          `const ${binding} = getSmrtExport(__smrt_provider_${index}, ${JSON.stringify(exportName)});`,
      ),
  );
  const transitiveNamespaceDeclarations = Array.from(
    transitiveNamespaces.values(),
  )
    .sort((left, right) => left.binding.localeCompare(right.binding))
    .map(({ binding, providerPackageName, importPath, viteOnly }) => {
      const load = `await importSmrtDependency(${JSON.stringify(importPath)}, ${JSON.stringify(providerPackageName)})`;
      return viteOnly
        ? `const ${binding} = SMRT_VITE_RUNTIME ? ${load} : {};`
        : `const ${binding} = ${load};`;
    });
  const viteOnlyNamespaceBindings = new Set(
    Array.from(transitiveNamespaces.values())
      .filter(({ viteOnly }) => viteOnly)
      .map(({ binding }) => binding),
  );
  const transitiveDeclarations = Array.from(transitiveBindings.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([, { binding, namespaceBinding, exportName }]) =>
        `const ${binding} = getSmrtExport(${namespaceBinding}, ${JSON.stringify(exportName)});
if (${viteOnlyNamespaceBindings.has(namespaceBinding) ? 'SMRT_VITE_RUNTIME && ' : ''}!${binding}) throw new Error(${JSON.stringify(`[smrt:consumer] Provider-owned module did not export ${exportName}`)});`,
    );
  const transitiveCollectionDeclarations = transitiveCollectionChecks.map(
    ({ collectionBinding, itemBinding, viteOnly }) =>
      `if (${viteOnly ? 'SMRT_VITE_RUNTIME && ' : ''}${collectionBinding}._itemClass !== ${itemBinding}) throw new Error('[smrt:consumer] Provider-owned collection does not match its item constructor');`,
  );
  const registrationManifestLiteral = JSON.stringify(
    JSON.stringify(registrationManifests),
  );
  // The build's stamp stays in .smrt/manifest.json only (#4929).
  const {
    schemaFingerprint: _buildStamp,
    // Nor the retired list: the build's description carries it (#5005).
    retiredTables: _retired,
    objects: _allObjects,
    packageName: _sharedPackageName,
    packageVersion: _sharedPackageVersion,
    ...registrationShared
  } = manifest;
  const registrationSharedLiteral = JSON.stringify(
    JSON.stringify(registrationShared),
  );

  // Generate file content
  const content = `/**
 * Auto-generated by @happyvertical/smrt-core/consumer-plugin
 * DO NOT EDIT - This file is regenerated on every build
 *
 * Registers SMRT objects from external packages for CLI discovery.
 * Generated at: ${new Date().toISOString()}
 */

// This app build's schema first: startup compares its stamp (#4929).
import './${BUILD_SCHEMA_MODULE}';
import { ObjectRegistry } from '@happyvertical/smrt-core';
${transitiveNamespaces.size > 0 ? "import { registerHooks } from 'node:module';" : ''}

${imports.join('\n')}

/**
 * @param {Record<string, unknown>} provider
 * @param {string} exportName
 * @returns {any}
 */
const getSmrtExport = (provider, exportName) =>
  typeof provider[exportName] === 'function' ? provider[exportName] : undefined;
${
  transitiveNamespaces.size > 0
    ? `const SMRT_RESOLVER_MODULE = 'data:text/javascript,export default (specifier) => import.meta.resolve(specifier)';
let smrtResolverToken = 0;
const importSmrtDependency = async (specifier, providerPackageName) => {
  const parentURL = import.meta.resolve(providerPackageName);
  const token = \`smrt-consumer-resolve-\${smrtResolverToken++}\`;
  const hooks = registerHooks({
    resolve(requested, context, nextResolve) {
      return requested === token
        ? nextResolve(specifier, { ...context, parentURL })
        : nextResolve(requested, context);
    },
  });
  try {
    const resolver = (await import(/* @vite-ignore */ SMRT_RESOLVER_MODULE)).default;
    return import(/* @vite-ignore */ resolver(token));
  } finally {
    hooks.deregister();
  }
};
`
    : ''
}
${viteRuntimePrelude}${viteOnlyImports.join('\n')}
${transitiveNamespaceDeclarations.join('\n')}
${importDeclarations.join('\n')}
${transitiveDeclarations.join('\n')}
${transitiveCollectionDeclarations.join('\n')}

const smrtRegistrationManifests = JSON.parse(${registrationManifestLiteral});
const smrtRegistrationShared = JSON.parse(${registrationSharedLiteral});
for (const key of Object.keys(smrtRegistrationManifests)) {
  smrtRegistrationManifests[key] = { ...smrtRegistrationShared, ...smrtRegistrationManifests[key] };
}

// Register all objects (executed during module evaluation)
${registrations.join('\n')}

export function registerAll() {
  // Objects are already registered during module evaluation
  console.log('[smrt:register] Registered ${registeredObjectCount} external ${registeredObjectLabel}');
}
`;

  // Create .smrt directory if needed
  if (!fs.existsSync(smrtDir)) {
    fs.mkdirSync(smrtDir, { recursive: true });
  }

  // Write registration file
  publishArtifactIfChanged(registerPath, content);

  console.log(
    `[smrt:consumer] Generated .smrt/register.js with ${importedEntryCount} external entries (${registeredObjectCount} registered ${registeredObjectLabel})`,
  );
}

/**
 * Generate project-specific types
 */
async function generateProjectTypes(
  typeManifest: ConsumerManifest,
  typesDir: string,
  projectRoot: string,
): Promise<void> {
  if (
    !typeManifest ||
    (Object.keys(typeManifest.objects).length === 0 &&
      !typeManifest.recipes?.length)
  ) {
    console.log(
      '[smrt:consumer] No SMRT objects found, skipping type generation',
    );
    return;
  }

  await generateDeclarations({
    // The aggregated manifest is a runtime SMRT manifest assembled from external
    // package manifests; it is intentionally typed loosely at the JSON boundary,
    // so narrow it to the declaration generator's strict manifest shape here.
    manifest: typeManifest as unknown as SmartObjectManifest,
    outDir: typesDir,
    projectRoot,
    includeVirtualModules: true,
    includeObjectTypes: true,
  });

  // Additive declarations alongside the existing generated web declarations.
  // Keep the installed recipe catalog typed even for packages with no models.
  publishArtifactIfChanged(
    path.resolve(projectRoot, typesDir, 'smrt-recipe-surfaces.d.ts'),
    `declare module '@smrt/web' {\n${renderRecipeSurfaceDeclarations(typeManifest as unknown as SmartObjectManifest)}\n}\n`,
  );

  console.log(
    `[smrt:consumer] Generated types for ${Object.keys(typeManifest.objects).length} objects`,
  );
}

/**
 * Get type file name for virtual module
 */
function getTypeFileName(virtualModule: string): string {
  const moduleMap: Record<string, string> = {
    '@smrt/routes': 'smrt-routes.d.ts',
    '@smrt/client': 'smrt-client.d.ts',
    '@smrt/mcp': 'smrt-mcp.d.ts',
    '@smrt/types': 'smrt-types.d.ts',
    '@smrt/manifest': 'smrt-manifest.d.ts',
    '@smrt/web': 'smrt-web.d.ts',
  };
  return moduleMap[virtualModule] || 'smrt-unknown.d.ts';
}

/**
 * Fallback modules for when types aren't available
 */
function generateFallbackRoutesModule(): string {
  return `
// Fallback routes module
export function setupRoutes(app) {
  console.warn('[smrt:consumer] No routes available - SMRT packages may not be properly configured');
}
export default setupRoutes;
`;
}

function generateFallbackClientModule(
  manifest: ConsumerManifest,
  options: { kebabRoutes?: boolean } = {},
): string {
  const objects = Object.entries(manifest?.objects || {});
  if (objects.length === 0) {
    return `
// Fallback client module
export function createClient(basePath = '/api/v1') {
  console.warn('[smrt:consumer] No API client available - SMRT packages may not be properly configured');
  return {};
}
export default createClient;
`;
  }

  return generateClientModule(manifest as unknown as SmartObjectManifest, {
    kebabRoutes: options.kebabRoutes,
  });
}

function generateFallbackMcpModule(): string {
  return `
// Fallback MCP module
export const tools = [];
export function createMCPServer() {
  console.warn('[smrt:consumer] No MCP tools available - SMRT packages may not be properly configured');
  return { name: 'smrt-consumer', version: '1.0.0', tools: [] };
}
export default createMCPServer;
`;
}

function generateFallbackTypesModule(manifest: ConsumerManifest): string {
  const objects = Object.entries(manifest?.objects || {});
  if (objects.length === 0) {
    return `// No types available`;
  }

  // One basic interface per class (#3296), in the shared declaration order.
  const interfaces = selectObjectDeclarations(
    manifest as unknown as SmartObjectManifest,
  ).map(({ interfaceName }) => {
    return `export interface ${interfaceName} {
  id?: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: any;
}`;
  });

  return interfaces.join('\n\n');
}

function generateFallbackManifestModule(manifest: ConsumerManifest): string {
  return `
// Auto-generated manifest from SMRT consumer
export const manifest = ${JSON.stringify(manifest, null, 2)};
export default manifest;
`;
}
