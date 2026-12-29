/**
 * Runtime bootstrap template for generated MCP servers
 *
 * This template provides stdio transport integration for SMRT-generated MCP servers.
 * It handles:
 * - Server initialization with @modelcontextprotocol/server v2
 * - Tool registration from MCPGenerator
 * - Stdio transport connection
 * - Error handling and logging
 * - Graceful shutdown
 */

import {
  DEFAULT_LIST_LIMIT,
  DEFAULT_LIST_ORDER_BY,
  MAX_LIST_LIMIT,
} from '../query-bounds.js';
import type { ApiSerializerReference } from '../registry/types.js';
import type { CustomActionScope } from './custom-action.js';
import type { MCPConfig, MCPContext } from './mcp.js';
import {
  customToolMethods,
  type McpToolTarget,
  readOnlyToolNames,
} from './mcp-tool-name.js';

/**
 * Helper function to capitalize first letter
 */
function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export interface RuntimeOptions {
  /** Server name (defaults to package name) */
  name?: string;

  /** Server version (defaults to package version) */
  version?: string;

  /** Server description */
  description?: string;

  /** MCP generator configuration */
  config?: MCPConfig;

  /** MCP context (database, AI client, etc.) */
  context?: MCPContext;

  /** Enable debug logging */
  debug?: boolean;

  /** Static tool definitions (generated at build time) */
  tools?: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    annotations?: {
      readOnlyHint: boolean;
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint: boolean;
    };
    title?: string;
    icons?: Array<{
      src: string;
      mimeType?: string;
      sizes?: string[];
      theme?: 'light' | 'dark';
    }>;
    _meta?: Record<string, unknown>;
  }>;
  /** Explicit original execution targets for generated protocol aliases. */
  toolTargets?: Record<string, McpToolTarget>;
  /** Async serializers for standard get tools, keyed by emitted tool name. */
  getSerializers?: Record<string, ApiSerializerReference>;
  /** Cache hint emitted for deploy-static tools/list results. */
  toolListCacheHint?: {
    ttlMs: number;
    cacheScope: 'private' | 'public';
  };
  /** Internal invocation metadata; never exposed by the MCP tools/list result. */
  customActions?: Record<
    string,
    {
      scope: CustomActionScope;
      isStatic: boolean;
      /** Declared method name; tool IDs are lowercased protocol aliases. */
      methodName?: string;
      parameterNames?: string[];
      optionsParameter?: boolean;
      legacyOptions: boolean;
    }
  >;
  /** Task-enabled item custom actions. Never emitted in tools/list. */
  taskActions?: Record<
    string,
    {
      objectName: string;
      objectType: string;
      /** Registry identity of the task's class (#3490). */
      registryKey?: string;
    }
  >;

  /**
   * Lowercased simple names of objects that are `@TenantScoped` (#1554). When
   * non-empty, the generated server imports the tenancy fail-closed gate and
   * wraps tenant-scoped tool calls so a stdio invocation cannot read across all
   * tenants. The tenant is sourced from `SMRT_MCP_TENANT_ID` /
   * `SMRT_MCP_ALLOW_CROSS_TENANT` env vars (this server has no auth principal).
   */
  tenantScopedObjects?: string[];

  /**
   * Build-time approved STI discriminators, keyed by the lowercased MCP object
   * prefix. The generated runtime uses this instead of searching an initially
   * empty registry, then loads the approved qualified type through the public
   * collection API.
   */

  /**
   * Default list ordering per lowercased MCP object prefix (#2367).
   *
   * Baked in at generation time because the tiebreak follows the model's
   * declared primary key, which the emitted server cannot resolve on its own.
   * Prefixes absent from this map fall back to {@link DEFAULT_LIST_ORDER_BY}.
   */
  listOrderBy?: Record<string, readonly string[]>;
}

/**
 * Generate runtime bootstrap code for MCP server
 *
 * @param options - Runtime configuration options
 * @returns TypeScript code for server entry point
 */
