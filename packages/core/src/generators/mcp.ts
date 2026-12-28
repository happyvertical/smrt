/**
 * MCP (Model Context Protocol) server generator for smrt objects
 *
 * Synchronous types, annotations, and the `MCPGenerator` shell load
 * immediately; tool schema synthesis, invocation, and server code generation
 * load on demand (#5216).
 */

import type { SmrtCollection } from '../collection';
import {
  type McpGetSerializer,
  type McpGetSerializerReference,
  resolveMcpGetSerializer,
} from '../mcp-serializer.js';
import type { SmrtObject } from '../object';
import { ObjectRegistry } from '../registry';
import type { RegisteredClass } from '../registry/types.js';
import {
  type RuntimeExposureContext,
  subscribeRuntimeExposure,
} from '../runtime-exposure.js';
import type { CustomActionMetadata, ToolEffect } from './custom-action.js';
import type { MCPGeneratorHost, MCPGeneratorImpl } from './mcp-impl.js';
import type { McpToolTarget } from './mcp-tool-name.js';
import { operationPermissionOf } from './request-principal.js';
import {
  assertMcpJsonSchemaSafety,
  resolveToolSemantics,
  type ToolJsonSchema,
} from './tool-schema.js';

export type { ToolEffect };
export {
  assertMcpJsonSchemaSafety,
  type McpGetSerializer,
  type McpGetSerializerReference,
  operationPermissionOf,
  resolveMcpGetSerializer,
  type ToolJsonSchema,
};

type ToolArgs = Record<string, unknown>;

export interface MCPConfig {
  name?: string;
  version?: string;
  description?: string;
  /**
   * Cache policy for generated MCP protocol results.
   *
   * Generated catalog results are private by default. A public tool catalog
   * needs both an explicit public scope and an explicit assertion that the
   * entire catalog is global and unauthenticated; tenant-scoped catalogs are
   * always forced back to private.
   */
  cache?: {
    toolsList?: MCPToolListCacheOptions;
  };
  server?: {
    name: string;
    version: string;
  };
  /**
   * Generate tools only for these registered classes: simple names
   * (case-insensitive) or qualified `@scope/pkg:Class` names. Omitted, every
   * registered class is a candidate. A host that publishes an allow-list
   * (`@happyvertical/smrt-app-mcp`) passes it here so that classes it never
   * lists — and any name collision among them — cannot affect its catalog
   * or calls (#3490). Duplicate tool names within the scope still fail.
   */
  classNames?: readonly string[];
  /**
   * Qualify all tools of models whose aliases collide inside classNames.
   * Names are chosen before live exposure filtering, so recipe changes cannot
   * retarget an alias. Omitted, duplicate aliases still fail closed.
   */
  qualifyCollidingNames?: boolean;
  /** Use lowercase snake_case aliases for consumers with a stricter tool grammar. */
  snakeCaseNames?: boolean;
}

export const MCP_STABLE_CATALOG_TTL_MS = 86_400_000;

export interface MCPToolListCacheOptions {
  /** Cache lifetime in milliseconds. Defaults to one day for a deploy-static catalog. */
  ttlMs?: number;
  /** Requested cache visibility. Defaults to private. */
  cacheScope?: 'private' | 'public';
  /**
   * Explicitly attest that every listed tool is global and unauthenticated.
   * This must accompany `cacheScope: 'public'`; tenant-scoped tool sets cannot
   * opt in regardless of this assertion.
   */
  publicCatalog?: true;
}

export interface MCPToolListCacheHint {
  ttlMs: number;
  cacheScope: 'private' | 'public';
}

/**
 * Resolve the generated tools/list cache policy at generation time.
 *
 * A shared cache may otherwise serve one tenant's tool catalog to another, so
 * public caching is deliberately double opt-in and unavailable when a
 * generated server exposes any tenant-scoped object.
 */
export function resolveMCPToolListCacheHint(
  options: MCPToolListCacheOptions | undefined,
  hasTenantScopedTools: boolean,
): MCPToolListCacheHint {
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

  const cacheScope =
    !hasTenantScopedTools &&
    options?.cacheScope === 'public' &&
    options.publicCatalog === true
      ? 'public'
      : 'private';

  return { ttlMs, cacheScope };
}

