import {
  GeneratedFieldError,
  generatedExpression,
} from '../generated-fields.js';
/**
 * MCP (Model Context Protocol) server generator for smrt objects
 *
 * Exposes smrt objects as AI tools for Claude, GPT, and other AI models
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createLogger } from '@happyvertical/logger';
import { SmrtCollection } from '../collection';
import { COOKBOOK_TOOL_NAMES } from '../cookbook/index.js';
import type { CookbookToolService } from '../cookbook/tools.js';

function getCookbookToolService(): CookbookToolService | undefined {
  return (globalThis as { __smrtCookbookToolService?: CookbookToolService })
    .__smrtCookbookToolService;
}

import { isBackgroundEligibleMethod } from '../background-eligibility.js';
import {
  assertCreateTargetSurface,
  isCreateOpenOnSurface,
} from '../create-target';
import { importOptionalDependency } from '../lazy-external';
import {
  type McpGetSerializer,
  resolveMcpGetSerializer,
} from '../mcp-serializer.js';
import type { PublicJsonOptions, SmrtObject } from '../object';
import { publicSerializerOf } from '../public-json';
import { assertQueryAccess } from '../query-access';
import {
  buildDefaultListOrderBy,
  resolveListLimit,
  resolveListOffset,
} from '../query-bounds';
import { ObjectRegistry } from '../registry';
import { isFrameworkBaseClass } from '../registry/framework-base-classes.js';
import { readFieldEnum } from '../registry/manifest-field-merge.js';
import type {
  ApiSerializerReference,
  RegisteredClass,
} from '../registry/types.js';
import { runToolInRequestTenancy } from '../request-actor';
import {
  createForRequest,
  type MayReplaceRow,
  writeForRequest,
} from '../request-create';
import {
  applyUpdateInput,
  assertCreateInput,
  prepareWriteInput,
  writeReceipt,
} from '../request-input';
import {
  isRuntimeModelEnabled,
  type RuntimeExposureContext,
  subscribeRuntimeExposure,
} from '../runtime-exposure.js';
import type { FieldDefinition, MethodDefinition } from '../scanner/types.js';
import {
  identifierArgument,
  requireIdentifierArgument,
} from '../tool-arguments';
import { resolveDisplayLabelField } from '../ui-metadata.js';
import {
  isQualifiedName,
  parseQualifiedName,
} from '../utils/qualified-names.js';
import {
  buildCustomActionInvocationArgs,
  type CustomActionFailure,
  type CustomActionMetadata,
  customActionParameterInputName,
  isCrudOperation,
  isCrudToolAction,
  isFrameworkLifecycleMethod,
  readMethodDecoratorConfig,
  resolveCustomActionMetadata,
  SMRT_CUSTOM_ACTION_ERROR_METADATA_KEY,
  type ToolEffect,
} from './custom-action.js';
import { normalizeCustomActionFailure } from './custom-action-failure.js';
import {
  type MCPConfig,
  type MCPContext,
  type MCPRequest,
  type MCPResponse,
  type MCPTask,
  type MCPTool,
  type MCPToolListCacheHint,
  mcpToolAnnotations,
  mcpToolAnnotationsFor,
  resolveMCPToolListCacheHint,
  sortMCPTools,
} from './mcp.js';
import {
  type GeneratedSourceExtension,
  type GeneratedSourceLanguage,
  generatedSiblingExtension,
  renderGeneratedSource,
  resolveGeneratedSourceLanguage,
} from './mcp-emit.js';
import {
  generateClaudeConfig,
  generateMCPDocumentation,
  generateMCPScript,
  generateRuntimeBootstrap,
  type RuntimeOptions,
} from './mcp-runtime-template.js';
import {
  canonicalMcpToolNames,
  customToolMethods,
  type McpToolTarget,
  readOnlyToolNames,
} from './mcp-tool-name.js';
import {
  assertToolPermission,
  toolMayReadLinkedLabel,
  toolMayReadRow,
  toolMayReplaceRow,
} from './read-access';
import { RequestPrincipalRefusal } from './request-principal';
import {
  buildToolInputSchema,
  describeAction,
  fieldTypeToJsonSchema,
  finalizeMcpJsonSchema,
  isCrudAction,
  resolveToolSemantics,
  type ToolFieldMeta,
  type ToolJsonSchema,
} from './tool-schema.js';
import { normalizeTypedHttpError } from './typed-http-error.js';

export interface MCPGeneratorHost {
  readonly toolTargets: WeakMap<MCPTool, McpToolTarget>;
  readonly config: MCPConfig;
  readonly context: MCPContext;
  readonly collections: Map<string, SmrtCollection<SmrtObject>>;
  readonly getSerializers: Map<string, Promise<McpGetSerializer>>;
  toolTarget(tool: MCPTool): McpToolTarget;
  getCollection(
    objectName: string,
    classInfo: RegisteredClass,
  ): Promise<SmrtCollection<SmrtObject>>;
  generateTools(): Promise<MCPTool[]>;
  generateToolDefinitions(
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]>;
}

/**
 * Write one generated module, rendering it for the requested output language.
 *
 * Every generator in this file produces TypeScript source; a JavaScript target
 * is transpiled on the way out so the written file is runnable as-is (#2279).
 *
 * @param targetPath - Absolute path of the file to write
 * @param source - Generated TypeScript source
 * @param language - Language the file must be written in
 */
async function writeGeneratedFile(
  targetPath: string,
  source: string,
  language: GeneratedSourceLanguage,
): Promise<void> {
  const rendered = await renderGeneratedSource(source, language, targetPath);
  await writeFile(targetPath, rendered, 'utf-8');
}

/**
 * Runtime tool-call arguments. They arrive as untyped JSON from the MCP client,
 * so individual keys are narrowed (`as`) at each action's boundary.
 */
type ToolArgs = Record<string, unknown>;

/**
 * A method resolved dynamically (by action name) from an object/collection
 * instance and invoked with the parsed tool-call arguments. Narrowed to this
 * type at the call boundary after a `typeof === 'function'` guard.
 */
type InstanceCallable = (...args: unknown[]) => unknown;

function normalizePublicToolError(error: unknown):
  | {
      code: string;
      message: string;
      details?: { field: string };
    }
  | undefined {
  if (error instanceof GeneratedFieldError)
    return { code: error.code, message: error.message };
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as {
    code?: unknown;
    publicMessage?: unknown;
    status?: unknown;
  };
  const hasPublicMsg =
    typeof candidate.publicMessage === 'string' &&
    candidate.publicMessage.length > 0;
  // Another tenant's row is refused as a plain permission denial, unless the
  // error states its own public message.
  if (candidate.code === 'TENANT_ISOLATION_VIOLATION' && !hasPublicMsg) {
    return {
      code: 'permission_denied',
      message: 'Permission denied.',
    };
  }
  if (candidate.code === 'TENANT_CONTEXT_REQUIRED') {
    return {
      code: 'TENANT_CONTEXT_REQUIRED',
      message: hasPublicMsg
        ? (candidate.publicMessage as string)
        : error instanceof Error && error.message.length > 0
          ? error.message
          : 'Tenant context required.',
    };
  }
  const typed = normalizeTypedHttpError(error);
  if (typed) {
    return {
      code: typed.code,
      message: typed.message,
      ...(typed.details ? { details: typed.details } : {}),
    };
  }
  if (
    typeof candidate.code !== 'string' ||
    !/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(candidate.code) ||
    !hasPublicMsg
  )
    return undefined;
  return {
    code: candidate.code,
    message: candidate.publicMessage as string,
  };
}

class CustomActionFailureError extends Error {
  constructor(readonly failure: CustomActionFailure) {
    super(failure.message);
    this.name = 'CustomActionFailureError';
  }
}

const logger = createLogger({ level: 'warn' });
const warnedUnmarkedTasks = new Set<string>();

/** Tell the developer, once, why a listed task is not offered. */
function warnUnmarkedTask(objectType: string, method: string): void {
  const target = `${objectType}.${method}`;
  if (warnedUnmarkedTasks.has(target)) return;
  warnedUnmarkedTasks.add(target);
  logger.warn(
    'MCP task not offered: mark the method with @backgroundEligible() or, in a build without decorator metadata, list it in static backgroundEligibleMethods',
    { objectType, method },
  );
}

/**
 * MCP tool identifiers are lowercase for stable protocol vocabulary, while
 * JavaScript method names retain their declared casing. Resolve a tool suffix
 * back to the registry's canonical method name before inspecting metadata or
 * invoking it.
 *
 * Always walks `methods` in iteration order and returns the FIRST
 * case-insensitive match, even when an exact lowercase key exists — never a
 * `methods.get(toolAction)` fast path. `generateTools()`'s per-object dedup
 * (`emittedLower`, #2638) picks the tool's advertised schema/description the
 * same way: first-declared wins when two names collide on one tool id (e.g.
 * `Refresh`/`refresh`). An exact-match shortcut here would let dispatch
 * invoke whichever declared name happens to equal the lowercase tool id,
 * independent of iteration order — silently diverging from the method the
 * catalog just described for that same tool.
 */
function resolveCustomActionMethod(
  methods: Map<string, MethodDefinition>,
  toolAction: string,
): [methodName: string, method: MethodDefinition | undefined] {
  for (const [methodName, method] of methods) {
    if (methodName.toLowerCase() === toolAction.toLowerCase()) {
      return [methodName, method];
    }
  }
  return [toolAction, undefined];
}

/** Preserve a declared method's case when a runtime-only class has no manifest. */
function resolveRuntimeMethodName(
  classConstructor: unknown,
  action: string,
): string {
  let prototype: object | null | undefined = (
    classConstructor as { prototype?: object } | undefined
  )?.prototype;
  while (prototype && prototype !== Object.prototype) {
    const match = Object.getOwnPropertyNames(prototype).find(
      (name) => name.toLowerCase() === action.toLowerCase(),
    );
    if (match) return match;
    prototype = Object.getPrototypeOf(prototype) as object | null;
  }
  return action;
}

/**
 * Background task methods receive `JobExecutionContext` from TaskRunner, not
 * from untrusted MCP arguments. Keep that conventional trailing parameter out
 * of the persisted positional call so the runner can append its live context.
 */
function buildTaskActionInvocationArgs(
  metadata: CustomActionMetadata,
  args: ToolArgs,
): unknown[] {
  const parameters = metadata.parameters;
  if (parameters?.at(-1)?.name === 'context') {
    return buildCustomActionInvocationArgs(
      { ...metadata, parameters: parameters.slice(0, -1) },
      args,
    );
  }
  return buildCustomActionInvocationArgs(metadata, args);
}

export class MCPGeneratorImpl {
  constructor(private readonly host: MCPGeneratorHost) {}

  private get toolTargets(): WeakMap<MCPTool, McpToolTarget> {
    return this.host.toolTargets;
  }

  private get config(): MCPConfig {
    return this.host.config;
  }

  private get context(): MCPContext {
    return this.host.context;
  }

  private get collections(): Map<string, SmrtCollection<SmrtObject>> {
    return this.host.collections;
  }

  private get getSerializers(): Map<string, Promise<McpGetSerializer>> {
    return this.host.getSerializers;
  }

  private toolTarget(tool: MCPTool): McpToolTarget {
    return this.host.toolTarget(tool);
  }

  private runtimeToolTargets(tools: MCPTool[]): Record<string, McpToolTarget> {
    return Object.fromEntries(
      tools.map((tool) => [tool.name, this.toolTarget(tool)]),
    );
  }

  private generateTools(): Promise<MCPTool[]> {
    return this.host.generateTools();
  }

  private generateToolDefinitions(
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]> {
    return this.host.generateToolDefinitions(exposureContext);
  }

  async defaultGenerateTools(): Promise<MCPTool[]> {
    const tools = await this.generateToolDefinitions({
      surface: 'mcp',
      tenantId: this.context.tenantId,
    });
    const modelTools = tools.filter((tool) =>
      isRuntimeModelEnabled(
        ObjectRegistry.getExposureModel(
          this.toolTarget(tool).registryKey ?? this.toolTarget(tool).objectName,
        ),
        { surface: 'mcp', tenantId: this.context.tenantId },
      ),
    );
    const recipeTools =
      (await getCookbookToolService()?.list({
        surface: 'mcp',
        tenantId: this.context.tenantId,
        userId: this.context.user?.id,
      })) ?? [];
    const names = new Set(modelTools.map((tool) => tool.name));
    if (recipeTools.some((tool) => names.has(tool.name)))
      throw new Error('Cookbook tool name collision');
    return [...modelTools, ...recipeTools];
  }