export function generateRuntimeBootstrap(options: RuntimeOptions = {}): string {
  const {
    name = 'smrt-mcp-server',
    version = '1.0.0',
    description = 'Auto-generated MCP server from SMRT objects',
    debug = false,
    tools = [],
    toolTargets: explicitToolTargets,
    getSerializers = {},
    customActions = {},
    taskActions = {},
    tenantScopedObjects = [],
    listOrderBy = {},
    toolListCacheHint = { ttlMs: 86_400_000, cacheScope: 'private' },
  } = options;

  // Direct template callers retain their legacy object_action inputs. The
  // owning generator always supplies explicit targets, including valid aliases.
  const toolTargets: Record<string, McpToolTarget> =
    explicitToolTargets ??
    Object.fromEntries(
      tools.map((tool) => {
        const separator = tool.name.indexOf('_');
        return [
          tool.name,
          {
            objectName: capitalize(tool.name.slice(0, separator)),
            action: tool.name.slice(separator + 1),
          },
        ];
      }),
    );
  for (const tool of tools) {
    if (!Object.hasOwn(toolTargets, tool.name)) {
      throw new Error(`Missing MCP tool target: ${tool.name}`);
    }
  }

  // Generate static tool array as TypeScript code
  const toolsCode = tools.length > 0 ? JSON.stringify(tools, null, 2) : '[]';
  const hasTaskActions = Object.keys(taskActions).length > 0;
  const toolMethods = customToolMethods(customActions);

  // Fail-closed tenant context (#1554): only wire the tenancy gate when at
  // least one exposed object is tenant-scoped, so apps without tenancy never
  // get a dangling import.
  const tenantScopedSet = Array.from(
    new Set(tenantScopedObjects.map((n) => n.toLowerCase())),
  );
  const hasTenantScoped = tenantScopedSet.length > 0;

  // Generate static switch cases using shared helper
  const generateSwitchCases = (indent: string) => {
    return tools
      .map((tool) => {
        const objectName = toolTargets[tool.name].objectName.toLowerCase();
        const action = toolTargets[tool.name].action;
        // Registry identity for every emitted lookup (#3490).
        const lookup =
          toolTargets[tool.name].registryKey ??
          toolTargets[tool.name].objectName;

        switch (action) {
          case 'list':
            return `${indent}case '${tool.name}': {
${indent}  const limit = resolveListBound(args.limit, 'limit', ${DEFAULT_LIST_LIMIT}, ${MAX_LIST_LIMIT});
${indent}  const offset = resolveListBound(args.offset, 'offset', 0);
${indent}  // #2367: the tool schema advertises \`orderBy\`, so honour it; and page
${indent}  // deterministically when it is omitted — LIMIT/OFFSET with no ORDER BY
${indent}  // lets successive pages repeat and skip rows on PostgreSQL.
${indent}  const orderBy = args.orderBy ?? ${JSON.stringify(
              listOrderBy[objectName] ?? DEFAULT_LIST_ORDER_BY,
            )};
${indent}  const where = args.where ?? {};
${indent}  // A filter or ordering may name only fields the configured permissions
${indent}  // may read.
${indent}  assertQueryAccess(${JSON.stringify(lookup)}, { where: args.where, orderBy: args.orderBy }, PUBLIC_JSON_OPTIONS);
${indent}  // Nor a linked record's field without that model's read permission.
${indent}  await toolMayReadLinkedLabel({ model: ${JSON.stringify(lookup)}, permissions: MCP_PERMISSIONS, where: args.where, orderBy: args.orderBy });

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const items = await collection.list({ where, limit, offset, orderBy });
${indent}  const itemsPublic = items.map((item) => toPublicJSONValue(item, PUBLIC_JSON_OPTIONS));
${indent}  const structuredContent = {
${indent}    data: itemsPublic,
${indent}    meta: { total: await collection.count({ where }), limit, offset, count: items.length },
${indent}  };
${indent}  return successResult(structuredContent, JSON.stringify(itemsPublic));
${indent}}`;

          case 'get':
            return `${indent}case '${tool.name}': {
${indent}  // An identifier is a non-empty string; any other value is refused.
${indent}  const filter = requireIdentifierArgument(args, ['id', 'slug'], 'Either id or slug is required');

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const item = await collection.get(filter);

${indent}  if (!item) {
${indent}    throw new Error('Object not found');
${indent}  }

${indent}  return successResult(await serializeGetResult(${JSON.stringify(tool.name)}, item));
${indent}}`;

          case 'create':
            return `${indent}case '${tool.name}': {
${indent}  const { collection, objectName: targetObjectName, data } = await resolveCreateTarget(${JSON.stringify(lookup)}, args, aiConfig);

${indent}  const createData = prepareWriteInput(targetObjectName, data);
${indent}  // Create input names declared fields and settable accessors only.
${indent}  assertCreateInput(targetObjectName, createData, collection);
${indent}  const sent = structuredClone(createData);
${indent}  const newItem = await createForRequest(collection, createData, replaceDecisionOf(${JSON.stringify(lookup)}));

${indent}  return successResult(writeResult(${JSON.stringify(lookup)}, newItem, sent));
${indent}}`;

          case 'update':
            return `${indent}case '${tool.name}': {
${indent}  const { id: _id, ...updateData } = args;
${indent}  const id = requireIdentifierArgument(args, ['id'], 'ID is required for update');

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const existing = await collection.get(id);
${indent}  if (!existing) {
${indent}    throw new Error('Object not found');
${indent}  }
${indent}  requirePermission(${JSON.stringify(lookup)}, 'update', false, existing);

${indent}  // A field the caller may not write is compared with the loaded row: an
${indent}  // unchanged value is accepted, a changed one refused.
${indent}  const writable = prepareWriteInput(${JSON.stringify(lookup)}, updateData, existing, mayReadWritten(${JSON.stringify(lookup)}, existing) && PUBLIC_JSON_OPTIONS);
${indent}  const sent = structuredClone(writable);
${indent}  await writeForRequest(existing, replaceDecisionOf(${JSON.stringify(lookup)}), () => collection.withAuditMutation(existing, 'updated', async (bound) => {
${indent}    // Arguments set declared fields and settable accessors only.
${indent}    applyUpdateInput(bound, writable, ${JSON.stringify(lookup)});
${indent}    await bound.save();
${indent}  }));

${indent}  return successResult(writeResult(${JSON.stringify(lookup)}, existing, sent));
${indent}}`;

          case 'delete':
            return `${indent}case '${tool.name}': {
${indent}  const id = requireIdentifierArgument(args, ['id'], 'ID is required for delete');

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const toDelete = await collection.get(id);
${indent}  if (!toDelete) {
${indent}    throw new Error('Object not found');
${indent}  }
${indent}  requirePermission(${JSON.stringify(lookup)}, 'delete', false, toDelete);

${indent}  await collection.delete(id);

${indent}  return successResult({ success: true, message: 'Object deleted successfully' });
${indent}}`;

          default:
            // Custom action. Its descriptor is deliberately kept separate
            // from TOOLS so MCP clients receive only protocol-defined fields.
            return `${indent}case '${tool.name}': {
${indent}  const actionMeta = CUSTOM_ACTIONS['${tool.name}'] || { scope: 'item', isStatic: false, legacyOptions: true };
${indent}  const { id: _id, options, ...directArgs } = args;
${indent}  const id = identifierArgument(args, 'id');

${indent}  if (actionMeta.scope === 'item' && !id) {
${indent}    throw new Error(${JSON.stringify(`ID is required for custom action ${action}`)});
${indent}  }
${indent}  if (actionMeta.scope === 'collection' && id) {
${indent}    throw new Error(${JSON.stringify(`Custom action ${action} is collection-scoped and does not accept an ID`)});
${indent}  }

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const classInfo = actionMeta.isStatic ? ObjectRegistry.getClass(${JSON.stringify(lookup)}) : undefined;
${indent}  const staticTarget = [classInfo?.constructor, classInfo?.collectionConstructor]
${indent}    .find((receiver) => typeof receiver?.[actionMeta.methodName || ${JSON.stringify(action)}] === 'function');
${indent}  const target = actionMeta.scope === 'item'
${indent}    ? await collection.get(id)
${indent}    : actionMeta.isStatic
${indent}      ? staticTarget
${indent}      : collection;
${indent}  if (!target) {
${indent}    throw new Error(actionMeta.scope === 'item' ? 'Object not found' : 'Custom action target not found');
${indent}  }
${indent}  if (actionMeta.scope === 'item') {
${indent}    requireToolPermission('${tool.name}', ${JSON.stringify(lookup)}, ${JSON.stringify(action)}, target);
${indent}  }
${indent}  const actionMethod = target[actionMeta.methodName || ${JSON.stringify(action)}];
${indent}  if (typeof actionMethod !== 'function') {
${indent}    throw new Error(${JSON.stringify(`Method ${action} not found on custom action target`)});
${indent}  }

${indent}  const methodArgs = actionMeta.legacyOptions
${indent}    ? [Object.keys(options ?? {}).length > 0 ? options : directArgs]
${indent}    : actionMeta.optionsParameter
${indent}      ? [options]
${indent}      : (actionMeta.parameterNames || []).map((parameterName) => args[
${indent}          parameterName === 'id'
${indent}            ? 'actionId'
${indent}            : parameterName
${indent}        ]);
${indent}  const result = await actionMethod.call(target, ...methodArgs);
${indent}  const failure = normalizeCustomActionFailure(result);
${indent}  if (failure) {
${indent}    return errorResult(
${indent}      { error: failure },
${indent}      JSON.stringify({ error: failure }),
${indent}      { [SMRT_CUSTOM_ACTION_ERROR_METADATA_KEY]: failure },
${indent}    );
${indent}  }

${indent}  const publicResult = toPublicResult(result);
${indent}  return successResult({ data: publicResult }, JSON.stringify(publicResult));
${indent}}`;
        }
      })
      .join('\n\n');
  };

  const switchCases = generateSwitchCases('          ');

  return `#!/usr/bin/env node
/**
 * Auto-generated MCP Server
 * Generated by @smrt/core MCPGenerator
 *
 * This server exposes SMRT objects as MCP tools for AI integration.
 *
 * SECURITY (#1540): tool responses exclude @field({ sensitive }) fields and
 * create/update bodies are mass-assignment guarded. This stdio server has NO
 * per-call authentication principal — its trust boundary is the host process /
 * MCP client that launches it. Run it only in a trusted context, or front it
 * with an authenticated gateway. Do not expose it directly to untrusted callers.
 */

import {
  type CallToolRequest,
  type ListToolsRequest,
  Server,
  ${hasTaskActions ? 'specTypeSchemas,' : ''}
} from '@modelcontextprotocol/server';
import { ${hasTaskActions ? 'StdioServerTransport, ' : ''}serveStdio } from '@modelcontextprotocol/server/stdio';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import { hasRuntimeExposureGate, isRuntimeModelEnabled, subscribeRuntimeExposure } from '@happyvertical/smrt-core';
import { normalizeCustomActionFailure, SMRT_CUSTOM_ACTION_ERROR_METADATA_KEY } from '@happyvertical/smrt-core';
import { applyUpdateInput, assertCreateInput, assertCreateTargetSurface, assertQueryAccess, identifierArgument, prepareWriteInput, publicSerializerOf, requireIdentifierArgument, toPublicJSONValue, writeReceipt } from '@happyvertical/smrt-core';
import { COOKBOOK_TOOL_NAMES, getCookbookToolService } from '@happyvertical/smrt-core/cookbook/tools';
import { loadConfig } from '@happyvertical/smrt-config';
${hasTaskActions ? "import { McpTaskStore, TaskRunner } from '@happyvertical/smrt-jobs';\n" : ''}
import { assertToolPermission, createForRequest, ${hasTaskActions ? 'isBackgroundEligibleMethod, RequestPrincipalRefusal, ' : ''}type MatchedRow, runToolInRequestTenancy, toolMayReadLinkedLabel, toolMayReadRow, toolMayReplaceRow, writeForRequest } from '@happyvertical/smrt-core';
${hasTenantScoped ? "import { enableTenancy } from '@happyvertical/smrt-tenancy';\n" : ''}
// Server configuration
const SERVER_NAME = ${JSON.stringify(name)};
const SERVER_VERSION = ${JSON.stringify(version)};
const SERVER_DESCRIPTION = ${JSON.stringify(description)};
const DEBUG = ${debug};

// Static tool definitions (generated at build time)
const TOOLS = ${toolsCode};
const TOOL_LIST_CACHE_HINT = ${JSON.stringify(toolListCacheHint)};
const TOOL_TARGETS: Record<string, { objectName: string; action: string; registryKey?: string }> = ${JSON.stringify(toolTargets)};
// The models this server serves: a family member outside them is not served
// through its base's tools.
const SERVED_MODELS: ReadonlySet<string> = new Set(Object.values(TOOL_TARGETS).map((target) => target.registryKey || target.objectName));

// Tenancy is decided when a tool is called, not when this server was
// generated (#5375): when the application installed smrt-tenancy and the
// tool's model (or a member of its STI family) is tenant-scoped now, a
// registration made after generation included, the tenancy layer is turned
// on before the tool runs.
type ToolTenancyLayer = {
  enableTenancy(): void;
  isTenancyEnabled(): boolean;
  isTenantScopedClass(name: string): boolean;
};
let toolTenancyLayer: ToolTenancyLayer | null | undefined;
async function ensureToolTenancy(model: string): Promise<void> {
  if (toolTenancyLayer === undefined) {
    try {
      const specifier = '@happyvertical/smrt-tenancy';
      toolTenancyLayer = (await import(/* @vite-ignore */ specifier)) as ToolTenancyLayer;
    } catch {
      toolTenancyLayer = null;
    }
  }
  const layer = toolTenancyLayer;
  if (!layer || layer.isTenancyEnabled()) return;
  if ([model, ...ObjectRegistry.getDescendants(model)].some((name) => layer.isTenantScopedClass(name))) {
    layer.enableTenancy();
  }
}
function runtimeToolEnabled(name: string): boolean {
  if (!hasRuntimeExposureGate()) return true;
  const target = TOOL_TARGETS[name];
  return !!target && isRuntimeModelEnabled(
    ObjectRegistry.getExposureModel(target.registryKey || target.objectName),
    { surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID },
  );
}

const CUSTOM_ACTIONS = ${JSON.stringify(customActions)};
const TASK_ACTIONS = ${JSON.stringify(taskActions)};

// Fail-closed tenant context (#1554, #5375): every tool runs inside the
// request tenancy its model has when it is called, decided per call, so a
// model whose tenancy is registered after this server was generated is gated
// too. This stdio server has no auth principal: the tenant is taken from the
// environment; without it a tool on a tenant-scoped model is refused rather
// than reading across all tenants.
const MCP_TENANT_ID = process.env.SMRT_MCP_TENANT_ID || undefined;
const MCP_ALLOW_CROSS_TENANT = process.env.SMRT_MCP_ALLOW_CROSS_TENANT === 'true';

const PUBLIC_JSON_OPTIONS = {
  permissions: (process.env.SMRT_MCP_PERMISSIONS || '')
    .split(',')
    .map((permission) => permission.trim())
    .filter(Boolean),
};
const GET_SERIALIZERS: Record<string, { importPath: string; exportName: string }> = ${JSON.stringify(getSerializers)};

// Every tool needs the permission its generated route needs (\`<collection>.read\`
// for a read, \`<collection>.<action>\` for a write) once SMRT_MCP_PERMISSIONS
// states what the caller holds (an empty value states nothing). Unset, this
// server runs as the operator of its own process and checks no permission.
const MCP_PERMISSIONS = process.env.SMRT_MCP_PERMISSIONS === undefined
  ? undefined
  : PUBLIC_JSON_OPTIONS.permissions;
// Custom tools that declare the effect \`read\`.
const READ_TOOLS: ReadonlySet<string> = new Set(${JSON.stringify(readOnlyToolNames(tools))});
// The method each custom tool runs: a permission is named after the method, and
// a tool name is lowercased.
const TOOL_METHODS: Record<string, string> = ${JSON.stringify(toolMethods)};
function requirePermission(model: string, action: string, readOnly = false, row?: object): void {
  if (!MCP_PERMISSIONS) return;
  assertToolPermission({ model, action, readOnly, permissions: MCP_PERMISSIONS, ...(row ? { row } : {}) });
}
function requireToolPermission(name: string, model: string, action: string, row?: object): void {
  requirePermission(model, TOOL_METHODS[name] ?? action, READ_TOOLS.has(name), row);
}
// The request tenancy one tool call is resolved with.
function toolTenancyOf(name: string, model: string, action: string) {
  return { model, action, principal: { tenantId: MCP_TENANT_ID, allowCrossTenant: MCP_ALLOW_CROSS_TENANT, userId: process.env.SMRT_MCP_USER_ID, authenticated: true }, modelScope: SERVED_MODELS, readOnly: READ_TOOLS.has(name), readPermissions: MCP_PERMISSIONS };
}

// A create that matches a stored row replaces it only for a caller who may also
// update that row, and a linked record is written as its own model allows. Unset permissions are the trusted operator's.
function replaceDecisionOf(model: string) {
  const permissions = MCP_PERMISSIONS;
  return permissions && ((row: MatchedRow) => toolMayReplaceRow({ model, row, permissions, tenantId: MCP_TENANT_ID }));
}

// A create or update answers the stored row only to a caller who may read it,
// and otherwise the id with the fields the caller sent.
function mayReadWritten(model: string, row: object): boolean {
  return toolMayReadRow({ model, row, permissions: MCP_PERMISSIONS });
}
function writeResult(model: string, row: object, sent: Record<string, unknown>): unknown {
  return mayReadWritten(model, row)
    ? toPublicJSONValue(row, PUBLIC_JSON_OPTIONS)
    : writeReceipt(row, sent, PUBLIC_JSON_OPTIONS);
}

async function serializeGetResult(toolName: string, item: any): Promise<any> {
  const reference = GET_SERIALIZERS[toolName];
  if (!reference) return toPublicJSONValue(item, PUBLIC_JSON_OPTIONS);
  const serializerModule = await import(reference.importPath);
  const serializer = serializerModule[reference.exportName];
  if (typeof serializer !== 'function') {
    throw new Error(
      \`MCP get serializer '\${reference.exportName}' was not exported by '\${reference.importPath}'\`,
    );
  }
  return toPublicResult(await serializer(item, PUBLIC_JSON_OPTIONS));
}

/**
 * Page-bound guard (#2367). MCP tool arguments are untyped JSON, so \`limit\`
 * arrives as whatever the client sent: \`"abc"\` used to become \`LIMIT NaN\`
 * (a driver error, not a tool error), and nothing capped the value, so one
 * \`limit: 100000000\` call was a full table scan. Rejects anything that is not
 * a non-negative integer and clamps the rest to \`max\`.
 */
function resolveListBound(raw: any, name: string, fallback: number, max?: number): number {
  if (raw === undefined || raw === null || raw === '') {
    return max === undefined ? fallback : Math.min(fallback, max);
  }
  const value = typeof raw === 'string' && /^\\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid " + name + ": expected a non-negative integer, got " + JSON.stringify(raw));
  }
  return max === undefined ? value : Math.min(value, max);
}

/** Resolve an advertised STI discriminator to its registered subtype collection. */
async function resolveCreateTarget(baseObjectName: string, args: Record<string, any>, aiConfig: any) {
  const target = ObjectRegistry.resolveCreateTarget(baseObjectName, args, {
    surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID,
  });
  // A subtype whose own surface closes create is not a target here.
  assertCreateTargetSurface(baseObjectName, target, 'mcp');
  requirePermission(target.collectionName, 'create');
  const objectName = target.collectionName;
  const collection = await ObjectRegistry.getCollection(target.collectionName, {
    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
    ai: aiConfig,
  });
  return { collection, objectName, data: target.data };
}

/**
 * Sensitive-field-safe serialization for custom-action results (#1540).
 * Recurses through arrays and plain objects so nested SmrtObjects are stripped
 * too; non-plain instances (Date, etc.) and primitives pass through. Cycle-safe.
 */
function toPublicResult(value: any, seen: WeakSet<object> = new WeakSet()): any {
  if (value === null || typeof value !== 'object') return value;
  // The serialiser the value's class provides, never an instance property.
  const serialize = publicSerializerOf(value);
  if (serialize) return serialize(PUBLIC_JSON_OPTIONS);
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    return value.map((entry: any) => toPublicResult(entry, seen));
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const out: Record<string, any> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = toPublicResult(entry, seen);
  }
  return out;
}

function successResult(structuredContent: any, text = JSON.stringify(structuredContent)) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

function errorResult(structuredContent: any, text: string, _meta?: Record<string, any>) {
  return {
    content: [{ type: 'text', text }],
    isError: true,
    structuredContent,
    ...(_meta ? { _meta } : {}),
  };
}

function normalizePublicToolError(error: any): { code: string; message: string } | undefined {
  if (!error || typeof error !== 'object') return undefined;
  // Another tenant's row is refused as a plain permission denial, unless the
  // error states its own public message.
  if (error.code === 'TENANT_ISOLATION_VIOLATION' && !(typeof error.publicMessage === 'string' && error.publicMessage.length > 0)) return { code: 'permission_denied', message: 'Permission denied.' };
  if (
    typeof error.code !== 'string' ||
    !/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(error.code) ||
    typeof error.publicMessage !== 'string' ||
    error.publicMessage.length === 0
  ) return undefined;
  return { code: error.code, message: error.publicMessage };
}

${
  hasTaskActions
    ? `
// The bundled SDK validates tools/call responses against its older result
// codec, which does not yet know CreateTaskResult. Intercept the extension at
// the transport boundary, then pass every non-task message untouched to the
// SDK server. This keeps ordinary MCP behaviour and version negotiation owned
// by the SDK while making the extension available today.
const MCP_TASKS_EXTENSION = 'io.modelcontextprotocol/tasks';
let taskRuntime: Promise<{ store: McpTaskStore; runner: TaskRunner }> | undefined;

// Jobs refuse a method without a background mark. Marks live on the class, so
// they are known once the application's classes are registered.
function taskActionMarked(toolName: any): boolean {
  if (!Object.hasOwn(TASK_ACTIONS, toolName)) return false;
  const taskAction: any = TASK_ACTIONS[toolName];
  const model = taskAction.registryKey ?? taskAction.objectName;
  if (!ObjectRegistry.hasRuntimeConstructor(model)) return true;
  return isBackgroundEligibleMethod(
    ObjectRegistry.getClass(model)?.constructor,
    CUSTOM_ACTIONS[toolName]?.methodName || TOOL_TARGETS[toolName]?.action,
  );
}

function clientSupportsTasks(message: any): boolean {
  return message?.params?._meta?.['io.modelcontextprotocol/clientCapabilities']
    ?.extensions?.[MCP_TASKS_EXTENSION] !== undefined;
}

/** Validate the 2026 request envelope before task dispatch mutates a job. */
function taskEnvelopeError(message: any): { code: number; message: string; data?: any } | undefined {
  const meta = message?.params?._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return {
      code: -32602,
      message: 'Request is missing the required _meta envelope for protocol revision 2026-07-28',
    };
  }
  const protocolVersion = meta['io.modelcontextprotocol/protocolVersion'];
  if (protocolVersion !== '2026-07-28') {
    return typeof protocolVersion === 'string'
      ? {
          code: -32022,
          message: 'Unsupported protocol version: ' + protocolVersion,
          data: { supported: ['2026-07-28'], requested: protocolVersion },
        }
      : {
          code: -32602,
          message: 'Invalid _meta envelope for protocol revision 2026-07-28: io.modelcontextprotocol/protocolVersion must be a string',
        };
  }
  if (!specTypeSchemas.ClientCapabilities.safeParse(
    meta['io.modelcontextprotocol/clientCapabilities'],
  ).success) {
    return {
      code: -32602,
      message: 'Invalid _meta envelope for protocol revision 2026-07-28: io.modelcontextprotocol/clientCapabilities is invalid',
    };
  }
  if (
    meta['io.modelcontextprotocol/clientInfo'] !== undefined &&
    !specTypeSchemas.Implementation.safeParse(
      meta['io.modelcontextprotocol/clientInfo'],
    ).success
  ) {
    return {
      code: -32602,
      message: 'Invalid _meta envelope for protocol revision 2026-07-28: io.modelcontextprotocol/clientInfo is invalid',
    };
  }
  if (
    meta['io.modelcontextprotocol/logLevel'] !== undefined &&
    !specTypeSchemas.LoggingLevel.safeParse(
      meta['io.modelcontextprotocol/logLevel'],
    ).success
  ) {
    return {
      code: -32602,
      message: 'Invalid _meta envelope for protocol revision 2026-07-28: io.modelcontextprotocol/logLevel is invalid',
    };
  }
  if (
    meta.progressToken !== undefined &&
    !specTypeSchemas.ProgressToken.safeParse(meta.progressToken).success
  ) {
    return {
      code: -32602,
      message: 'Invalid _meta envelope for protocol revision 2026-07-28: progressToken is invalid',
    };
  }
  return undefined;
}

