/**
 * One mount for the operations recipes ship (language and AI provider
 * settings, and any package publishing a `RecipeSurfaceDefinition`): REST,
 * MCP and CLI from the same definitions, with identity and permissions taken
 * from the signed session or the authenticated principal.
 *
 * The packages are passed in, so this module depends on none of them.
 */
import { resolveDatabase } from '@happyvertical/smrt-core';
import {
  type HostOperationDefinition,
  type OperationContext,
  OperationError,
  type OperationHostTool,
  type OperationSecretSource,
  type OperationSurface,
  type OperationSurfaceOptions,
  parseOperationCommand,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceHost,
} from '@happyvertical/smrt-core/operation-surface';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';

import type { DatabaseInterface } from '@happyvertical/sql';
import {
  createRecipeTransactionHost,
  type RecipeSurfaceCompositionFor,
} from './recipe-transactions.js';
import type { SmrtSvelteKitRuntime } from './runtime.js';

/** The `locals` the mount reads, as the runtime `handle` fills them. */
export interface RecipeSurfaceLocals {
  user?: { id?: string | null } | null;
  tenantId?: string | null;
  permissions?: readonly string[] | null;
  principalKind?: string | null;
}

/** An authenticated caller outside a cookie session (MCP, CLI). */
export interface RecipeSurfacePrincipal {
  tenantId: string;
  actor: OperationContext['actor'];
  /** The caller's effective permissions, already capped to its credential. */
  permissions: readonly string[];
}

export interface RecipeSurfaceRequestEvent {
  request: Request;
  url: URL;
  params: Partial<Record<string, string>>;
  locals: object;
}

/** A package implementation statically admitted by the host. */
export interface RecipeSurfaceProvider {
  packageName: string;
  packageVersion: string;
  offerId: string;
  contractId: string;
  contractVersion: number;
  operations: readonly string[];
  surface: RecipeSurfaceDefinition;
  /** Exact operation surface supplied to the installed relationship registry. */
  registration?: OperationSurface<string>;
}

/** An operation ceiling from the tenant's current owner-approved definition. */
export interface ApprovedRecipeSurface {
  recipeId: string;
  packageName: string;
  offerId: string;
  contractId: string;
  contractVersion: number;
  operations: readonly string[];
}

type RecipeOperationAround = NonNullable<
  OperationSurfaceOptions<string>['around']
>;
type RecipeProviderEvidence = Omit<
  ApprovedRecipeSurface,
  'recipeId' | 'operations'
> & {
  packageVersion: string;
};

export type RecipeSurfaceMountOptions = {
  /** Wraps permitted, valid calls (audit). Input secrets arrive redacted. */
  around?: (
    call: Parameters<RecipeOperationAround>[0] & {
      provider?: RecipeProviderEvidence;
    },
    run: Parameters<RecipeOperationAround>[1],
  ) => ReturnType<RecipeOperationAround>;
} & (
  | {
      surfaces: readonly RecipeSurfaceDefinition[];
      /** Applied recipe ids; absent means all supplied surfaces are on. */
      recipes?: () => readonly string[] | Promise<readonly string[]>;
      providers?: never;
      approvalFor?: never;
      compositionFor?: never;
    }
  | {
      providers: readonly RecipeSurfaceProvider[];
      /** Reads current approvals by trusted tenant. A missing entry grants nothing. */
      approvalFor: (
        tenantId: string,
        transaction?: DatabaseInterface,
      ) =>
        | readonly ApprovedRecipeSurface[]
        | null
        | Promise<readonly ApprovedRecipeSurface[] | null>;
      /** Rebuild compiler input from current tenant state in the physical transaction. */
      compositionFor?: RecipeSurfaceCompositionFor;
      surfaces?: never;
      recipes?: never;
    }
);