  /** AOT superset unless an explicit live exposure context is supplied. */
  async defaultGenerateToolDefinitions(
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]> {
    const tools: MCPTool[] = [];
    const registeredClasses = ObjectRegistry.getAllClasses();
    const scope = this.resolveClassScope(registeredClasses);
    const generated = new Set<RegisteredClass>();

    for (const [key, classInfo] of registeredClasses) {
      if (classInfo.generatedFields?.error) continue;
      // Issue #951: Use simple name for tool naming, map key for registry
      // lookups. Configuration, fields, methods and dispatch all resolve
      // through `key`, so two packages' same-named classes never borrow each
      // other's (#3490).
      const simpleName = classInfo.name || key;

      // One class, one set of tools, even when an alias key repeats it.
      if (generated.has(classInfo)) continue;
      generated.add(classInfo);
      if (scope && !scope.has(classInfo)) continue;

      // The framework's own abstract base classes (SmrtObject,
      // SmrtCollection, ...) are scaffolding every application model
      // descends from, not resources — they carry no `@smrt()` decorator
      // and must never get their own `smrtobject_list`/`smrtcollection_*`
      // tools, regardless of config (#2642).
      if (isFrameworkBaseClass(simpleName, classInfo.packageName)) {
        continue;
      }

      const config = ObjectRegistry.getConfig(key);
      const mcpConfig = config.mcp;

      // `mcp: false` disables MCP generation entirely for the class. Without
      // this gate an `include` list still leaked custom-method tools (the
      // custom-method branch historically only honored `include` when it
      // listed custom methods), so `false` is the only fully fail-closed
      // switch. Mirrors rest.ts's `apiConfig === false` short-circuit
      // (#1540 / #1546).
      if (mcpConfig === false) {
        continue;
      }

      // Handle boolean vs object config
      const excluded: string[] =
        typeof mcpConfig === 'object' && mcpConfig?.exclude
          ? mcpConfig.exclude
          : [];
      const included: string[] | undefined =
        typeof mcpConfig === 'object' ? mcpConfig?.include : undefined;

      const shouldInclude = (endpoint: string) => {
        if (config.abstract && endpoint !== 'list' && endpoint !== 'get') {
          return false;
        }
        if (included && !included.includes(endpoint)) return false;
        if (excluded.includes(endpoint)) return false;
        return true;
      };

      const objectTools = await this.generateObjectTools(
        simpleName,
        shouldInclude,
        key,
        exposureContext,
      );
      tools.push(...objectTools);
    }

    if (this.config.qualifyCollidingNames) {
      const owners = new Map<string, Set<string>>();
      for (const tool of tools) {
        const target = this.toolTarget(tool);
        const owner =
          registeredClasses.get(target.registryKey ?? '')?.qualifiedName ??
          target.registryKey ??
          target.objectName;
        const entries = owners.get(tool.name) ?? new Set<string>();
        entries.add(owner);
        owners.set(tool.name, entries);
      }
      const collisions = new Set(
        [...owners.values()]
          .filter((entries) => entries.size > 1)
          .flatMap((entries) => [...entries]),
      );
      // Reserve deferred declarations too: enabling a not-yet-imported model
      // must not rename another model that already published an alias.
      const declaredOwners = new Map<string, Set<string>>();
      const byIdentity = new Map<string, RegisteredClass>();
      for (const info of registeredClasses.values()) {
        for (const id of [
          info.qualifiedName,
          ...(info.replacedQualifiedNames ?? []),
        ]) {
          if (id) byIdentity.set(id.toLowerCase(), info);
        }
      }
      for (const requested of this.config.classNames ?? []) {
        if (!isQualifiedName(requested)) continue;
        const info = byIdentity.get(requested.toLowerCase());
        const owner = info?.qualifiedName ?? requested;
        const name = (
          info?.name ?? parseQualifiedName(requested).className
        ).toLowerCase();
        const entries = declaredOwners.get(name) ?? new Set<string>();
        entries.add(owner);
        declaredOwners.set(name, entries);
      }
      for (const entries of declaredOwners.values()) {
        if (entries.size > 1)
          for (const owner of entries) collisions.add(owner);
      }
      for (const tool of tools) {
        const target = this.toolTarget(tool);
        const owner =
          registeredClasses.get(target.registryKey ?? '')?.qualifiedName ??
          target.registryKey ??
          target.objectName;
        if (collisions.has(owner)) {
          tool.name = `${owner.toLowerCase()}_${target.action}`;
        }
      }
    }
    const names = canonicalMcpToolNames(
      tools.map((tool) => ({ name: tool.name, target: this.toolTarget(tool) })),
      this.config.snakeCaseNames,
    );
    tools.forEach((tool, index) => {
      tool.name = names[index];
    });
    return sortMCPTools(tools);
  }

  /**
   * The registered classes `MCPConfig.classNames` selects, or undefined when
   * unscoped. A qualified name selects exactly that registration; a simple
   * name must match one class only, so the scope never picks one of several
   * same-named classes on its own (#3490).
   */
  private resolveClassScope(
    classes: Map<string, RegisteredClass>,
  ): Set<RegisteredClass> | undefined {
    if (!this.config.classNames) return undefined;
    const scope = new Set<RegisteredClass>();
    for (const requested of this.config.classNames) {
      const wanted = requested.toLowerCase();
      const qualified = isQualifiedName(requested);
      const matches = new Set<RegisteredClass>();
      for (const [key, info] of classes) {
        const candidate = qualified
          ? (info.qualifiedName ?? key)
          : info.name || key;
        if (
          candidate.toLowerCase() === wanted ||
          (qualified &&
            info.replacedQualifiedNames?.some(
              (id) => id.toLowerCase() === wanted,
            ))
        )
          matches.add(info);
      }
      if (matches.size > 1) {
        const names = [...matches]
          .map((info) => info.qualifiedName ?? info.name)
          .sort()
          .join(', ');
        throw new Error(
          `MCP class scope '${requested}' is ambiguous: it matches ${names}. Scope it by qualified name.`,
        );
      }
      for (const info of matches) scope.add(info);
    }
    return scope;
  }

  /** The registry key of the class a generated tool belongs to. */
  private toolClass(
    tool: MCPTool,
  ): { key: string; classInfo: RegisteredClass } | undefined {
    const key = this.toolTargets.get(tool)?.registryKey;
    const classInfo = key ? ObjectRegistry.getAllClasses().get(key) : undefined;
    return key && classInfo ? { key, classInfo } : undefined;
  }

  /**
   * Generate tools for a specific object. `objectName` names the tools;
   * `registryKey` (the class's registry key) resolves everything else.
   */
  async generateObjectTools(
    displayName: string,
    shouldInclude: (endpoint: string) => boolean,
    registryKey: string = displayName,
    exposureContext?: RuntimeExposureContext,
  ): Promise<MCPTool[]> {
    // Every registry lookup below goes through the exact registration.
    const objectName = registryKey;
    const tools: MCPTool[] = [];
    const fields = ObjectRegistry.getFields(objectName);
    const lowerName = displayName.toLowerCase();
    const classInfo = ObjectRegistry.getClass(objectName);
    // The own field that names a record (#3599); assistants resolve "Acme" to
    // an id by matching it, so the descriptions below say what it is.
    const labelField = resolveDisplayLabelField(
      Object.fromEntries(fields),
      ObjectRegistry.getConfig(objectName).display?.label,
    );

    // LIST tool
    if (shouldInclude('list')) {
      tools.push({
        name: `${lowerName}_list`,
        description: describeAction('list', displayName, labelField),
        inputSchema: this.buildInputSchema(objectName, 'list', fields),
        outputSchema: this.buildOutputSchema(objectName, 'list', fields),
        annotations: mcpToolAnnotations('list'),
      });
    }

    // GET tool
    if (shouldInclude('get')) {
      tools.push({
        name: `${lowerName}_get`,
        description: describeAction('get', displayName, labelField),
        inputSchema: this.buildInputSchema(objectName, 'get', fields),
        outputSchema: this.buildOutputSchema(objectName, 'get', fields),
        annotations: mcpToolAnnotations('get'),
      });
    }

    // CREATE tool
    if (shouldInclude('create')) {
      tools.push({
        name: `${lowerName}_create`,
        description: describeAction('create', displayName, labelField),
        inputSchema: this.buildInputSchema(
          objectName,
          'create',
          fields,
          undefined,
          exposureContext,
        ),
        outputSchema: this.buildOutputSchema(objectName, 'create', fields),
        annotations: mcpToolAnnotations('create'),
      });
    }

    // UPDATE tool
    if (shouldInclude('update')) {
      tools.push({
        name: `${lowerName}_update`,
        description: describeAction('update', displayName, labelField),
        inputSchema: this.buildInputSchema(objectName, 'update', fields),
        outputSchema: this.buildOutputSchema(objectName, 'update', fields),
        annotations: mcpToolAnnotations('update'),
      });
    }

    // DELETE tool
    if (shouldInclude('delete')) {
      tools.push({
        name: `${lowerName}_delete`,
        description: describeAction('delete', displayName, labelField),
        inputSchema: this.buildInputSchema(objectName, 'delete', fields),
        outputSchema: this.buildOutputSchema(objectName, 'delete', fields),
        annotations: mcpToolAnnotations('delete'),
      });
    }

    // Abstract resources expose reads only, including when a manifest still
    // lists an explicitly included custom method.
    if (classInfo && !ObjectRegistry.getConfig(objectName).abstract) {
      const config = ObjectRegistry.getConfig(objectName);
      const mcpConfig = config.mcp;
      const included: string[] | undefined =
        typeof mcpConfig === 'object' ? mcpConfig?.include : undefined;
      const excluded: string[] =
        typeof mcpConfig === 'object' && mcpConfig?.exclude
          ? mcpConfig.exclude
          : [];
      // MCP tool identifiers are case-folded (`buildCustomActionTool`
      // lowercases the whole `${lowerName}_${methodName}` string), but the
      // methods map keys by declared casing. Comparing `exclude` entries
      // exact-match let a cased entry silently exclude nothing —
      // `exclude: ['Refresh']` against a manifest method keyed `refresh`
      // failed open, the opposite of `include`'s fail-closed cased-entry
      // handling above (#2638). Case-fold the comparison to match.
      const excludedLower = new Set(
        excluded.map((entry) => entry.toLowerCase()),
      );

      // When an `include` list is present it is the COMPLETE allowlist for
      // this surface: a custom (non-CRUD) method is exposed ONLY if its name
      // appears in `include`. Without an include list we keep the historical
      // default of auto-exposing every public method. This closes the leak
      // where `mcp: { include: ['list', 'get'] }` still emitted custom-method
      // tools like `payment_recordpayment` because `include` only gated CRUD
      // verbs (#1540 / #1390).
      // An entry whose name lands on a CRUD verb in the tool namespace is
      // never a custom method, so it cannot enter `customMethodsInInclude`.
      // Emitting it would build `${lowerName}_<verb>`, and `executeAction`
      // dispatches on the parsed verb — the class's own method would never run,
      // while the client would get the built-in CRUD operation under a name the
      // allowlist does not name exactly. That is the #1540/#1546 leak in the
      // CRUD direction, so `include` fails closed here.
      //
      // Only an EXACT verb is ordinary config (`shouldInclude` gates it above).
      // Any other casing is a config error the caller cannot otherwise see, so
      // warn rather than swallow it — the same courtesy this branch already
      // extends to an include entry that resolves to no method at all.
      const customMethodsInInclude =
        included?.filter((item) => {
          if (!isCrudToolAction(item)) return true;
          if (!isCrudOperation(item)) {
            console.warn(
              `Warning: MCP include entry '${item}' for ${displayName} resolves to the reserved CRUD tool '${lowerName}_${item.toLowerCase()}' and was ignored; use '${item.toLowerCase()}' to expose that operation`,
            );
          }
          return false;
        }) || [];
      // An include list (even one naming only CRUD verbs) switches custom
      // methods into strict allowlist mode.
      const hasIncludeList = included !== undefined;

      // Try to discover methods from manifest (including inherited methods)
      const methods = await ObjectRegistry.getAllMethods(objectName);
      const methodNames = new Set(Array.from(methods.keys()));

      // Tool identifiers already emitted for this object (the CRUD tools
      // pushed above, plus every custom-action tool pushed below), tracked so
      // two declared methods whose names differ only in case — e.g. `Refresh`
      // and `refresh` — cannot both reach the catalog under the identical
      // lowercased tool id `${lowerName}_refresh`. First declaration wins:
      // `ObjectRegistry.getAllMethods` merges the inheritance chain base to
      // child (parent methods first, keyed by exact declared casing), so two
      // distinctly-cased method names on the SAME class iterate in that
      // class's own source declaration order and the first one encountered
      // here claims the tool id; a later cased collision is dropped rather
      // than silently overwritten (#2638, moved from #2648).
      const emittedToolNames = new Set<string>(tools.map((tool) => tool.name));

      // Strict mode: an include list is present, so only the custom methods it
      // names are generated (may be none, e.g. include: ['list', 'get']).
      if (hasIncludeList) {
        for (const methodName of customMethodsInInclude) {
          // Skip if explicitly excluded (case-folded, see `excludedLower`).
          if (excludedLower.has(methodName.toLowerCase())) continue;

          // A framework lifecycle method (save/initialize/... — see
          // FRAMEWORK_LIFECYCLE_METHOD_NAMES) is never a custom action, even
          // when named explicitly in `include`: it is the mechanism behind
          // generated CRUD, not a distinct operation a caller should invoke
          // (#2638). Mirrors core's now-retired `assertCommandExposed()`'s
          // CLI-side rejection (#2664) -- the shipped local CLI
          // (packages/cli/src/cli-generator.ts) has no equivalent gate today.
          if (isFrameworkLifecycleMethod(methodName)) continue;

          // Check if method exists (in manifest or on class prototype)
          const existsInManifest = methodNames.has(methodName);
          const existsOnClass = this.validateCustomMethod(
            classInfo.constructor,
            methodName,
          );

          if (!existsInManifest && !existsOnClass) {
            // Warn about missing methods
            console.warn(
              `Warning: Custom action '${methodName}' specified in MCP config for ${displayName}, but method ${methodName}() not found on class`,
            );
            continue;
          }

          // A non-public method must never be exposed as a tool, even when it
          // is explicitly named in `include`. This keeps strict-include mode
          // consistent with the non-strict path below, which gates on
          // `methodDef.isPublic`. Listing a private method in `include` is a
          // config mistake, not an override of method visibility (#1540).
          //
          // The scanner strips private/protected methods from the manifest, so
          // when a non-public method is named in `include` it is absent from
          // `methods` and is only resolvable via validateCustomMethod() on the
          // runtime prototype (TS access modifiers are erased at runtime). Such
          // a method must NOT be emitted. We still allow methods that are
          // present on the class but legitimately absent from the manifest
          // (e.g. inline/dynamically registered classes), so the guard fires
          // only when there is a public manifest entry to anchor on OR the
          // method exists solely as a stripped (non-public) manifest method.
          const methodDef = methods.get(methodName);
          if (methodDef && !methodDef.isPublic) continue;

          const tool = this.buildCustomActionTool(
            displayName,
            lowerName,
            methodName,
            methodDef,
            this.hasCollectionReceiver(classInfo),
            registryKey,
          );
          // Two include entries differing only in case (or an include entry
          // colliding with an already-emitted tool) fold onto the same
          // lowercased tool id; keep the first one declared (#2638).
          if (emittedToolNames.has(tool.name)) continue;
          emittedToolNames.add(tool.name);
          tools.push(tool);
        }
      } else {
        // No custom methods in include = show all discovered methods by default
        for (const [methodName, methodDef] of methods) {
          // A CRUD verb is already emitted above as the standard tool, so a
          // method sharing its name is not a custom action — generating one
          // would emit a second tool under a name that is already claimed.
          // Case-folded because `buildCustomActionTool` lowercases the whole
          // identifier, so `List` lands on `${lowerName}_list` too. Mirrors
          // the strict branch above. NOT the same rule as
          // `packages/cli/src/cli-generator.ts`'s reserved-command-name skip
          // in `generateObjectCommands()`: that skip is CONDITIONAL (only a
          // command name actually pushed reserves anything), while this MCP
          // skip is unconditional -- see
          // `generators/custom-action.ts`'s #2646 audit list for why the two
          // deliberately differ.
          if (isCrudToolAction(methodName)) continue;

          // A framework lifecycle method (save/initialize/... — see
          // FRAMEWORK_LIFECYCLE_METHOD_NAMES) is the mechanism behind
          // generated CRUD, not a distinct operation, even when this class
          // declares its own override. Never expose it as a custom tool
          // (#2638). Mirrors the strict branch above and core's now-retired
          // CLIGenerator's equivalent rule (#2664) -- the shipped local CLI
          // (packages/cli/src/cli-generator.ts) has no lifecycle-method gate
          // of its own today.
          if (isFrameworkLifecycleMethod(methodName)) continue;

          // Skip if not public (private/protected methods shouldn't be in MCP)
          if (!methodDef.isPublic) continue;

          // Always respect exclude list (case-folded, see `excludedLower`).
          if (excludedLower.has(methodName.toLowerCase())) continue;

          const tool = this.buildCustomActionTool(
            displayName,
            lowerName,
            methodName,
            methodDef,
            this.hasCollectionReceiver(classInfo),
            registryKey,
          );
          // Two discovered methods differing only in case — e.g. `Refresh`
          // and `refresh` — both lowercase onto the same tool id
          // (`sortMCPTools` orders the catalog but does not dedupe). Keep
          // whichever was declared first and drop the later collision rather
          // than emitting a duplicate tool name (#2638, moved from #2648).
          if (emittedToolNames.has(tool.name)) continue;
          emittedToolNames.add(tool.name);
          tools.push(tool);
        }
      }
    }

    for (const tool of tools) {
      this.toolTargets.set(tool, {
        objectName: displayName,
        action: tool.name.slice(lowerName.length + 1),
        originalName: tool.name,
        registryKey,
      });
    }
    return tools;
  }