function jsonRpcError(id: any, code: number, message: string, data?: any) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

async function getTaskRuntime() {
  if (!taskRuntime) {
    taskRuntime = (async () => {
      const firstAction = Object.values(TASK_ACTIONS)[0] as { objectName: string; registryKey?: string } | undefined;
      if (!firstAction) throw new Error('No task-enabled MCP action is configured');
      const collection = await ObjectRegistry.getCollection(firstAction.registryKey ?? firstAction.objectName, {
        persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
      });
      const db = collection.db;
      const store = await McpTaskStore.create(db, { ownerId: process.env.SMRT_MCP_TENANT_ID || null, tenantId: ${hasTenantScoped ? 'MCP_TENANT_ID ?? null' : 'null'} });
      const runner = new TaskRunner({ queues: ['mcp-tasks'] });
      await runner.initialize(db);
      await runner.start();
      return { store, runner };
    })();
  }
  return taskRuntime;
}

function taskInvocationArgs(actionMeta: any, args: Record<string, any>): any[] {
  const { id: _id, options, ...directArgs } = args;
  if (actionMeta.legacyOptions) {
    return [Object.keys(options ?? {}).length > 0 ? options : directArgs];
  }
  if (actionMeta.optionsParameter) return [options];
  const parameterNames = actionMeta.parameterNames || [];
  const invocationParameterNames = parameterNames.at(-1) === 'context'
    ? parameterNames.slice(0, -1)
    : parameterNames;
  return invocationParameterNames.map((parameterName: string) =>
    args[parameterName === 'id' ? 'actionId' : parameterName],
  );
}