export interface MCPContext {
  db?: unknown;
  ai?: unknown;
  user?: {
    id: string;
    roles?: string[];
  };
  /**
   * Resolved permission slugs held by the caller. A tool needs what the
   * model's generated route needs: `<collection>.read` to read, or
   * `<collection>.<action>` to write; absent, the caller holds none.
   */
  permissions?: Iterable<string>;
  /**
   * The caller is the operator of this process (a local stdio server), whose
   * access to the database the process already has, so tools need no
   * permission. Set it only from the host's own configuration, never from a
   * request. `permissions` still decide which protected fields are returned.
   */
  trustedOperator?: boolean;
  /**
   * Tenant the calling principal is scoped to (#1554). When set, tenant-scoped
   * tools run inside this tenant's context. Hosts that authenticate a principal
   * (e.g. `@happyvertical/smrt-app-mcp`) should derive it from the principal —
   * the MCP analogue of the SvelteKit auth hook setting `locals.tenantId`.
   */
  tenantId?: string;
  /**
   * Explicit operator opt-in to cross-tenant access for tenant-scoped tools
   * (#1554). Only set for trusted operator/admin callers. Without a `tenantId`
   * or this flag, tenant-scoped tool calls fail closed when tenancy is enabled.
   */
  allowCrossTenant?: boolean;
  /**
   * Optional durable backing store for the MCP Tasks extension. Core owns
   * task eligibility and action argument projection; jobs-backed runtimes own
   * persistence so `@happyvertical/smrt-core` stays independent of jobs.
   */
  taskStore?: MCPTaskStore;
}

/** Minimal durable task-store contract implemented by `@smrt-jobs`. */
export interface MCPTaskStore {
  createTask(input: {
    objectType: string;
    objectId: string;
    method: string;
    invocationArgs: unknown[];
    tenantId?: string | null;
  }): Promise<MCPTask>;
}

/** Flat MCP Tasks extension projection shared by generated and app transports. */
export interface MCPTask {
  taskId: string;
  status: 'working' | 'input_required' | 'completed' | 'cancelled' | 'failed';
  createdAt: string;
  lastUpdatedAt: string;
  ttlMs: number;
  pollIntervalMs?: number;
  statusMessage?: string;
}

export interface MCPTool {
  name: string;
  description: string;
  inputSchema: ToolJsonSchema;
  /** Public result schema for tools/call structuredContent. */
  outputSchema: ToolJsonSchema;
  /** Advisory capability hints derived from the canonical effect classifier. */
  annotations?: MCPToolAnnotations;
  /** Optional host-facing display title. It never grants authority. */
  title?: string;
  /** Optional host-facing icon descriptors. They never grant authority. */
  icons?: MCPToolIcon[];
  /** Portable extension metadata. Unknown keys are preserved but inert. */
  _meta?: Record<string, unknown>;
}

/** MCP-compatible advisory capability hints. Authorization never reads them. */
export interface MCPToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** A host-facing icon descriptor accepted by the SDK v2 tool shape. */
export interface MCPToolIcon {
  src: string;
  mimeType?: string;
  sizes?: string[];
  theme?: 'light' | 'dark';
}

/** Map a canonical effect classification into inert MCP capability hints. */
export function mcpToolAnnotations(
  action: string,
  customAction?: CustomActionMetadata,
): MCPToolAnnotations {
  const semantics = resolveToolSemantics(action, customAction);
  return mcpToolAnnotationsFor(
    semantics.effect,
    semantics.idempotent,
    semantics.openWorld,
  );
}

/** Map an explicitly declared canonical classification into inert MCP hints. */
export function mcpToolAnnotationsFor(
  effect: ToolEffect,
  idempotent: boolean,
  openWorld: boolean,
): MCPToolAnnotations {
  return {
    readOnlyHint: effect === 'read',
    destructiveHint: effect === 'destructive',
    idempotentHint: idempotent,
    openWorldHint: openWorld,
  };
}

/**
 * Generator-validated source identity for an advertised MCP alias.
 *
 * `name` remains the sole protocol identifier. Consumers that compose the
 * generated catalog with application policy use this identity rather than
 * attempting to reverse a canonical alias.
 */
export interface MCPToolIdentity {
  objectName: string;
  action: string;
  originalName: string;
  /**
   * Registry identity of the generating class (its qualified name, or its
   * registry key when it has no package), so a composer can tell same-named
   * classes of different packages apart (#3490).
   */
  qualifiedName?: string;
}

/** Return a copied, canonical tool sequence for byte-stable tools/list output. */
export function sortMCPTools<T extends Pick<MCPTool, 'name'>>(tools: T[]): T[] {
  return [...tools].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
}

export interface MCPRequest {
  method: string;
  params: {
    name: string;
    arguments: ToolArgs;
  };
}

export interface MCPResponse {
  content: Array<{
    type: 'text';
    text: string;
  }>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
  /** Machine-readable projection matching the tool's declared outputSchema. */
  structuredContent?: unknown;
  /** Set only for a Tasks extension CreateTaskResult. */
  resultType?: 'task' | 'complete';
  taskId?: string;
  status?: MCPTask['status'];
  createdAt?: string;
  lastUpdatedAt?: string;
  ttlMs?: number;
  pollIntervalMs?: number;
  statusMessage?: string;
}

/**
 * Generate MCP server from smrt objects
 */
export class MCPGenerator {
  private readonly toolTargets = new WeakMap<MCPTool, McpToolTarget>();
  private config: MCPConfig;
  private context: MCPContext;
  private collections = new Map<string, SmrtCollection<SmrtObject>>();
  private getSerializers = new Map<string, Promise<McpGetSerializer>>();
  private delegate?: MCPGeneratorImpl;
  private delegatePromise?: Promise<MCPGeneratorImpl>;

