/**
 * `createMcpAppServer` returns the framework-agnostic core that backs an
 * app's HTTP MCP endpoints and transport-neutral protocol adapter. It wraps
 * `MCPGenerator` from `@happyvertical/smrt-core` with:
 *
 *  - an allow-list of SMRT class names (so apps publish a subset of their
 *    objects, not everything decorated with `@smrt()`),
 *  - a public-tool policy for unauthenticated callers (read-only patterns
 *    via `publicToolPatterns`),
 *  - an optional principal-aware `toolPolicy`, used for both discovery and
 *    direct calls,
 *  - a pluggable `workflowAssertions` hook so apps can guard their own
 *    domain-specific tool calls (e.g. "approval requires an authenticated
 *    user") without that policy living in this package.
 *
 * @packageDocumentation
 */

import {
  isTenantScopedClassResolved,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import type {
  MCPConfig,
  MCPResponse,
  MCPTool,
  MCPToolIdentity,
} from '@happyvertical/smrt-core/generators/mcp';
import {
  MCP_STABLE_CATALOG_TTL_MS,
  MCPGenerator,
} from '@happyvertical/smrt-core/generators/mcp';
import {
  type McpTask,
  McpTaskNotFoundError,
  McpTaskStore,
  SmrtJobCollection,
} from '@happyvertical/smrt-jobs';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  buildMcpApprovalSummary,
  MCP_APPROVAL_CONSUMED_CODE,
  MCP_APPROVAL_PENDING_CODE,
  MCP_APPROVAL_REFUSED_CODE,
  MCP_APPROVAL_REQUESTED_CODE,
  MCP_APPROVAL_UNAVAILABLE_CODE,
  type McpApprovalGate,
  mcpApprovalBindingHash,
} from './approval-gate.js';
import {
  type McpAuditSink,
  mcpArgumentKeyNames,
  mcpAuditRecordFromEvent,
} from './audit.js';
import {
  authoredMcpToolError,
  MCP_AUTHENTICATION_REQUIRED_CODE,
  MCP_CONFIRM_REQUIRED_CODE,
  MCP_TOOL_ACCESS_DENIED_CODE,
  MCP_TOOL_NOT_FOUND_CODE,
  McpAccessError,
  type McpToolErrorInfo,
  safeMcpToolError,
} from './errors.js';
import {
  type McpAppResource,
  type McpAppResourceContent,
  type McpAppResourceDefinition,
  type McpResourcePolicy,
  prepareMcpAppResource,
} from './resources.js';
import {
  compareMcpToolNames,
  isPublicMcpTool,
  MCP_TOOL_EFFECTS,
  type McpToolEffect,
  matchesToolPattern,
  mcpToolEffect,
} from './tools.js';
import {
  createMcpWorkflowTool,
  type McpWorkflowTool,
  type McpWorkflowToolDefinition,
} from './workflow-tools.js';

/**
 * Generic authenticated caller information available to app-MCP policy.
 *
 * `kind`, `roles`, and `scopes` are deliberately unconstrained so an app can
 * represent a human or a scoped service without this package encoding an
 * application's identity or capability model. A missing principal means the
 * request is unauthenticated.
 */
/**
 * How a bearer principal's tenant authority may be established when the
 * route binds it (`runtime.runAsPrincipal`): `direct` needs an active direct
 * membership in exactly `tenantId`; `direct-or-inherited` also accepts
 * authority inherited from an active inheritable ancestor membership.
 */
export type McpTenantBinding = 'direct' | 'direct-or-inherited';

/**
 * The verified credential identity behind a principal, stamped only by the
 * authentication adapters (never request input, never a principal mapper):
 * the token `issuer`, `subject` and OAuth `clientId` the server itself
 * validated. Surfaced to {@link McpToolCallAuditEvent} for audit.
 */
export interface McpPrincipalIdentity {
  issuer: string;
  subject: string;
  clientId?: string;
}

export interface McpAppPrincipal {
  id?: string;
  /** Adapter-stamped verified credential identity; see {@link McpPrincipalIdentity}. */
  identity?: McpPrincipalIdentity;
  /** Tenant boundary for task ownership and generated tenant-scoped actions. */
  tenantId?: string;
  /** Trusted operator override for generated tenant-scoped actions. */
  allowCrossTenant?: boolean;
  kind?: string;
  roles?: string[];
  scopes?: string[];
  /**
   * Scopes a tool with no `toolScopes`/`requiredScopes` mapping requires of
   * this principal. Stamped by the bearer adapter with every scope the
   * resource advertises, so a token narrowed by consent (#5110) neither sees
   * nor calls an unmapped tool. Absent: unmapped tools need no scope.
   */
  unmappedToolScopes?: readonly string[];
  /**
   * Binding mode carried from the authentication adapter, never request
   * input: local owner tokens are `direct`; hosted access tokens default to
   * `direct-or-inherited` unless their mapping narrows it.
   */
  tenantBinding?: McpTenantBinding;
}

/** Minimal legacy user shape used for generated tool-call attribution. */
export interface McpAppUser extends McpAppPrincipal {
  id: string;
}

/** How a call ended, as reported to {@link CreateMcpAppServerOptions.onToolCall}. */
export type McpToolCallOutcome = 'ok' | 'denied' | 'error';

/**
 * One audited tool call. Every `tools/call` and task-creating call produces
 * exactly one event, including calls refused before any handler ran
 * (unknown or filtered tool, authentication, `toolPolicy`, workflow
 * assertion denials).
 *
 * `principal` and `identity` are what this server authenticated for the
 * request (adapter-derived), never anything the client claimed; they are
 * `null` for an unauthenticated call or one whose adapter stamps no
 * credential identity (session principals). `tool` is the name the caller
 * requested (truncated), which is client-supplied for an unknown tool.
 * `error` is only the safe `{ code, message }` an agent could see, never a
 * stack or raw error.
 */
export interface McpToolCallAuditEvent {
  tool: string;
  principal: Readonly<McpAppPrincipal> | null;
  identity: Readonly<McpPrincipalIdentity> | null;
  outcome: McpToolCallOutcome;
  error?: Readonly<McpToolErrorInfo>;
  /**
   * Host-supplied tenant for the call ({@link CreateMcpAppServerOptions.auditTenantId},
   * default `principal.tenantId`), or `null`.
   */
  tenantId: string | null;
  /** Sorted argument key names only; values are never reported. */
  argumentKeys: readonly string[];
  occurredAt: Date;
}

/** Context supplied to the optional per-tool principal policy. */
export interface McpToolPolicyContext {
  principal: McpAppPrincipal | null;
  tool: MCPTool;
}

/**
 * Per-tool access policy. Return `true` to expose/allow the tool and `false`
 * to hide it from discovery and deny a direct call. A thrown error is treated
 * as a denial so policy implementation details cannot escape the app-MCP
 * boundary.
 */
export type McpToolPolicy = (
  context: McpToolPolicyContext,
) => boolean | Promise<boolean>;

/**
 * Principal-level predicate for durable task lifecycle calls (`tasks/get`,
 * `tasks/update`, `tasks/cancel`). It receives the authenticated, bound
 * principal (with effective scopes) and no tool: return `false` to answer
 * the call as an unknown task. A thrown error is a denial.
 */