// A task is decided for the row it will run on, as the tool's direct call is.
// Only a row of a subtype is decided again, so only a model with one loads it.
// The row of a stored task is looked up whether or not the caller may read it,
// and may be gone: the tool's own permission then decides alone.
async function requireTaskRow(name: string, model: string, action: string, id: string, stored = false): Promise<void> {
  if (!MCP_PERMISSIONS || ObjectRegistry.getDescendants(model).length === 0) return;
  await ensureToolTenancy(model);
  const collection = await ObjectRegistry.getCollection(model, {
    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
  });
  const tenancy = toolTenancyOf(name, model, action);
  const row = await runToolInRequestTenancy(stored ? { ...tenancy, readPermissions: undefined } : tenancy, () => collection.get(id));
  if (!row) {
    if (stored) return;
    throw new Error('Object not found');
  }
  requireToolPermission(name, model, action, row);
}

// A stored task is answered for, resumed or cancelled only by a caller who holds
// what starting it needs, now; for any other it does not exist.
async function requireStoredTask(store: McpTaskStore, taskId: string): Promise<void> {
  if (!MCP_PERMISSIONS) return;
  const origin = await store.getTaskOrigin(taskId);
  for (const [name, task] of Object.entries(TASK_ACTIONS) as Array<[string, { objectType: string }]>) {
    const target = TOOL_TARGETS[name];
    if (!target || task.objectType !== origin.objectType) continue;
    if ((TOOL_METHODS[name] ?? target.action) !== origin.method) continue;
    const model = target.registryKey || target.objectName;
    try {
      requireToolPermission(name, model, target.action);
      await requireTaskRow(name, model, target.action, origin.objectId, true);
      return;
    } catch (error) {
      if (!(error instanceof RequestPrincipalRefusal)) throw error;
    }
  }
  throw new Error('MCP task not found: ' + taskId);
}