export interface RecipeSurfaceMount {
  /**
   * Call after `runtime.init()`. A surface that cannot start does not stop
   * the server: it is logged and answers unavailable until it can.
   */
  init(): Promise<void>;
  /**
   * `GET` and `POST` of a rest route such as `api/settings/[...path]`.
   * Requests can carry credentials: never log their bodies.
   */
  rest(event: RecipeSurfaceRequestEvent): Promise<Response>;
  /** Operation names this caller may use, by recipe id. Hides controls only. */
  allowed(locals: object): Promise<Record<string, string[]>>;
  /** Run one operation for the signed-in caller (server load functions). */
  invoke(
    recipeId: string,
    operation: string,
    locals: object,
    input?: unknown,
  ): Promise<Record<string, unknown>>;
  /**
   * The signed-in person's language for the layout's message snapshot, or
   * `null` (no `languages.settings`, signed out or not permitted).
   */
  language(locals: object): Promise<{
    locale: string;
    tenantId: string;
    db: Awaited<ReturnType<typeof resolveDatabase>>;
  } | null>;
  /**
   * Workflow tools and scopes for one MCP principal. Mounting them is the
   * host's choice: pass each tool through `toMcpWorkflowTool`.
   */
  mcp(principal: RecipeSurfacePrincipal): Promise<{
    tools: OperationHostTool[];
    toolScopes: Record<string, readonly string[]>;
  }>;
  /**
   * Run a command in process, e.g. `['language-settings', 'get']`. Throws
   * `TypeError` on a usage mistake, naming no value.
   */
  cli(
    argv: readonly string[],
    principal: RecipeSurfacePrincipal,
    readSecret?: (
      source: OperationSecretSource,
    ) => string | undefined | Promise<string | undefined>,
  ): Promise<Record<string, unknown>>;
}

function sessionPrincipal(locals: object): RecipeSurfacePrincipal | null {
  const { user, tenantId, permissions, principalKind } =
    locals as RecipeSurfaceLocals;
  const type =
    principalKind === 'human'
      ? 'user'
      : principalKind === 'agent'
        ? 'agent'
        : null;
  if (!type || !user?.id || !tenantId) return null;
  return snapshotPrincipal({
    tenantId,
    actor: { type, id: user.id },
    permissions: permissions ?? [],
  });
}

function snapshotPrincipal(
  principal: RecipeSurfacePrincipal,
): RecipeSurfacePrincipal {
  return Object.freeze({
    tenantId: principal.tenantId,
    actor: Object.freeze({ ...principal.actor }),
    permissions: Object.freeze([...principal.permissions]),
  });
}

const contextOf = (principal: RecipeSurfacePrincipal): OperationContext => ({
  tenantId: principal.tenantId,
  actor: { ...principal.actor },
});

const reply = (code: string, message: string, status: number) =>
  Response.json(
    { error: { code, message } },
    { status, headers: { 'cache-control': 'no-store' } },
  );

const routeParts = (path: string) => path.split('/').filter(Boolean);

function assertDistinctTransports(
  surfaces: readonly RecipeSurfaceDefinition[],
): void {
  const seen = new Set<string>();
  for (const { operations } of surfaces) {
    for (const operation of operations) {
      const keys = [
        JSON.stringify([
          'rest',
          operation.http.method,
          ...routeParts(operation.http.path),
        ]),
        JSON.stringify(['cli', ...operation.cli.command]),
        JSON.stringify(['mcp', operation.tool]),
      ];
      for (const key of keys) {
        if (seen.has(key))
          throw new TypeError('Duplicate recipe operation transport.');
        seen.add(key);
      }
    }
  }
}