export type McpTaskPrincipalPolicy = (context: {
  principal: McpAppPrincipal;
}) => boolean | Promise<boolean>;

/**
 * Workflow assertion hook signature. Throw `McpAccessError` to reject the
 * call. Implementations may mutate `args` in place to inject server-trusted
 * fields (e.g. clamping `approvedByUserId` to the authenticated user's id).
 */
export type McpWorkflowAssertion = (
  args: Record<string, unknown>,
  user: McpAppUser | null,
) => void;

/**
 * SMRT options thunk — returns the `{ db }` (and similar) bag to pass into
 * MCPGenerator's per-request context. A function is used so apps can lazily
 * resolve env vars at call time.
 */
export type McpSmrtOptionsThunk = () => Record<string, unknown>;

/** Public-tool patterns thunk — same lazy-evaluation rationale. */
export type McpPublicToolPatternsThunk = () => readonly string[];

export interface McpToolListCacheHint {
  ttlMs: number;
  cacheScope: 'private' | 'public';
}

export interface McpToolListCacheOptions {
  /** Cache lifetime in milliseconds. Defaults to one day for a deploy-static catalog. */
  ttlMs?: number;
  /** Requested cache visibility. Defaults to private. */
  cacheScope?: 'private' | 'public';
  /**
   * Explicit attestation that every allowed tool is global, unauthenticated,
   * and safe to share through an intermediary cache.
   */
  publicCatalog?: true;
}

/**
 * Options for `createMcpAppServer`.
 */
export interface CreateMcpAppServerOptions {
  /** SMRT context bag (db, etc.) passed to MCPGenerator per call. */
  smrtOptions: McpSmrtOptionsThunk;
  /** Server identity surfaced in the MCP protocol. */
  serverInfo: Required<Pick<MCPConfig, 'name' | 'version'>> &
    Pick<MCPConfig, 'description'>;
  /**
   * SMRT class names the app wants to publish. Tools whose name does not
   * start with any of these classes (lowercased + underscore) are filtered
   * out, even if SMRT generated them.
   */
  allowedClassNames: readonly string[];
  /**
   * Optional thunk returning glob-ish patterns for read-only tools that
   * unauthenticated callers are allowed to use. Defaults to an empty list
   * (everything requires auth).
   */
  publicToolPatterns?: McpPublicToolPatternsThunk;
  /**
   * Cache policy for the MCP tools/list result. Public caching is honored only
   * when this explicitly opts in and every allowed tool is a non-tenant,
   * unauthenticated read-only tool with no principal-aware policy.
   */
  toolListCache?: McpToolListCacheOptions;
  /**
   * Optional generic principal-aware tool policy. It is evaluated for every
   * tool that passes the app allow-list and base public/authenticated policy,
   * for both discovery and a direct call.
   */
  toolPolicy?: McpToolPolicy;
  /**
   * Optional per-tool guards. Keyed by tool name. The assertion runs after
   * tool resolution and before `MCPGenerator.handleToolCall`; throwing
   * `McpAccessError` aborts the call with the error's status. Implementations
   * may mutate `args` to inject trusted fields.
   */
  workflowAssertions?: Record<string, McpWorkflowAssertion>;
  /**
   * Explicit application workflows composed with the generated catalog. Their
   * descriptors use core's canonical capability classification and every call
   * passes through this server's principal, tenant, allow-list policy, and
   * assertion gates before the handler runs.
   */
  workflowTools?: readonly McpWorkflowToolDefinition[];
  /**
   * Audit hook, awaited once per tool call after its outcome is known. A
   * hook that throws or rejects never changes the tool result and never
   * escapes; the failure is passed to `onToolCallHookError` when set. Keep it
   * fast: a call returns after the hook settles.
   */
  onToolCall?: (event: McpToolCallAuditEvent) => void | Promise<void>;
  /**
   * Persistent audit destination, written once per call with the same
   * never-throws, awaited semantics as {@link onToolCall} (failures go to
   * `onToolCallHookError`). Records carry argument key names only.
   */
  auditSink?: McpAuditSink;
  /**
   * Tenant recorded for a call. Defaults to `principal.tenantId`. Must derive
   * from the authenticated principal, never from request arguments.
   */
  auditTenantId?: (context: {
    principal: Readonly<McpAppPrincipal> | null;
    tool: string;
  }) => string | null | undefined;
  /**
   * Declarative tool authorization: glob pattern (see `matchesToolPattern`) to
   * the scopes the principal must hold, all of them, for every matching tool.
   * A tool lacking them is hidden from discovery and denied on call, composed
   * (AND) with `toolPolicy` and with a workflow tool's own `requiredScopes`.
   * An unauthenticated caller holds none, so a scoped tool is never public.
   * A generated tool also needs its model's own permission in the principal's
   * scopes (`<collection>.read`, or `<collection>.<action>` to write), mapped
   * here or not.
   */
  toolScopes?: Readonly<Record<string, readonly string[]>>;
  /**
   * Glob patterns of tools that need `arguments.confirm === true`. An
   * unconfirmed call is refused before any assertion or handler runs with a
   * `confirm_required` error result, audited as `denied`; discovery advertises
   * the boolean `confirm` argument. Combines with a workflow tool's own
   * `requiresConfirm`.
   */
  confirmTools?: readonly string[];
  /**
   * Approval adapter for gated tools (`confirmTools` and `requiresConfirm`).
   * When set, `confirm: true` no longer authorizes a gated call: the first call
   * opens an approval request and answers `approval_pending`; a person decides
   * out of band (never through this server); the identical retried call
   * consumes the approval and runs once. Fails closed: an adapter error,
   * a principal without id and tenant, or non-JSON arguments refuse the call.
   * Host assertions run first so an invalid call never opens or burns an
   * approval. Omitted: the legacy `confirm: true` gate.
   */
  approvals?: McpApprovalGate;
  /**
   * Narrow or mask the arguments shown to the approver (applied before the
   * default secret-key redaction, which always runs). The binding hash still
   * covers the real arguments.
   */
  approvalRedact?: (tool: string, args: Record<string, unknown>) => unknown;
  /** Receives (never rethrown) failures of {@link onToolCall}. */
  onToolCallHookError?: (error: unknown) => void;
  /**
   * Restrict the catalog to tools whose effect (see `mcpToolEffect`) is
   * listed, for example `['read']` until per-operation authorization exists.
   * Excluded tools are absent from discovery and a direct call receives the
   * same not-found error as an unknown tool, so they cannot be enumerated.
   * Omitted: every allow-listed tool, regardless of effect.
   */
  effects?: readonly McpToolEffect[];
  resources?: readonly McpAppResourceDefinition[];
  /**
   * Gate every task lifecycle call (`tasks/get`, `tasks/update`,
   * `tasks/cancel`) on the calling principal before the task store is
   * touched; a denial is answered as an unknown task. `toolPolicy` is not
   * re-applied to lifecycle calls (a task does not yet record the tool that
   * created it), so a server whose `toolPolicy` encodes principal-level
   * requirements (scopes, roles, revocation) should restate them here.
   * `createDefaultMcpAppServer` supplies its principal scope policy.
   */
  taskPrincipalPolicy?: McpTaskPrincipalPolicy;
  /** Required for private resources; rechecked on catalog/read, errors deny. */
  resourcePolicy?: McpResourcePolicy;
}