async function handleTaskExtensionMessage(message: any): Promise<any | null> {
  if (!message || typeof message !== 'object' || message.id === undefined) return null;
  const method = message.method;
  const params = message.params ?? {};
  const action = method === 'tools/call' && taskActionMarked(params.name) ? TASK_ACTIONS[params.name] : undefined;
  const isTaskMethod = action || ['tasks/get', 'tasks/update', 'tasks/cancel'].includes(method);
  if (!isTaskMethod) return null;
  // A task-enabled tool retains its normal synchronous behaviour until its
  // client explicitly opts into Tasks. Do not impose the task envelope on
  // legacy calls that will be passed untouched to the SDK.
  if (!clientSupportsTasks(message) && method === 'tools/call') return null;
  const envelopeError = taskEnvelopeError(message);
  if (envelopeError) {
    return jsonRpcError(message.id, envelopeError.code, envelopeError.message, envelopeError.data);
  }
  if (!clientSupportsTasks(message)) {
    // A task-only method cannot fall back to a legacy response shape. A task
    // tool can still run normally when the client did not opt in, so let the
    // SDK handle that direct tools/call path.
    if (method === 'tools/call') return null;
    return jsonRpcError(message.id, -32021, 'Missing required client capability', {
      requiredCapabilities: { extensions: { [MCP_TASKS_EXTENSION]: {} } },
    });
  }
  try {
    const { store } = await getTaskRuntime();
    if (action) {
      if (!runtimeToolEnabled(params.name)) return jsonRpcError(message.id, -32602, 'Unknown tool');
      if (typeof params.arguments?.id !== 'string') {
        return jsonRpcError(message.id, -32602, 'Task-enabled custom actions require an id');
      }
      const actionMeta = CUSTOM_ACTIONS[params.name];
      const taskTarget = TOOL_TARGETS[params.name];
      if (taskTarget) {
        const taskModel = taskTarget.registryKey || taskTarget.objectName;
        requireToolPermission(params.name, taskModel, taskTarget.action);
        await requireTaskRow(params.name, taskModel, taskTarget.action, params.arguments.id);
      }
      const task = await store.createTask({
        objectType: action.objectType,
        objectId: params.arguments.id,
        method: actionMeta.methodName || TOOL_TARGETS[params.name]?.action,
        invocationArgs: taskInvocationArgs(actionMeta, params.arguments),
        tenantId: ${hasTenantScoped ? 'MCP_TENANT_ID ?? null' : 'null'},
      });
      return { jsonrpc: '2.0', id: message.id, result: { resultType: 'task', content: [], structuredContent: {}, ...task } };
    }
    if (typeof params.taskId !== 'string') {
      return jsonRpcError(message.id, -32602, 'taskId is required');
    }
    await requireStoredTask(store, params.taskId);
    if (method === 'tasks/get') {
      const task = await store.getTask(params.taskId);
      return { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete', ...task } };
    }
    if (method === 'tasks/update') {
      await store.updateTask(
        params.taskId,
        params.inputResponses && typeof params.inputResponses === 'object'
          ? params.inputResponses
          : {},
      );
      return { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete' } };
    }
    await store.cancelTask(params.taskId);
    return { jsonrpc: '2.0', id: message.id, result: { resultType: 'complete' } };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : 'Task operation failed';
    return jsonRpcError(message.id, -32602, messageText);
  }
}

class McpTaskExtensionTransport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: any) => void;

  // An explicit field, not a parameter property: a \`.ts\` target has to stay
  // erasable-syntax-only so Node's type stripping can run it (#2279).
  wire: StdioServerTransport;

  constructor(wire: StdioServerTransport) {
    this.wire = wire;
  }

  async start() {
    this.wire.onclose = () => this.onclose?.();
    this.wire.onerror = (error) => this.onerror?.(error);
    this.wire.onmessage = (message) => {
      void (async () => {
        const response = await handleTaskExtensionMessage(message);
        if (response) await this.wire.send(response);
        else this.onmessage?.(message);
      })().catch((error) => this.onerror?.(error instanceof Error ? error : new Error(String(error))));
    };
    await this.wire.start();
  }

  close() { return this.wire.close(); }
  send(message: any) { return this.wire.send(message); }
}
`
    : ''
}

/**
 * Main server startup function
 */
export async function createServer(): Promise<Server> {
    if (DEBUG) {
      console.error(\`[MCP] Starting server: \${SERVER_NAME} v\${SERVER_VERSION}\`);
    }
${
  hasTenantScoped
    ? `
    // Fail-closed tenant context (#1554): install the tenancy interceptor so
    // tenant-scoped tools are actually filtered, and so the entry-point gate
    // throws (rather than passing through) when no tenant is supplied. Without
    // this, a tenant set via SMRT_MCP_TENANT_ID would only set async context
    // with no interceptor to enforce it.
    enableTenancy();