  constructor(config: MCPConfig = {}, context: MCPContext = {}) {
    this.config = {
      name: 'smrt-mcp-server',
      version: '1.0.0',
      description: 'Auto-generated MCP server from smrt objects',
      server: {
        name: 'smrt-mcp',
        version: '1.0.0',
      },
      ...config,
    };
    this.context = context;
  }

  private async ensureDelegate(): Promise<MCPGeneratorImpl> {
    if (this.delegate) return this.delegate;
    if (!this.delegatePromise) {
      this.delegatePromise = import('./mcp-impl.js').then(
        ({ MCPGeneratorImpl: Impl }) => {
          this.delegate = new Impl(this as unknown as MCPGeneratorHost);
          return this.delegate;
        },
      );
    }
    return this.delegatePromise;
  }

  private toolTarget(tool: MCPTool): McpToolTarget {
    const target = this.toolTargets.get(tool);
    if (!target) throw new Error(`Missing MCP tool target: ${tool.name}`);
    return target;
  }

  private toolClass(
    tool: MCPTool,
  ): { key: string; classInfo: RegisteredClass } | undefined {
    const key = this.toolTargets.get(tool)?.registryKey;
    const classInfo = key ? ObjectRegistry.getAllClasses().get(key) : undefined;
    return key && classInfo ? { key, classInfo } : undefined;
  }

  /** Return the validated source identity for a tool returned by this generator. */
  getToolIdentity(tool: MCPTool): MCPToolIdentity {
    const target = this.toolTarget(tool);
    const owner = this.toolClass(tool);
    return {
      objectName: target.objectName,
      action: target.action,
      originalName: target.originalName ?? tool.name,
      ...(owner
        ? { qualifiedName: owner.classInfo.qualifiedName ?? owner.key }
        : {}),
    };
  }

  /** Subscribe a protocol host to live catalog invalidations; unsubscribe on close. */
  onToolsListChanged(listener: () => void): () => void {
    return subscribeRuntimeExposure(listener);
  }

  /** Get server name. */
  get name(): string | undefined {
    return this.config.name;
  }

  /** Get server version. */
  get version(): string | undefined {
    return this.config.version;
  }

  private async getCollection(
    objectName: string,
    classInfo: RegisteredClass,
  ): Promise<SmrtCollection<SmrtObject>> {
    const delegate = await this.ensureDelegate();
    return delegate.defaultGetCollection(objectName, classInfo);
  }

  private async generateObjectTools(
    displayName: string,
    shouldInclude: (endpoint: string) => boolean,
    registryKey: string = displayName,
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]> {
    const delegate = await this.ensureDelegate();
    return delegate.generateObjectTools(
      displayName,
      shouldInclude,
      registryKey,
      exposureContext,
    );
  }

  private async hasTenantScopedTools(tools: MCPTool[]): Promise<boolean> {
    const delegate = await this.ensureDelegate();
    return delegate.hasTenantScopedTools(tools);
  }

  async generateTools(): Promise<MCPTool[]> {
    const delegate = await this.ensureDelegate();
    return delegate.defaultGenerateTools();
  }

  async generateToolDefinitions(
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]> {
    const delegate = await this.ensureDelegate();
    return delegate.defaultGenerateToolDefinitions(exposureContext);
  }

  async handleToolCall(request: MCPRequest): Promise<MCPResponse> {
    const delegate = await this.ensureDelegate();
    return delegate.handleToolCall(request);
  }

  async supportsTaskTool(name: string): Promise<boolean> {
    const delegate = await this.ensureDelegate();
    return delegate.supportsTaskTool(name);
  }

  async createTask(request: MCPRequest): Promise<MCPResponse> {
    const delegate = await this.ensureDelegate();
    return delegate.createTask(request);
  }

  /**
   * Whether the caller holds, now, what starting a stored task needs. A task
   * server asks before it answers for, resumes or cancels the task.
   *
   * @param toolName - The generated tool for the class and method the task runs
   * @param objectId - The id of the row it runs on
   */
  async mayAccessTask(toolName: string, objectId: string): Promise<boolean> {
    const delegate = await this.ensureDelegate();
    return delegate.mayAccessTask(toolName, objectId);
  }

  getServerInfo() {
    return {
      name: this.config.server?.name,
      version: this.config.server?.version,
      description: this.config.description,
    };
  }

  async generateServer(
    options: {
      outputPath?: string;
      serverName?: string;
      serverVersion?: string;
      debug?: boolean;
      generateClaudeConfigFile?: boolean;
      generateReadme?: boolean;
      modular?: boolean;
    } = {},
  ): Promise<void> {
    const delegate = await this.ensureDelegate();
    return delegate.generateServer(options);
  }
}