/** Tool listing inputs. */
export interface ListToolsInput {
  /** Caller used for public/authenticated and optional tool-policy checks. */
  principal?: McpAppPrincipal | null;
  /**
   * Backwards-compatible authenticated marker. New mounts should pass
   * `principal` so discovery and direct calls use the same identity.
   */
  authenticated?: boolean;
}

/** Tool call inputs. */
export interface CallToolInput {
  name: string;
  /** Set by a live protocol request when the caller can cancel the operation. */
  signal?: AbortSignal;
  arguments?: Record<string, unknown>;
  /** Caller used for public/authenticated and optional tool-policy checks. */
  principal?: McpAppPrincipal | null;
  /**
   * Backwards-compatible user input. New callers should pass `principal`.
   * Null/undefined means unauthenticated.
   */
  user?: McpAppUser | null;
}

/** Shape returned by `createMcpAppServer`. */
export interface McpAppServer {
  listTools(input: ListToolsInput): Promise<MCPTool[]>;
  listResources?(input: {
    principal?: McpAppPrincipal | null;
  }): Promise<McpAppResource[]>;
  readResource?(input: {
    uri: string;
    principal?: McpAppPrincipal | null;
  }): Promise<McpAppResourceContent>;
  callTool(input: CallToolInput): Promise<MCPResponse>;
  /** Whether this app has any explicitly enabled Tasks extension action. */
  hasTaskSupport?(): Promise<boolean>;
  /** Whether a particular visible tool is task-enabled. */
  isTaskTool?(name: string): Promise<boolean>;
  /** Static declaration used by the protocol discovery capability surface. */
  readonly tasksEnabled?: boolean;
  /** Create a durable task after applying the same tool policy as tools/call. */
  callTask?(input: CallToolInput): Promise<MCPResponse>;
  /** Principal-scoped task lifecycle operations. */
  getTask?(input: {
    taskId: string;
    principal?: McpAppPrincipal | null;
  }): Promise<McpTask>;
  updateTask?(input: {
    taskId: string;
    inputResponses: Record<string, unknown>;
    principal?: McpAppPrincipal | null;
  }): Promise<void>;
  cancelTask?(input: {
    taskId: string;
    principal?: McpAppPrincipal | null;
  }): Promise<void>;
  /** Cache policy for protocol tools/list responses. */
  getToolsListCacheHint?(): Promise<McpToolListCacheHint>;
  /** Read-only view of the configured server identity. */
  readonly serverInfo: CreateMcpAppServerOptions['serverInfo'];
}

function configuredToolListCacheHint(
  options: McpToolListCacheOptions | undefined,
): McpToolListCacheHint {
  const ttlMs = options?.ttlMs ?? MCP_STABLE_CATALOG_TTL_MS;
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 0) {
    throw new RangeError(
      'MCP tools/list cache ttlMs must be a non-negative safe integer.',
    );
  }
  if (
    options?.cacheScope !== undefined &&
    options.cacheScope !== 'private' &&
    options.cacheScope !== 'public'
  ) {
    throw new RangeError(
      "MCP tools/list cacheScope must be 'private' or 'public'.",
    );
  }
  return {
    ttlMs,
    cacheScope:
      options?.cacheScope === 'public' && options.publicCatalog === true
        ? 'public'
        : 'private',
  };
}

function configuredEffects(
  effects: readonly McpToolEffect[] | undefined,
): ReadonlySet<McpToolEffect> | undefined {
  if (effects === undefined) return undefined;
  if (
    !Array.isArray(effects) ||
    effects.some((effect) => !MCP_TOOL_EFFECTS.includes(effect))
  ) {
    throw new TypeError(
      "MCP effects must be an array of 'read', 'write' or 'destructive'.",
    );
  }
  return new Set(effects);
}

/** Failure codes that mean the call was refused, not that it broke. */
const DENIED_FAILURE_CODES: ReadonlySet<string> = new Set([
  'forbidden',
  MCP_APPROVAL_PENDING_CODE,
  MCP_APPROVAL_REFUSED_CODE,
  MCP_APPROVAL_UNAVAILABLE_CODE,
  MCP_CONFIRM_REQUIRED_CODE,
  MCP_TOOL_ACCESS_DENIED_CODE,
  MCP_AUTHENTICATION_REQUIRED_CODE,
  MCP_TOOL_NOT_FOUND_CODE,
]);

function configuredScopeRules(
  toolScopes: CreateMcpAppServerOptions['toolScopes'],
): ReadonlyArray<readonly [string, readonly string[]]> {
  if (toolScopes === undefined) return [];
  if (
    !toolScopes ||
    typeof toolScopes !== 'object' ||
    Array.isArray(toolScopes)
  ) {
    throw new TypeError('MCP toolScopes must be an object.');
  }
  return Object.entries(toolScopes).map(([pattern, scopes]) => {
    if (
      !pattern ||
      !Array.isArray(scopes) ||
      scopes.some((scope) => typeof scope !== 'string' || !scope)
    ) {
      throw new TypeError(
        'MCP toolScopes maps a tool pattern to an array of non-empty scopes.',
      );
    }
    return [pattern, Object.freeze([...scopes])] as const;
  });
}

function configuredConfirmPatterns(
  patterns: readonly string[] | undefined,
): readonly string[] {
  if (patterns === undefined) return [];
  if (
    !Array.isArray(patterns) ||
    patterns.some((pattern) => typeof pattern !== 'string' || !pattern)
  ) {
    throw new TypeError('MCP confirmTools must be an array of tool patterns.');
  }
  return Object.freeze([...patterns]);
}

type RegistryEntry =
  ReturnType<typeof ObjectRegistry.getAllClasses> extends Map<string, infer V>
    ? V
    : never;

/** Distinct registrations whose simple name matches, case-insensitively. */
function sameNamedClasses(simpleName: string): Array<[string, RegistryEntry]> {
  const wanted = simpleName.toLowerCase();
  const seen = new Set<RegistryEntry>();
  const matches: Array<[string, RegistryEntry]> = [];
  for (const [key, info] of ObjectRegistry.getAllClasses()) {
    if (seen.has(info) || (info.name || key).toLowerCase() !== wanted) continue;
    seen.add(info);
    matches.push([key, info]);
  }
  return matches;
}