export function createRecipeSurfaceMount(
  runtime: Pick<SmrtSvelteKitRuntime, 'databaseConfig' | 'secretMasterKey'>,
  options: RecipeSurfaceMountOptions,
): RecipeSurfaceMount {
  const providers = new Map<string, RecipeSurfaceProvider>();
  for (const provider of options.providers ?? []) {
    const recipeId = provider.surface.recipeId;
    if (
      providers.has(recipeId) ||
      !provider.packageName ||
      !provider.packageVersion ||
      !provider.offerId ||
      !provider.contractId ||
      !Number.isSafeInteger(provider.contractVersion) ||
      provider.contractVersion < 1 ||
      provider.operations.some(
        (name) =>
          !provider.surface.operations.some(
            (operation) => operation.name === name,
          ),
      )
    )
      throw new TypeError('Invalid recipe surface provider.');
    providers.set(recipeId, {
      ...provider,
      operations: [...provider.operations],
    });
  }
  const surfaces =
    options.surfaces ?? [...providers.values()].map(({ surface }) => surface);
  if (options.providers) assertDistinctTransports(surfaces);
  // At creation, so the runtime's startup sees the slugs: the local owner
  // gains them. Registration describes a permission and grants nothing.
  registerPermissionDefinitions(
    surfaces.flatMap((surface) => surface.permissions.map((p) => ({ ...p }))),
  );

  const database = async () => {
    const config = runtime.databaseConfig();
    if (!config) throw new Error('The runtime has no database configured.');
    return resolveDatabase(config);
  };
  const host: RecipeSurfaceHost = {
    database,
    secretMasterKey: () => runtime.secretMasterKey(),
  };

  const approvals = async (
    principal: RecipeSurfacePrincipal | null,
    transaction?: DatabaseInterface,
  ) => {
    if (!principal || !options.approvalFor) return [];
    try {
      const current = await options.approvalFor(
        principal.tenantId,
        transaction,
      );
      return Array.isArray(current) ? current : [];
    } catch {
      return [];
    }
  };

  const approvedOperations = (
    recipeId: string,
    current: readonly ApprovedRecipeSurface[],
  ): readonly string[] => {
    const provider = providers.get(recipeId);
    const matches = current.filter(
      (approval) => approval?.recipeId === recipeId,
    );
    const approval = matches[0];
    if (
      !provider ||
      matches.length !== 1 ||
      approval.packageName !== provider.packageName ||
      approval.offerId !== provider.offerId ||
      approval.contractId !== provider.contractId ||
      approval.contractVersion !== provider.contractVersion ||
      !Array.isArray(approval.operations)
    )
      return [];
    return approval.operations.filter((name) =>
      provider.operations.includes(name),
    );
  };

  const active = async (
    principal: RecipeSurfacePrincipal | null = null,
    current?: readonly ApprovedRecipeSurface[],
  ): Promise<readonly RecipeSurfaceDefinition[]> => {
    if (options.approvalFor) {
      const approved = current ?? (await approvals(principal));
      return surfaces.filter(
        ({ recipeId }) => approvedOperations(recipeId, approved).length,
      );
    }
    if (!options.recipes) return surfaces;
    const applied = await options.recipes();
    return surfaces.filter((surface) => applied.includes(surface.recipeId));
  };

  const permits = async (
    definition: RecipeSurfaceDefinition,
    principal: RecipeSurfacePrincipal,
    operation: RecipeSurfaceDefinition['operations'][number],
    current?: readonly ApprovedRecipeSurface[],
    transaction?: DatabaseInterface,
  ) =>
    principal.permissions.includes(operation.permission) &&
    (!options.approvalFor ||
      approvedOperations(
        definition.recipeId,
        current ?? (await approvals(principal, transaction)),
      ).includes(operation.name));

  interface Participant {
    database: () => Promise<DatabaseInterface>;
    permits: (operation: HostOperationDefinition) => Promise<boolean>;
  }

  /** Bind one immutable identity and credential ceiling before loading provider code. */
  function bind(
    definition: RecipeSurfaceDefinition,
    principal: RecipeSurfacePrincipal | null,
    participant?: Participant,
  ): Promise<OperationSurface<string>> {
    const provider = providers.get(definition.recipeId);
    const evidence: RecipeProviderEvidence | undefined =
      provider &&
      Object.freeze({
        packageName: provider.packageName,
        packageVersion: provider.packageVersion,
        offerId: provider.offerId,
        contractId: provider.contractId,
        contractVersion: provider.contractVersion,
      });
    const around = options.around;
    const { compositionFor } = options;
    const compound =
      !participant && provider?.registration && principal && compositionFor
        ? createRecipeTransactionHost({
            database,
            tenantId: principal.tenantId,
            source: provider,
            providers,
            compositionFor,
            permitsSource: (operation, transaction) =>
              permits(definition, principal, operation, undefined, transaction),
            async invokeParticipant(target, db, operation, check, input) {
              let active = true;
              try {
                const surface = await bind(target.surface, principal, {
                  async database() {
                    if (!active)
                      throw new OperationError(
                        'unavailable',
                        'Recipe participant has completed.',
                      );
                    return db;
                  },
                  permits: async (operation) =>
                    active && (await check(operation)),
                });
                return await surface.invoke(
                  operation,
                  contextOf(principal),
                  input,
                );
              } finally {
                active = false;
              }
            },
          })
        : undefined;
    const boundHost: RecipeSurfaceHost = {
      ...host,
      database: participant?.database ?? compound?.database ?? database,
      ...(principal && { permissions: () => principal.permissions }),
      ...(compound && { transaction: compound.transaction }),
    };

    return definition.create(boundHost, {
      around:
        around &&
        ((call, run) =>
          around(evidence ? { ...call, provider: evidence } : call, run)),
      runScoped: participant ? (_call, run) => run() : compound?.runScoped,
      permit: ({ operation, context }) =>
        principal !== null &&
        context.tenantId === principal.tenantId &&
        context.actor.id === principal.actor.id &&
        context.actor.type === principal.actor.type &&
        (participant
          ? principal.permissions.includes(operation.permission) &&
            participant.permits(operation)
          : permits(definition, principal, operation)),
    });
  }

  const find = async (
    recipeId: string,
    principal: RecipeSurfacePrincipal | null,
  ) =>
    (await active(principal)).find((surface) => surface.recipeId === recipeId);

  const invoke: RecipeSurfaceMount['invoke'] = async (
    recipeId,
    operation,
    locals,
    input,
  ) => {
    const principal = sessionPrincipal(locals);
    const definition = await find(recipeId, principal);
    if (!definition) throw new OperationError('not_found', 'Not found.');
    const surface = await bind(definition, principal);
    return surface.invoke(operation, principal && contextOf(principal), input);
  };

  return {
    async init() {
      for (const definition of await active()) {
        try {
          await definition.init?.(host);
        } catch (error) {
          // The class name only: a message may carry stored values.
          const cause = error instanceof Error ? error.name : typeof error;
          process.emitWarning(
            `${definition.recipeId} could not start (${cause}).`,
            'SmrtRecipeSurfaceWarning',
          );
        }
      }
    },

    async rest({ request, url, params, locals }) {
      const path = routeParts(params.path ?? '');
      const route = path.join('/');
      const principal = sessionPrincipal(locals);
      const definition = (await active(principal)).find((surface) =>
        surface.operations.some((operation) => {
          const matched = routeParts(operation.http.path);
          return options.providers
            ? operation.http.method === request.method &&
                matched.join('/') === route
            : matched[0] === path[0];
        }),
      );
      if (!definition) return reply('not_found', 'Not found.', 404);
      const origin = request.headers.get('origin');
      if (request.method !== 'GET' && origin && origin !== url.origin)
        return reply(
          'forbidden',
          'Cross-origin requests are not accepted.',
          403,
        );
      let surface: Awaited<ReturnType<typeof bind>>;
      try {
        surface = await bind(definition, principal);
      } catch {
        return reply('unavailable', 'This is not available.', 503);
      }
      return surface.rest(request, {
        path: `/${route}`,
        context: principal && contextOf(principal),
      });
    },

    async allowed(locals) {
      const principal = sessionPrincipal(locals);
      const current = await approvals(principal);
      return Object.fromEntries(
        (await active(principal, current)).map((surface) => [
          surface.recipeId,
          surface.operations
            .filter(
              (operation) =>
                principal?.permissions.includes(operation.permission) &&
                (!options.approvalFor ||
                  approvedOperations(surface.recipeId, current).includes(
                    operation.name,
                  )),
            )
            .map((operation) => operation.name),
        ]),
      );
    },

    invoke,

    async language(locals) {
      const principal = sessionPrincipal(locals);
      const definition = await find('languages.settings', principal);
      const read = definition?.operations.find((entry) => entry.name === 'get');
      if (!principal || !definition || !read) return null;
      if (!(await permits(definition, principal, read))) return null;
      const view = await invoke('languages.settings', 'get', locals);
      return {
        locale: String(view.locale),
        tenantId: principal.tenantId,
        db: await database(),
      };
    },

    async mcp(caller) {
      const principal = snapshotPrincipal(caller);
      const tools: OperationHostTool[] = [];
      const toolScopes: Record<string, readonly string[]> = {};
      const current = await approvals(principal);
      for (const definition of await active(principal, current)) {
        let surface: Awaited<ReturnType<typeof bind>>;
        try {
          surface = await bind(definition, principal);
        } catch {
          // One surface that cannot start must not take the others' tools.
          continue;
        }
        const catalog = surface.mcpTools({
          context: (caller) =>
            caller.tenantId && caller.tenantId !== principal.tenantId
              ? null
              : contextOf(principal),
        });
        const scopes = surface.toolScopes();
        if (!options.approvalFor) {
          tools.push(...catalog);
          Object.assign(toolScopes, scopes);
          continue;
        }
        for (const operation of definition.operations) {
          if (!(await permits(definition, principal, operation, current)))
            continue;
          const tool = catalog.find((entry) => entry.name === operation.tool);
          if (!tool) continue;
          tools.push(tool);
          toolScopes[operation.tool] = scopes[operation.tool];
        }
      }
      return { tools, toolScopes };
    },

    async cli(argv, caller, readSecret) {
      const principal = snapshotPrincipal(caller);
      const [group, ...rest] = argv;
      const definition = (await active(principal)).find((surface) =>
        surface.operations.some(
          ({ cli }) =>
            cli.command[0] === group &&
            (!options.providers || cli.command[1] === rest[0]),
        ),
      );
      if (!definition) throw new TypeError('Unknown command.');
      const { operation, input } = await parseOperationCommand(
        definition.operations,
        rest,
        readSecret,
      );
      const surface = await bind(definition, principal);
      return surface.invoke(operation.name, contextOf(principal), input);
    },
  };
}
