/**
 * Resource-list handler for `GET /api/_resources`.
 *
 * Returns the auth-aware list of resources and commands that an HTTP-based
 * CLI client (e.g. `@happyvertical/smrt-app-cli`) can invoke. Walks the
 * `ObjectRegistry` to find classes whose `@smrt({ cli: ... })` decorator
 * exposes commands, resolves each command's URL shape (scope, http method,
 * path segments) the same way the SvelteKit route generator does, and
 * filters the result through a caller-supplied `commandPolicy`.
 *
 * @packageDocumentation
 *
 * @example
 * ```ts
 * // apps/<app>/src/routes/api/_resources/+server.ts
 * import { createResourceListHandler } from '@happyvertical/smrt-users/sveltekit';
 * import './smrt-register';
 *
 * export const GET = createResourceListHandler({
 *   ensureRegistry: async () => { await import('./smrt-register'); },
 *   commandPolicy: ({ command, session }) => session.user != null,
 *   kebabRoutes: true, // match the vite-plugin setting
 * });
 * ```
 */

// Importing the registration shim here keeps this subpath self-sufficient
// (mirrors the pattern in `./index.ts`).
import '../__smrt-register__.js';

import {
  createClassNamePredicate,
  ObjectRegistry,
  resolveCustomActionMetadata,
  resolveEffectiveActionMetadata,
  type SmartObjectConfig,
} from '@happyvertical/smrt-core';
import {
  methodNameToKebab,
  resolveApiActionSet,
} from '@happyvertical/smrt-core/api-actions';
import { classnameToTablename } from '@happyvertical/smrt-core/utils';
import {
  type CommandRequirements,
  createDiscoveryConformanceArtifact,
  type DiscoveryConformanceArtifact,
  deriveCommandRequirements,
} from '../app-contract.js';
import type { TerminalAuthServiceOptions } from '../services/TerminalAuthService.js';
import { loadBearerSessionContext, parseBearerToken } from './index.js';
import type { SessionLocals } from './types.js';

/** Shape returned by `ObjectRegistry.getAllClasses()` values. Mirrors the
 * relevant parts of `RegisteredClass` from `@happyvertical/smrt-core/registry/types`.
 * Kept structural so we don't depend on a non-public type export. */