  private buildCustomActionTool(
    objectName: string,
    lowerName: string,
    methodName: string,
    methodDef?: MethodDefinition,
    collectionReceiver = false,
    registryKey: string = objectName,
  ): MCPTool {
    const metadata = this.resolveCustomActionMetadata(
      registryKey,
      methodName,
      methodDef,
      collectionReceiver,
    );
    return {
      name: `${lowerName}_${methodName}`.toLowerCase(),
      description:
        readMethodDecoratorConfig(methodDef)?.description ??
        `Execute ${methodName} action on ${objectName}`,
      inputSchema: this.buildInputSchema(
        registryKey,
        methodName,
        ObjectRegistry.getFields(registryKey),
        metadata,
      ),
      outputSchema: this.buildOutputSchema(
        registryKey,
        methodName,
        ObjectRegistry.getFields(registryKey),
      ),
      annotations: mcpToolAnnotations(methodName, metadata),
    };
  }

  private resolveCustomActionMetadata(
    objectName: string,
    action: string,
    method?: MethodDefinition,
    collectionReceiver = false,
  ): CustomActionMetadata {
    return resolveCustomActionMetadata({
      actionName: action,
      method,
      apiConfig: ObjectRegistry.getConfig(objectName).api,
      ...(collectionReceiver ? { defaultScope: 'collection' } : {}),
    });
  }

  private hasCollectionReceiver(classInfo?: RegisteredClass): boolean {
    return (
      !!classInfo && classInfo.constructor.prototype instanceof SmrtCollection
    );
  }

  /**
   * Validate that a custom method exists on a class
   */
  private validateCustomMethod(
    classConstructor: typeof SmrtObject,
    methodName: string,
  ): boolean {
    try {
      // Check if method exists on the prototype
      const prototype = classConstructor.prototype;

      // Check if the method exists and is a function. Dynamic name lookup, so
      // index through a record view of the prototype/constructor.
      if (
        typeof (prototype as unknown as Record<string, unknown>)[methodName] ===
        'function'
      ) {
        return true;
      }

      // Also check static methods
      if (
        typeof (classConstructor as unknown as Record<string, unknown>)[
          methodName
        ] === 'function'
      ) {
        return true;
      }

      return false;
    } catch (error) {
      console.warn(
        `Error validating method ${methodName} on class ${classConstructor.name}:`,
        error,
      );
      return false;
    }
  }

  /** Normalize registry fields for the transport-neutral schema emitter. */
  private toToolFields(
    fields: Map<string, FieldDefinition>,
    generated = false,
  ): ToolFieldMeta[] {
    const input = generated
      ? new Map(
          [...fields].filter(
            ([, field]) => generatedExpression(field) === undefined,
          ),
        )
      : fields;
    return Array.from(input, ([name, field]) => ({
      name,
      type: field.type,
      required: field.required ?? field._meta?.required,
      nullable: field._meta?.nullable === true,
      description:
        typeof field._meta?.description === 'string'
          ? field._meta.description
          : undefined,
      default: field._meta?.default,
      maxLength: field._meta?.maxLength,
      minLength: field._meta?.minLength,
      min: field._meta?.min,
      max: field._meta?.max,
      enum: readFieldEnum(field),
      related: field.related,
    }));
  }

  /**
   * Add the optional STI discriminator branches to write schemas. The legacy
   * branch preserves existing base-class creates that let SMRT pick the base
   * type; an explicit `_meta_type` selects a known child collection below.
   */
  private buildInputSchema(
    objectName: string,
    action: string,
    fields: Map<string, FieldDefinition>,
    customAction?: CustomActionMetadata,
    exposureContext?: RuntimeExposureContext,
  ): ToolJsonSchema {
    const schema = buildToolInputSchema(
      action,
      this.toToolFields(
        new Map([
          ...fields,
          ...Object.entries(ObjectRegistry.getWriteThroughFields(objectName)),
        ]),
        Boolean(ObjectRegistry.getClass(objectName)?.generatedFields),
      ),
      customAction,
      ObjectRegistry.getConfig(objectName).idType,
    );
    if (action !== 'create' && action !== 'update') return schema;

    const catalog = ObjectRegistry.getCreateTargets(
      objectName,
      exposureContext,
    );
    // A create offers only the subtypes whose own `mcp` surface opens create,
    // the same rule `executeAction` applies to the selector.
    const variants = catalog.polymorphic
      ? [
          catalog.base,
          ...catalog.subtypes.filter(
            (target) =>
              action !== 'create' || isCreateOpenOnSurface(target.name, 'mcp'),
          ),
        ].map((target) => ({
          name: target.name,
          discriminator: target.name,
          label: target.label,
        }))
      : [];
    if (variants.length === 0) return schema;

    const properties = {
      ...((schema.properties as Record<string, ToolJsonSchema> | undefined) ??
        {}),
      ...(action === 'create'
        ? {
            createType: {
              type: 'string',
              enum: variants.map((variant) => variant.name),
              description:
                'Optional createType target: ' +
                variants
                  .map((variant) => `${variant.name} (${variant.label})`)
                  .join(', '),
            },
          }
        : {}),
      _meta_type: {
        enum: variants.map((variant) => variant.name),
        type: 'string',
        description:
          'Optional STI discriminator. When provided for create, selects the declared subtype.',
      },
    };
    return finalizeMcpJsonSchema({
      ...schema,
      properties,
      oneOf: [
        {
          not: {
            anyOf: [
              { required: ['_meta_type'] },
              ...(action === 'create' ? [{ required: ['createType'] }] : []),
            ],
          },
        },
        ...variants.map(({ name, discriminator }) => {
          const variantFields = ObjectRegistry.getFields(name);
          return {
            ...(action === 'create'
              ? { not: { required: ['createType'] } }
              : {}),
            properties: {
              ...this.buildFieldSchemaProperties(variantFields),
              _meta_type: { const: discriminator },
            },
            required: [
              '_meta_type',
              ...this.toToolFields(
                variantFields,
                Boolean(ObjectRegistry.getClass(name)?.generatedFields),
              )
                .filter((field) => field.required)
                .map((field) => field.name),
            ],
          };
        }),
        ...(action === 'create'
          ? variants.map(({ name, discriminator }) => ({
              properties: {
                ...this.buildFieldSchemaProperties(
                  ObjectRegistry.getFields(name),
                ),
                createType: { const: discriminator },
                _meta_type: { const: discriminator },
              },
              required: [
                'createType',
                ...this.toToolFields(
                  ObjectRegistry.getFields(name),
                  Boolean(ObjectRegistry.getClass(name)?.generatedFields),
                )
                  .filter((field) => field.required)
                  .map((field) => field.name),
              ],
            }))
          : []),
      ],
    });
  }

