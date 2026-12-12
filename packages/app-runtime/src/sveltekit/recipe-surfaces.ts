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
  type OperationContext,
  OperationError,
  type OperationHostTool,
  type OperationSecretSource,
  type OperationSurfaceOptions,
  parseOperationCommand,
  type RecipeSurfaceDefinition,
  type RecipeSurfaceHost,
} from '@happyvertical/smrt-core/operation-surface';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';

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

export interface RecipeSurfaceMountOptions {
  surfaces: readonly RecipeSurfaceDefinition[];
  /**
   * The recipe ids the application has applied, e.g.
   * `async () => (await loadCookbookApp()).cookbook.recipes`. Absent: every
   * surface passed in is on. A surface that is off answers 404.
   */
  recipes?: () => readonly string[] | Promise<readonly string[]>;
  /** Wraps each permitted, valid call (audit). Secrets arrive redacted. */
  around?: OperationSurfaceOptions<string>['around'];
}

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
  if (
    !type ||
    typeof user?.id !== 'string' ||
    !user.id ||
    typeof tenantId !== 'string' ||
    !tenantId ||
    !Array.isArray(permissions) ||
    !permissions.every((permission) => typeof permission === 'string')
  )
    return null;
  return {
    tenantId,
    actor: { type, id: user.id },
    permissions: [...(permissions ?? [])],
  };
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

export function createRecipeSurfaceMount(
  runtime: Pick<SmrtSvelteKitRuntime, 'databaseConfig' | 'secretMasterKey'>,
  options: RecipeSurfaceMountOptions,
): RecipeSurfaceMount {
  const { surfaces } = options;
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

  const active = async (): Promise<readonly RecipeSurfaceDefinition[]> => {
    if (!options.recipes) return surfaces;
    const applied = await options.recipes();
    return surfaces.filter((surface) => applied.includes(surface.recipeId));
  };

  /** Bound to one principal: only its tenant, actor and permissions pass. */
  const bind = (
    definition: RecipeSurfaceDefinition,
    principal: RecipeSurfacePrincipal | null,
  ) =>
    definition.create(host, {
      around: options.around,
      permit: ({ operation, context }) =>
        principal !== null &&
        context.tenantId === principal.tenantId &&
        context.actor.id === principal.actor.id &&
        context.actor.type === principal.actor.type &&
        principal.permissions.includes(operation.permission),
    });

  const find = async (recipeId: string) =>
    (await active()).find((surface) => surface.recipeId === recipeId);

  const invoke: RecipeSurfaceMount['invoke'] = async (
    recipeId,
    operation,
    locals,
    input,
  ) => {
    const definition = await find(recipeId);
    if (!definition) throw new OperationError('not_found', 'Not found.');
    const principal = sessionPrincipal(locals);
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
      const parts = (value: string) => value.split('/').filter(Boolean);
      const path = parts(params.path ?? '');
      const definition = (await active()).find((surface) =>
        surface.operations.some(
          (operation) => parts(operation.http.path)[0] === path[0],
        ),
      );
      if (!definition) return reply('not_found', 'Not found.', 404);
      const origin = request.headers.get('origin');
      if (request.method !== 'GET' && origin && origin !== url.origin)
        return reply(
          'forbidden',
          'Cross-origin requests are not accepted.',
          403,
        );
      const principal = sessionPrincipal(locals);
      let surface: Awaited<ReturnType<typeof bind>>;
      try {
        surface = await bind(definition, principal);
      } catch {
        return reply('unavailable', 'This is not available.', 503);
      }
      return surface.rest(request, {
        path: `/${path.join('/')}`,
        context: principal && contextOf(principal),
      });
    },

    async allowed(locals) {
      const held = sessionPrincipal(locals)?.permissions ?? [];
      return Object.fromEntries(
        (await active()).map((surface) => [
          surface.recipeId,
          surface.operations
            .filter((operation) => held.includes(operation.permission))
            .map((operation) => operation.name),
        ]),
      );
    },

    invoke,

    async language(locals) {
      const principal = sessionPrincipal(locals);
      const definition = await find('languages.settings');
      const read = definition?.operations.find((entry) => entry.name === 'get');
      if (!principal || !read) return null;
      if (!principal.permissions.includes(read.permission)) return null;
      const view = await invoke('languages.settings', 'get', locals);
      return {
        locale: String(view.locale),
        tenantId: principal.tenantId,
        db: await database(),
      };
    },

    async mcp(principal) {
      const bound: RecipeSurfacePrincipal = {
        tenantId: principal.tenantId,
        actor: { ...principal.actor },
        permissions: [...principal.permissions],
      };
      const tools: OperationHostTool[] = [];
      const toolScopes: Record<string, readonly string[]> = {};
      for (const definition of await active()) {
        let surface: Awaited<ReturnType<typeof bind>>;
        try {
          surface = await bind(definition, bound);
        } catch {
          // One surface that cannot start must not take the others' tools.
          continue;
        }
        tools.push(...surface.mcpTools({ context: () => contextOf(bound) }));
        Object.assign(toolScopes, surface.toolScopes());
      }
      return { tools, toolScopes };
    },

    async cli(argv, principal, readSecret) {
      const [group, ...rest] = argv;
      const definition = (await active()).find((surface) =>
        surface.operations.some((entry) => entry.cli.command[0] === group),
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