interface RegisteredClassLike {
  name: string;
  qualifiedName?: string;
  packageName?: string;
  config: SmartObjectConfig;
  methods: Map<string, unknown>;
  tools?: ToolLike[];
  /**
   * Pluralized endpoint name from the manifest (e.g. `sourcecrawls`). Carried
   * on the registered class since smrt-core 0.26.4 (smrt#1311); used verbatim
   * as the URL segment so the CLI hits the same path the generator wrote.
   */
  collection?: string;
  /** Parent class simple name — `'SmrtCollection'` marks a collection class. */
  extends?: string;
  /** Generic type argument from `SmrtCollection<X>` — also marks collection. */
  extendsTypeArg?: string;
  /**
   * Live class constructor. Used as a runtime fallback to walk the prototype
   * chain when neither `extends` nor `extendsTypeArg` are set — which
   * happens for dev-mode classes registered via the decorator path before
   * the manifest is loaded. (#1311 review D-2.)
   */
  constructor?: { name?: string; prototype?: object } | unknown;
  /** Exact live collection installed through the public registry API. */
  collectionConstructor?: unknown;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Types                                                                      */
/* ────────────────────────────────────────────────────────────────────────── */

const STANDARD_API_ACTIONS = [
  'list',
  'get',
  'create',
  'update',
  'delete',
] as const;

type StandardApiAction = (typeof STANDARD_API_ACTIONS)[number];
type ApiHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type CommandKind = 'crud' | 'custom';
export type CommandScope = 'item' | 'collection';

export interface CommandDefinition {
  /** Method name in source casing — source of truth for HTTP routing. */
  methodName: string;
  /** Kebab-case identifier used by the CLI argv parser. */
  commandName: string;
  kind: CommandKind;
  scope: CommandScope;
  httpMethod: ApiHttpMethod;
  /** URL path segments after `/<apiPath>[/<id>]/`. May be empty. */
  pathSegments: string[];
  description?: string;
  /** JSONSchema describing the command's argv-flag surface. */
  parameters?: Record<string, unknown>;
  /** Retry and optimistic-concurrency fields declared by the action schema. */
  requirements?: CommandRequirements;
}

export interface CliResource {
  /** Kebab-case identifier; the first positional argument after the CLI name. */
  slug: string;
  className: string;
  qualifiedName?: string;
  packageName?: string;
  label: string;
  /** Collection segment, no leading slash, no `/api` prefix. */
  apiPath: string;
  commands: CommandDefinition[];
}

export interface ResolvedSession {
  user: SessionLocals['user'];
  membership?: SessionLocals['membership'];
  permissions: string[];
  tenantId: string | null;
  sessionId: string | null;
}

export interface CommandPolicyContext {
  resource: Omit<CliResource, 'commands'>;
  command: CommandDefinition;
  session: ResolvedSession;
  /**
   * Stable identifiers for policy authors that need more than the
   * caller-facing `resource` view (e.g. package-scoped role checks).
   */
  classMeta: {
    name: string;
    qualifiedName?: string;
    packageName?: string;
    decoratorConfig: SmartObjectConfig;
  };
}

export interface ResourceListResponseBody {
  user: { authenticated: boolean; id?: string };
  warnings: string[];
  resources: CliResource[];
  /** Versioned deterministic artifact for consumers that integrity-pin discovery. */
  artifact?: DiscoveryConformanceArtifact;
}

/**
 * Per-command lint warning emitted by the handler when a method couldn't be
 * surfaced as a command (dynamic path params, DELETE-with-body, multi-arg,
 * etc.). Filtered through `commandPolicy` so callers only see warnings for
 * commands they would have been allowed to invoke.
 */
interface SkipWarning {
  /** The class/method this warning pertains to (`Praeco.discover`). */
  ref: string;
  /** Human-readable reason: `dynamic-path-params unsupported` etc. */
  reason: string;
  /** Candidate command — used by policy to decide visibility. */
  candidate: CommandDefinition;
  /** The owning class for visibility scoping. */
  resourceMeta: Omit<CliResource, 'commands'>;
  classMeta: CommandPolicyContext['classMeta'];
}

export interface CreateResourceListHandlerOptions
  extends TerminalAuthServiceOptions {
  /**
   * Ensures `ObjectRegistry` is populated before the handler walks it.
   *
   * v0.1 escape hatch: the consumer app must trigger its `@smrt()` side
   * effects (typically by importing the generated `smrt-register.ts`).
   * Without this, a fresh request handler process may see an empty
   * registry and return zero resources.
   */
  ensureRegistry: () => void | Promise<void>;

  /**
   * Resolve the caller's session. Defaults to `event.locals` (set by
   * `createSessionHandler` in `hooks.server.ts`) with a `Bearer <token>`
   * fallback for terminal-auth CLI clients.
   *
   * If a bearer token is present but doesn't resolve to a live session,
   * the handler responds 401 — NOT silent anonymous, so a stale CLI token
   * gets a clear signal to re-authenticate.
   */
  resolveSession?: (event: SveltekitEvent) => Promise<ResolvedSession>;

  /**
   * Per-command permission filter. Default: deny everything when the
   * caller is anonymous; allow everything when authenticated.
   *
   * Note: this is _capability filtering_, not row-level authorization.
   * Per-route handlers remain authoritative for `can user X update record Y`.
   */
  commandPolicy?: (ctx: CommandPolicyContext) => boolean | Promise<boolean>;

  /**
   * Override the slug derivation. Default: kebab-case of `collection`
   * (which is already plural+lowercase from the manifest generator).
   */
  resourceSlug?: (meta: {
    className: string;
    collection: string;
    qualifiedName?: string;
    packageName?: string;
  }) => string;

  /**
   * Match the vite plugin's `svelteKit.kebabRoutes` setting. When `true`,
   * custom method URL segments are kebab-cased on the wire (the CLI sends
   * `/discover-from-url`); when `false`, source-cased (`/discoverFromUrl`).
   * Defaults to `false` to match the vite plugin default.
   */
  kebabRoutes?: boolean;
}

type SveltekitEvent = {
  cookies: { get: (name: string) => string | undefined };
  locals?: Record<string, unknown>;
  request: Request;
  url: URL;
};

/* ────────────────────────────────────────────────────────────────────────── */
/* Public factory                                                             */
/* ────────────────────────────────────────────────────────────────────────── */

export function createResourceListHandler(
  options: CreateResourceListHandlerOptions,
): (event: SveltekitEvent) => Promise<Response> {
  const {
    ensureRegistry,
    resolveSession = (event) => defaultResolveSession(event, options),
    commandPolicy = defaultCommandPolicy,
    resourceSlug = defaultResourceSlug,
    kebabRoutes = false,
  } = options;

  return async (event: SveltekitEvent): Promise<Response> => {
    await ensureRegistry();

    let session: ResolvedSession;
    try {
      session = await resolveSession(event);
    } catch (error) {
      if (error instanceof InvalidBearerError) {
        return jsonResponse({ error: error.message }, 401);
      }
      throw error;
    }

    const skipWarnings: SkipWarning[] = [];
    const resourceGroups = new Map<string, ResourceMember[]>();

    // The wire-ability gate needs a class inventory to tell a model instance
    // from an options interface. Without one it half-applies -- every rejection
    // EXCEPT model instances -- and this listing would advertise commands for
    // the `addAsset(asset: Asset)` shape whose route files the generator no
    // longer writes (#2686).
    const registeredClasses = [...ObjectRegistry.getAllClasses()];
    const isModelClassName = createClassNamePredicate(
      registeredClasses.flatMap(([name, registered]) => {
        const definition = registered as unknown as RegisteredClassLike;
        return [
          name,
          ...(definition.name ? [definition.name] : []),
          ...(definition.qualifiedName ? [definition.qualifiedName] : []),
        ];
      }),
    );

    for (const [registeredName, registered] of registeredClasses) {
      const def = synthesizeDefinition(
        registeredName,
        registered as unknown as RegisteredClassLike,
      );
      const cliConfig = def.decoratorConfig.cli;
      if (!cliConfig) continue;
      if (!isHttpCliConfig(cliConfig)) continue;

      // Collections have custom routes only. Require named CLI opt-ins so
      // inherited/default exposure never advertises collection CRUD.
      const collectionClass = isCollectionClass(def);
      const collectionIncludes =
        typeof cliConfig === 'object' && Array.isArray(cliConfig.include)
          ? cliConfig.include
          : [];
      if (collectionClass && collectionIncludes.length === 0) continue;

      // Skip an STI child that shares its ancestor's collection. The route
      // generator folds such a child into its base model (one route per
      // collection), so the base's resource already serves it; listing the
      // child as well would collide on the slug. Collection action hosts have
      // their own commands even when they inherit the item namespace.
      if (!collectionClass && sharesAncestorCollection(def, registeredClasses))
        continue;

      // Resolve included method set per v4 rules.
      // resolveApiActionSet only reads decoratorConfig + methods; cast is safe.
      const apiActionSet = resolveApiActionSet(
        // The registry can resolve indirect collection ancestry; the pure
        // no-manifest API resolver otherwise only sees a direct parent name.
        {
          ...def,
          ...(collectionClass ? { extends: 'SmrtCollection' } : {}),
        } as unknown as Parameters<typeof resolveApiActionSet>[0],
        undefined,
        { isModelClassName },
      );
      const includedMethods = resolveCliIncludedMethods(
        cliConfig,
        apiActionSet,
      ).filter(
        (name) =>
          !collectionClass ||
          (collectionIncludes.includes(name) &&
            !STANDARD_API_ACTIONS.includes(name as StandardApiAction)),
      );
      if (includedMethods.length === 0) continue;

      // Compute the resource shell first; commands are derived from it.
      const slug = resourceSlug({
        className: def.className,
        collection: def.collection,
        qualifiedName: def.qualifiedName,
        packageName: def.packageName,
      });
      const resourceShell: Omit<CliResource, 'commands'> = {
        slug,
        className: def.className,
        qualifiedName: def.qualifiedName,
        packageName: def.packageName,
        label: humanLabel(def.className),
        apiPath: resolveApiPath(def),
      };

      const group = resourceGroups.get(slug) ?? [];
      // Only the documented inherited item namespace composes. An explicit
      // duplicate namespace, unrelated model, or second action host still fails.
      if (
        group.length > 0 &&
        (group.length !== 1 ||
          !isInheritedItemActionPair(group[0].def, def) ||
          group[0].shell.apiPath !== resourceShell.apiPath)
      ) {
        return jsonResponse(
          {
            error: 'resource-slug-collision',
            slug,
            classes: [
              group[0].def.qualifiedName ?? group[0].def.className,
              def.qualifiedName ?? def.className,
            ],
          },
          500,
        );
      }

      const classMeta: CommandPolicyContext['classMeta'] = {
        name: def.className,
        qualifiedName: def.qualifiedName,
        packageName: def.packageName,
        decoratorConfig: def.decoratorConfig,
      };

      // Build candidate commands + collect skip warnings.
      // `commandNameSeen` is empty at start; CRUD commands populate it as
      // they're built. Custom commands that kebab to a CRUD name are caught
      // by the explicit CRUD-shadowing check below before they get here.
      const commandNameSeen = new Set<string>();
      const candidates: CommandDefinition[] = [];

      for (const methodName of includedMethods) {
        const result = buildCommand(def, methodName, kebabRoutes);
        if (!result.ok) {
          skipWarnings.push({
            ref: `${def.className}.${methodName}`,
            reason: result.reason,
            candidate: result.candidate,
            resourceMeta: resourceShell,
            classMeta,
          });
          continue;
        }

        // Detect kebab collisions and CRUD shadowing inside this class.
        if (
          result.command.kind === 'custom' &&
          STANDARD_API_ACTIONS.includes(
            result.command.commandName as StandardApiAction,
          )
        ) {
          return jsonResponse(
            {
              error: 'command-name-shadows-crud',
              className: def.className,
              methodName,
              commandName: result.command.commandName,
            },
            500,
          );
        }
        if (commandNameSeen.has(result.command.commandName)) {
          return jsonResponse(
            {
              error: 'command-name-collision',
              className: def.className,
              commandName: result.command.commandName,
            },
            500,
          );
        }
        commandNameSeen.add(result.command.commandName);
        candidates.push(result.command);
      }

      for (const candidate of candidates) {
        if (
          group.some((member) =>
            member.candidates.some(
              (previous) =>
                previous.commandName === candidate.commandName ||
                commandRouteKey(previous) === commandRouteKey(candidate),
            ),
          )
        ) {
          return jsonResponse(
            {
              error: 'command-name-collision',
              slug,
              commandName: candidate.commandName,
            },
            500,
          );
        }
      }

      // Run the command policy. Batch with Promise.all so an async
      // `commandPolicy` (e.g. one that hits a DB) fans out across all
      // candidates instead of serializing N round-trips per class. For
      // sync policies the difference is zero. (#1311 review P1.)
      const policyResults = await Promise.all(
        candidates.map((candidate) =>
          commandPolicy({
            resource: resourceShell,
            command: candidate,
            session,
            classMeta,
          }),
        ),
      );
      const allowed = candidates.filter((_, i) => policyResults[i]);
      // Keep even a denied member so policy cannot hide a configuration
      // collision or change the canonical model shell for the remaining action.
      group.push({ def, shell: resourceShell, candidates, allowed });
      resourceGroups.set(slug, group);
    }

    const resources: CliResource[] = [];
    for (const members of resourceGroups.values()) {
      const ordered = [...members].sort(
        (left, right) =>
          Number(isCollectionClass(left.def)) -
          Number(isCollectionClass(right.def)),
      );
      const commands = ordered.flatMap((member) => member.allowed);
      if (commands.length > 0)
        resources.push({ ...ordered[0].shell, commands });
    }

    // Filter warnings through policy: only surface warnings the caller could
    // have seen the underlying command for. Same Promise.all batching.
    const warnResults = await Promise.all(
      skipWarnings.map((w) =>
        commandPolicy({
          resource: w.resourceMeta,
          command: w.candidate,
          session,
          classMeta: w.classMeta,
        }),
      ),
    );
    const visibleWarnings = skipWarnings
      .filter((_, i) => warnResults[i])
      .map((w) => `${w.ref}: ${w.reason}`);

    const discovery: Omit<ResourceListResponseBody, 'artifact'> = {
      user: session.user
        ? { authenticated: true, id: String(session.user.id ?? '') }
        : { authenticated: false },
      warnings: visibleWarnings,
      resources,
    };
    const artifact = createDiscoveryConformanceArtifact(discovery);
    const body: ResourceListResponseBody = {
      ...discovery,
      artifact,
    };

    return jsonResponse(body, 200, {
      'cache-control': 'private, no-store',
    });
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Helpers — synthesis                                                        */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Shape we feed into `resolveApiActionSet`. Mirrors the relevant parts of
 * `SmartObjectDefinition` from `@happyvertical/smrt-core/scanner` so we
 * can compute the API set against runtime-registered classes (which the
 * registry stores as `RegisteredClass`, not as `SmartObjectDefinition`).
 */
interface SynthesizedDefinition {
  className: string;
  qualifiedName?: string;
  packageName?: string;
  collection: string;
  decoratorConfig: SmartObjectConfig;
  methods: Record<string, MethodLike>;
  tools?: ToolLike[];
  extends?: string;
  extendsTypeArg?: string;
  /** Live constructor for prototype-chain fallback in isCollectionClass. */
  constructor?: unknown;
  collectionConstructor?: unknown;
}

interface ResourceMember {
  def: SynthesizedDefinition;
  shell: Omit<CliResource, 'commands'>;
  candidates: CommandDefinition[];
  allowed: CommandDefinition[];
}

function commandRouteKey(command: CommandDefinition): string {
  return JSON.stringify([
    command.httpMethod,
    command.scope === 'item'
      ? [':id', ...command.pathSegments]
      : command.pathSegments,
  ]);
}

/** Compose only a live collection's registered item model, never matching names. */
function isInheritedItemActionPair(
  first: SynthesizedDefinition,
  second: SynthesizedDefinition,
): boolean {
  const firstCollection = isCollectionClass(first);
  if (firstCollection === isCollectionClass(second)) return false;
  const collection = firstCollection ? first : second;
  const model = firstCollection ? second : first;
  if (
    collection.decoratorConfig.collection !== undefined ||
    collection.collection !== model.collection ||
    typeof collection.collectionConstructor !== 'function' ||
    collection.collectionConstructor !== model.collectionConstructor ||
    typeof model.constructor !== 'function'
  )
    return false;
  const itemClass = (
    collection.collectionConstructor as { _itemClass?: unknown }
  )._itemClass;
  if (typeof itemClass !== 'function') return false;
  const registeredItem = ObjectRegistry.getClassByConstructor(
    itemClass as Parameters<typeof ObjectRegistry.getClassByConstructor>[0],
  );
  return registeredItem?.constructor === model.constructor;
}

interface MethodLike {
  name: string;
  isStatic?: boolean;
  isPublic?: boolean;
  parameters?: Array<{ name: string; type: string; optional?: boolean }>;
  returnType?: string;
  description?: string;
  /**
   * `@method()` config the manifest carries on the method. Needed here because
   * both the route shape and the receiver resolve through it (#2686).
   */
  decoratorConfig?: Record<string, unknown>;
}

interface ToolLike {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

function synthesizeDefinition(
  _registeredName: string,
  registered: RegisteredClassLike,
): SynthesizedDefinition {
  const methods: Record<string, MethodLike> = {};
  for (const [name, value] of registered.methods.entries()) {
    methods[name] = value as MethodLike;
  }

  const decoratorConfig = (registered.config ?? {}) as SmartObjectConfig;
  // Prefer the manifest-derived `collection` the registry now carries
  // (smrt#1311). This is the SAME pluralized endpoint segment the SvelteKit
  // route generator writes to disk — e.g. `sourcecrawls` for `SourceCrawl`,
  // NOT the snake_case `tableName` (`source_crawls`). The tableName-based
  // derivation below is only a fallback for older smrt-core builds that
  // didn't store `collection` on the registered class.
  const collection =
    registered.collection ??
    deriveCollectionFromConfig(decoratorConfig) ??
    classnameToTablename(registered.name);

  return {
    className: registered.name,
    qualifiedName: registered.qualifiedName,
    packageName: registered.packageName,
    collection,
    decoratorConfig,
    methods,
    tools: registered.tools as ToolLike[] | undefined,
    extends: registered.extends,
    extendsTypeArg: registered.extendsTypeArg,
    constructor: registered.constructor,
    collectionConstructor: registered.collectionConstructor,
  };
}

/**
 * Whether a registered ancestor of `def` (walked through `extends`, preferring
 * the class's own package) has the same collection: an STI child the route
 * generator folds into its base model.
 */
function sharesAncestorCollection(
  def: ReturnType<typeof synthesizeDefinition>,
  registeredClasses: Array<[string, unknown]>,
): boolean {
  const byName = new Map<string, [string, RegisteredClassLike]>();
  for (const [name, entry] of registeredClasses) {
    const registered = entry as RegisteredClassLike;
    byName.set(name, [name, registered]);
    if (registered.qualifiedName) {
      byName.set(registered.qualifiedName, [name, registered]);
    }
  }
  const seen = new Set<string>();
  let packageName = def.packageName;
  let parentName = def.extends;
  while (parentName && !seen.has(parentName)) {
    seen.add(parentName);
    const parent =
      (!parentName.includes(':') && packageName
        ? byName.get(`${packageName}:${parentName}`)
        : undefined) ?? byName.get(parentName);
    if (!parent) return false;
    const parentDef = synthesizeDefinition(parent[0], parent[1]);
    if (parentDef.collection === def.collection) return true;
    packageName = parentDef.packageName;
    parentName = parentDef.extends;
  }
  return false;
}

/**
 * Detect `SmrtCollection<T>` subclasses. The SvelteKit generator routes
 * these through a separate code path that ONLY emits collection-scoped
 * custom routes (no CRUD), so the CLI must do the same — treating them
 * as regular object classes would expose CRUD commands the generator
 * never wrote.
 *
 * Three signals, in order of confidence:
 *
 *   1. `extends === 'SmrtCollection'` — manifest-derived, always reliable
 *      when classes come from a generated manifest.
 *   2. `extendsTypeArg` — also manifest-derived; covers the
 *      `SmrtCollection<X>` generic form.
 *   3. Prototype-chain walk on `constructor` — runtime fallback for
 *      classes registered via the decorator path in dev mode (or in any
 *      no-manifest setup) where signals (1) and (2) may be absent.
 *      Walks up `Object.getPrototypeOf(ctor)` looking for `name ===
 *      'SmrtCollection'`. Bounded to a few iterations by a depth guard.
 *
 * Mirrors the same predicate in `packages/core/src/vite-plugin/
 * sveltekit-generator.ts:isCollectionClass` but extends it with the
 * prototype-walk fallback. (#1311 review D-2.)
 */
function isCollectionClass(def: SynthesizedDefinition): boolean {
  if (ObjectRegistry.isCollectionClass(def.qualifiedName ?? def.className))
    return true;
  if (def.extends === 'SmrtCollection') return true;
  if (def.extendsTypeArg) return true;
  return ctorChainContains(def.constructor, 'SmrtCollection');
}

function ctorChainContains(
  ctor: unknown,
  name: string,
  depthCap = 16,
): boolean {
  let current = ctor as { name?: string } | null;
  for (let i = 0; i < depthCap && current; i += 1) {
    if (current.name === name) return true;
    const next = Object.getPrototypeOf(current);
    // Stop when we've reached the root prototype (`Function.prototype`),
    // which has no `.name` field of its own.
    if (!next || next === current) break;
    current = next as { name?: string } | null;
  }
  return false;
}

function deriveCollectionFromConfig(
  config: SmartObjectConfig,
): string | undefined {
  // `tableName` doubles as the collection-path source in the generator.
  return config?.tableName ?? undefined;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Helpers — command resolution                                               */
/* ────────────────────────────────────────────────────────────────────────── */

function resolveCliIncludedMethods(
  cliConfig: NonNullable<SmartObjectConfig['cli']>,
  apiActionSet: Set<string>,
): string[] {
  if (cliConfig === true) {
    // Boolean shorthand: CRUD only (intersected with what the API exposes).
    return STANDARD_API_ACTIONS.filter((a) => apiActionSet.has(a));
  }
  if (cliConfig === false) return [];

  // Decorator config comes from registered classes — we cast through
  // `unknown` at the registry boundary, so anything could be in here at
  // runtime: malformed manifests, JS-authored decorators with `cli:
  // 'true'`, typos like `cli: { include: 'methodName' }` (string instead
  // of array), null, arrays at the top level, etc.
  //
  // Two failure modes to guard against:
  //   1. Crash (e.g. `'discoverFromUrl'.filter(...)` → TypeError 500).
  //      Always bad — the endpoint stops working for the whole app.
  //   2. Silently wrong behavior (e.g. malformed `include` falls through
  //      to a CRUD-only default, so the developer who typed `include:
  //      'foo'` instead of `include: ['foo']` gets CRUD commands they
  //      didn't ask for).
  //
  // Both are worse than returning [] for that class. So: if ANY
  // recognised field is the wrong type, treat the class as having no
  // CLI commands — the developer's misconfiguration is loud (no
  // commands surface), not silent. (#1311 review A1+A2.)
  if (typeof cliConfig !== 'object' || cliConfig === null) return [];
  if (Array.isArray(cliConfig)) return [];

  const obj = cliConfig as {
    include?: unknown;
    exclude?: unknown;
    mirror?: unknown;
  };
  if (obj.include !== undefined && !Array.isArray(obj.include)) return [];
  if (obj.exclude !== undefined && !Array.isArray(obj.exclude)) return [];
  if (obj.mirror !== undefined && obj.mirror !== 'api') return [];

  const include = obj.include as string[] | undefined;
  const exclude = obj.exclude as string[] | undefined;
  let candidates: string[];

  if (obj.mirror === 'api') {
    candidates = [...apiActionSet];
  } else if (include?.includes('*')) {
    candidates = [...apiActionSet];
  } else if (include && include.length > 0) {
    candidates = include.filter((m) => apiActionSet.has(m));
  } else {
    // No include + no mirror → CRUD only.
    candidates = STANDARD_API_ACTIONS.filter((a) => apiActionSet.has(a));
  }

  if (exclude && exclude.length > 0) {
    const excludeSet = new Set(exclude);
    candidates = candidates.filter((m) => !excludeSet.has(m));
  }
  return candidates;
}

function isHttpCliConfig(
  cliConfig: NonNullable<SmartObjectConfig['cli']>,
): boolean {
  if (typeof cliConfig !== 'object' || cliConfig === null) return true;
  if (Array.isArray(cliConfig)) return true;
  return (cliConfig as { http?: unknown }).http !== false;
}

interface BuildSuccess {
  ok: true;
  command: CommandDefinition;
}
interface BuildSkip {
  ok: false;
  reason: string;
  candidate: CommandDefinition;
}

function buildCommand(
  def: SynthesizedDefinition,
  methodName: string,
  kebabRoutes: boolean,
): BuildSuccess | BuildSkip {
  const isCrud = STANDARD_API_ACTIONS.includes(methodName as StandardApiAction);

  if (isCrud) {
    return {
      ok: true,
      command: buildCrudCommand(methodName as StandardApiAction),
    };
  }

  const methodDef = def.methods[methodName];
  if (!methodDef) {
    // Manifest doesn't know this method — fall through anyway so the user
    // sees something coherent rather than silently dropping it.
    return {
      ok: true,
      command: buildCustomCommand(def, methodName, undefined, kebabRoutes),
    };
  }

  // Multi-arg: skip with warning. v0.1 only supports single-options-object.
  const paramCount = methodDef.parameters?.length ?? 0;
  if (paramCount > 1) {
    return {
      ok: false,
      reason: 'multi-arg unsupported (use single-options-object convention)',
      candidate: buildCustomCommand(def, methodName, methodDef, kebabRoutes),
    };
  }

  const candidate = buildCustomCommand(def, methodName, methodDef, kebabRoutes);

  // Dynamic path-param segments (`[id]`, `:foo`) → unsupported in v0.1.
  if (hasDynamicSegments(candidate.pathSegments)) {
    return {
      ok: false,
      reason: 'dynamic-path-params unsupported',
      candidate,
    };
  }

  // DELETE-with-body — skip. DELETE is OK for `<col>/<id>` (id from positional),
  // but a custom DELETE method that accepts a body is too fragile through
  // proxies/frameworks. Detect by either a non-empty schema OR a methodDef
  // that takes any parameters at all.
  if (candidate.httpMethod === 'DELETE' && candidate.kind === 'custom') {
    const methodHasParams = (methodDef.parameters?.length ?? 0) > 0;
    if (methodHasParams || hasNonIdParameters(candidate.parameters)) {
      return {
        ok: false,
        reason: 'DELETE-with-body unsupported',
        candidate,
      };
    }
  }

  return { ok: true, command: candidate };
}

function buildCrudCommand(name: StandardApiAction): CommandDefinition {
  const item = name === 'get' || name === 'update' || name === 'delete';
  const httpMethod: ApiHttpMethod =
    name === 'list' || name === 'get'
      ? 'GET'
      : name === 'create'
        ? 'POST'
        : name === 'update'
          ? 'PUT'
          : 'DELETE';

  return {
    methodName: name,
    commandName: name,
    kind: 'crud',
    scope: item ? 'item' : 'collection',
    httpMethod,
    pathSegments: [],
    description: defaultCrudDescription(name),
  };
}

function buildCustomCommand(
  def: SynthesizedDefinition,
  methodName: string,
  methodDef: MethodLike | undefined,
  kebabRoutes: boolean,
): CommandDefinition {
  const apiConfigObj = getApiConfigObject(def.decoratorConfig.api);
  // `@method({ httpMethod, path, scope })` wins field by field over the legacy
  // `api.routes[method]` entry. Reading the map alone printed the pre-migration
  // verb and path for a class that had moved to the decorator (#2686).
  const effective = resolveEffectiveActionMetadata({
    actionName: methodName,
    ...(methodDef ? { method: methodDef } : {}),
    apiConfig: apiConfigObj,
  });

  const defaultScope: CommandScope =
    isCollectionClass(def) || methodDef?.isStatic ? 'collection' : 'item';
  // The RECEIVER-collapsed scope, not the raw declaration: a `scope` declares a
  // method's receiver and cannot relocate it, and `scope` here also decides
  // whether the generated command carries an id. Reading the declaration
  // uncollapsed advertised an unrunnable command (#2686).
  let scope: CommandScope = defaultScope;
  try {
    scope = resolveCustomActionMetadata({
      actionName: methodName,
      // Only `isStatic` and `decoratorConfig` decide the receiver; this
      // module's `MethodLike` view of a parameter is looser than the
      // manifest's, and forwarding it would force a widening for no benefit.
      method: {
        ...(methodDef?.isStatic !== undefined
          ? { isStatic: methodDef.isStatic }
          : {}),
        ...(methodDef?.decoratorConfig
          ? { decoratorConfig: methodDef.decoratorConfig }
          : {}),
      },
      apiConfig: apiConfigObj,
      defaultScope,
    }).scope;
  } catch {
    scope = defaultScope;
  }
  const httpMethod = normalizeApiHttpMethod(effective.httpMethod);

  let pathSegments: string[];
  if (effective.path) {
    // Explicit override — used verbatim, no kebab transform.
    pathSegments = effective.path
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (pathSegments.length === 0) pathSegments = [methodName];
  } else {
    pathSegments = [kebabRoutes ? methodNameToKebab(methodName) : methodName];
  }

  const parameters = resolveParametersSchema(
    def,
    methodName,
    methodDef,
    effective.inputSchema,
  );
  const requirements = deriveCommandRequirements(parameters);

  return {
    methodName,
    commandName: methodNameToKebab(methodName),
    kind: 'custom',
    scope,
    httpMethod,
    pathSegments,
    description: effective.description ?? methodDef?.description,
    parameters,
    ...(requirements ? { requirements } : {}),
  };
}

function resolveParametersSchema(
  def: SynthesizedDefinition,
  methodName: string,
  _methodDef: MethodLike | undefined,
  declaredInputSchema?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  // 0. A schema the author declared for the action's options bag
  // (`@method({ inputSchema })`) is the flat body/flag surface: REST and the
  // CLI send the bag itself, where MCP nests it under `options`.
  if (declaredInputSchema && hasUsableProperties(declaredInputSchema))
    return declaredInputSchema;

  // 1. Prefer the tool JSONSchema (build-time generated by `smrt scan`).
  const tool = def.tools?.find((t) => t.function.name === methodName);
  if (tool?.function.parameters) {
    const params = tool.function.parameters;
    // Reject empty schemas (`{}` or `{ type: 'object', properties: {} }`) —
    // these carry no real flag information so the parser would otherwise
    // treat them as "supported" and accept arbitrary string-typed flags
    // without coercion. Returning `undefined` routes the CLI to the
    // positional-JSON fallback with a clear stderr hint instead. See
    // #1311 review (codex P2 schema).
    if (hasUsableProperties(params)) return params;
  }

  // 2. No usable schema — surface `undefined` so the CLI parser switches
  // to the positional-JSON escape hatch. Inferring `{ type: 'object',
  // additionalProperties: true }` from a single `options: { … }` source-
  // type signal would silently accept untyped flags and send strings to
  // numeric fields — worse than just asking for a JSON payload.
  return undefined;
}

function hasUsableProperties(
  schema: Record<string, unknown> | undefined,
): boolean {
  if (!schema || typeof schema !== 'object') return false;
  const props = (schema as { properties?: Record<string, unknown> }).properties;
  if (!props || typeof props !== 'object') return false;
  return Object.keys(props).length > 0;
}

function normalizeApiHttpMethod(method?: string): ApiHttpMethod {
  switch (method?.toUpperCase()) {
    case 'GET':
    case 'POST':
    case 'PUT':
    case 'PATCH':
    case 'DELETE':
      return method.toUpperCase() as ApiHttpMethod;
    default:
      return 'POST';
  }
}

function getApiConfigObject(
  api: SmartObjectConfig['api'],
): { routes?: Record<string, unknown> } | undefined {
  if (typeof api !== 'object' || api === null) return undefined;
  return api as { routes?: Record<string, unknown> };
}

function hasDynamicSegments(segments: string[]): boolean {
  return segments.some((s) => /^\[.+\]$/.test(s) || s.startsWith(':'));
}

function hasNonIdParameters(parameters?: Record<string, unknown>): boolean {
  if (!parameters || typeof parameters !== 'object') return false;
  const props = (parameters as { properties?: Record<string, unknown> })
    .properties;
  if (!props) return false;
  const keys = Object.keys(props).filter((k) => k !== 'id');
  return keys.length > 0;
}

function defaultCrudDescription(name: StandardApiAction): string {
  switch (name) {
    case 'list':
      return 'List records';
    case 'get':
      return 'Get a record by id';
    case 'create':
      return 'Create a new record';
    case 'update':
      return 'Update an existing record';
    case 'delete':
      return 'Delete a record';
  }
}

function resolveApiPath(def: SynthesizedDefinition): string {
  // IMPORTANT: must match what the sveltekit generator writes to disk.
  // The generator uses `objectDef.collection` verbatim and does NOT read
  // `api.path` for the directory name. If you want a custom URL segment,
  // override `tableName` on the decorator. Returning a kebab-cased
  // collection here would produce 404s for classes like `WeatherForecast`
  // whose default collection is `weather_forecasts`. (Issue #1311 review.)
  return def.collection;
}

function defaultResourceSlug(meta: {
  className: string;
  collection: string;
}): string {
  // Slug is the user-facing CLI identifier. Keeping it in sync with the
  // URL segment (which is `collection` verbatim — see resolveApiPath)
  // makes `<cli> <slug>` reliably point to where the CLI will POST.
  return meta.collection;
}

function humanLabel(className: string): string {
  // Praeco → Praeco; XMLExport → Xml Export. Cheap default.
  return className
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Helpers — session resolution                                               */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Thrown by the default `resolveSession` when a bearer token is present in
 * the request but doesn't resolve to a live session. The handler catches
 * this and responds 401. Exported so custom `resolveSession` implementations
 * can opt in to the same semantics.
 */
export class InvalidBearerError extends Error {
  constructor(message = 'Invalid or expired bearer token.') {
    super(message);
    this.name = 'InvalidBearerError';
  }
}

async function defaultResolveSession(
  event: SveltekitEvent,
  options: TerminalAuthServiceOptions,
): Promise<ResolvedSession> {
  // 1. Locals win when set (already validated by hooks.server.ts).
  const locals = (event.locals ?? {}) as Partial<SessionLocals>;
  if (locals.user) {
    return {
      user: locals.user,
      membership: locals.membership ?? null,
      permissions: locals.permissions ?? [],
      tenantId: locals.tenantId ?? null,
      sessionId: locals.sessionId ?? null,
    };
  }

  // 2. Bearer-token fallback for terminal-auth CLI clients.
  const bearer = parseBearerToken(event.request.headers.get('authorization'));
  if (bearer) {
    const ctx = await loadBearerSessionContext(bearer, options);
    if (!ctx) {
      // Bearer present but doesn't resolve — fail loud, not silent anonymous.
      throw new InvalidBearerError();
    }
    return {
      user: ctx.user,
      membership: ctx.membership ?? null,
      permissions: ctx.permissions,
      tenantId: ctx.tenantId,
      sessionId: ctx.sessionId,
    };
  }

  // 3. Truly anonymous.
  return {
    user: null,
    membership: null,
    permissions: [],
    tenantId: null,
    sessionId: null,
  };
}

function defaultCommandPolicy(ctx: CommandPolicyContext): boolean {
  return ctx.session.user != null;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Helpers — HTTP                                                             */
/* ────────────────────────────────────────────────────────────────────────── */

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...extraHeaders,
    },
  });
}