  /**
   * Public output schemas follow the actual `toPublicJSON()` boundary: known
   * non-sensitive fields are described, while `additionalProperties` keeps
   * framework/system fields and application transforms honest.
   */
  private buildOutputSchema(
    objectName: string,
    action: string,
    fields: Map<string, FieldDefinition>,
  ): ToolJsonSchema {
    const errorSchema: ToolJsonSchema = {
      type: 'object',
      properties: {
        error: { type: 'object', additionalProperties: true },
      },
      required: ['error'],
    };

    if (!isCrudAction(action)) {
      // Custom action results are deliberately domain-defined and can be any
      // JSON value. MCP structuredContent itself must be object-rooted, so the
      // machine-readable projection carries that value in `data`; legacy text
      // keeps the original public result unchanged.
      return finalizeMcpJsonSchema({
        type: 'object',
        anyOf: [
          {
            type: 'object',
            properties: { data: {} },
            required: ['data'],
          },
          { $ref: '#/$defs/error' },
        ],
        $defs: { error: errorSchema },
      });
    }

    const itemSchema = this.buildPublicItemSchema(objectName, fields);

    if (action === 'list') {
      return finalizeMcpJsonSchema({
        type: 'object',
        anyOf: [
          {
            type: 'object',
            properties: {
              data: {
                type: 'array',
                items: { $ref: '#/$defs/publicItem' },
              },
              meta: {
                type: 'object',
                properties: {
                  total: { type: 'integer', minimum: 0 },
                  limit: { type: 'integer', minimum: 0 },
                  offset: { type: 'integer', minimum: 0 },
                  count: { type: 'integer', minimum: 0 },
                },
                required: ['total', 'limit', 'offset', 'count'],
              },
            },
            required: ['data', 'meta'],
          },
          { $ref: '#/$defs/error' },
        ],
        $defs: { publicItem: itemSchema, error: errorSchema },
      });
    }

    if (action === 'delete') {
      return finalizeMcpJsonSchema({
        type: 'object',
        anyOf: [
          {
            type: 'object',
            properties: {
              success: { const: true },
              message: { type: 'string' },
            },
            required: ['success', 'message'],
          },
          { $ref: '#/$defs/error' },
        ],
        $defs: { error: errorSchema },
      });
    }

    // A write answers a caller without `.read` a receipt (`writeReceipt`): the
    // id and the fields sent, which carries no `_meta_type`.
    const receipt: ToolJsonSchema = {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: true,
    };
    const needsReceipt = action !== 'get' && 'oneOf' in itemSchema;
    return finalizeMcpJsonSchema({
      type: 'object',
      anyOf: [
        itemSchema,
        ...(needsReceipt ? [receipt] : []),
        { $ref: '#/$defs/error' },
      ],
      $defs: { error: errorSchema },
    });
  }

  private buildPublicItemSchema(
    objectName: string,
    fields: Map<string, FieldDefinition>,
  ): ToolJsonSchema {
    const properties = this.buildFieldSchemaProperties(fields, true);

    const catalog = ObjectRegistry.getCreateTargets(objectName);
    const variants = catalog.polymorphic
      ? [catalog.base, ...catalog.subtypes].map((target) => ({
          name: target.name,
          discriminator: target.name,
        }))
      : [];
    if (variants.length > 0) {
      return {
        oneOf: variants.map(({ name, discriminator }) => ({
          type: 'object',
          properties: {
            ...this.buildFieldSchemaProperties(
              ObjectRegistry.getFields(name),
              true,
            ),
            _meta_type: { const: discriminator },
          },
          required: ['_meta_type'],
          additionalProperties: true,
        })),
      };
    }

    return { type: 'object', properties, additionalProperties: true };
  }

  private buildFieldSchemaProperties(
    fields: Map<string, FieldDefinition>,
    publicOnly = false,
  ): Record<string, ToolJsonSchema> {
    const properties: Record<string, ToolJsonSchema> = {};
    for (const [name, field] of fields) {
      if (!publicOnly && generatedExpression(field) !== undefined) continue;
      if (
        publicOnly &&
        (field._meta?.sensitive === true || field._meta?.transient === true)
      ) {
        continue;
      }
      const [toolField] = this.toToolFields(new Map([[name, field]]));
      if (!toolField) continue;
      properties[name] = { ...fieldTypeToJsonSchema(toolField) };
    }
    return properties;
  }