function isTenantScopedTool(identity: MCPToolIdentity): boolean {
  // The generating class itself, never another class sharing its name (#3490).
  if (identity.qualifiedName) {
    return (
      ObjectRegistry.isTenantScoped(identity.qualifiedName) ||
      isTenantScopedClassResolved(identity.qualifiedName)
    );
  }
  // An identity without its registration: fail closed if any class of that
  // name is tenant-scoped.
  const objectName = identity.objectName.toLowerCase();
  for (const [key, classInfo] of ObjectRegistry.getAllClasses()) {
    const name = classInfo.name || key;
    if (
      name.toLowerCase() === objectName &&
      (ObjectRegistry.isTenantScoped(key) || isTenantScopedClassResolved(key))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Scope task lookup to both the authenticated principal and its tenant. The
 * opaque value is stored in the existing job row, so no separate task table
 * can accidentally bypass a tenant boundary.
 */
function taskOwnerIdFor(principal: McpAppPrincipal): string {
  return JSON.stringify([principal.tenantId ?? null, principal.id]);
}

/**
 * Build the app-runtime MCP server core. The returned object is intentionally
 * framework-agnostic: HTTP wrappers live in `@happyvertical/smrt-app-mcp/sveltekit`,
 * this package's only other export.
 *
 * This package ships no stdio bridge. To pipe a deployed app's HTTP MCP surface
 * to a local stdio MCP client, use `@happyvertical/smrt-app-cli`, which provides
 * a generic `smrt-mcp-bridge` bin plus `runMcpStdioBridge` and
 * `createAppCli().startMcpBridge()` for branded entry points.
 */
export function createMcpAppServer(
  options: CreateMcpAppServerOptions,
): McpAppServer {
  const resources = new Map<string, ReturnType<typeof prepareMcpAppResource>>();
  for (const definition of options.resources ?? []) {
    const resource = prepareMcpAppResource(definition);
    if (resources.has(resource.descriptor.uri))
      throw new TypeError('Duplicate MCP resource URI.');
    resources.set(resource.descriptor.uri, resource);
  }
  const allowedClassNames = new Set(
    options.allowedClassNames.map((name) => name.toLowerCase()),
  );
  const generatorScope = Object.freeze([...allowedClassNames]);
  const getPublicPatterns =
    options.publicToolPatterns ?? ((): readonly string[] => []);
  const toolPolicy = options.toolPolicy;
  const workflowAssertions = options.workflowAssertions ?? {};
  const workflowTools = options.workflowTools?.map(createMcpWorkflowTool) ?? [];
  const workflowToolsByName = new Map<string, McpWorkflowTool>();
  for (const workflowTool of workflowTools) {
    if (workflowToolsByName.has(workflowTool.tool.name)) {
      throw new Error(
        `Duplicate MCP workflow tool name: ${workflowTool.tool.name}`,
      );
    }
    workflowToolsByName.set(workflowTool.tool.name, workflowTool);
  }
  const scopeRules = configuredScopeRules(options.toolScopes);
  const confirmPatterns = configuredConfirmPatterns(options.confirmTools);
  const allowedEffects = configuredEffects(options.effects);
  const requestedToolListCacheHint = configuredToolListCacheHint(
    options.toolListCache,
  );
  // Configuration is read per registration: an allow-list entry names a
  // registry key / qualified name exactly, or every class of a simple name.
  const tasksEnabled = [...ObjectRegistry.getAllClasses()].some(
    ([key, classInfo]) => {
      const names = [key, classInfo.qualifiedName, classInfo.name];
      if (
        !names.some(
          (name) => !!name && allowedClassNames.has(name.toLowerCase()),
        )
      ) {
        return false;
      }
      const mcp = ObjectRegistry.getConfig(key).mcp;
      return (
        typeof mcp === 'object' &&
        (mcp.tasks === true ||
          (Array.isArray(mcp.tasks) && mcp.tasks.length > 0))
      );
    },
  );

  function userForGenerator(
    principal?: McpAppPrincipal | null,
  ): McpAppUser | undefined {
    if (!principal?.id) return undefined;
    return { id: principal.id, roles: principal.roles };
  }

  async function taskStoreFor(
    principal?: McpAppPrincipal | null,
  ): Promise<McpTaskStore> {
    if (!principal?.id) {
      throw new McpAccessError(
        401,
        'Authentication is required for MCP tasks.',
      );
    }
    const db = options.smrtOptions().db as DatabaseInterface | undefined;
    if (!db) {
      throw new Error('MCP Tasks requires smrtOptions() to provide a database');
    }
    return McpTaskStore.create(db, {
      requireAuthorization: true,
      ownerId: taskOwnerIdFor(principal),
      tenantId: principal.tenantId ?? null,
    });
  }

  function makeGenerator(
    principal?: McpAppPrincipal | null,
    taskStore?: McpTaskStore,
  ): MCPGenerator {
    const user = userForGenerator(principal);
    // Generate only the allow-listed classes: a name collision among classes
    // this server never publishes must not fail its catalog or calls (#3490).
    const config: MCPConfig = {
      ...(options.serverInfo as MCPConfig),
      classNames: generatorScope,
    };
    return new MCPGenerator(config, {
      ...options.smrtOptions(),
      user,
      // A tool needs its model's permission: `<collection>.read` to read,
      // `<collection>.<action>` to write.
      permissions: principal?.scopes ?? [],
      tenantId: principal?.tenantId,
      allowCrossTenant: principal?.allowCrossTenant,
      ...(taskStore ? { taskStore } : {}),
    });
  }

  function principalForList(input: ListToolsInput): McpAppPrincipal | null {
    if (input.principal !== undefined) return input.principal;
    // Preserve callers of the original boolean API without inventing an id.
    return input.authenticated ? {} : null;
  }

  function principalForCall(input: CallToolInput): McpAppPrincipal | null {
    if (input.principal !== undefined) return input.principal;
    return input.user ?? null;
  }

  async function catalogTools(
    applyEffects = true,
  ): Promise<Array<{ tool: MCPTool; identity?: MCPToolIdentity }>> {
    // Identity is owned by the exact generator that produced each descriptor.
    const generator = makeGenerator();
    const coreTools = (await generator.generateTools())
      .map((tool) => ({ tool, identity: generator.getToolIdentity(tool) }))
      .filter(
        ({ identity }) =>
          allowedClassNames.has(identity.objectName.toLowerCase()) ||
          (!!identity.qualifiedName &&
            allowedClassNames.has(identity.qualifiedName.toLowerCase())),
      );
    const names = new Set(coreTools.map(({ tool }) => tool.name));
    for (const workflowTool of workflowTools) {
      if (names.has(workflowTool.tool.name)) {
        throw new Error(`Duplicate MCP tool name: ${workflowTool.tool.name}`);
      }
      names.add(workflowTool.tool.name);
    }
    const allTools = [
      ...coreTools,
      ...workflowTools.map(({ tool }) => ({ tool })),
    ];
    warnUnmatchedPatterns(allTools.map(({ tool }) => tool.name));
    for (const { tool } of allTools) {
      const ui = tool._meta?.ui as { resourceUri?: unknown } | undefined;
      if (
        ui?.resourceUri !== undefined &&
        (typeof ui.resourceUri !== 'string' || !resources.has(ui.resourceUri))
      ) {
        throw new TypeError('MCP tool references an undeclared resource.');
      }
    }
    return allTools
      .map((entry) => ({ ...entry, tool: withConfirmSchema(entry.tool) }))
      .filter(
        ({ tool }) =>
          !applyEffects ||
          !allowedEffects ||
          allowedEffects.has(mcpToolEffect(tool)),
      )
      .sort((left, right) =>
        compareMcpToolNames(left.tool.name, right.tool.name),
      );
  }

  let patternsChecked = false;
  /** Once, on the first catalog build: a pattern matching no tool is likely a typo. */
  function warnUnmatchedPatterns(names: readonly string[]): void {
    if (patternsChecked) return;
    patternsChecked = true;
    const unmatched = [
      ...scopeRules.map(([pattern]) => ['toolScopes', pattern]),
      ...confirmPatterns.map((pattern) => ['confirmTools', pattern]),
    ].filter(
      ([, pattern]) =>
        !names.some((name) => matchesToolPattern(name, pattern as string)),
    );
    for (const [option, pattern] of unmatched) {
      console.warn(
        `[smrt-app-mcp] ${option} pattern "${pattern}" matches no tool; it protects nothing.`,
      );
    }
  }

  function requiredScopesFor(
    tool: MCPTool,
    principal?: McpAppPrincipal | null,
  ): readonly string[] {
    const required = new Set(
      workflowToolsByName.get(tool.name)?.requiredScopes ?? [],
    );
    for (const [pattern, scopes] of scopeRules) {
      if (matchesToolPattern(tool.name, pattern)) {
        for (const scope of scopes) required.add(scope);
      }
    }
    // Fail closed: an unmapped tool needs every scope the adapter names.
    if (required.size === 0 && Array.isArray(principal?.unmappedToolScopes)) {
      return [...principal.unmappedToolScopes];
    }
    return [...required];
  }

  function needsConfirm(tool: MCPTool): boolean {
    return (
      workflowToolsByName.get(tool.name)?.requiresConfirm === true ||
      confirmPatterns.some((pattern) => matchesToolPattern(tool.name, pattern))
    );
  }

  /** Advertise the boolean `confirm` argument on a gated tool. */
  function withConfirmSchema(tool: MCPTool): MCPTool {
    if (!needsConfirm(tool)) return tool;
    const schema = tool.inputSchema as {
      properties?: Record<string, unknown>;
    };
    if (schema.properties && 'confirm' in schema.properties) return tool;
    return {
      ...tool,
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...(schema.properties ?? {}),
          confirm: {
            type: 'boolean',
            description:
              'Must be true to confirm this action; the call is refused without it.',
          },
        },
      } as MCPTool['inputSchema'],
    };
  }

  function runWorkflowAssertions(
    tool: MCPTool,
    identity: MCPToolIdentity | undefined,
    args: Record<string, unknown>,
    principal: McpAppPrincipal | null,
  ): void {
    const keys =
      identity && identity.originalName !== tool.name
        ? [tool.name, identity.originalName]
        : [tool.name];
    for (const key of keys) {
      const assertion = workflowAssertions[key];
      if (assertion) assertion(args, userForGenerator(principal) ?? null);
    }
  }

  function passesBasePolicy(
    tool: MCPTool,
    principal: McpAppPrincipal | null,
    publicPatterns?: readonly string[],
  ): boolean {
    if (principal) return true;
    return isPublicMcpTool(tool, publicPatterns ?? []);
  }

  async function passesToolPolicy(
    tool: MCPTool,
    principal: McpAppPrincipal | null,
  ): Promise<boolean> {
    const scopes = requiredScopesFor(tool, principal);
    if (scopes.length > 0) {
      const held = principal?.scopes;
      if (!Array.isArray(held) || !scopes.every((s) => held.includes(s))) {
        return false;
      }
    }
    if (!toolPolicy) return true;
    try {
      return Boolean(await toolPolicy({ principal, tool }));
    } catch {
      // A policy failure must fail closed and never leak implementation detail.
      return false;
    }
  }

  async function listTools(input: ListToolsInput): Promise<MCPTool[]> {
    const principal = principalForList(input);
    const tools = await catalogTools();
    // Keep the lazy thunk per request, not per tool. Besides avoiding repeated
    // work, this gives one consistent public surface when a thunk reads a
    // dynamic source such as an environment-backed configuration.
    const publicPatterns = principal ? undefined : getPublicPatterns();
    const visible = await Promise.all(
      tools.map(async ({ tool }) => {
        if (!passesBasePolicy(tool, principal, publicPatterns)) return false;
        return passesToolPolicy(tool, principal);
      }),
    );
    return tools.filter((_, index) => visible[index]).map(({ tool }) => tool);
  }

  async function resourceCatalogSnapshot(principal: McpAppPrincipal | null) {
    return {
      tools: await catalogTools(),
      publicPatterns: principal ? undefined : getPublicPatterns(),
    };
  }

  async function authorizedResource(
    uri: string,
    principal: McpAppPrincipal | null,
    snapshot?: Awaited<ReturnType<typeof resourceCatalogSnapshot>>,
  ) {
    const resource = resources.get(uri);
    if (
      !resource ||
      (!resource.public && (!principal?.id || !options.resourcePolicy))
    )
      return undefined;
    const { tools, publicPatterns } =
      snapshot ?? (await resourceCatalogSnapshot(principal));
    const associated = tools.filter(
      ({ tool }) =>
        (tool._meta?.ui as { resourceUri?: string } | undefined)
          ?.resourceUri === uri,
    );
    // A resource shared by several tools requires access to every associated
    // operation. UI visibility never grants authority to otherwise hidden tools.
    for (const { tool } of associated) {
      if (
        !passesBasePolicy(tool, principal, publicPatterns) ||
        !(await passesToolPolicy(tool, principal))
      )
        return undefined;
    }
    // Fail closed like an unmapped tool: a private resource no tool references
    // needs every scope the adapter names (a consent-narrowed token lacks some).
    if (
      associated.length === 0 &&
      !resource.public &&
      Array.isArray(principal?.unmappedToolScopes)
    ) {
      const held = principal.scopes;
      if (
        !Array.isArray(held) ||
        !principal.unmappedToolScopes.every((scope) => held.includes(scope))
      )
        return undefined;
    }
    if (options.resourcePolicy) {
      try {
        if (
          !(await options.resourcePolicy({
            principal,
            resource: structuredClone(resource.descriptor),
          }))
        )
          return undefined;
      } catch {
        return undefined;
      }
    }
    return resource;
  }

  async function listResources(input: {
    principal?: McpAppPrincipal | null;
  }): Promise<McpAppResource[]> {
    const visible: McpAppResource[] = [];
    const principal = input.principal ?? null;
    // Discovery is coherent within this list, while policies still run per resource.
    const snapshot = await resourceCatalogSnapshot(principal);
    for (const uri of [...resources.keys()].sort()) {
      const resource = await authorizedResource(uri, principal, snapshot);
      if (resource) visible.push(structuredClone(resource.descriptor));
    }
    return visible;
  }

  async function readResource(input: {
    uri: string;
    principal?: McpAppPrincipal | null;
  }): Promise<McpAppResourceContent> {
    const resource = await authorizedResource(
      input.uri,
      input.principal ?? null,
    );
    // Unknown and denied resources are indistinguishable, including guessed URIs.
    if (!resource)
      throw new McpAccessError(404, 'MCP resource is not available.');
    return { ...structuredClone(resource.descriptor), text: resource.html };
  }

  async function getToolsListCacheHint(): Promise<McpToolListCacheHint> {
    if (requestedToolListCacheHint.cacheScope !== 'public') {
      return requestedToolListCacheHint;
    }

    // A principal-aware policy can make one caller's catalog differ from
    // another's. Likewise, tenant-scoped reads must never be shared across
    // tenants. The requested public scope is therefore honored only for a
    // complete, unauthenticated, non-tenant read-only catalog.
    const tools = await catalogTools();
    const publicPatterns = getPublicPatterns();
    const isSafePublicCatalog =
      !toolPolicy &&
      scopeRules.length === 0 &&
      tools.every(
        ({ tool, identity }) =>
          requiredScopesFor(tool).length === 0 &&
          isPublicMcpTool(tool, publicPatterns) &&
          identity !== undefined &&
          !isTenantScopedTool(identity),
      );

    return isSafePublicCatalog
      ? requestedToolListCacheHint
      : { ...requestedToolListCacheHint, cacheScope: 'private' };
  }

  /** Fail-closed approval check for one gated call. */
  async function gateWithApproval(
    tool: MCPTool,
    args: Record<string, unknown>,
    principal: McpAppPrincipal | null,
  ): Promise<{ block?: { failure: McpToolErrorInfo; auditCode: string } }> {
    const unavailable = {
      block: {
        failure: {
          code: MCP_APPROVAL_UNAVAILABLE_CODE,
          message: 'Approval could not be checked; the call was not run.',
        },
        auditCode: MCP_APPROVAL_UNAVAILABLE_CODE,
      },
    };
    const gate = options.approvals;
    if (
      !gate ||
      typeof principal?.id !== 'string' ||
      !principal.id ||
      typeof principal.tenantId !== 'string' ||
      !principal.tenantId
    ) {
      return unavailable;
    }
    try {
      // `confirm` is the legacy gate's argument; it is never part of the call.
      const { confirm: _confirm, ...callArgs } = args;
      const bindingHash = await mcpApprovalBindingHash({
        tool: tool.name,
        tenantId: principal.tenantId,
        principalId: principal.id,
        args: callArgs,
      });
      const summary = buildMcpApprovalSummary({
        tool: tool.name,
        principalId: principal.id,
        principalKind: principal.kind ?? null,
        args: callArgs,
        redact: options.approvalRedact,
      });
      if (summary === null) {
        return {
          block: {
            failure: {
              code: MCP_APPROVAL_REFUSED_CODE,
              message:
                'Approval refused: arguments_too_large_to_review. Send smaller arguments.',
              details: { reason: 'arguments_too_large_to_review' },
            },
            auditCode: MCP_APPROVAL_REFUSED_CODE,
          },
        };
      }
      const result = await gate.check({
        tool: tool.name,
        tenantId: principal.tenantId,
        principalId: principal.id,
        principalKind: principal.kind ?? null,
        bindingHash,
        requestKey: `mcp:${bindingHash}`,
        summary,
      });
      if (result?.state === 'approved') return {};
      if (result?.state === 'pending') {
        return {
          block: {
            failure: {
              code: MCP_APPROVAL_PENDING_CODE,
              message:
                'Approval is pending: a person must approve this exact call, then call again with the same arguments.',
              ...(result.approvalId
                ? { details: { approvalId: result.approvalId } }
                : {}),
            },
            auditCode: result.created
              ? MCP_APPROVAL_REQUESTED_CODE
              : MCP_APPROVAL_PENDING_CODE,
          },
        };
      }
      if (result?.state === 'refused') {
        const reason = String(result.reason ?? 'refused')
          .replace(/[^a-z0-9_]/gi, '_')
          .slice(0, 64);
        return {
          block: {
            failure: {
              code: MCP_APPROVAL_REFUSED_CODE,
              message:
                reason === 'changes_requested'
                  ? 'Approval refused: a reviewer requested changes. Change the arguments to open a new request.'
                  : `Approval refused: ${reason}.`,
              details: { reason },
            },
            auditCode: MCP_APPROVAL_REFUSED_CODE,
          },
        };
      }
      return unavailable;
    } catch {
      return unavailable;
    }
  }

  async function authorizeCall(input: CallToolInput): Promise<{
    args: Record<string, unknown>;
    principal: McpAppPrincipal | null;
    tool: MCPTool;
    confirmRequired: boolean;
    approvalBlock?: { failure: McpToolErrorInfo; auditCode: string };
    approvalConsumed?: boolean;
  }> {
    const args = input.arguments ?? {};
    const principal = principalForCall(input);
    const tools = await catalogTools();
    const resolved = tools.find(
      (candidate) => candidate.tool.name === input.name,
    );
    if (!resolved) {
      throw new McpAccessError(404, 'Unknown MCP tool.');
    }
    const { tool, identity } = resolved;
    const publicPatterns = principal ? undefined : getPublicPatterns();
    if (!passesBasePolicy(tool, principal, publicPatterns)) {
      throw new McpAccessError(
        401,
        `Authentication is required for MCP tool: ${input.name}`,
      );
    }
    if (!(await passesToolPolicy(tool, principal))) {
      // Answer exactly like an unknown tool so a caller cannot tell a tool it
      // may not use from one that does not exist; only the audit record
      // carries the real reason.
      throw new McpAccessError(
        404,
        'Unknown MCP tool.',
        {},
        MCP_TOOL_ACCESS_DENIED_CODE,
      );
    }
    if (needsConfirm(tool) && options.approvals) {
      // Assertions first: an invalid call must not open or burn an approval.
      runWorkflowAssertions(tool, identity, args, principal);
      const gated = await gateWithApproval(tool, args, principal);
      if (gated.block) {
        return {
          args,
          principal,
          tool,
          confirmRequired: false,
          approvalBlock: gated.block,
        };
      }
      return {
        args,
        principal,
        tool,
        confirmRequired: false,
        approvalConsumed: true,
      };
    }
    // The gate runs before any host assertion or handler can act.
    if (needsConfirm(tool) && args.confirm !== true) {
      return { args, principal, tool, confirmRequired: true };
    }
    runWorkflowAssertions(tool, identity, args, principal);
    return { args, principal, tool, confirmRequired: false };
  }

  function snapshotPrincipal(
    principal: McpAppPrincipal | null,
  ): Readonly<McpAppPrincipal> | null {
    if (!principal) return null;
    const copy: McpAppPrincipal = { ...principal };
    if (principal.roles)
      copy.roles = Object.freeze([...principal.roles]) as string[];
    if (principal.scopes)
      copy.scopes = Object.freeze([...principal.scopes]) as string[];
    if (principal.unmappedToolScopes)
      copy.unmappedToolScopes = Object.freeze([
        ...principal.unmappedToolScopes,
      ]);
    return Object.freeze(copy);
  }

  function identityOf(
    principal: McpAppPrincipal | null,
  ): Readonly<McpPrincipalIdentity> | null {
    const identity = principal?.identity;
    if (
      !identity ||
      typeof identity.issuer !== 'string' ||
      typeof identity.subject !== 'string'
    ) {
      return null;
    }
    return Object.freeze({
      issuer: identity.issuer,
      subject: identity.subject,
      ...(typeof identity.clientId === 'string'
        ? { clientId: identity.clientId }
        : {}),
    });
  }

  /** Report one call. Never throws and never alters the call's result. */
  async function audit(
    input: CallToolInput,
    principal: McpAppPrincipal | null,
    outcome: McpToolCallOutcome,
    error?: McpToolErrorInfo,
  ): Promise<void> {
    if (!options.onToolCall && !options.auditSink) return;
    const reportFailure = (hookError: unknown) => {
      try {
        options.onToolCallHookError?.(hookError);
      } catch {
        // The error reporter is best effort too.
      }
    };
    let event: McpToolCallAuditEvent;
    try {
      const snapshot = snapshotPrincipal(principal);
      const tool = String(input.name).slice(0, 256);
      let tenant: string | null | undefined = snapshot?.tenantId;
      if (options.auditTenantId) {
        try {
          tenant = options.auditTenantId({ principal: snapshot, tool });
        } catch (tenantError) {
          // A throwing resolver must not drop the record: fall back to the
          // principal's own tenant and still audit.
          reportFailure(tenantError);
          tenant = snapshot?.tenantId;
        }
      }
      event = Object.freeze({
        tool,
        principal: snapshot,
        identity: identityOf(principal),
        outcome,
        ...(error ? { error: Object.freeze({ ...error }) } : {}),
        tenantId: typeof tenant === 'string' && tenant ? tenant : null,
        argumentKeys: Object.freeze(mcpArgumentKeyNames(input.arguments)),
        occurredAt: new Date(),
      });
    } catch (buildError) {
      reportFailure(buildError);
      return;
    }
    if (options.onToolCall) {
      try {
        await options.onToolCall(event);
      } catch (hookError) {
        reportFailure(hookError);
      }
    }
    // Anonymous probes of unknown tools are reported to `onToolCall` only:
    // persisting them would let unauthenticated callers flood the store.
    const skipPersist =
      !principal &&
      outcome === 'denied' &&
      error?.code === MCP_TOOL_NOT_FOUND_CODE;
    if (options.auditSink && !skipPersist) {
      try {
        await options.auditSink.record(mcpAuditRecordFromEvent(event));
      } catch (sinkError) {
        reportFailure(sinkError);
      }
    }
  }

  /**
   * The audit-only code for a denial. The MCP wire result is unchanged: the
   * 404/401 denials carry no `data.code`, the hook still gets a stable one.
   */
  function deniedInfo(error: McpAccessError): McpToolErrorInfo {
    const code =
      error.auditCode ??
      error.metadata.code ??
      (error.status === 404
        ? MCP_TOOL_NOT_FOUND_CODE
        : error.status === 401
          ? MCP_AUTHENTICATION_REQUIRED_CODE
          : 'mcp_access_denied');
    return { code, message: error.message };
  }

  /** Authorize, run and audit one call exactly once. */
  async function audited(
    input: CallToolInput,
    run: (authorized: {
      args: Record<string, unknown>;
      principal: McpAppPrincipal | null;
      tool: MCPTool;
    }) => Promise<{ response: MCPResponse; failure?: McpToolErrorInfo }>,
  ): Promise<MCPResponse> {
    const principal = principalForCall(input);
    let authorized: Awaited<ReturnType<typeof authorizeCall>>;
    try {
      authorized = await authorizeCall(input);
    } catch (error) {
      if (error instanceof McpAccessError) {
        await audit(input, principal, 'denied', deniedInfo(error));
      } else {
        await audit(input, principal, 'error', safeMcpToolError(error));
      }
      throw error;
    }
    if (authorized.approvalBlock) {
      const { failure, auditCode } = authorized.approvalBlock;
      await audit(input, principal, 'denied', {
        code: auditCode,
        message: failure.message,
      });
      return {
        isError: true,
        content: [{ type: 'text', text: failure.message }],
        structuredContent: { error: failure },
      } as MCPResponse;
    }
    if (authorized.confirmRequired) {
      const failure = {
        code: MCP_CONFIRM_REQUIRED_CODE,
        message: `Confirmation required: call ${String(input.name).slice(0, 64)} again with confirm: true.`,
      };
      await audit(input, principal, 'denied', failure);
      return {
        isError: true,
        content: [{ type: 'text', text: failure.message }],
        structuredContent: { error: failure },
      } as MCPResponse;
    }
    let result: { response: MCPResponse; failure?: McpToolErrorInfo };
    try {
      // Generated tools never declared `confirm`; the gate consumed it.
      const { tool } = authorized;
      if (
        needsConfirm(tool) &&
        !workflowToolsByName.has(tool.name) &&
        Object.hasOwn(authorized.args, 'confirm')
      ) {
        const { confirm: _confirm, ...rest } = authorized.args;
        authorized = { ...authorized, args: rest };
      }
      result = await run(authorized);
    } catch (error) {
      if (error instanceof McpAccessError) {
        await audit(input, principal, 'denied', deniedInfo(error));
      } else {
        await audit(input, principal, 'error', safeMcpToolError(error));
      }
      throw error;
    }
    if (result.response.isError) {
      const failure = result.failure ?? failureOf(result.response);
      await audit(
        input,
        principal,
        DENIED_FAILURE_CODES.has(failure.code) ? 'denied' : 'error',
        failure,
      );
    } else {
      await audit(
        input,
        principal,
        'ok',
        authorized.approvalConsumed
          ? {
              code: MCP_APPROVAL_CONSUMED_CODE,
              message: 'An approval was consumed by this call.',
            }
          : undefined,
      );
    }
    return result.response;
  }

  /** The safe code/message of an error result a handler or generator built. */
  function failureOf(response: MCPResponse): McpToolErrorInfo {
    const error = (
      response.structuredContent as { error?: unknown } | undefined
    )?.error as { code?: unknown; message?: unknown } | undefined;
    return safeMcpToolError(undefined, () =>
      typeof error?.code === 'string' && typeof error?.message === 'string'
        ? { code: error.code, message: error.message }
        : undefined,
    );
  }

  async function callTool(input: CallToolInput): Promise<MCPResponse> {
    return audited(input, async ({ args, principal }) => {
      const workflowTool = workflowToolsByName.get(input.name);
      if (workflowTool) {
        try {
          return {
            response: await workflowTool.execute({
              arguments: args,
              principal,
            }),
          };
        } catch (error) {
          if (error instanceof McpAccessError) throw error;
          // Handler exceptions may contain credentials or application
          // records: only an authored McpToolError or a mapError result
          // reaches the agent.
          const typed = authoredMcpToolError(error, workflowTool.mapError);
          const message = typed?.message ?? 'Workflow execution failed.';
          return {
            failure: typed ?? safeMcpToolError(error),
            response: {
              isError: true,
              content: [{ type: 'text', text: message }],
              // Unmapped failures keep the original `{ message }` wire shape.
              structuredContent: { error: typed ?? { message } },
            },
          };
        }
      }
      return {
        response: await makeGenerator(principal).handleToolCall({
          method: 'tools/call',
          params: { arguments: args, name: input.name },
        }),
      };
    });
  }

  async function hasTaskSupport(): Promise<boolean> {
    const tools = await catalogTools();
    const generator = makeGenerator();
    for (const { tool } of tools) {
      if (workflowToolsByName.has(tool.name)) continue;
      if (await generator.supportsTaskTool(tool.name)) return true;
    }
    return false;
  }

  async function isTaskTool(name: string): Promise<boolean> {
    if (workflowToolsByName.has(name)) return false;
    const tools = await catalogTools();
    if (!tools.some(({ tool }) => tool.name === name)) return false;
    return makeGenerator().supportsTaskTool(name);
  }

  async function callTask(input: CallToolInput): Promise<MCPResponse> {
    return audited(input, async ({ args, principal }) => {
      if (workflowToolsByName.has(input.name)) {
        throw new McpAccessError(
          400,
          'Workflow MCP tools do not support tasks.',
        );
      }
      const taskStore = await taskStoreFor(principal);
      return {
        response: await makeGenerator(principal, taskStore).createTask({
          method: 'tools/call',
          params: { arguments: args, name: input.name },
        }),
      };
    });
  }

  /**
   * The generated tool that created a task, recovered from its job row
   * (`object_type` + `method`, persisted by core's `createTask`) under the
   * same owner/tenant scope as the task store. Undefined when not found.
   */
  async function taskOrigin(
    taskId: string,
    principal: McpAppPrincipal & { id: string },
  ): Promise<
    { objectType: string; objectId: string; method: string } | undefined
  > {
    const db = options.smrtOptions().db as DatabaseInterface;
    const jobs = await SmrtJobCollection.create({ db });
    const [job] = await jobs.list({
      where: { taskId, taskOwnerId: taskOwnerIdFor(principal) },
      limit: 1,
    });
    if (!job || (job.tenantId ?? null) !== (principal.tenantId ?? null)) {
      return undefined;
    }
    return {
      objectType: job.objectType,
      objectId: job.objectId ?? '',
      method: job.method,
    };
  }

  /**
   * Mirror core's task resolution: class by simple name; core persists its
   * qualified name, while application workflows that create tasks through a
   * task store may persist the simple name.
   */
  function isTaskOrigin(
    identity: MCPToolIdentity,
    origin: { objectType: string; method: string },
  ): boolean {
    if (identity.action.toLowerCase() !== origin.method.toLowerCase()) {
      return false;
    }
    if (identity.qualifiedName) {
      if (origin.objectType === identity.qualifiedName) return true;
      // A persisted simple name identifies the class only while no other
      // registered class shares it (#3490).
      const info = ObjectRegistry.getAllClasses().get(identity.qualifiedName);
      return (
        !!info?.name &&
        origin.objectType === info.name &&
        sameNamedClasses(info.name).length === 1
      );
    }
    // An identity without its registration resolves only an unambiguous name.
    const matches = sameNamedClasses(identity.objectName);
    if (matches.length !== 1) return false;
    const [[key, info]] = matches;
    const name = info.name || key;
    return (
      origin.objectType === name || origin.objectType === info.qualifiedName
    );
  }

  /**
   * Re-apply the current catalog to a task's originating action: the
   * allow-list and `effects` filter, judged on the generated tool for the
   * class and method its job persists. A task whose action is excluded (or
   * maps to no allow-listed generated tool) is indistinguishable from an
   * unknown task. So is one the principal could not start now: the action's
   * model permission is decided again, for a workflow's task too.
   *
   * The per-tool `toolPolicy` is not re-applied here: a task created by an
   * application workflow records only the class and method, not the
   * workflow tool that created it, and such workflows routinely front a
   * generated task tool that policy hides. Owner and tenant scoping still
   * apply to every lifecycle call.
   */
  async function assertTaskToolVisible(
    taskId: string,
    principal: McpAppPrincipal & { id: string },
  ): Promise<void> {
    const origin = await taskOrigin(taskId, principal);
    if (origin) {
      for (const { tool, identity } of await catalogTools(false)) {
        if (!identity || workflowToolsByName.has(tool.name)) continue;
        if (!isTaskOrigin(identity, origin)) continue;
        if (allowedEffects && !allowedEffects.has(mcpToolEffect(tool)))
          continue;
        // Scopes are re-checked against the originating tool so a revoked or
        // narrowed credential cannot keep driving a task it can no longer start.
        const scopes = requiredScopesFor(tool, principal);
        const held = principal.scopes;
        if (
          scopes.length > 0 &&
          (!Array.isArray(held) || !scopes.every((s) => held.includes(s)))
        ) {
          continue;
        }
        // So is the model's own permission, which starting the task needs.
        if (
          !(await makeGenerator(principal).mayAccessTask(
            tool.name,
            origin.objectId,
          ))
        ) {
          continue;
        }
        return;
      }
    }
    throw new McpAccessError(404, 'Unknown MCP task.');
  }

  async function passesTaskPrincipalPolicy(
    principal: McpAppPrincipal,
  ): Promise<boolean> {
    if (!options.taskPrincipalPolicy) return true;
    try {
      return Boolean(await options.taskPrincipalPolicy({ principal }));
    } catch {
      return false;
    }
  }

  async function withTaskStore<T>(
    taskId: string,
    principal: McpAppPrincipal | null | undefined,
    operation: (store: McpTaskStore) => Promise<T>,
  ): Promise<T> {
    // Principal-level authority (for example live-revoked scopes) is checked
    // before the task store is touched, independent of the originating tool.
    if (principal?.id && !(await passesTaskPrincipalPolicy(principal))) {
      throw new McpAccessError(404, 'Unknown MCP task.');
    }
    try {
      // taskStoreFor rejects a principal without a stable id first.
      const store = await taskStoreFor(principal);
      await assertTaskToolVisible(
        taskId,
        principal as McpAppPrincipal & { id: string },
      );
      return await operation(store);
    } catch (error) {
      if (error instanceof McpTaskNotFoundError) {
        throw new McpAccessError(404, 'Unknown MCP task.');
      }
      throw error;
    }
  }

  async function getTask(input: {
    taskId: string;
    principal?: McpAppPrincipal | null;
  }): Promise<McpTask> {
    return withTaskStore(input.taskId, input.principal, (store) =>
      store.getTask(input.taskId),
    );
  }

  async function updateTask(input: {
    taskId: string;
    inputResponses: Record<string, unknown>;
    principal?: McpAppPrincipal | null;
  }): Promise<void> {
    await withTaskStore(input.taskId, input.principal, (store) =>
      store.updateTask(input.taskId, input.inputResponses),
    );
  }

  async function cancelTask(input: {
    taskId: string;
    principal?: McpAppPrincipal | null;
  }): Promise<void> {
    await withTaskStore(input.taskId, input.principal, (store) =>
      store.cancelTask(input.taskId),
    );
  }

  return {
    listTools,
    listResources,
    readResource,
    callTool,
    hasTaskSupport,
    isTaskTool,
    callTask,
    getTask,
    updateTask,
    cancelTask,
    tasksEnabled,
    getToolsListCacheHint,
    serverInfo: options.serverInfo,
  };
}