`
    : ''
}
    // Register the application package manifest before resolving generated
    // object names. Generated servers are commonly run from the application
    // package itself, which is not a node_modules dependency of its process.
    const localManifestPaths = [
      resolve(process.cwd(), 'dist', 'manifest.json'),
      resolve(process.cwd(), '.smrt', 'manifest.json'),
    ].filter(existsSync);
    if (localManifestPaths.length > 0) {
      ObjectRegistry.loadAllManifests({ manifestPaths: localManifestPaths });
    }

    // A manifest supplies schemas and tool metadata, while an executable
    // custom action also needs the application's actual class constructor.
    // Consumer builds generate this registration module; load it after the
    // manifest so decorators enrich the already-known metadata.
    const localRegisterPath = process.env.SMRT_MCP_REGISTER_PATH
      || resolve(process.cwd(), '.smrt', 'register.js');
    if (existsSync(localRegisterPath)) {
      await import(pathToFileURL(localRegisterPath).href);
    }

    // Load configuration from environment and .smrt.config files
    const appConfig = await loadConfig();
    const aiConfig = appConfig?.ai || {};

    if (DEBUG) {
      console.error(\`[MCP] Loaded \${TOOLS.length} static tools\`);
      console.error(\`[MCP] Available tools:\`, TOOLS.map(t => t.name).join(', '));
    }

    // Create MCP server
    const server = new Server(
      {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      {
        capabilities: {
          tools: { listChanged: true },
          ${hasTaskActions ? "...(Object.keys(TASK_ACTIONS).some(taskActionMarked) ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {})," : ''}
        },
        cacheHints: {
          'tools/list': (hasRuntimeExposureGate() || getCookbookToolService()) ? { ttlMs: 0, cacheScope: 'private' } : TOOL_LIST_CACHE_HINT,
        },
      }
    );

    const unsubscribeExposure = subscribeRuntimeExposure(() => {
      void server.sendToolListChanged().catch(() => {});
    });
    const previousOnClose = server.onclose;
    server.onclose = () => { unsubscribeExposure(); previousOnClose?.(); };

    // Register ListTools handler
    server.setRequestHandler('tools/list', async (_request: ListToolsRequest) => {
      if (DEBUG) {
        console.error(\`[MCP] ListTools request received\`);
      }

      const live = await getCookbookToolService()?.modelTools?.({surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID}, {ai: aiConfig, permissions: PUBLIC_JSON_OPTIONS.permissions, trustedOperator: MCP_PERMISSIONS === undefined});
      if (live) return {tools: await live.generateTools()};
      return {
        tools: [...TOOLS.filter((tool) => runtimeToolEnabled(tool.name)), ...(await getCookbookToolService()?.list({ surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID }) ?? [])].sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      };
    });

    // Register CallTool handler
    server.setRequestHandler('tools/call', async (request: CallToolRequest) => {
      const { name: toolName, arguments: args = {} } = request.params;

      if (DEBUG) {
        console.error(\`[MCP] CallTool request: \${toolName}\`);
        console.error(\`[MCP] Arguments:\`, JSON.stringify(args, null, 2));
      }

      try {
        const recipeName = COOKBOOK_TOOL_NAMES.find(name => name === toolName);
        const cookbook = getCookbookToolService();
        if (recipeName && cookbook) {
          const result = await cookbook.invoke(recipeName, args, { surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID });
          return { content: [{ type: 'text', text: result.summary }], structuredContent: result };
        }
        const live = await cookbook?.modelTools?.({surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID}, {ai: aiConfig, permissions: PUBLIC_JSON_OPTIONS.permissions, trustedOperator: MCP_PERMISSIONS === undefined});
        if (live && !Object.hasOwn(TASK_ACTIONS, toolName)) return live.handleToolCall({method: 'tools/call', params: {name: toolName, arguments: args}});
        if (!runtimeToolEnabled(toolName)) throw new Error('Unknown tool');
        // Static switch statement for tool execution
        const runToolBody = async () => {
          switch (toolName) {
${switchCases}

            default:
              throw new Error(\`Unknown tool: \${toolName}\`);
          }
        };

        // The request tenancy of the tool's model, resolved per call (#5375).
        const toolTarget = TOOL_TARGETS[toolName];
        const toolModel = toolTarget?.registryKey || toolTarget?.objectName;
        if (toolModel) requireToolPermission(toolName, toolModel, toolTarget.action);
        if (toolModel) await ensureToolTenancy(toolModel);
        const result = toolModel
          ? await runToolInRequestTenancy(
              toolTenancyOf(toolName, toolModel, toolTarget.action),
              runToolBody,
            )
          : await runToolBody();

        if (DEBUG) {
          console.error(\`[MCP] Tool executed successfully: \${toolName}\`);
        }

        return result;
      } catch (error) {
        const publicError = normalizePublicToolError(error);
        const errorMessage = publicError?.message ?? (error instanceof Error ? error.message : 'Unknown error');
        console.error(\`[MCP] Tool execution failed: \${toolName}\`, error);

        return errorResult(
          { error: publicError ?? { message: errorMessage } },
          \`Error executing tool \${toolName}: \${errorMessage}\`,
        );
      }
    });

    return server;
}

async function main() {
  try {
    // stderr only: stdout carries the protocol.
    if (process.env.SMRT_MCP_PERMISSIONS === undefined) {
      console.error('[MCP] Warning: SMRT_MCP_PERMISSIONS is not set, so this server runs as a trusted operator and does not check permissions. Set it to a comma-separated list of the permissions the caller holds (an empty value grants none).');
    }
    // Initialize the registry before accepting an intercepted task call. The
    // SDK would normally invoke this factory for the first regular message,
    // but task calls can be the first message on a stdio connection.
    const server = await createServer();
    const transport = ${hasTaskActions ? 'new McpTaskExtensionTransport(new StdioServerTransport())' : 'undefined'};
    const handle = serveStdio(() => server, {
      ...(transport ? { transport } : {}),
      onerror: (error) => console.error('[MCP] Protocol error:', error),
    });
    const shutdown = async () => {
      if (DEBUG) console.error('[MCP] Shutting down gracefully');
      ${hasTaskActions ? 'if (taskRuntime) {\n        const { runner } = await taskRuntime;\n        await runner.stop();\n      }' : ''}
      await handle.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error('[MCP] Fatal error during server startup:', error);
    process.exit(1);
  }
}

// Start only when executed, so adapters and tests may import the factory.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('[MCP] Unhandled error:', error);
    process.exit(1);
  });
}
`;
}