  /**
   * Handle MCP tool calls
   */
  async handleToolCall(request: MCPRequest): Promise<MCPResponse> {
    const { name, arguments: args } = request.params;

    try {
      const cookbook = getCookbookToolService();
      const context = {
        surface: 'mcp' as const,
        tenantId: this.context.tenantId,
        userId: this.context.user?.id,
      };
      const recipeName = COOKBOOK_TOOL_NAMES.find(
        (candidate) => candidate === name,
      );
      if (cookbook && recipeName) {
        // The service audits refused calls as well as accepted ones; never
        // bypass its authority boundary just because the caller cannot list it.
        const result = await cookbook.invoke(recipeName, args, context);
        return {
          content: [{ type: 'text', text: result.summary }],
          structuredContent: result,
        };
      }
      // Check if tool exists
      const availableTools = await this.generateTools();
      const tool = availableTools.find((candidate) => candidate.name === name);

      if (!tool) {
        for (const [key, info] of ObjectRegistry.getGeneratedClasses()) {
          if (
            info.generatedFields?.error &&
            name.startsWith(`${info.name.toLowerCase()}_`)
          ) {
            ObjectRegistry.assertGeneratedAncestry(key);
          }
        }
        throw new Error(`Unknown tool: ${name}`);
      }

      const { objectName, action } = this.toolTarget(tool);

      // The exact registration that generated the tool, never another
      // class that shares its simple name (#3490).
      const owner = this.toolClass(tool);
      if (!owner) {
        throw new Error(`Object type '${objectName}' not found`);
      }
      const { key: actualObjectName, classInfo } = owner;

      // Get or create collection
      const collection = await this.getCollection(actualObjectName, classInfo);

      // Execute the action
      const result = await this.executeAction(
        collection,
        action,
        args,
        actualObjectName,
        tool.annotations?.readOnlyHint === true,
      );
      const publicResult = this.toJsonValue(result);
      const structuredContent = this.toStructuredContent(action, publicResult);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(publicResult, null, 2),
          },
        ],
        structuredContent,
      };
    } catch (error) {
      if (error instanceof CustomActionFailureError) {
        const structuredContent = { error: error.failure };
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(structuredContent),
            },
          ],
          isError: true,
          structuredContent,
          _meta: {
            [SMRT_CUSTOM_ACTION_ERROR_METADATA_KEY]: error.failure,
          },
        };
      }
      const publicError = normalizePublicToolError(error);
      const message =
        publicError?.message ??
        (error instanceof Error ? error.message : 'Unknown error');
      return {
        content: [
          {
            type: 'text',
            text: `Error: ${message}`,
          },
        ],
        isError: true,
        structuredContent: { error: publicError ?? { message } },
      };
    }
  }

  /** Whether a visible tool has explicitly opted into durable task execution. */
  async supportsTaskTool(name: string): Promise<boolean> {
    return (
      (await this.resolveTaskAction(name, { id: '__mcp_task_probe__' })) !==
      null
    );
  }

  /**
   * Create a durable MCP task for an explicitly enabled item custom action.
   * The caller is responsible for checking the client's extension capability
   * before exposing this result on the wire.
   */
  async createTask(request: MCPRequest): Promise<MCPResponse> {
    if (!this.context.taskStore) {
      throw new Error(
        'MCP Tasks is enabled but no durable task store is configured',
      );
    }
    const resolved = await this.resolveTaskAction(
      request.params.name,
      request.params.arguments,
    );
    if (!resolved) {
      throw new Error(
        `MCP task execution is not enabled for tool: ${request.params.name}`,
      );
    }
    this.requireToolPermission(
      resolved.objectName,
      resolved.methodName,
      resolved.readOnly,
    );
    await this.requireTaskRow(resolved);
    const task = await this.context.taskStore.createTask({
      objectType: resolved.objectType,
      objectId: resolved.objectId,
      method: resolved.methodName,
      invocationArgs: resolved.invocationArgs,
      tenantId: this.context.tenantId ?? null,
    });
    return {
      content: [],
      structuredContent: {},
      resultType: 'task',
      ...task,
    };
  }

  /**
   * Whether the caller holds, now, what starting a stored task needs: the
   * permission of the tool that runs it, and that of the row's own model. A
   * task server asks before it answers for, resumes or cancels the task. A
   * task whose row is gone is decided by the tool's permission alone.
   *
   * @param toolName - The generated tool for the class and method the task runs
   * @param objectId - The id of the row it runs on
   */
  async mayAccessTask(toolName: string, objectId: string): Promise<boolean> {
    const tool = (await this.generateTools()).find(
      (candidate) => candidate.name === toolName,
    );
    const owner = tool && this.toolClass(tool);
    if (!owner) return false;
    const task = {
      objectId,
      objectName: owner.key,
      methodName: await this.permissionActionOf(
        owner.key,
        this.toolTarget(tool).action,
      ),
      readOnly: tool.annotations?.readOnlyHint === true,
    };
    try {
      this.requireToolPermission(
        task.objectName,
        task.methodName,
        task.readOnly,
      );
      await this.requireTaskRow(task, true);
      return true;
    } catch (error) {
      if (error instanceof RequestPrincipalRefusal) return false;
      throw error;
    }
  }

  /**
   * Decide a task for the row it runs on, as the tool's direct call does.
   * Only a row of a subtype is decided again, so only a model with one loads
   * its row here.
   *
   * @param stored - The task exists already: its row is looked up whether or
   *   not the caller may read it, and may be gone
   */
  private async requireTaskRow(
    task: {
      objectId: string;
      objectName: string;
      methodName: string;
      readOnly: boolean;
    },
    stored = false,
  ): Promise<void> {
    const { objectName, methodName, readOnly } = task;
    if (!this.toolPermissions()) return;
    if (ObjectRegistry.getDescendants(objectName).length === 0) return;
    const classInfo = ObjectRegistry.getClass(objectName);
    if (!classInfo) throw new Error('Object not found');
    const collection = await this.getCollection(objectName, classInfo);
    const row = await this.inToolTenancy(
      objectName,
      methodName,
      readOnly,
      () => collection.get(task.objectId),
      !stored,
    );
    if (!row) {
      if (stored) return;
      throw new Error('Object not found');
    }
    this.requireToolPermission(objectName, methodName, readOnly, row);
  }

  private async resolveTaskAction(
    toolName: string,
    args: ToolArgs,
  ): Promise<{
    objectType: string;
    objectId: string;
    /** Registry key of the tool's model. */
    objectName: string;
    /** The tool declares the effect `read`. */
    readOnly: boolean;
    methodName: string;
    invocationArgs: unknown[];
  } | null> {
    const tools = await this.generateTools();
    const tool = tools.find((candidate) => candidate.name === toolName);
    if (!tool) return null;
    const { action } = this.toolTarget(tool);
    if (isCrudToolAction(action)) {
      return null;
    }
    const owner = this.toolClass(tool);
    if (!owner) return null;
    const { key: objectName, classInfo } = owner;
    const mcpConfig = ObjectRegistry.getConfig(objectName).mcp;
    const configuredTasks =
      typeof mcpConfig === 'object' ? mcpConfig.tasks : undefined;
    if (
      configuredTasks !== true &&
      (!Array.isArray(configuredTasks) ||
        !configuredTasks.some(
          (method) => method.toLowerCase() === action.toLowerCase(),
        ))
    ) {
      return null;
    }

    // The action must already be visible through the normal MCP surface. This
    // keeps `tasks: true` from silently widening a class's configured tool set.
    if (!tools.some((tool) => tool.name === toolName)) return null;

    const [resolvedMethodName, method] = resolveCustomActionMethod(
      await ObjectRegistry.getAllMethods(objectName),
      action,
    );
    const methodName = method
      ? resolvedMethodName
      : resolveRuntimeMethodName(classInfo.constructor, action);
    const metadata = this.resolveCustomActionMetadata(
      objectName,
      methodName,
      method,
      this.hasCollectionReceiver(classInfo),
    );
    // Jobs refuse an unmarked method, so offer no task for one. A manifest
    // stub carries no marks and cannot be judged here; the job store decides.
    if (
      ObjectRegistry.hasRuntimeConstructor(objectName) &&
      !isBackgroundEligibleMethod(classInfo.constructor, methodName)
    ) {
      warnUnmarkedTask(classInfo.qualifiedName || objectName, methodName);
      return null;
    }
    // TaskRunner preserves the canonical persisted-object hydration invariant.
    // Collection/static receivers do not have that target and intentionally do
    // not claim Tasks support until a separate durable receiver contract exists.
    if (
      !metadata.idRequired ||
      metadata.isStatic ||
      typeof args.id !== 'string'
    ) {
      return null;
    }
    return {
      objectType: classInfo.qualifiedName || objectName,
      objectId: args.id,
      objectName,
      readOnly: tool.annotations?.readOnlyHint === true,
      methodName,
      invocationArgs: buildTaskActionInvocationArgs(metadata, args),
    };
  }

  /** Convert runtime values to the JSON values MCP structuredContent permits. */
  private toJsonValue(value: unknown): unknown {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? null : JSON.parse(serialized);
  }

  /** Build the MCP-required object root without changing legacy text payloads. */
  private toStructuredContent(
    action: string,
    publicResult: unknown,
  ): Record<string, unknown> {
    if (!isCrudToolAction(action)) {
      return { data: publicResult };
    }
    if (
      publicResult === null ||
      typeof publicResult !== 'object' ||
      Array.isArray(publicResult)
    ) {
      throw new Error(`Expected object result for MCP ${action} action`);
    }
    return publicResult as Record<string, unknown>;
  }

  /**
   * Get or create collection for an object
   */
  private getCollection(
    objectName: string,
    classInfo: RegisteredClass,
  ): Promise<SmrtCollection<SmrtObject>> {
    return this.host.getCollection(objectName, classInfo);
  }

  async defaultGetCollection(
    objectName: string,
    classInfo: RegisteredClass,
  ): Promise<SmrtCollection<SmrtObject>> {
    if (classInfo.generatedFields?.error) throw classInfo.generatedFields.error;
    if (!this.collections.has(objectName) && !classInfo.collectionConstructor) {
      // A model that declares no collection class gets the registry's
      // default one, exactly as generated REST routes do.
      this.collections.set(
        objectName,
        await ObjectRegistry.getCollection(
          classInfo.qualifiedName || objectName,
          { ai: this.context.ai, db: this.context.db } as Parameters<
            typeof ObjectRegistry.getCollection
          >[1],
        ),
      );
    }
    if (!this.collections.has(objectName)) {
      // Ensure we have a valid collection constructor
      if (
        !classInfo.collectionConstructor ||
        typeof classInfo.collectionConstructor !== 'function'
      ) {
        throw new Error(
          `No valid collection constructor found for ${objectName}`,
        );
      }

      const collection = new classInfo.collectionConstructor({
        ai: this.context.ai,
        db: this.context.db,
      });

      // Verify the collection is actually a SmrtCollection instance
      if (!(collection instanceof SmrtCollection)) {
        throw new Error(
          `Collection for ${objectName} must extend SmrtCollection`,
        );
      }

      // Initialize the collection (database setup, etc.)
      await collection.initialize();

      this.collections.set(objectName, collection);
    }
    const collection = this.collections.get(objectName);
    if (!collection) {
      throw new Error(`Collection for ${objectName} not found`);
    }
    return collection;
  }

  /**
   * Serialize a tool-response payload, excluding sensitive fields (#1540).
   * Recurses through arrays and plain objects so a SmrtObject nested inside a
   * custom-action result (e.g. `{ item }`) is also stripped — `JSON.stringify`
   * would otherwise call its `toJSON()`. Non-plain instances (Date, etc.) and
   * primitives pass through unchanged; a cycle guard prevents infinite loops.
   */
  private toPublicData(
    value: unknown,
    seen: WeakSet<object> = new WeakSet(),
    options: PublicJsonOptions = this.getPublicJsonOptions(),
  ): unknown {
    if (value === null || typeof value !== 'object') return value;
    // The serialiser the value's class provides, never an instance property.
    const serialize = publicSerializerOf(value);
    if (serialize) return serialize(options);
    if (Array.isArray(value)) {
      if (seen.has(value)) return value;
      seen.add(value);
      return value.map((entry) => this.toPublicData(entry, seen, options));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    if (seen.has(value)) return value;
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = this.toPublicData(entry, seen, options);
    }
    return out;
  }

  private getPublicJsonOptions(): PublicJsonOptions {
    return { permissions: this.context.permissions };
  }

  /**
   * Execute action on collection
   */
  /**
   * Fail-closed authorization for tool calls (#1540). Mutating tools
   * (create/update/delete + custom actions) require an authenticated principal
   * (`context.user`) unless the object opts out via `@smrt({ api: { public } })`.
   * Reads are allowed when `public` is `true` or `'read'`; the permission of
   * any other call is {@link requireToolPermission}'s.
   */
  private requireToolAuth(
    objectName: string | undefined,
    mutating: boolean,
  ): void {
    const apiConfig = objectName
      ? ObjectRegistry.getConfig(objectName)?.api
      : undefined;
    const publicAccess =
      apiConfig && typeof apiConfig === 'object'
        ? (apiConfig as { public?: boolean | 'read' }).public
        : undefined;

    if (publicAccess === true) return;
    if (publicAccess === 'read' && !mutating) return;
    if (!this.context.user) {
      throw new Error('Authentication required');
    }
  }

  /**
   * The permissions tools are decided by: the caller's, none when the host
   * supplied none, or `undefined` for the trusted operator of this process.
   */
  private toolPermissions(): Iterable<string> | undefined {
    return this.context.trustedOperator === true
      ? undefined
      : (this.context.permissions ?? []);
  }

  /**
   * A tool needs the permission the model's routes need
   * (`assertToolPermission`), decided before any lookup, and again for the
   * `row` an update, delete or item action loaded.
   */
  private requireToolPermission(
    objectName: string | undefined,
    action: string,
    readOnly = false,
    row?: object,
  ): void {
    const permissions = this.toolPermissions();
    if (!objectName || !permissions) return;
    assertToolPermission({
      model: objectName,
      action,
      readOnly,
      permissions,
      ...(row ? { row } : {}),
    });
  }

  /**
   * The action a tool's permission is named after. A tool name is lowercased,
   * so a custom action's is its method's name as declared.
   */
  private async permissionActionOf(
    objectName: string | undefined,
    action: string,
  ): Promise<string> {
    if (!objectName || isCrudToolAction(action)) return action;
    const [methodName, method] = resolveCustomActionMethod(
      await ObjectRegistry.getAllMethods(objectName),
      action,
    );
    return method
      ? methodName
      : resolveRuntimeMethodName(
          ObjectRegistry.getClass(objectName)?.constructor,
          action,
        );
  }

  /** Whether the caller of a write may read the row it names. */
  private mayReadWritten(row: object, model: string | undefined): boolean {
    return toolMayReadRow({ model, row, permissions: this.toolPermissions() });
  }

  /** A create's or update's answer: the row, or a receipt without `.read`. */
  private toWriteResult(
    row: object,
    sent: Record<string, unknown>,
    model: string | undefined,
  ): unknown {
    return this.mayReadWritten(row, model)
      ? this.toPublicData(row)
      : writeReceipt(row, sent, this.getPublicJsonOptions());
  }

  /**
   * Whether the caller of a create may replace the stored row it matched, asked
   * as an update of that row through the same model. The trusted operator's
   * create is an in-process one.
   */
  private replaceDecisionOf(
    model: string | undefined,
  ): MayReplaceRow | undefined {
    const permissions = this.toolPermissions();
    if (!permissions) return undefined;
    return (row) =>
      model
        ? toolMayReplaceRow({
            model,
            row,
            permissions,
            tenantId: this.context.tenantId,
          })
        : false;
  }

  private async executeAction(
    collection: SmrtCollection<SmrtObject>,
    action: string,
    args: ToolArgs,
    objectName?: string,
    readOnly = false,
  ): Promise<unknown> {
    let targetCollection = collection;
    let targetObjectName = objectName;
    const mutating = action !== 'list' && action !== 'get';
    const permissionAction = await this.permissionActionOf(objectName, action);
    if (action === 'create' && objectName) {
      // The tool's own model first; a subtype it creates is asked below.
      this.requireToolAuth(objectName, mutating);
      this.requireToolPermission(objectName, permissionAction);
      const target = ObjectRegistry.resolveCreateTarget(objectName, args, {
        surface: 'mcp',
        tenantId: this.context.tenantId,
      });
      // A subtype whose own surface closes create is not a target here.
      assertCreateTargetSurface(objectName, target, 'mcp');
      args = target.data;
      if (target.collectionName !== objectName) {
        const classInfo = ObjectRegistry.getClass(target.name);
        if (!classInfo)
          throw new Error(`Create target '${target.name}' is not registered`);
        targetCollection = await this.getCollection(
          target.collectionName,
          classInfo,
        );
      }
      targetObjectName = target.collectionName;
    }

    this.requireToolAuth(targetObjectName, mutating);
    this.requireToolPermission(targetObjectName, permissionAction, readOnly);

    // Fail-closed tenant context (#1554), decided by the request tenancy of
    // the tool's model (#5375): the tenancy it has now, the STI members the
    // tool serves, the context's tenant or explicit cross-tenant grant. A
    // tenant-scoped model refuses a call with neither; the bound decision
    // holds every collection call of the tool.
    const run = () =>
      this.runAction(
        targetCollection,
        action,
        args,
        targetObjectName,
        objectName,
        readOnly,
      );
    return targetObjectName
      ? this.inToolTenancy(targetObjectName, action, readOnly, run)
      : run();
  }

  /** Run `fn` in the request tenancy of a tool on `model` (#5375). */
  private inToolTenancy<T>(
    model: string,
    action: string,
    readOnly: boolean,
    fn: () => Promise<T>,
    /** Leave out the rows of subtypes the caller may not read. */
    asReader = true,
  ): Promise<T> {
    const permissions = asReader ? this.toolPermissions() : undefined;
    const modelScope = this.resolveClassScope(ObjectRegistry.getAllClasses());
    return runToolInRequestTenancy(
      {
        model,
        action,
        principal: {
          tenantId: this.context.tenantId,
          allowCrossTenant: this.context.allowCrossTenant,
          userId: this.context.user?.id,
          // A family member that is not public is served through its base
          // only to a caller with a principal, as its own tool would be.
          authenticated: !!this.context.user,
        },
        readOnly,
        ...(permissions ? { readPermissions: permissions } : {}),
        ...(modelScope
          ? {
              modelScope: new Set(
                [...modelScope].map((info) => info.qualifiedName || info.name),
              ),
            }
          : {}),
      },
      fn,
    );
  }

  /**
   * Derive the set of tenant-scoped object names (lowercased simple names) from
   * a generated tool list, for the emitted runtime template's tenant gate
   * (#1554). Tool names are `objectname_action`.
   *
   * Detection uses ONLY tenancy's `isTenantScopedClass` (the authoritative
   * source the interceptor uses; covers `@TenantScoped`), consulted via an
   * optional dynamic import. We deliberately do NOT fall back to core's
   * `ObjectRegistry.isTenantScoped`: a `@smrt({ tenantScoped })` model can exist
   * in an app that has NOT installed `@happyvertical/smrt-tenancy`, and emitting
   * the static `import { runTenantScopedEntryPoint } from '@happyvertical/smrt-tenancy'`
   * gate for it would crash the generated server at import time. When tenancy is
   * absent there is also nothing to enforce, so emitting no gate is correct.
   */
  private async tenantScopedObjectNames(tools: MCPTool[]): Promise<string[]> {
    let isTenantScopedClass: ((name: string) => boolean) | undefined;
    try {
      // Passed as a function argument so neither TypeScript's declaration
      // emit (TS2307 — core deliberately does not depend on tenancy) nor a
      // bundler resolves this optional sibling package: a local constant is
      // folded into a literal `import()` in dist, which a consumer's Vite
      // import analysis then fails to resolve.
      const tenancy = (await importOptionalDependency(
        '@happyvertical/smrt-tenancy',
        'Install @happyvertical/smrt-tenancy to gate tenant-scoped tools.',
      )) as { isTenantScopedClass?: (name: string) => boolean };
      isTenantScopedClass = tenancy.isTenantScopedClass;
    } catch {
      isTenantScopedClass = undefined;
    }

    // No tenancy package installed → no gate can run, emit none.
    if (typeof isTenantScopedClass !== 'function') return [];

    const scoped = new Set<string>();
    for (const tool of tools) {
      const { objectName } = this.toolTarget(tool);
      if (!objectName) continue;
      // The emitted gate keys by tool prefix; scoping is decided for the
      // exact generating class (#3490).
      const owner = this.toolClass(tool);
      if (owner) {
        if (isTenantScopedClass(owner.key))
          scoped.add(objectName.toLowerCase());
        continue;
      }
      // No recorded registration: fail closed on any same-named class.
      for (const [key, info] of ObjectRegistry.getAllClasses()) {
        const simpleName = info.name || key;
        if (
          simpleName.toLowerCase() === objectName.toLowerCase() &&
          isTenantScopedClass(key)
        ) {
          scoped.add(simpleName.toLowerCase());
        }
      }
    }
    return Array.from(scoped);
  }

  /**
   * Whether a catalog contains a tenant-scoped class for cache isolation.
   *
   * Unlike the emitted runtime tenant gate, cache visibility must also fail
   * closed for core-declared `@smrt({ tenantScoped })` models when the optional
   * tenancy package is not installed. The registry covers that form, while
   * `tenantScopedObjectNames()` covers the tenancy-owned decorator form.
   */
  async hasTenantScopedTools(tools: MCPTool[]): Promise<boolean> {
    if ((await this.tenantScopedObjectNames(tools)).length > 0) return true;

    for (const tool of tools) {
      const owner = this.toolClass(tool);
      if (owner) {
        if (ObjectRegistry.isTenantScoped(owner.key)) return true;
        continue;
      }
      // No recorded registration: fail closed on any same-named class.
      const { objectName } = this.toolTarget(tool);
      if (!objectName) continue;
      for (const [key, info] of ObjectRegistry.getAllClasses()) {
        const simpleName = info.name || key;
        if (
          simpleName.toLowerCase() === objectName.toLowerCase() &&
          ObjectRegistry.isTenantScoped(key)
        ) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Execute a resolved MCP action (CRUD or custom) against a collection. Always
   * invoked inside the tenant gate established by {@link executeAction}.
   */
  private async runAction(
    collection: SmrtCollection<SmrtObject>,
    action: string,
    args: ToolArgs,
    objectName?: string,
    /** The tool's own model, when `objectName` is a subtype it creates. */
    routeModel?: string,
    /** The tool declares the effect `read`. */
    readOnly = false,
  ): Promise<unknown> {
    switch (action) {
      case 'list': {
        // Args arrive as untyped JSON; narrow each query field at this
        // boundary. `where`/`orderBy` are passed through to the collection's
        // typed query API.
        // #2367: one shared bounds parser instead of `x || 50` — which turned a
        // deliberate `limit: 0` into 50 — and instead of trusting the arg to be
        // a number at all: MCP args are untyped JSON, so `limit: "abc"` reached
        // the driver as `LIMIT NaN`. Malformed bounds now throw a 400-typed
        // error the MCP error path reports as a tool failure.
        const listOptions: Parameters<typeof collection.list>[0] = {
          limit: resolveListLimit(args.limit),
          offset: resolveListOffset(args.offset),
        };

        // A filter or ordering may name only fields this caller may read: the
        // same permissions the rows are projected with. The count below uses
        // the same filter.
        assertQueryAccess(
          objectName,
          { where: args.where, orderBy: args.orderBy },
          this.getPublicJsonOptions(),
        );
        if (objectName) {
          await toolMayReadLinkedLabel({
            model: objectName,
            permissions: this.toolPermissions(),
            where: args.where,
            orderBy: args.orderBy,
          });
        }

        if (args.where) {
          listOptions.where = args.where as (typeof listOptions)['where'];
        }

        // #2367: page deterministically when the caller supplies no ordering.
        // LIMIT/OFFSET with no ORDER BY is not pagination — PostgreSQL may
        // return rows in any order and choose a different one per query, so
        // successive pages repeat and skip rows.
        listOptions.orderBy = args.orderBy
          ? (args.orderBy as string | string[])
          : this.resolveDefaultListOrderBy(objectName);

        const results = await collection.list(listOptions);
        const total = await collection.count({
          where: (args.where as (typeof listOptions)['where']) || {},
        });

        return {
          data: results.map((result) => this.toPublicData(result)),
          meta: {
            total,
            limit: listOptions.limit,
            offset: listOptions.offset,
            count: results.length,
          },
        };
      }

      case 'get': {
        // An identifier is a non-empty string; any other value is refused
        // before it can be read as a filter.
        const filter = requireIdentifierArgument(
          args,
          ['id', 'slug'],
          'Either id or slug is required',
        );
        const item = await collection.get(filter);

        if (!item) {
          throw new Error('Object not found');
        }

        return this.serializeGetResult(objectName, item);
      }

      case 'create': {
        // Tool arguments set fields the caller may write and nothing else:
        // server-managed keys and service options are skipped, a protected
        // field with a value is refused (the rule of REST, #5195).
        const createData: Record<string, unknown> = prepareWriteInput(
          objectName,
          args,
        );
        // Create input names declared fields and settable accessors only.
        if (objectName) assertCreateInput(objectName, createData, collection);
        const sent = structuredClone(createData);
        // Server-set ownership context (not caller-controlled).
        if (this.context.user) {
          createData.created_by = this.context.user.id;
          createData.owner_id = this.context.user.id;
        }

        const newItem = await createForRequest(
          collection,
          createData,
          this.replaceDecisionOf(routeModel ?? objectName),
        );

        // The row's own model is asked too: a subtype created through its base
        // is answered to a reader of both.
        return this.toWriteResult(newItem, sent, routeModel ?? objectName);
      }

      case 'update': {
        const id = requireIdentifierArgument(
          args,
          ['id'],
          'ID is required for update',
        );

        const existing = await collection.get(id);
        if (!existing) {
          throw new Error('Object not found');
        }
        this.requireToolPermission(objectName, action, false, existing);

        // A protected field is compared with the loaded row: an unchanged
        // value is accepted, a changed one refused. Server-managed keys
        // (incl. `id`) are skipped.
        const updateData = prepareWriteInput(
          objectName,
          args,
          existing,
          this.mayReadWritten(existing, objectName) &&
            this.getPublicJsonOptions(),
        );
        const sent = structuredClone(updateData);
        await writeForRequest(
          existing,
          this.replaceDecisionOf(objectName),
          () =>
            collection.withAuditMutation(existing, 'updated', async (bound) => {
              // Arguments set declared fields and settable accessors only.
              applyUpdateInput(bound, updateData, objectName);

              // Add user context. `updated_by` is a server-set audit column, not a
              // declared model field, so assign it through a record view.
              if (this.context.user) {
                (bound as unknown as Record<string, unknown>).updated_by =
                  this.context.user.id;
              }

              await bound.save();
            }),
        );

        return this.toWriteResult(existing, sent, objectName);
      }

      case 'delete': {
        const id = requireIdentifierArgument(
          args,
          ['id'],
          'ID is required for delete',
        );

        const toDelete = await collection.get(id);
        if (!toDelete) {
          throw new Error('Object not found');
        }
        this.requireToolPermission(objectName, action, false, toDelete);

        await collection.delete(id);

        return { success: true, message: 'Object deleted successfully' };
      }

      default: {
        // Handle custom actions. The method may return a SmrtObject (or array),
        // so serialize through toPublicData to strip sensitive fields (#1540).
        const result = await this.executeCustomAction(
          collection,
          action,
          args,
          objectName,
          readOnly,
        );
        return this.toPublicData(result);
      }
    }
  }

  private getSerializerReference(
    objectName: string | undefined,
  ): ApiSerializerReference | undefined {
    if (!objectName) return undefined;
    const mcp = ObjectRegistry.getConfig(objectName)?.mcp;
    return mcp && typeof mcp === 'object' ? mcp.serializers?.get : undefined;
  }

  private async serializeGetResult(
    objectName: string | undefined,
    item: SmrtObject,
  ): Promise<unknown> {
    const reference = this.getSerializerReference(objectName);
    if (!reference) return this.toPublicData(item);
    const cacheKey = `${objectName ?? ''}\u0000${reference.importPath}\u0000${reference.exportName}`;
    let serializerPromise = this.getSerializers.get(cacheKey);
    if (!serializerPromise) {
      serializerPromise = resolveMcpGetSerializer(reference, {
        parentUrl: import.meta.url,
        ownerRegistryKey: objectName,
      });
      this.getSerializers.set(cacheKey, serializerPromise);
    }
    const serializer = await serializerPromise;
    const options = this.getPublicJsonOptions();
    return this.toPublicData(
      await serializer(item, options),
      new WeakSet(),
      options,
    );
  }

  private runtimeGetSerializers(
    tools: MCPTool[],
  ): Record<string, ApiSerializerReference> {
    const serializers: Record<string, ApiSerializerReference> = {};
    for (const tool of tools) {
      const target = this.toolTarget(tool);
      if (target.action !== 'get') continue;
      const owner = this.toolClass(tool);
      const reference = this.getSerializerReference(owner?.key);
      if (reference) serializers[tool.name] = reference;
    }
    return serializers;
  }

  /**
   * Execute a custom action on a collection/object
   */
  private async executeCustomAction(
    collection: SmrtCollection<SmrtObject>,
    action: string,
    args: ToolArgs,
    objectName?: string,
    readOnly = false,
  ): Promise<unknown> {
    // The row a custom action runs on is named by a string id, like every
    // other tool's.
    const id = identifierArgument(args, 'id');
    const [methodName, methodDef] = objectName
      ? resolveCustomActionMethod(
          await ObjectRegistry.getAllMethods(objectName),
          action,
        )
      : [action, undefined];
    const metadata = this.resolveCustomActionMetadata(
      objectName ?? '',
      methodName,
      methodDef,
      objectName
        ? this.hasCollectionReceiver(ObjectRegistry.getClass(objectName))
        : false,
    );
    const methodArgs = buildCustomActionInvocationArgs(metadata, args);

    try {
      if (methodDef && metadata.idRequired && !id) {
        throw new Error(`ID is required for custom action '${action}'`);
      }
      if (!metadata.idRequired && id && methodDef) {
        throw new Error(
          `Custom action '${action}' is collection-scoped and does not accept an ID`,
        );
      }

      // If an ID is provided, get the specific object and call the method on it
      if (id) {
        const object = await collection.get(id);
        if (!object) {
          throw new Error('Object not found');
        }
        this.requireToolPermission(objectName, methodName, readOnly, object);

        // Custom action names are resolved dynamically, so index the instance
        // through a record view and narrow the value to a callable after the
        // `typeof === 'function'` guard.
        const objectWithMethods = object as unknown as Record<string, unknown>;
        const objectMethod = objectWithMethods[methodName];
        if (typeof objectMethod === 'function') {
          // `.call(object, …)` preserves the receiver binding of the original
          // member call (`object[action](…)`) — the method relies on `this`.
          const result = await (objectMethod as InstanceCallable).call(
            object,
            ...methodArgs,
          );
          const failure = normalizeCustomActionFailure(result);
          if (failure) throw new CustomActionFailureError(failure);
          return result;
        } else {
          throw new Error(
            `Method '${methodName}' not found on object instance`,
          );
        }
      } else if (metadata.isStatic && objectName) {
        const classInfo = ObjectRegistry.getClass(objectName);
        // Manifest-backed collection entries retain a stub model constructor;
        // generated registration binds their executable collection separately.
        // Keep model statics first when both receivers define the action.
        const classConstructor = [
          classInfo?.constructor,
          classInfo?.collectionConstructor,
        ].find(
          (receiver) =>
            typeof (
              receiver as unknown as Record<string, unknown> | undefined
            )?.[methodName] === 'function',
        );
        const classMethod = (
          classConstructor as unknown as Record<string, unknown> | undefined
        )?.[methodName];
        if (typeof classMethod !== 'function') {
          throw new Error(
            `Static method '${methodName}' not found on ${objectName}`,
          );
        }
        const result = await (classMethod as InstanceCallable).call(
          classConstructor,
          ...methodArgs,
        );
        const failure = normalizeCustomActionFailure(result);
        if (failure) throw new CustomActionFailureError(failure);
        return result;
      } else {
        // No ID provided, try to call the method on the collection
        const collectionMethod = (
          collection as unknown as Record<string, unknown>
        )[methodName];
        if (typeof collectionMethod === 'function') {
          // `.call(collection, …)` preserves the receiver binding of the
          // original member call (`collection[action](…)`).
          const result = await (collectionMethod as InstanceCallable).call(
            collection,
            ...methodArgs,
          );
          const failure = normalizeCustomActionFailure(result);
          if (failure) throw new CustomActionFailureError(failure);
          return result;
        } else {
          throw new Error(
            `Method '${methodName}' not found on collection. For object-specific actions, provide an 'id' parameter.`,
          );
        }
      }
    } catch (error) {
      if (
        error instanceof CustomActionFailureError ||
        error instanceof RequestPrincipalRefusal
      ) {
        throw error;
      }
      throw new Error(
        `Failed to execute custom action '${action}': ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Generate MCP server info
   */
  getServerInfo() {
    return {
      name: this.config.server?.name,
      version: this.config.server?.version,
      description: this.config.description,
    };
  }

  /**
   * Generate complete MCP server with stdio transport
   *
   * Creates a runnable Node.js script that exposes SMRT objects as MCP tools.
   * The generated server includes:
   * - Stdio transport integration
   * - Tool registration from ObjectRegistry
   * - Error handling and logging
   * - Graceful shutdown
   *
   * @param options - Server generation options
   * @returns Promise that resolves when all files are written
   *
   * @example
   * ```typescript
   * const generator = new MCPGenerator({
   *   name: 'my-app',
   *   version: '1.0.0'
   * });
   *
   * await generator.generateServer({
   *   outputPath: '.smrt/mcp-server/index.js',
   *   serverName: 'my-app-mcp',
   *   debug: true
   * });
   * ```
   */
  async generateServer(
    options: {
      /**
       * Path to output server file (relative or absolute).
       *
       * The extension decides the emitted language: `.ts`/`.mts`/`.cts` keep
       * the generated TypeScript, anything else is transpiled to JavaScript so
       * plain `node <path>` runs it (#2279).
       */
      outputPath?: string;

      /** Server name for configuration */
      serverName?: string;

      /** Server version */
      serverVersion?: string;

      /** Enable debug logging */
      debug?: boolean;

      /** Generate Claude Desktop configuration example */
      generateClaudeConfigFile?: boolean;

      /** Generate README documentation */
      generateReadme?: boolean;

      /** Generate modular directory structure (tools/, handlers/, config) */
      modular?: boolean;
    } = {},
  ): Promise<void> {
    const {
      outputPath = '.smrt/mcp-server/index.js',
      serverName = this.config.name || 'smrt-mcp-server',
      serverVersion = this.config.version || '1.0.0',
      debug = false,
      generateClaudeConfigFile = false,
      generateReadme = false,
      modular = false,
    } = options;

    // Resolve output path
    const resolvedPath = resolve(process.cwd(), outputPath);
    const outputDir = dirname(resolvedPath);

    // The requested extension decides whether the generated TypeScript is
    // written verbatim or transpiled to runnable JavaScript first (#2279).
    const language = resolveGeneratedSourceLanguage(resolvedPath);

    // Ensure output directory exists
    await mkdir(outputDir, { recursive: true });

    if (modular) {
      // Generate modular structure: tools/, handlers/, config, entry point
      await this.generateModularServer(
        resolvedPath,
        serverName,
        serverVersion,
        debug,
        language,
      );
    } else {
      // Generate single-file server with static tools
      const tools = await this.generateToolDefinitions();
      const tenantScopedObjects = await this.tenantScopedObjectNames(tools);
      const hasTenantScopedTools =
        tenantScopedObjects.length > 0 ||
        (await this.hasTenantScopedTools(tools));

      const runtimeOptions: RuntimeOptions = {
        name: serverName,
        version: serverVersion,
        description: this.config.description,
        config: this.config,
        context: this.context,
        debug,
        tools,
        toolTargets: this.runtimeToolTargets(tools),
        getSerializers: this.runtimeGetSerializers(tools),
        customActions: await this.runtimeCustomActions(tools),
        taskActions: await this.runtimeTaskActions(tools),
        tenantScopedObjects,
        listOrderBy: this.runtimeListOrderBy(tools),
        toolListCacheHint: resolveMCPToolListCacheHint(
          this.config.cache?.toolsList,
          hasTenantScopedTools,
        ),
      };

      const serverCode = generateRuntimeBootstrap(runtimeOptions);

      // Write server file
      await writeGeneratedFile(resolvedPath, serverCode, language);
      console.log(`✅ Generated MCP server: ${resolvedPath}`);
    }

    // Generate Claude Desktop configuration example
    if (generateClaudeConfigFile) {
      const claudeConfig = generateClaudeConfig(serverName, resolvedPath);
      const claudeConfigPath = resolve(outputDir, 'claude-config.example.json');
      await writeFile(
        claudeConfigPath,
        JSON.stringify(claudeConfig, null, 2),
        'utf-8',
      );
      console.log(`✅ Generated Claude config example: ${claudeConfigPath}`);
    }

    // Generate README documentation
    if (generateReadme) {
      const readme = generateMCPDocumentation(serverName, outputPath);
      const readmePath = resolve(outputDir, 'MCP-README.md');
      await writeFile(readmePath, readme, 'utf-8');
      console.log(`✅ Generated MCP documentation: ${readmePath}`);
    }

    // Generate npm script suggestion
    const mcpScript = generateMCPScript(outputPath);
    console.log(`\n📝 Add this to your package.json scripts:`);
    console.log(`   "mcp": "${mcpScript}"\n`);
  }

  private async runtimeCustomActions(
    tools: MCPTool[],
  ): Promise<NonNullable<RuntimeOptions['customActions']>> {
    const metadata: NonNullable<RuntimeOptions['customActions']> = {};

    for (const tool of tools) {
      const target = this.toolTarget(tool);
      const action = target.action;
      if (isCrudToolAction(action)) continue;
      const owner = this.toolClass(tool);
      if (!owner) continue;
      const { key: objectName, classInfo } = owner;
      const [methodName, method] = resolveCustomActionMethod(
        await ObjectRegistry.getAllMethods(objectName),
        action,
      );
      const resolved = this.resolveCustomActionMetadata(
        objectName,
        methodName,
        method,
        this.hasCollectionReceiver(classInfo),
      );
      metadata[tool.name] = {
        scope: resolved.scope,
        isStatic: resolved.isStatic,
        methodName,
        ...(resolved.parameters
          ? {
              parameterNames: resolved.parameters.map(
                (parameter) => parameter.name,
              ),
              optionsParameter:
                resolved.parameters.length === 1 &&
                resolved.parameters[0]?.name === 'options',
            }
          : {}),
        legacyOptions: !resolved.parameters,
      };
    }
    return metadata;
  }

  /** Emit only task-enabled item custom actions for the generated runtime. */
  private async runtimeTaskActions(
    tools: MCPTool[],
  ): Promise<NonNullable<RuntimeOptions['taskActions']>> {
    const actions: NonNullable<RuntimeOptions['taskActions']> = {};
    for (const tool of tools) {
      if (!(await this.supportsTaskTool(tool.name))) continue;
      const owner = this.toolClass(tool);
      if (!owner) continue;
      const { key, classInfo } = owner;
      const objectName = classInfo.name || key;
      actions[tool.name] = {
        objectName,
        objectType: classInfo.qualifiedName || objectName,
        registryKey: key,
      };
    }
    return actions;
  }

  /**
   * Emit only the STI discriminator targets advertised by create-tool schemas.
   * Generated processes start with an empty registry, so resolving the
   * qualified target through `getCollection()` both validates the declaration
   * and lets the public registry loader register the selected subtype.
   */
  /**
   * Deterministic default list ordering for an MCP object (#2367).
   *
   * The tiebreak follows the model's declared `@field({ primaryKey: true })`
   * column — custom-primary-key classes have no synthetic `id` column, so a
   * hard-coded `id ASC` would name a column that does not exist. The flag lives
   * under `_meta.primaryKey` on manifest field definitions and is mirrored at
   * the top level on decorator option bags, so both are checked.
   */
  private resolveDefaultListOrderBy(objectName: string | undefined): string[] {
    if (!objectName) return buildDefaultListOrderBy();
    const registered = ObjectRegistry.getClass(objectName) ?? undefined;
    const className =
      registered?.qualifiedName ?? registered?.name ?? objectName;
    const fields =
      registered?.inheritedFields || ObjectRegistry.getFields(className);
    for (const [fieldName, def] of fields) {
      if (def?._meta?.primaryKey === true || def?.primaryKey === true) {
        return buildDefaultListOrderBy(fieldName);
      }
    }
    return buildDefaultListOrderBy();
  }

  /**
   * Per-object default list ordering baked into the emitted stdio server
   * (#2367), keyed by the lowercased MCP object prefix — the generated runtime
   * cannot resolve a model's primary key on its own.
   */
  private runtimeListOrderBy(
    tools: MCPTool[],
  ): Record<string, readonly string[]> {
    const orderings: Record<string, readonly string[]> = {};

    for (const tool of tools) {
      const target = this.toolTarget(tool);
      if (target.action !== 'list') continue;
      const objectPrefix = target.objectName.toLowerCase();
      if (orderings[objectPrefix]) continue;
      const owner = this.toolClass(tool);
      if (!owner) continue;
      orderings[objectPrefix] = this.resolveDefaultListOrderBy(owner.key);
    }

    return orderings;
  }

  /**
   * Generate modular MCP server structure
   *
   * Creates separate files for tools, handlers, configuration, and main entry point.
   * This makes the generated server easier to customize and extend.
   *
   * The sibling modules use the entry point's own extension and the entry
   * emits matching relative specifiers, so its imports resolve to files that
   * exist and load with the same module semantics (#2279).
   *
   * @param indexPath - Absolute path of the entry point to generate
   * @param serverName - Server name
   * @param serverVersion - Server version
   * @param debug - Enable debug logging
   * @param language - Language the generated files are written in
   */
  private async generateModularServer(
    indexPath: string,
    serverName: string,
    serverVersion: string,
    debug: boolean,
    language: GeneratedSourceLanguage,
  ): Promise<void> {
    const outputDir = dirname(indexPath);
    const extension = generatedSiblingExtension(indexPath);

    // Create subdirectories
    const toolsDir = resolve(outputDir, 'tools');
    const handlersDir = resolve(outputDir, 'handlers');

    await mkdir(toolsDir, { recursive: true });
    await mkdir(handlersDir, { recursive: true });

    // Generate config module
    const configPath = resolve(outputDir, `config${extension}`);
    const configCode = this.generateConfigFile(
      serverName,
      serverVersion,
      debug,
    );
    await writeGeneratedFile(configPath, configCode, language);
    console.log(`✅ Generated config: ${configPath}`);

    const generatedTools = await this.generateToolDefinitions();

    // Generate tools module with tool definitions
    const toolsPath = resolve(toolsDir, `index${extension}`);
    const toolsCode = this.generateToolsFile(generatedTools);
    await writeGeneratedFile(toolsPath, toolsCode, language);
    console.log(`✅ Generated tools: ${toolsPath}`);

    // Generate handlers module with tool call handlers
    const handlersPath = resolve(handlersDir, `index${extension}`);
    const tenantScopedObjects =
      await this.tenantScopedObjectNames(generatedTools);
    const hasTenantScopedTools =
      tenantScopedObjects.length > 0 ||
      (await this.hasTenantScopedTools(generatedTools));
    const handlersCode = await this.generateHandlersFile(tenantScopedObjects);
    await writeGeneratedFile(handlersPath, handlersCode, language);
    console.log(`✅ Generated handlers: ${handlersPath}`);

    // Generate main entry point
    const indexCode = this.generateModularIndex(
      resolveMCPToolListCacheHint(
        this.config.cache?.toolsList,
        hasTenantScopedTools,
      ),
      extension,
    );
    await writeGeneratedFile(indexPath, indexCode, language);
    console.log(`✅ Generated MCP server: ${indexPath}`);
  }

  /**
   * Generate configuration file for modular server
   */
  private generateConfigFile(
    serverName: string,
    serverVersion: string,
    debug: boolean,
  ): string {
    return `/**
 * MCP Server Configuration
 * Auto-generated by @happyvertical/smrt-core
 */

export const SERVER_NAME = ${JSON.stringify(serverName)};
export const SERVER_VERSION = ${JSON.stringify(serverVersion)};
export const SERVER_DESCRIPTION = ${JSON.stringify(this.config.description)};
export const DEBUG = ${debug};
`;
  }

  /**
   * Generate tools definitions file for modular server
   */
  private generateToolsFile(tools: MCPTool[]): string {
    return `/**
 * MCP Tools Definitions
 * Auto-generated from SMRT objects
 */

export const tools: Array<{
  name: string;
  description: string;
  inputSchema: any;
  outputSchema: any;
  annotations?: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  title?: string;
  icons?: Array<{ src: string; mimeType?: string; sizes?: string[]; theme?: 'light' | 'dark' }>;
  _meta?: Record<string, unknown>;
}> = ${JSON.stringify(tools, null, 2)};
`;
  }

  /**
   * Generate switch cases for tool execution
   */
  private async generateToolSwitchCases(
    indent: string = '    ',
    generatedTools?: MCPTool[],
  ): Promise<string> {
    const tools = generatedTools ?? (await this.generateToolDefinitions());

    const switchCases = (
      await Promise.all(
        tools.map(async (tool) => {
          const target = this.toolTarget(tool);
          const objectName = target.objectName.toLowerCase();
          const action = target.action;
          // Registry identity for every emitted lookup (#3490).
          const lookup = target.registryKey ?? target.objectName;

          switch (action) {
            case 'list':
              return `${indent}case '${tool.name}': {
${indent}  const limit = args.limit ?? 50;
${indent}  const offset = args.offset ?? 0;
${indent}  const where = args.where ?? {};
${indent}  // A filter may name only fields the configured permissions may read.
${indent}  assertQueryAccess(${JSON.stringify(lookup)}, { where: args.where }, PUBLIC_JSON_OPTIONS);
${indent}  // Nor a linked record's field without that model's read permission.
${indent}  await toolMayReadLinkedLabel({ model: ${JSON.stringify(lookup)}, permissions: MCP_PERMISSIONS, where: args.where });

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(lookup)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const items = await collection.list({ where, limit, offset });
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

            default: {
              // Custom actions use the same canonical receiver/argument contract
              // as the in-process and standalone MCP runtimes. In particular,
              // a route config cannot turn an instance method into a static one.
              const owner = this.toolClass(tool);
              if (!owner) {
                throw new Error(
                  `Unable to resolve custom-action target for tool '${tool.name}'`,
                );
              }
              const { key: registeredName, classInfo } = owner;
              const [methodName, method] = resolveCustomActionMethod(
                await ObjectRegistry.getAllMethods(registeredName),
                action,
              );
              const metadata = this.resolveCustomActionMetadata(
                registeredName,
                methodName,
                method,
                this.hasCollectionReceiver(classInfo),
              );
              const methodArgs = !metadata.parameters
                ? 'Object.keys(options ?? {}).length > 0 ? options : directArgs'
                : metadata.parameters.length === 1 &&
                    metadata.parameters[0]?.name === 'options'
                  ? 'options'
                  : `[${metadata.parameters
                      .map(
                        (parameter) =>
                          `args[${JSON.stringify(
                            customActionParameterInputName(
                              metadata,
                              parameter.name,
                            ),
                          )}]`,
                      )
                      .join(', ')}]`;
              return `${indent}case '${tool.name}': {
${indent}  const { id: _id, options, ...directArgs } = args;
${indent}  const id = identifierArgument(args, 'id');

${indent}  if (${JSON.stringify(metadata.scope)} === 'item' && !id) {
${indent}    throw new Error(${JSON.stringify(`ID is required for custom action ${action}`)});
${indent}  }
${indent}  if (${JSON.stringify(metadata.scope)} === 'collection' && id) {
${indent}    throw new Error(${JSON.stringify(`Custom action ${action} is collection-scoped and does not accept an ID`)});
${indent}  }

${indent}  const collection = await ObjectRegistry.getCollection(${JSON.stringify(registeredName)}, {
${indent}    persistence: { type: process.env.DATABASE_TYPE || 'sqlite', url: process.env.DATABASE_URL || ':memory:' },
${indent}    ai: aiConfig
${indent}  });

${indent}  const classInfo = ${metadata.isStatic} ? ObjectRegistry.getClass(${JSON.stringify(registeredName)}) : undefined;
${indent}  const staticTarget = [classInfo?.constructor, classInfo?.collectionConstructor]
${indent}    .find((receiver) => typeof receiver?.[${JSON.stringify(methodName)}] === 'function');
${indent}  const target = ${JSON.stringify(metadata.scope)} === 'item'
${indent}    ? await collection.get(id)
${indent}    : ${metadata.isStatic}
${indent}      ? staticTarget
${indent}      : collection;
${indent}  if (!target) {
${indent}    throw new Error(${JSON.stringify(
                metadata.scope === 'item'
                  ? 'Object not found'
                  : 'Custom action target not found',
              )});
${indent}  }${
                metadata.scope === 'item'
                  ? `
${indent}  requireToolPermission('${tool.name}', ${JSON.stringify(registeredName)}, ${JSON.stringify(action)}, target);`
                  : ''
              }

${indent}  const actionMethod = target[${JSON.stringify(methodName)}];
${indent}  if (typeof actionMethod !== 'function') {
${indent}    throw new Error(${JSON.stringify(`Method ${methodName} not found on custom action target`)});
${indent}  }

${indent}  const methodArgs = ${methodArgs.startsWith('[') ? methodArgs : `[${methodArgs}]`};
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
          }
        }),
      )
    ).join('\n\n');

    return switchCases;
  }

  /**
   * Generate handlers file for modular server
   */
  private async generateHandlersFile(
    tenantScopedObjects: string[] = [],
  ): Promise<string> {
    const tools = await this.generateToolDefinitions();
    const switchCases = await this.generateToolSwitchCases('        ', tools);
    const toolTargets = this.runtimeToolTargets(tools);
    const toolMethods = customToolMethods(
      await this.runtimeCustomActions(tools),
    );
    const getSerializers = this.runtimeGetSerializers(tools);
    const tenantScopedSet = Array.from(
      new Set(tenantScopedObjects.map((n) => n.toLowerCase())),
    );
    const hasTenantScoped = tenantScopedSet.length > 0;

    return `/**
 * MCP Tool Call Handlers
 * Auto-generated from SMRT objects
 *
 * SECURITY (#1540): responses exclude @field({ sensitive }) fields and
 * create/update bodies are mass-assignment guarded. This handler has no
 * per-call authentication principal — the generated stdio MCP server's trust
 * boundary is the host process / MCP client. Run it only in a trusted context
 * or behind an authenticated gateway.
 *
 * SECURITY (#1554): tenant-scoped tools run inside a fail-closed tenant gate;
 * the tenant is taken from SMRT_MCP_TENANT_ID (this server has no auth
 * principal) and tenancy is enabled so the interceptor enforces filtering.
 */

import { ObjectRegistry, normalizeCustomActionFailure, SMRT_CUSTOM_ACTION_ERROR_METADATA_KEY } from '@happyvertical/smrt-core';
import { hasRuntimeExposureGate, isRuntimeModelEnabled } from '@happyvertical/smrt-core';
import { applyUpdateInput, assertCreateInput, assertCreateTargetSurface, assertQueryAccess, identifierArgument, prepareWriteInput, publicSerializerOf, requireIdentifierArgument, toPublicJSONValue, writeReceipt } from '@happyvertical/smrt-core';
import { COOKBOOK_TOOL_NAMES, getCookbookToolService } from '@happyvertical/smrt-core/cookbook/tools';
import { assertToolPermission, createForRequest, type MatchedRow, runToolInRequestTenancy, toolMayReadLinkedLabel, toolMayReadRow, toolMayReplaceRow, writeForRequest } from '@happyvertical/smrt-core';
${hasTenantScoped ? "import { enableTenancy } from '@happyvertical/smrt-tenancy';\n" : ''}${
  hasTenantScoped
    ? `
// Install the tenancy interceptor so tenant-scoped tools are filtered (#1554).
enableTenancy();
`
    : ''
}
// Every tool runs inside the request tenancy its model has when it is
// called, decided per call (#5375); the tenant is taken from the environment.
const MCP_TENANT_ID = process.env.SMRT_MCP_TENANT_ID || undefined;
const MCP_ALLOW_CROSS_TENANT = process.env.SMRT_MCP_ALLOW_CROSS_TENANT === 'true';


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
export function runtimeToolEnabled(name: string): boolean {
  if (!hasRuntimeExposureGate()) return true;
  const target = TOOL_TARGETS[name];
  return !!target && isRuntimeModelEnabled(
    ObjectRegistry.getExposureModel(target.registryKey || target.objectName),
    { surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID },
  );
}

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
  for (const [key, entry] of Object.entries(value as Record<string, any>)) {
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

/**
 * Handle tool call request
 */
export async function handleToolCall(
  name: string,
  toolArguments: any = {},
  aiConfig: any = {}
) {
  try {
    const recipeName = COOKBOOK_TOOL_NAMES.find(tool => tool === name);
    const cookbook = getCookbookToolService();
    if (recipeName && cookbook) {
      const result = await cookbook.invoke(recipeName, toolArguments, { surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID });
      return successResult(result, result.summary);
    }
    const live = await cookbook?.modelTools?.({surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID}, {ai: aiConfig, permissions: PUBLIC_JSON_OPTIONS.permissions, trustedOperator: MCP_PERMISSIONS === undefined});
    if (live) return live.handleToolCall({method: 'tools/call', params: {name, arguments: toolArguments}});
    if (!runtimeToolEnabled(name)) throw new Error('Unknown tool');
    const args = toolArguments;

    const runToolBody = async () => {
      switch (name) {
${switchCases}

        default:
          throw new Error(\`Unknown tool: \${name}\`);
      }
    };

    // The request tenancy of the tool's model, resolved per call (#5375).
    const toolTarget = TOOL_TARGETS[name];
    const toolModel = toolTarget?.registryKey || toolTarget?.objectName;
    if (toolModel) requireToolPermission(name, toolModel, toolTarget.action);
    if (toolModel) await ensureToolTenancy(toolModel);
    const result = toolModel
      ? await runToolInRequestTenancy(
          { model: toolModel, action: toolTarget.action, principal: { tenantId: MCP_TENANT_ID, allowCrossTenant: MCP_ALLOW_CROSS_TENANT, userId: process.env.SMRT_MCP_USER_ID, authenticated: true }, modelScope: SERVED_MODELS, readOnly: READ_TOOLS.has(name), readPermissions: MCP_PERMISSIONS },
          runToolBody,
        )
      : await runToolBody();

    return result;
  } catch (error) {
    const publicError = normalizePublicToolError(error);
    const errorMessage = publicError?.message ?? (error instanceof Error ? error.message : 'Unknown error');

    return errorResult(
      { error: publicError ?? { message: errorMessage } },
      \`Error executing tool \${name}: \${errorMessage}\`,
    );
  }
}
`;
  }

  /**
   * Generate modular index file (main entry point)
   *
   * @param toolListCacheHint - Cache hint emitted for `tools/list` results
   * @param extension - Extension of the sibling modules this entry imports
   */
  private generateModularIndex(
    toolListCacheHint: MCPToolListCacheHint,
    extension: GeneratedSourceExtension = '.js',
  ): string {
    return `#!/usr/bin/env node
/**
 * Auto-generated MCP Server
 * Generated by @happyvertical/smrt-core MCPGenerator
 *
 * This server exposes SMRT objects as MCP tools for AI integration.
 */

import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import { loadConfig } from '@happyvertical/smrt-config';

import { SERVER_NAME, SERVER_VERSION, DEBUG } from './config${extension}';
import { tools } from './tools/index${extension}';
import { handleToolCall, runtimeToolEnabled } from './handlers/index${extension}';
import { getCookbookToolService } from '@happyvertical/smrt-core/cookbook/tools';
import { hasRuntimeExposureGate, subscribeRuntimeExposure } from '@happyvertical/smrt-core';

const TOOL_LIST_CACHE_HINT = ${JSON.stringify(toolListCacheHint)};

/**
 * Main server startup function
 */
export async function createServer() {
    if (DEBUG) {
      console.error(\`[MCP] Starting server: \${SERVER_NAME} v\${SERVER_VERSION}\`);
      console.error(\`[MCP] Available tools:\`, tools.map(t => t.name).join(', '));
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

    // Load configuration from environment and .smrt.config files
    const appConfig = await loadConfig();
    const aiConfig = appConfig?.ai || {};

    // Create MCP server
    const server = new Server(
      {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      {
        capabilities: {
          tools: { listChanged: true },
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
    server.setRequestHandler('tools/list', async () => {
      if (DEBUG) {
        console.error(\`[MCP] ListTools request received\`);
      }

      const live = await getCookbookToolService()?.modelTools?.({surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID}, {ai: aiConfig, permissions: (process.env.SMRT_MCP_PERMISSIONS || '').split(',').map(p => p.trim()).filter(Boolean), trustedOperator: process.env.SMRT_MCP_PERMISSIONS === undefined});
      if (live) return {tools: await live.generateTools()};
      return {
        tools: [...tools.filter((tool) => runtimeToolEnabled(tool.name)), ...(await getCookbookToolService()?.list({ surface: 'mcp', tenantId: process.env.SMRT_MCP_TENANT_ID, userId: process.env.SMRT_MCP_USER_ID }) ?? [])].sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      };
    });

    // Register CallTool handler
    server.setRequestHandler('tools/call', async (request) => {
      const { name, arguments: args = {} } = request.params;

      if (DEBUG) {
        console.error(\`[MCP] CallTool request: \${name}\`);
        console.error(\`[MCP] Arguments:\`, JSON.stringify(args, null, 2));
      }

      return await handleToolCall(name, args, aiConfig);
    });

    return server;
}

async function main() {
  try {
    // stderr only: stdout carries the protocol.
    if (process.env.SMRT_MCP_PERMISSIONS === undefined) {
      console.error('[MCP] Warning: SMRT_MCP_PERMISSIONS is not set, so this server runs as a trusted operator and does not check permissions. Set it to a comma-separated list of the permissions the caller holds (an empty value grants none).');
    }
    const handle = serveStdio(() => createServer(), {
      onerror: (error) => console.error('[MCP] Protocol error:', error),
    });
    const shutdown = async () => {
      if (DEBUG) console.error('[MCP] Shutting down gracefully');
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('[MCP] Unhandled error:', error);
    process.exit(1);
  });
}
`;
  }
}