/**
 * Generate package.json script for running MCP server
 *
 * @param serverPath - Path to generated server file (relative to package root)
 * @returns Script command for package.json
 */
export function generateMCPScript(
  serverPath: string = 'dist/mcp-server.js',
): string {
  return `node ${serverPath}`;
}

/**
 * Generate Claude Desktop configuration example
 *
 * @param serverName - Name for the MCP server
 * @param serverPath - Absolute path to server file
 * @returns Configuration object for claude_desktop_config.json
 */
export function generateClaudeConfig(
  serverName: string,
  serverPath: string,
): object {
  return {
    mcpServers: {
      [serverName]: {
        command: 'node',
        args: [serverPath],
      },
    },
  };
}

/**
 * Generate README documentation for MCP server setup
 *
 * @param serverName - Name of the MCP server
 * @param serverPath - Path to the server file
 * @returns Markdown documentation
 */
export function generateMCPDocumentation(
  serverName: string,
  serverPath: string,
): string {
  return `# MCP Server Setup

This project includes an auto-generated MCP (Model Context Protocol) server that exposes SMRT objects as tools for AI integration.

## Quick Start

### 1. Build the MCP Server

\`\`\`bash
npm run build
\`\`\`

This generates the MCP server at: \`${serverPath}\`

### 2. Configure Claude Desktop

Add the following to your Claude Desktop configuration file:

**macOS**: \`~/.config/Claude/claude_desktop_config.json\`
**Windows**: \`%APPDATA%\\Claude\\claude_desktop_config.json\`

\`\`\`json
{
  "mcpServers": {
    "${serverName}": {
      "command": "node",
      "args": ["/absolute/path/to/${serverPath}"]
    }
  }
}
\`\`\`

Replace \`/absolute/path/to/\` with the actual absolute path to your project directory.

### 3. Restart Claude Desktop

Close and reopen Claude Desktop to load the new MCP server.

### 4. Test the Integration

In Claude Code, you can now use the auto-generated tools. For example:

- \`list_products\` - List all products
- \`get_product\` - Get a specific product by ID
- \`create_product\` - Create a new product
- And more...

## Environment Variables

The MCP server supports optional environment variables:

- \`DATABASE_URL\` - Database connection string

**AI Provider Configuration (in priority order):**
1. **\`ai\` block in \`smrt.config.ts\`** (declare once; keep the secret in the environment):
   - \`ai: { provider: 'openai', model: 'gpt-4o', apiKeyEnv: 'OPENAI_API_KEY' }\`

2. **Generic environment configuration** (supports any provider):
   - \`SMRT_AI_PROVIDER\` - Provider name (e.g., 'openai', 'anthropic', 'claude-cli', 'gemini')
   - \`SMRT_AI_API_KEY\` - API key for the provider
   - \`SMRT_AI_MODEL\` - Model to use (optional)
   - \`SMRT_AI_BASE_URL\` - Endpoint override (optional)

3. **Provider-specific key fallbacks** (used when the \`ai\` block selects the provider, and only for that provider):
   - \`OPENAI_API_KEY\`, \`ANTHROPIC_API_KEY\`, \`GEMINI_API_KEY\`
   - \`CLAUDE_API_KEY\` + \`CLAUDE_MODEL\` - Claude CLI provider (defaults to 'sonnet'); read by \`@happyvertical/ai\`

**Examples:**
\`\`\`bash
# Using generic configuration (recommended)
export SMRT_AI_PROVIDER=claude-cli
export SMRT_AI_MODEL=sonnet

# Using provider-specific configuration
export CLAUDE_API_KEY=your-key
export CLAUDE_MODEL=sonnet

# Using OpenAI
export OPENAI_API_KEY=your-openai-key
\`\`\`

## Troubleshooting

### Server Not Appearing in Claude

1. Check that the path in \`claude_desktop_config.json\` is absolute
2. Verify the server file exists at the specified path
3. Check Claude Desktop logs for errors

### Tools Not Working

1. Ensure your database is accessible (if using one)
2. Check that SMRT objects are properly decorated with \`@smrt()\`
3. Look for errors in the MCP server output

### Debug Mode

To enable debug logging, set the \`DEBUG\` constant to \`true\` in the generated server file.

## Generated Tools

The following tools are automatically generated from your SMRT objects:

- **CRUD Operations**: \`list_\`, \`get_\`, \`create_\`, \`update_\`, \`delete_\` for each object type
- **Custom Actions**: Any custom methods included in the \`@smrt()\` decorator configuration

See the SMRT object definitions for the complete list of available tools and their parameters.
`;
}
