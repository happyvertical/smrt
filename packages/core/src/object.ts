import type { AITextCompletionOptions, AITool } from '@happyvertical/ai';
import { createLogger } from '@happyvertical/logger';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  abortJoinedDuckDbTransaction,
  buildCascadePlan,
  cascadeReferencesTo,
  recordCascadeWrite,
  runCascadeDelete,
  runInOwningCascadeTransaction,
} from './cascade';
import {
  CHANGE_FEED_WAS_PERSISTED_KEY,
  recordInstanceChange,
} from './change-feed';
import {
  type ChangeFeedOwnerPlan,
  changeFeedOwnerPlan,
  changeFeedPlanStoredColumns,
  changeFeedWriteOwner,
  noteChangeFeedWriteOwner,
  rebindChangeFeedWriteRowId,
  resolveChangeFeedTenantIdFromStoredRow,
  resolveChangeFeedTenantIdFromWrite,
} from './change-feed-tenant';
import type { SmrtClassOptions } from './class';
import { SmrtClass } from './class';
import {
  broadcastCacheInvalidation,
  hasCrossProcessCacheInterest,
  invalidateCollectionCache,
  resolveDbCacheKey,
} from './collection-cache';
import {
  classifyDatabaseError,
  classifyDialectMessage,
  type DatabaseErrorClassification,
  isUniqueViolationError,
} from './db-errors';
import {
  assertFiniteUnitInterval,
  type DecisionOptions,
  type EvaluateOptions,
  type EvaluationResult,
  getDecisionTrackResolver,
} from './decisions';
import {
  isEmbeddedDatabase,
  isKnownDatabaseTransaction,
  isPostgresDatabase,
  usesEmbeddedRevisionFallback,
  usesPostgresDialect,
  withEmbeddedWriteQueue,
  withEmbeddedWriteTransaction,
} from './embedded-write-queue';
import { ContentHasher } from './embeddings/hash';
import { EmbeddingProvider } from './embeddings/provider';
import { EmbeddingStorage } from './embeddings/storage';
import type { GenerateEmbeddingsOptions } from './embeddings/types';
import {
  DatabaseError,
  ErrorUtils,
  RuntimeError,
  SmrtError,
  TenantIsolationError,
  ValidationError,
} from './errors';
import { GeneratedFieldError } from './generated-fields.js';
import { permissionDenied } from './generators/request-refusal';
import { buildWhere, NestedTransactionError } from './host.js';
import type {
  InferenceCapabilityFallbackOption,
  InferenceLatency,
  InferenceTier,
  InferenceTierRequest,
} from './inference';
import { InferenceUnavailableError } from './inference-availability';
import {
  estimateInferenceTokens,
  type InferenceCapabilities,
  parseInferenceTextVerdict,
} from './inference-capabilities';
import {
  type BulkMutationEntry,
  createInterceptorContext,
  GlobalInterceptors,
  resolveGetStringFilter,
} from './interceptors';
import {
  isJsonAdapterHandle,
  isKnownNativeDuckDbHandle,
} from './native-duckdb';
import { getBoxedPrimitiveKind, isRawJSON } from './plain-json';
import { ObjectRegistry } from './registry';
import {
  findHydrationPropertyDescriptor,
  getConstructorNormalizedSnapshot,
  installSmrtConstructorWriteTracker,
} from './registry/constructor-hydration';
import {
  rememberTableNameDerivation,
  tableNameDerivationIsStale,
} from './registry/partial-chain';
import { assertRuntimeTableBindings } from './registry/table-mappings.js';
import type { RegisteredField, SmrtObjectConstructor } from './registry/types';
import { isBatchSafeValidator } from './registry/validator';
import {
  resolveOneToManyInverse,
  resolveRelationshipTargetName,
} from './relationship-loader';
import {
  CreateConflictError,
  type MatchedRow,
  type MayReplaceRow,
  UndecidedReplacement,
} from './request-create';
import { assertAdoptableStoredRow } from './request-tenancy';
import {
  isReservedInstanceField,
  warnReservedInstanceField,
} from './reserved-field-names';
import { postgresRevisionCondition } from './revision-guard';
import { detectEngine } from './schema/ddl/index';
import { verifyPersistenceTable } from './schema/table-verifier';
import { getRowValues, isServiceOptionKey } from './service-options';
import { getDatabaseSyncDeviceId } from './sync-device';
import {
  bindSyncRevision,
  compareSyncRevisions,
  deleteSyncRows,
  existingRowIds,
  lockSyncRowIdentity,
  putSyncTombstone,
  SYNC_TOMBSTONES_TABLE,
  syncRevisionConflict,
  updateRowsReturning,
  validateSyncRevision,
} from './sync-tombstones';
import type { AiRunContext } from './system/ai-run-calls';
import {
  executeToolCall as executeToolCallInternal,
  type ToolCall,
  type ToolCallResult,
} from './tools/tool-executor';
import {
  buildDuckDbIdUpdate,
  collectIndexedColumns,
  timestampColumnsToProve,
  unchangedIndexedColumns,
} from './unchanged-indexed';
import {
  fieldsFromClass,
  sanitizeMetaData,
  tableNameFromClass,
  toSnakeCase,
} from './utils';
import { WhereClauseError } from './where-keys';

/**
 * Converts a hydration filter key to its column name, PRESERVING a leading
 * underscore: framework columns such as the STI discriminator `_meta_type`
 * genuinely carry one, and bare `toSnakeCase` strips it, so an interceptor
 * injecting `_meta_type` would otherwise target a nonexistent `meta_type`
 * column (#2417). Same rule as `SmrtCollection.toDbColumnName()` /
 * `convertWhereKeys()`. Idempotent for keys already in column form.
 */
function toFilterColumnName(key: string): string {
  return key.startsWith('_')
    ? `_${toSnakeCase(key.slice(1))}`
    : toSnakeCase(key);
}

// DEBUG_STI raises the level to 'debug' so the env-gated STI hydration traces
// below (logger.debug, inside `if (process.env.DEBUG_STI)` guards) actually emit;
// otherwise they're filtered at the default 'info' level.
const logger = createLogger({
  level: globalThis.process?.env?.DEBUG_STI ? 'debug' : 'info',
});

/**
 * What a NEW object's natural-key save learned about the row it adopts: its
 * identity (applied to the instance only after the write succeeds) and the
 * stored row itself, read under the embedded write queue.
 */
interface AdoptedNaturalKeyRow {
  id?: string;
  createdAt?: unknown;
  existing?: Record<string, unknown>;
}

function isDuckDbHugeInt(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'hugeint' in value &&
      (typeof value.hugeint === 'number' || typeof value.hugeint === 'bigint'),
  );
}

const PLAIN_JSON_OMITTED = Symbol('plain-json-omitted');

type PlainJSONValue =
  | null
  | boolean
  | number
  | string
  | PlainJSONValue[]
  | { [key: string]: PlainJSONValue };

/**
 * Materialize the values JSON.stringify() would emit without first encoding
 * them into a string. This keeps toPlainObject() suitable for SvelteKit while
 * avoiding an encode/decode round trip for every model in a collection.
 */
function toPlainJSONValue(
  value: unknown,
  key: string,
  ancestors: object[],
  applyToJSON = true,
): PlainJSONValue | typeof PLAIN_JSON_OMITTED {
  if (value === null) {
    return null;
  }

  let valueType = typeof value;
  if (
    applyToJSON &&
    (valueType === 'object' ||
      valueType === 'function' ||
      valueType === 'bigint')
  ) {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      value = Reflect.apply(toJSON, value, [key]);
      if (value === null) return null;
      valueType = typeof value;
    }
  }

  switch (valueType) {
    case 'string':
    case 'boolean':
      return value as string | boolean;
    case 'number':
      return Number.isFinite(value as number)
        ? (value as number) === 0
          ? 0
          : (value as number)
        : null;
    case 'undefined':
    case 'function':
    case 'symbol':
      return PLAIN_JSON_OMITTED;
    case 'bigint':
      throw new TypeError('Do not know how to serialize a BigInt');
  }

  const objectValue = value as Record<string, unknown>;
  // Arrays cannot carry boxed primitive slots; avoid brand checks on this hot path.
  const isArray = Array.isArray(objectValue);
  // rawJSON contains an already-encoded primitive. Decode that literal once;
  // ordinary payloads never encode or decode an intermediate JSON string.
  if (!isArray && isRawJSON(objectValue)) {
    return JSON.parse(objectValue.rawJSON) as PlainJSONValue;
  }
  switch (isArray ? undefined : getBoxedPrimitiveKind(objectValue)) {
    case 'number': {
      const numberValue = +(objectValue as unknown as number);
      return Number.isFinite(numberValue)
        ? numberValue === 0
          ? 0
          : numberValue
        : null;
    }
    case 'string':
      return String(objectValue);
    case 'boolean':
      return Boolean.prototype.valueOf.call(objectValue);
    case 'bigint':
      throw new TypeError('Do not know how to serialize a BigInt');
  }

  // JSON tracks only the active path: shared siblings are copied independently.
  // A short stack avoids Set allocation and hashing for typical row payloads.
  if (ancestors.includes(objectValue)) {
    throw new TypeError('Converting circular structure to JSON');
  }
  ancestors.push(objectValue);

  try {
    if (isArray) {
      const result: PlainJSONValue[] = [];
      // ToLength is observable for array proxies; coerce once before iteration.
      const length = Math.min(
        Math.max(Math.trunc(+objectValue.length) || 0, 0),
        Number.MAX_SAFE_INTEGER,
      );
      for (let index = 0; index < length; index++) {
        const item = toPlainJSONValue(
          objectValue[index],
          String(index),
          ancestors,
        );
        result.push(item === PLAIN_JSON_OMITTED ? null : item);
      }
      return result;
    }

    const result: { [key: string]: PlainJSONValue } = {};
    for (const property of Object.keys(objectValue)) {
      const item = toPlainJSONValue(objectValue[property], property, ancestors);
      if (item !== PLAIN_JSON_OMITTED) {
        if (property === '__proto__') {
          Object.defineProperty(result, property, {
            configurable: true,
            enumerable: true,
            value: item,
            writable: true,
          });
        } else {
          result[property] = item;
        }
      }
    }
    return result;
  } finally {
    ancestors.pop();
  }
}

/**
 * Default maximum number of characters of serialized object data injected into
 * the AI prompts built by `is()`, `do()`, and `describe()`.
 *
 * Acts as a coarse token-budget guard so a very large instance (e.g. a long
 * document body) cannot blow past model context limits or inflate request
 * costs. At roughly four characters per token this is ~25k tokens of object
 * data — generous enough for typical records, while still capping pathological
 * cases. Override per call with the `maxDataLength` option.
 */
const AI_PROMPT_DATA_MAX_LENGTH = 100_000;

/** Per-row metadata for an explicitly tracked object. */
export interface SmrtSyncMetadata {
  readonly originDeviceId: string;
  readonly revision: number;
  readonly tombstone: boolean;
}

/** Revision supplied by a trusted sync caller. */
export interface SmrtSyncWrite {
  originDeviceId: string;
  revision: number;
}

/** Optional optimistic-concurrency guard for persisted-object saves. */
export interface SmrtSaveOptions {
  /**
   * Update only when the stored row still has this revision. A mismatch throws
   * `RUNTIME_REVISION_CONFLICT` without writing the row.
   */
  expectedUpdatedAt?: Date | string;
  /** Opt this row into tracking with the configured local device. */
  trackSync?: boolean;
  sync?: SmrtSyncWrite;
}

/** Optional optimistic-concurrency guard for irreversible deletes. */
export interface SmrtDeleteOptions {
  /**
   * Delete only when the stored row still has this revision. A mismatch throws
   * `RUNTIME_REVISION_CONFLICT` before any durable cascade is committed.
   */
  expectedUpdatedAt?: Date | string;
  /** Apply a deletion revision from a trusted sync caller. */
  sync?: SmrtSyncWrite;
}

/**
 * Validate that _meta_type matches the expected class (Issue #713)
 *
 * Accepts both simple class name (e.g., 'Product') and qualified name
 * (e.g., '@happyvertical/smrt-core:Product') for namespace isolation support.
 *
 * @param actualMetaType - The _meta_type value from the data
 * @param className - The class name to validate against
 * @returns true if the meta type is valid for this class
 */
function isValidMetaType(actualMetaType: unknown, className: string): boolean {
  if (typeof actualMetaType !== 'string') {
    return false;
  }

  // Accept simple class name match
  if (actualMetaType === className) {
    return true;
  }

  // Accept qualified name match (namespace isolation)
  const registeredClass = ObjectRegistry.getClass(className);
  if (
    registeredClass?.qualifiedName &&
    actualMetaType === registeredClass.qualifiedName
  ) {
    return true;
  }

  // Callers pass the qualified identity (#3098); a legacy row may still carry
  // that class's simple-name discriminator.
  if (registeredClass?.name && actualMetaType === registeredClass.name) {
    return true;
  }

  return false;
}

/**
 * Get the expected qualified or simple name for a class (for error messages)
 */
function getExpectedMetaType(className: string): string {
  const registeredClass = ObjectRegistry.getClass(className);
  return registeredClass?.qualifiedName || className;
}

/**
 * Get all STI hierarchy members (base + descendants) for a class.
 *
 * R5-canon (Copilot follow-up): callers should pass a QUALIFIED name
 * (e.g. via `this.getResolvedQualifiedName()`). Passing a bare simple
 * name still works in single-package scenarios, but when two packages
 * register classes sharing the same simple name, `ObjectRegistry.
 * getClass(simpleName)` resolves to whichever match the multi-strategy
 * lookup picks first — which can be the wrong package. Passing the
 * qualified form makes STI sibling discovery collision-safe.
 */
function getSTIHierarchyMembers(qualifiedOrSimpleName: string): string[] {
  // Best-effort qualify in case a caller passed a simple name; the
  // collision risk for that case is documented in the docstring above.
  const registered = ObjectRegistry.getClass(qualifiedOrSimpleName);
  const lookupKey =
    registered?.qualifiedName ?? registered?.name ?? qualifiedOrSimpleName;
  const stiBase = ObjectRegistry.getSTIBase(lookupKey);
  if (!stiBase) {
    return [];
  }

  return Array.from(
    new Set([stiBase, ...ObjectRegistry.getDescendants(stiBase)]),
  );
}

type PersistenceWritePlan =
  | { type: 'upsert'; conflictColumns: string[] }
  | { type: 'updateById'; qualifiedMetaType: string };

/**
 * Warn once per process if a consumer has SMRT_SKIP_STI_REHYDRATE set.
 * The env variable is a no-op since Release C (#1134); without this
 * diagnostic anyone who followed the Release A changeset note would
 * silently lose the behavior they opted into.
 */
let didWarnSkipRehydrate = false;
function warnIfSkipRehydrateSet(): void {
  if (didWarnSkipRehydrate) return;
  didWarnSkipRehydrate = true;
  if (globalThis.process?.env?.SMRT_SKIP_STI_REHYDRATE !== undefined) {
    logger.warn(
      '[smrt] SMRT_SKIP_STI_REHYDRATE is set but has no effect since ' +
        'Release C (#1134). The flag is retired; unconditional STI ' +
        'descendant rehydration is the only behavior. Remove the env ' +
        'variable from your configuration. See issue #1139 for the perf ' +
        'follow-up.',
    );
  }
}

/**
 * Options for SmrtObject initialization
 */
export interface SmrtObjectOptions extends SmrtClassOptions {
  /**
   * Unique identifier for the object
   */
  id?: string;

  /**
   * URL-friendly identifier
   */
  slug?: string;

  /**
   * Optional context to scope the slug (could be a path, domain, etc.)
   */
  context?: string;

  /**
   * Creation timestamp
   */
  created_at?: Date;

  /**
   * Last update timestamp
   */
  updated_at?: Date;

  /**
   * Flag to skip automatic field extraction (internal use)
   */
  _extractingFields?: boolean;

  /**
   * Flag to skip database loading (internal use)
   */
  _skipLoad?: boolean;

  /**
   * Flag to skip save-time embedding auto-generation (internal use).
   *
   * This is used when framework code will generate embeddings explicitly after
   * saving and wants to avoid racing a duplicate background generation.
   */
  _skipAutoEmbeddings?: boolean;

  /**
   * Allow arbitrary field values to be passed.
   *
   * This index signature is intentionally `any` (not `unknown`): subclass
   * option interfaces across every package (e.g. `FeatureDefinitionOptions`)
   * are plain interfaces with no index signature, and TS does not consider
   * such an interface assignable to `[key: string]: unknown` — only to
   * `[key: string]: any`. Narrowing it would break `super(options)` in every
   * downstream model. Documented irreducible leaf (S4 #1579).
   */
  // biome-ignore lint/suspicious/noExplicitAny: subclass option interfaces (plain, no index signature) are assignable to `[key:string]:any` but NOT to `:unknown`; narrowing breaks `super(options)` in every downstream model. S4 #1579.
  [key: string]: any;
}

/**
 * Caller context for public/read serialization.
 */
export interface PublicJsonOptions {
  /**
   * Resolved permission slugs held by the caller. Fields declared with
   * `@field({ readPermission })` are omitted unless this iterable contains the
   * required slug. Missing permissions fail closed.
   */
  permissions?: Iterable<string> | null;
}

interface PublicJsonProjectionContext {
  permissions: ReadonlySet<string>;
}

const EMPTY_PUBLIC_JSON_PERMISSIONS = new Set<string>();

function normalizePublicJsonOptions(
  options: PublicJsonOptions | undefined,
): PublicJsonProjectionContext {
  const rawPermissions = options?.permissions;
  if (!rawPermissions) {
    return { permissions: EMPTY_PUBLIC_JSON_PERMISSIONS };
  }
  if (rawPermissions instanceof Set) {
    return { permissions: rawPermissions };
  }
  return { permissions: new Set(rawPermissions) };
}

/**
 * Options for the relationship loaders {@link SmrtObject.loadRelated},
 * {@link SmrtObject.loadRelatedMany}, and {@link SmrtObject.getRelated}.
 */
export interface LoadRelatedOptions {
  /**
   * Bypass the cross-tenant isolation guard.
   *
   * By default, resolving a relationship from a tenant-scoped object to an
   * object in a *different*, non-null tenant throws a `TenantIsolationError`.
   * Set this to `true` for deliberate cross-tenant flows (admin tooling,
   * migrations, super-admin bypass paths) where the access is intentional.
   *
   * @default false
   */
  allowCrossTenant?: boolean;
}

/**
 * Options accepted by the AI operations {@link SmrtObject.is},
 * {@link SmrtObject.do}, and {@link SmrtObject.describe}.
 *
 * Extends the underlying AI client's {@link AITextCompletionOptions} (model,
 * temperature, maxTokens, …) with two non-standard control keys that are
 * consumed by these methods and NOT forwarded to `ai.message()`.
 */
export interface AiOperationOptions extends AITextCompletionOptions {
  /**
   * Set to `false` to omit the injected object "content body" — for callers
   * that already curate the relevant fields into the instruction/criteria
   * string. Any other value (including `undefined`) injects it.
   */
  includeData?: boolean;

  /**
   * Override the injected object-data truncation budget, in characters.
   */
  maxDataLength?: number;

  /**
   * Inference tier for this call (#4750). Resolved through the inference seam
   * (`auto` → `inference.defaultTier`, else `good`); with no `inference`
   * config every tier uses the configured client. Calls with a tier add
   * `tierRequested` / `tierResolved` to `usageTags`. Not forwarded to
   * `ai.message()`.
   */
  tier?: InferenceTierRequest;

  /** Latency hint passed to the tier binding. Not forwarded to `ai.message()`. */
  latency?: InferenceLatency;

  /**
   * Registered prompt key, passed to the inference resolver with `tier` so
   * prompt-scoped bindings apply. Not forwarded to `ai.message()`.
   */
  promptKey?: string;

  /**
   * Project selector forwarded to inference and decision track resolvers (#6565).
   * Stripped before provider calls so unconfigured parity stays byte-identical.
   */
  projectId?: string | null;

  /**
   * Persona selector forwarded to inference and decision track resolvers (#6565).
   * Stripped before provider calls so unconfigured parity stays byte-identical.
   */
  personaId?: string | null;

  /**
   * Operation selector forwarded to inference and decision track resolvers (#6565).
   * Stripped before provider calls so unconfigured parity stays byte-identical.
   */
  operation?: string;

  /**
   * Per-call usage tags, forwarded to `ai.message()`; the SDK merges them
   * into the usage event (`_smrt_ai_usage.tags`).
   */
  usageTags?: Record<string, string>;

  /**
   * Lowest tier a chain tier may degrade to when all its candidates fail
   * (#4752). Prompts set it from `ai.minimumTier`. Not forwarded to
   * `ai.message()`.
   */
  minimumTier?: InferenceTier;

  /**
   * Return the text a chain candidate already streamed when it fails
   * mid-stream, instead of throwing (#4752). Not forwarded to `ai.message()`.
   */
  allowPartial?: boolean;

  /**
   * Whether the class's registered tools are required for this call (#4758).
   * On a tier whose bound model cannot call tools, `'required'` (the
   * default) throws `InferenceUnavailableError` (`reason: 'capability'`)
   * and `'optional'` runs without them, tagged `capabilityFallback:
   * 'tools→none'`. Not forwarded to `ai.message()`.
   */
  toolUse?: AiToolUse;

  /**
   * Transcript directive (#4780), only while the app enables
   * `inference.transcripts`: `true` always stores this call's transcript,
   * `false` never does; omitted, successes are sampled. Not forwarded to
   * `ai.message()`.
   */
  transcript?: boolean;

  /**
   * The AI run this call belongs to (#5005), passed explicitly and never
   * ambient: a call without it is not part of any run. The call reserves and
   * settles under the run's budget. The tracked client strips it before the
   * provider sees the call; it is never forwarded to `ai.message()`.
   */
  runContext?: AiRunContext;
}

/** See {@link AiOperationOptions.toolUse}. */
export type AiToolUse = 'required' | 'optional';

/** Text-cast result columns a grouped junction upsert returns for correlation. */
const STORED_ID_ALIAS = '_smrt_stored_id';
const STORED_KEY_ALIAS = '_smrt_stored_key_';
/** A UUID in any letter case (a native UUID column returns it lower-case). */
const UUID_TEXT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The key field's value when each relationship was cached, per instance. Kept
 * outside the instance so it adds no own member to every model.
 */
const relationshipCacheKeys = new WeakMap<SmrtObject, Map<string, unknown>>();

/** Tag value recorded when `is()` / `evaluate()` ask for a text verdict. */
const JSON_TEXT_FALLBACK = 'json→text';
/** Tag value recorded when optional tools are dropped. */
const TOOLS_DROPPED_FALLBACK = 'tools→none';

/** How an AI operation's request is shaped for the bound model (#4758). */
interface AiRequestShape {
  /** Send `responseFormat: json_object`. */
  json: boolean;
  tools: AITool[] | undefined;
  /** `capabilityFallback` tag values, in order. */
  fallbacks: string[];
  /** Fallbacks an executor may apply per candidate (chain targets). */
  capabilityFallback?: InferenceCapabilityFallbackOption;
}

/** True for a JSON `responseFormat` (`json_object` or `json_schema`). */
function isJsonResponseFormat(format: unknown): boolean {
  const type = (format as { type?: unknown } | undefined)?.type;
  return type === 'json_object' || type === 'json_schema';
}

const JSON_VERDICT_ASK =
  "Does the content meet all the given criteria? Reply with a json object with a single boolean 'result' property";
const TEXT_VERDICT_ASK =
  'Does the content meet all the given criteria? Answer with the single word yes or no.';

/**
 * Record, for the change feed, the id and owner of the row a delete statement
 * removed, captured together at the statement so no later hook can pair the
 * owner with another id or change it.
 *
 * - The owner comes from the statement's returned ownership columns for the
 *   row whose id matches the bound id (both sides in the engine's canonical
 *   id form), resolved against the same ownership snapshot the statement used.
 * - When the statement removed no row under the id and the row is proven
 *   absent, the provisional owner the feed writer recorded before any model
 *   hook ran stands (a delete of a row already gone).
 * - Otherwise the owner is unresolved and nothing is recorded: a failed
 *   lookup, a row that is still present (the delete was suppressed), or a
 *   returned row that does not carry an ownership column. None of these may
 *   become a global entry.
 *
 * A class that persists no ownership column keeps the provisional owner.
 */
function noteDeletedRowOwner(
  instance: SmrtObject,
  context: object,
  plan: ChangeFeedOwnerPlan,
  rowId: unknown,
  removedRow: Record<string, unknown> | undefined,
  absent: boolean,
): void {
  try {
    const ownerColumns = changeFeedPlanStoredColumns(plan);
    if (ownerColumns === undefined) {
      noteChangeFeedWriteOwner(context, undefined, rowId);
      return;
    }
    const provisional = changeFeedWriteOwner(context);
    if (ownerColumns.length === 0) {
      noteChangeFeedWriteOwner(
        context,
        provisional
          ? provisional.tenantId
          : resolveChangeFeedTenantIdFromStoredRow(plan, instance, {}),
        rowId,
      );
      return;
    }
    if (removedRow) {
      noteChangeFeedWriteOwner(
        context,
        resolveChangeFeedTenantIdFromStoredRow(plan, instance, removedRow),
        rowId,
      );
      return;
    }
    noteChangeFeedWriteOwner(
      context,
      absent && provisional ? provisional.tenantId : undefined,
      rowId,
    );
  } catch {
    noteChangeFeedWriteOwner(context, undefined, rowId);
  }
}

/**
 * Base class for all persistent SMRT domain objects.
 *
 * Provides a full ORM lifecycle: construct with options, call `initialize()`,
 * then use `save()` / `delete()` for persistence. Objects are identified by a
 * UUID `id` and an optional URL-friendly `slug` (auto-generated from `name`,
 * `title`, `label`, or `id` if not provided).
 *
 * Key capabilities:
 * - **Persistence**: `save()` (upsert with retry), `delete()` (with hooks)
 * - **Loading**: `loadFromId()`, `loadFromSlug()` (called automatically by `initialize()`)
 * - **AI operations**: `is()` (boolean criteria check), `do()` (freeform instruction)
 * - **Relationships**: `loadRelated()` (foreignKey), `loadRelatedMany()` (oneToMany)
 * - **Context memory**: `remember()` / `recall()` / `recallAll()` / `forget()` / `forgetScope()`
 * - **STI support**: `_meta_type` discriminator, `_meta_data` JSONB for child fields
 * - **Serialization**: `toJSON()` (framework-managed, handles STI), `transformJSON()` (override hook)
 *
 * @example
 * ```typescript
 * @smrt()
 * class Product extends SmrtObject {
 *   name: string = '';
 *   price: number = 0.0;
 * }
 *
 * const product = new Product({ db: myDb, name: 'Widget', price: 9.99 });
 * await product.initialize();
 * await product.save();
 * console.log(product.id); // auto-generated UUID
 * ```
 */
export class SmrtObject extends SmrtClass {
  static {
    Object.defineProperty(SmrtObject, Symbol.for('smrt.frameworkBase'), {
      value: true,
    });
  }
  private _writeThroughDraft: Record<string, unknown> = {};
  private _writeThroughRead: Record<string, unknown> = {};
  private _writingThrough = false;
  private _writeThroughOriginalLinks: Record<string, unknown> = {};

  /** Owning-model SQL projections for non-column inline fields.
   * Each query returns id, tenantId, value; compose authorized public selects
   * through collection.buildProjectionQuery(). Never use request-derived SQL.
   */
  static async resolveWriteThroughVirtualProjection(
    _via: string,
    _options: SmrtObjectOptions,
  ): Promise<Record<string, { sql: string; values: unknown[] }>> {
    return {};
  }

  /** Collection read snapshot; never marks an inline field dirty. */
  _setWriteThroughRead(values: Record<string, unknown>): void {
    Object.assign(this._writeThroughRead, values);
  }

  /** Domain-owned defaults (for example the linked Profile's classification). */
  protected async writeThroughDefaults(
    _via: string,
  ): Promise<Record<string, unknown>> {
    return {};
  }
  protected async readWriteThroughVirtual(
    _via: string,
    _target: SmrtObject,
  ): Promise<Record<string, unknown>> {
    return {};
  }
  protected async saveWriteThroughVirtual(
    _via: string,
    _target: SmrtObject,
    values: Record<string, unknown>,
  ): Promise<void> {
    if (Object.keys(values).length)
      throw new Error('This model has no write-through virtual-field adapter');
  }

  private installWriteThroughFields(): void {
    const config = ObjectRegistry.getConfig(
      this.getResolvedQualifiedName(),
    ).writeThrough;
    const names = Object.values(config ?? {}).flatMap((link) => [
      ...link.fields,
      ...Object.keys(link.virtualFields ?? {}),
    ]);
    const rowValues = getRowValues(this.options);
    for (const name of names) {
      if (Object.getOwnPropertyDescriptor(this, name)) continue;
      Object.defineProperty(this, name, {
        configurable: true,
        get: () =>
          this._writeThroughDraft[name] ?? this._writeThroughRead[name],
        set: (value: unknown) => {
          this._writeThroughDraft[name] = value;
        },
      });
      // Same split as `initializePropertiesFromOptions`: on options built by
      // a collection a service-named option is never row data.
      const draft =
        rowValues && isServiceOptionKey(name)
          ? rowValues[name]
          : this.options[name];
      if (draft !== undefined) this._writeThroughDraft[name] = draft;
    }
  }

  /**
   * Names of write-through fields with an edit pending: set on this instance
   * and not yet saved to the linked record. Empty when there are none. Lets an
   * owning package tell whether a save would write a linked record without
   * reading framework state.
   */
  public getPendingWriteThroughFields(): string[] {
    return Object.keys(this._writeThroughDraft);
  }

  /** Populate inline edits only for an explicitly requested web/display read. */
  public async hydrateWriteThrough(): Promise<void> {
    const config = ObjectRegistry.getConfig(
      this.getResolvedQualifiedName(),
    ).writeThrough;
    if (!config) return;
    ObjectRegistry.getWriteThroughFields(this.getResolvedQualifiedName());
    const own = this as unknown as Record<string, unknown>;
    for (const [via, link] of Object.entries(config)) {
      if (!own[via]) continue;
      const edge = ObjectRegistry.getRelationships(
        this.getResolvedQualifiedName(),
      ).find((r) => r.fieldName === via);
      if (!edge)
        throw new Error(`writeThrough relationship ${via} is unavailable`);
      const collection = await ObjectRegistry.getCollection(
        await resolveRelationshipTargetName(edge),
        { ...this.options, db: this.db },
      );
      const target = await collection.get(String(own[via]), { cache: false });
      if (
        !target ||
        (target as unknown as Record<string, unknown>).tenantId !== own.tenantId
      )
        continue;
      // Public select enforces the target's field policy and beforeList scope.
      const rows = await collection.list({
        where: { id: own[via] },
        select: ['id', ...link.fields] as ['id'],
        limit: 1,
      });
      if (!rows.length) continue;
      for (const name of link.fields)
        this._writeThroughRead[name] = (rows[0] as Record<string, unknown>)[
          name
        ];
      if (link.virtualFields) {
        Object.assign(
          this._writeThroughRead,
          await this.readWriteThroughVirtual(via, target),
        );
      }
    }
  }

  private async persistWriteThrough(): Promise<void> {
    const config = ObjectRegistry.getConfig(
      this.getResolvedQualifiedName(),
    ).writeThrough;
    if (!config || !Object.keys(this._writeThroughDraft).length) return;
    ObjectRegistry.getWriteThroughFields(this.getResolvedQualifiedName());
    const own = this as unknown as Record<string, unknown>;
    for (const [via, link] of Object.entries(config)) {
      const names = [...link.fields, ...Object.keys(link.virtualFields ?? {})];
      const values = Object.fromEntries(
        names
          .filter((name) => Object.hasOwn(this._writeThroughDraft, name))
          .map((name) => [name, this._writeThroughDraft[name]]),
      );
      if (!Object.keys(values).length) continue;
      const edge = ObjectRegistry.getRelationships(
        this.getResolvedQualifiedName(),
      ).find((r) => r.fieldName === via);
      if (!edge)
        throw new Error(`writeThrough relationship ${via} is unavailable`);
      const targetName = await resolveRelationshipTargetName(edge);
      const collection = await ObjectRegistry.getCollection(targetName, {
        ...this.options,
        db: this.db,
      });
      let target: SmrtObject | null;
      if (own[via]) {
        target = await collection.get(String(own[via]), { cache: false });
        if (!target) throw new Error('The linked record is unavailable');
        const hasInlineEdits = Object.values(values).some(
          (v) => v !== '' && v !== null && v !== undefined,
        );
        if (
          hasInlineEdits &&
          (!this._persisted ||
            own[via] !== this._writeThroughOriginalLinks[via])
        )
          throw new Error(
            'Choose an existing record without inline edits, or edit the current linked record',
          );
        if (
          (target as unknown as Record<string, unknown>).tenantId !==
          own.tenantId
        )
          throw new Error('Write-through edits require the same tenant');
        // Blank form inputs select an existing record without editing it.
        // Clearing fields is intentional only while retaining the current link.
        if (
          (!this._persisted ||
            own[via] !== this._writeThroughOriginalLinks[via]) &&
          !hasInlineEdits
        )
          continue;
        const permitted = await collection.list({
          where: { id: own[via] },
          select: ['id', ...link.fields] as ['id'],
          limit: 1,
        });
        if (!permitted.length)
          throw new Error('The linked record is unavailable for editing');
        if (this._mayReplaceRow) {
          this.requireReplaceable(
            {
              ...target.matchedRowOf(
                target as unknown as Record<string, unknown>,
              ),
              linked: targetName,
            },
            () =>
              new CreateConflictError(
                'The linked record cannot be changed by this request.',
              ),
          );
        }
        for (const name of link.fields)
          if (Object.hasOwn(values, name))
            (target as unknown as Record<string, unknown>)[name] = values[name];
        await target.save();
      } else {
        const scalar = Object.fromEntries(
          link.fields
            .filter((name) => Object.hasOwn(values, name))
            .map((name) => [name, values[name]]),
        );
        if (link.createType) {
          const info = ObjectRegistry.getClass(link.createType);
          const base = ObjectRegistry.getClass(targetName);
          if (
            !info ||
            !base ||
            ((info.qualifiedName ?? info.name) !==
              (base.qualifiedName ?? base.name) &&
              !ObjectRegistry.getInheritanceChain(
                info.qualifiedName ?? info.name,
              ).includes(base.qualifiedName ?? base.name))
          )
            throw new Error('Invalid write-through create type');
          scalar._meta_type = info.qualifiedName ?? info.name;
        }
        const create = async (decision: Record<string, unknown> = {}) =>
          collection.create({
            ...scalar,
            ...(await this.writeThroughDefaults(via)),
            tenantId: own.tenantId,
            ...decision,
          });
        if (this._mayReplaceRow) {
          // The caller must be allowed to create the linked record, and to
          // update a stored one it matches. Both are decided once this save's
          // transaction has ended.
          const model = scalar._meta_type ?? targetName;
          this.requireReplaceable(
            { id: undefined, model: String(model), linked: targetName },
            permissionDenied,
          );
          try {
            target = await create({
              _mayReplaceRow: (row: MatchedRow) =>
                this.requireReplaceable({ ...row, linked: targetName }),
            });
          } catch (error) {
            if (isUniqueViolationError(error)) throw new CreateConflictError();
            throw error;
          }
        } else {
          target = await create();
        }
        own[via] = target.id;
      }
      const virtual = Object.fromEntries(
        Object.keys(link.virtualFields ?? {})
          .filter((name) => Object.hasOwn(values, name))
          .map((name) => [name, values[name]]),
      );
      await this.saveWriteThroughVirtual(via, target, virtual);
    }
  }

  private _displayLabel: string | undefined;

  /** @internal Collection hydration only; never populated from request input. */
  _setDisplayLabel(value: unknown): void {
    this._displayLabel = typeof value === 'string' ? value : undefined;
  }

  /**
   * Database table name for this object
   */
  public _tableName!: string;

  /**
   * Cache for loaded relationships to avoid repeated database queries
   * Maps fieldName to loaded object(s)
   */
  private _loadedRelationships: Map<string, unknown> = new Map();

  /**
   * Whether this object is backed by an existing database row.
   *
   * Set when the object is hydrated from the database (collection
   * get/list/query, `loadFromId()`, `loadFromSlug()`) and after a successful
   * `save()`. `save()` uses it to target the primary key on upsert instead
   * of the natural-key conflict columns, so natural-key edits (e.g. renaming
   * a slug) update the existing row rather than colliding on `*_pkey`
   * (issue #1472).
   */
  private _persisted = false;
  private _explicitId = false;

  /**
   * When set (and the object is not yet persisted), `save()` performs a plain
   * INSERT instead of an upsert, so ANY collision — primary key or natural
   * key — surfaces as a constraint error rather than adopting/updating an
   * existing row. Used by write paths where row identity is an explicit
   * client-supplied id (sync-apply, #1759). Becomes inert once `_persisted`
   * is true.
   */
  private _insertOnly = false;
  private _insertOnlyPreserveDerivedSlug = false;

  /**
   * The slug {@link getSlug} derived from a human value (`name`, `title` or
   * `label`), or `null` when the slug was set explicitly or derived from the
   * id. A human value is not an identity — two pictures named `photo.jpg`, two
   * articles titled "Council meeting" — so a NEW object whose natural key only
   * matches an existing row through such a slug never adopts that row: it
   * saves under a unique slug instead (see {@link writeNaturalKeyRow}).
   */
  private _derivedSlug: string | null = null;

  /** The slug as first derived, before any free-slug move (see above). */
  private _derivedSlugBase: string | null = null;

  /**
   * Set by `getOrUpsert()`'s create path: a derived slug then names the row
   * to update in place, as an explicit key does, instead of moving.
   */
  private _adoptNaturalKey = false;

  /**
   * Set by a request-facing write ({@link createForRequest},
   * {@link writeForRequest}): whether the caller may replace the stored row the
   * natural key matches, and write the linked records. Unset, the row is
   * adopted and the records are written.
   */
  private _mayReplaceRow: MayReplaceRow | null = null;

  /** The matched rows `_mayReplaceRow` allowed: each id, of that model. */
  private _replaceableRows: MatchedRow[] = [];

  /** Whether a {@link settleReplacement} of this object is in progress. */
  private _settlingReplacement = false;

  /**
   * Override options with SmrtObjectOptions type for proper type narrowing.
   * Initialized by parent constructor via super() call.
   */
  public declare options: SmrtObjectOptions;

  /**
   * Unique identifier for the object
   */
  protected _id: string | null | undefined;

  /**
   * URL-friendly identifier
   */
  protected _slug: string | null | undefined;

  /**
   * Optional context to scope the slug
   */
  protected _context: string | null | undefined;

  /**
   * Creation timestamp
   */
  public created_at: Date | null | undefined = null;

  /**
   * Last update timestamp
   */
  public updated_at: Date | null | undefined = null;
  private _syncMetadata: SmrtSyncMetadata | null = null;

  /** Sync state read from or committed to the backing row. */
  get syncMetadata(): SmrtSyncMetadata | null {
    return this._syncMetadata;
  }

  /** @internal Read only from a physical row, never from model input or STI JSON. */
  hydrateSyncMetadata(row: Record<string, unknown>): void {
    const origin = row._sync_origin_device_id;
    const revision = Number(row._sync_revision);
    this._syncMetadata =
      typeof origin === 'string' &&
      Number.isSafeInteger(revision) &&
      revision > 0
        ? Object.freeze({
            originDeviceId: origin,
            revision,
            tombstone: false,
          })
        : null;
  }

  /**
   * Resolve this class's merged (inherited) field set before a write takes
   * its change-feed ownership snapshot: a subtype's own declarations can omit
   * the owner field its parent declares. One attempt; when it fails the
   * ownership lookup reports the class as unresolved and the feed records
   * nothing rather than a global entry.
   */
  private async warmChangeFeedOwnerFields(): Promise<void> {
    try {
      await ObjectRegistry.getAllFields(this.getResolvedQualifiedName());
    } catch {
      // Left unresolved; see above.
    }
  }

  private normalizeSyncRowId(id: string): string {
    if (
      ObjectRegistry.getConfig(this.getResolvedQualifiedName()).idType ===
        'text' ||
      (!usesPostgresDialect(this.db) && !this.isPositivelyNativeDuckDb())
    )
      return id;
    const hex = id.replace(/[-{}]/g, '').toLowerCase();
    return /^[0-9a-f]{32}$/.test(hex)
      ? [
          hex.slice(0, 8),
          hex.slice(8, 12),
          hex.slice(12, 16),
          hex.slice(16, 20),
          hex.slice(20),
        ].join('-')
      : id;
  }

  private nextSyncMetadata(
    write?: SmrtSyncWrite,
    trackSync = false,
  ): SmrtSyncMetadata | null {
    const previous = this._syncMetadata;
    if (!write && !previous && !trackSync) return null;
    if (write && trackSync) {
      throw new ValidationError(
        'Choose either local tracking or an incoming revision',
        'VALIDATION_SYNC_METADATA',
      );
    }
    const revision = validateSyncRevision(
      write?.originDeviceId ?? getDatabaseSyncDeviceId(this.db),
      write ? write.revision : (previous?.revision ?? 0) + 1,
    );
    if (write && previous && compareSyncRevisions(revision, previous) <= 0) {
      throw syncRevisionConflict(this.id);
    }
    return Object.freeze({ ...revision, tombstone: false });
  }

  /**
   * Creates a new SmrtObject instance
   *
   * @param options - Configuration options including identifiers and metadata
   * @throws Error if options is null
   */
  constructor(options: SmrtObjectOptions = {}) {
    super(options);
    // Explicitly set child's options property after parent initialization
    // This is required because the override declaration creates a new property slot
    this.options = options;
    if (options === null) {
      throw new Error('options cant be null');
    }
    this._id = options.id || null;
    this._explicitId = Boolean(options.id);
    this._slug = options.slug || null;
    this._context = options.context || '';

    // Auto-register the class if it's not already registered
    // and it's not the base SmrtObject class itself
    // Skip registration during field extraction to avoid infinite recursion
    if (
      this.constructor !== SmrtObject &&
      !ObjectRegistry.getClassByConstructor(
        this.constructor as typeof SmrtObject,
      ) &&
      !options?._skipRegistration
    ) {
      ObjectRegistry.register(this.constructor as typeof SmrtObject, {});
    }
    this._className = this.options._className || this.getResolvedClassName();
    if (this.constructor !== SmrtObject) {
      installSmrtConstructorWriteTracker(this, options);
    }
  }

  private getRegisteredClassInfo() {
    return ObjectRegistry.getClassByConstructor(
      this.constructor as typeof SmrtObject,
    );
  }

  protected getResolvedClassName(): string {
    return this.getRegisteredClassInfo()?.name || this.constructor.name;
  }

  protected getResolvedQualifiedName(): string {
    const registered = this.getRegisteredClassInfo();
    return (
      registered?.qualifiedName || registered?.name || this.constructor.name
    );
  }

  private getCurrentMetaType(): string | undefined {
    // `_meta_type` is the STI discriminator stamped on at runtime, not a
    // declared member — read it through an indexable view of `this`.
    const metaType = (this as unknown as Record<string, unknown>)._meta_type;
    return typeof metaType === 'string' ? metaType : undefined;
  }

  private isLegacySTIDiscriminatorUpgrade(
    currentMetaType: string | undefined,
    nextMetaType: unknown,
  ): currentMetaType is string {
    return (
      typeof nextMetaType === 'string' &&
      typeof currentMetaType === 'string' &&
      currentMetaType !== nextMetaType &&
      !currentMetaType.includes(':') &&
      isValidMetaType(currentMetaType, this.getResolvedQualifiedName()) &&
      isValidMetaType(nextMetaType, this.getResolvedQualifiedName())
    );
  }

  private async planPersistenceWrite(
    className: string,
    tableStrategy: string,
    data: Record<string, unknown>,
    conflictColumns: string[],
  ): Promise<PersistenceWritePlan> {
    const upsertPlan: PersistenceWritePlan = {
      type: 'upsert',
      conflictColumns,
    };

    if (tableStrategy !== 'sti' || !data.id) {
      return upsertPlan;
    }

    const currentMetaType = this.getCurrentMetaType();
    const nextMetaType = data._meta_type;
    if (!this.isLegacySTIDiscriminatorUpgrade(currentMetaType, nextMetaType)) {
      return upsertPlan;
    }
    const qualifiedMetaType = String(nextMetaType);
    const conflictIdentity: Record<string, unknown> = {};
    for (const column of conflictColumns.filter(
      (conflictColumn) => conflictColumn !== '_meta_type',
    )) {
      if (!Object.hasOwn(data, column)) {
        return upsertPlan;
      }
      conflictIdentity[column] = data[column];
    }

    const id = String(data.id);
    const existingById = await ErrorUtils.withRetry(
      async () => {
        try {
          return await this.db.get(this.tableName, { id });
        } catch (error) {
          throw DatabaseError.queryFailed(
            `get(${this.tableName}, legacy STI id)`,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
      3,
      500,
    );

    if (!existingById || existingById._meta_type !== currentMetaType) {
      return upsertPlan;
    }

    const slug = String(data.slug ?? '');
    const context = String(data.context ?? '');
    const existingQualified = await ErrorUtils.withRetry(
      async () => {
        try {
          return await this.db.get(this.tableName, {
            ...conflictIdentity,
            _meta_type: qualifiedMetaType,
          });
        } catch (error) {
          throw DatabaseError.queryFailed(
            `get(${this.tableName}, qualified STI conflict identity)`,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
      3,
      500,
    );

    if (existingQualified && existingQualified.id !== id) {
      throw DatabaseError.stiDiscriminatorConflict({
        className,
        tableName: this.tableName,
        id,
        slug,
        context,
        conflictIdentity,
        legacyMetaType: currentMetaType,
        qualifiedMetaType,
        duplicateId: String(existingQualified.id),
      });
    }

    // This mirrors save()'s current last-writer-wins behavior: the probe and
    // update are not transactional, so concurrent saves may both choose this.
    return { type: 'updateById', qualifiedMetaType };
  }

  /**
   * Protected setter for ID to maintain type safety
   * Used internally by collection.create() and other framework code
   * @internal
   */
  protected setId(id: string): void {
    if (id !== this._id) this._explicitId = true;
    this._id = id;
  }

  /** True when a caller supplied the id, including through the public setter. */
  protected get hasExplicitId(): boolean {
    return this._explicitId;
  }

  /**
   * Whether this object is backed by an existing database row.
   *
   * True after hydration from the database (collection get/list/query,
   * `loadFromId()`, `loadFromSlug()`) or after a successful `save()`.
   */
  public get isPersisted(): boolean {
    return this._persisted;
  }

  /**
   * Marks this object as backed by an existing database row, so `save()`
   * targets the primary key instead of the natural-key conflict columns.
   * Called by framework hydration paths (issue #1472).
   * @internal
   */
  public markAsPersisted(): void {
    this._persisted = true;
  }

  /**
   * Requires the initial `save()` to be a plain INSERT: a collision on the
   * primary key or any natural-key unique constraint raises a typed error
   * instead of upsert-adopting an existing row. Set via
   * `collection.create({ _insertOnly: true })` for write paths where row
   * identity is an explicit client-supplied id (sync-apply, #1759).
   * With `preserveDerivedSlug`, automatically derived names retain safe slug
   * disambiguation. Explicit keys and getOrUpsert's adoption path still INSERT
   * strictly; neither can replace an existing identity. No effect once persisted.
   * @internal
   */
  public requireInsertOnSave(
    options: { preserveDerivedSlug?: boolean } = {},
  ): void {
    // A model may not relax an earlier strict insert requested by its caller.
    if (this._insertOnly && !this._insertOnlyPreserveDerivedSlug) return;
    this._insertOnly = true;
    this._insertOnlyPreserveDerivedSlug = options.preserveDerivedSlug ?? false;
  }

  /**
   * Makes the initial `save()` update the row its natural key names in place
   * — even when the slug was derived from `name`/`title`/`label` — instead of
   * moving to a free slug. Set by `collection.getOrUpsert()`'s create path,
   * whose contract is "update the row this data identifies". The ownership
   * guard still applies. No effect once the object is persisted.
   * @internal
   */
  public adoptNaturalKeyOnSave(): void {
    this._adoptNaturalKey = true;
  }

  /**
   * Requires `mayReplaceRow` to allow the stored row the natural key of the
   * initial `save()` matches, before that row is updated in place. A row it
   * does not allow raises {@link CreateConflictError} and stays unchanged.
   * Set via `collection.create({ _mayReplaceRow })`; no effect once persisted.
   * @internal
   */
  public requireReplaceDecisionOnSave(mayReplaceRow: MayReplaceRow): void {
    this._mayReplaceRow = mayReplaceRow;
  }

  /**
   * Run `write`, whose saves of this loaded object ask `mayReplaceRow` about
   * each linked record they write. The decision ends with the call.
   * @internal
   */
  public async withReplaceDecision<T>(
    mayReplaceRow: MayReplaceRow,
    write: () => Promise<T>,
  ): Promise<T> {
    const previous = this._mayReplaceRow;
    const allowed = this._replaceableRows;
    this._mayReplaceRow = mayReplaceRow;
    this._replaceableRows = [];
    try {
      return await write();
    } finally {
      this._mayReplaceRow = previous;
      this._replaceableRows = allowed;
    }
  }

  /**
   * Run a save's write, and settle the decision on a stored row it matched.
   *
   * The write stops at the row it matched, inside the write queue or the
   * transaction that found it. The caller's decision may itself use the
   * database, so it is made here, after the write has let go of both, and the
   * write then runs again. It accepts the allowed row only: another row
   * matched meanwhile is decided in turn. Inside another call for the same
   * object, that outer one repeats its whole transaction instead.
   * @internal
   */
  public async settleReplacement<T>(write: () => Promise<T>): Promise<T> {
    if (this._settlingReplacement) return write();
    this._settlingReplacement = true;
    try {
      // A link takes two decisions at most: a new record, then the stored one
      // it matches.
      const links = Object.keys(
        ObjectRegistry.getConfig(this.getResolvedQualifiedName())
          .writeThrough ?? {},
      ).length;
      for (let attempt = 0; attempt < 5 + 2 * links; attempt += 1) {
        try {
          return await write();
        } catch (error) {
          if (!(error instanceof UndecidedReplacement)) throw error;
          if ((await this._mayReplaceRow?.(error.row)) !== true) {
            throw error.refusal();
          }
          this._replaceableRows.push(error.row);
        }
      }
      throw new CreateConflictError();
    } finally {
      this._settlingReplacement = false;
    }
  }

  /**
   * Called by {@link delete} right before the statement that removes this row,
   * with the database that statement runs on, for a model that must write
   * something with every delete of its rows. The two commit or roll back
   * together where the adapter has transactions. The `beforeDelete` hook runs
   * earlier, outside that transaction. The row may no longer be stored, and
   * rows removed by a cascade are not reported. Call `super` in an override.
   */
  protected async beforeRowDelete(_db: DatabaseInterface): Promise<void> {}

  protected async verifyStorageReady(): Promise<void> {
    await verifyPersistenceTable(
      this.db,
      this.tableName,
      this.getResolvedClassName(),
      this.getDatabaseEngineHint(),
    );
  }

  /**
   * Run work for this object in a root database transaction.
   *
   * Database rollback cannot undo JavaScript mutations made by save(). This
   * helper therefore restores persistence identity and revision metadata when
   * the transaction rejects, allowing the same instance to be corrected and
   * retried without a false revision conflict. Domain-field mutations remain
   * caller-owned so the caller can inspect or amend them before retrying.
   * When native DuckDB refuses a nested transaction, an opt-in caller can
   * join it. A failure then aborts the enclosing transaction.
   */
  public async withTransaction<T>(
    operation: (bound: this) => Promise<T>,
    options: { joinCallerDuckDbTransaction?: boolean } = {},
  ): Promise<T> {
    const database = this.db;
    if (!database.transaction) {
      throw new Error('Object transaction requires transaction support');
    }
    const joinDuckDb =
      options.joinCallerDuckDbTransaction === true &&
      this.isPositivelyNativeDuckDb();
    const persistence = {
      id: this._id,
      slug: this._slug,
      context: this._context,
      createdAt:
        this.created_at instanceof Date
          ? new Date(this.created_at)
          : this.created_at,
      updatedAt:
        this.updated_at instanceof Date
          ? new Date(this.updated_at)
          : this.updated_at,
      persisted: this._persisted,
      syncMetadata: this._syncMetadata,
    };
    try {
      return await withEmbeddedWriteTransaction(
        database,
        isEmbeddedDatabase(database),
        (transaction) =>
          this.withDatabase(transaction, async (bound) => {
            try {
              return await operation(bound);
            } catch (error) {
              if (joinDuckDb && transaction === database) {
                await abortJoinedDuckDbTransaction(
                  transaction,
                  'SMRT object operation failed in a joined caller transaction',
                );
              }
              throw error;
            }
          }),
        joinDuckDb,
      );
    } catch (error) {
      this._id = persistence.id;
      this._slug = persistence.slug;
      this._context = persistence.context;
      this.created_at = persistence.createdAt;
      this.updated_at = persistence.updatedAt;
      this._persisted = persistence.persisted;
      this._syncMetadata = persistence.syncMetadata;
      throw error;
    }
  }

  /**
   * Protected setter for STI discriminator to maintain type safety
   * Used internally for Single Table Inheritance support
   * @internal
   */
  protected setMetaType(metaType: string): void {
    // `_meta_type` is the STI discriminator stamped on at runtime, not a
    // declared member — write it through an indexable view of `this`.
    (this as unknown as Record<string, unknown>)._meta_type = metaType;
  }

  /**
   * Smart clone helper to avoid array/object aliasing (Issue #22)
   *
   * Clones values to prevent shared references between options and instance properties:
   * - Primitives (string, number, boolean, null, undefined): No clone needed
   * - Dates: No clone needed (immutable)
   * - Field instances: No clone needed (framework objects)
   * - Arrays: Shallow clone
   * - Plain objects: Shallow clone
   * - Other objects: Pass through (class instances, etc.)
   *
   * @param value - Value to clone
   * @returns Cloned value or original if no cloning needed
   * @private
   */
  private cloneValue(value: unknown): unknown {
    // Primitives and null/undefined - no clone needed
    if (value === null || value === undefined) return value;
    if (typeof value !== 'object') return value;

    // Dates - immutable, no clone needed
    if (value instanceof Date) return value;

    // Arrays - shallow clone to avoid aliasing
    if (Array.isArray(value)) return [...value];

    // Plain objects - shallow clone to avoid aliasing
    // Check if it's a plain object (created via {} or Object.create(null))
    const proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) {
      return { ...value };
    }

    // Other objects (class instances, etc.) - pass through
    return value;
  }

  /**
   * Initialize properties from options after field initializers have run
   * This ensures option values take precedence over default field initializer values
   * Uses smart cloning to prevent array/object aliasing (Issue #22)
   */
  private async initializePropertiesFromOptions(): Promise<void> {
    const options = this.options;

    // Set base properties that exist on SmrtObject
    if (options.created_at !== undefined) this.created_at = options.created_at;
    if (options.updated_at !== undefined) this.updated_at = options.updated_at;

    // Set STI discriminator if present
    if (typeof options._meta_type === 'string') {
      this.setMetaType(options._meta_type);
    }

    // Get all fields (both Field instances and plain properties)
    const fields = await fieldsFromClass(
      this.constructor as SmrtObjectConstructor,
    );
    if (!this.isPersisted && this.getRegisteredClassInfo()?.generatedFields)
      ObjectRegistry.assertWritableInput(
        this.getResolvedQualifiedName(),
        options,
      );

    // Dynamic field writes below go through an indexable view of `this`
    // rather than `as any`: option keys come from the field manifest, not
    // the static type, so there is no static member to key into.
    const writable = this as unknown as Record<string, unknown>;

    // Options built by a collection keep row data and service configuration
    // apart: an option named like a service (`metrics`, `usage`, ...) is that
    // service's configuration and nothing else, and the value of a field with
    // the same name arrives separately. Options passed to `new Model()`
    // directly have no such split and are read as before.
    const rowValues = getRowValues(options);
    const normalizedSnapshot = getConstructorNormalizedSnapshot(this);

    // Apply option values to declared model fields only (never undecorated
    // protected/private internal properties on subclass instances).
    for (const key of Object.keys(fields)) {
      // `options` holds the instance's service options; a field of that name
      // is never applied onto it.
      if (isReservedInstanceField(key)) continue;
      const optionValue =
        rowValues && isServiceOptionKey(key) ? rowValues[key] : options[key];
      if (optionValue !== undefined) {
        // Preserve custom constructor type/shape normalizations (e.g.
        // stringifying an object option into a JSON-text field) on unpersisted
        // instances unless the property was subsequently reassigned before
        // `initialize()`. During authoritative DB hydration (`isPersisted`),
        // persisted column values (including SQL `null`) always win so legacy
        // `options.x || ''` constructor fallbacks do not mask stored `null`s.
        if (
          !this.isPersisted &&
          normalizedSnapshot?.has(key) &&
          Object.is(writable[key], normalizedSnapshot.get(key))
        ) {
          continue;
        }
        // Clone value to avoid aliasing (Issue #22)
        const clonedValue = this.cloneValue(optionValue);

        // Check if property is writable before setting (Issue #61)
        // Get descriptor from instance or entire prototype chain
        const descriptor = findHydrationPropertyDescriptor(this, key);

        // Only set if property has a setter or is writable
        // Skip readonly properties (e.g., tableName getter without setter)
        if (!descriptor || descriptor.set || descriptor.writable === true) {
          // Set the property value
          writable[key] = clonedValue;
        }
      }
    }
  }

  /**
   * Gets the unique identifier for this object
   */
  get id(): string | null | undefined {
    return this._id;
  }

  /**
   * Sets the unique identifier for this object
   *
   * @param value - The ID to set
   * @throws Error if the value is invalid
   */
  set id(value: string | null | undefined) {
    if (!value || value === 'undefined' || value === 'null') {
      throw new Error(`id is required, ${value} given`);
    }
    // Model normalization may reassign a framework-generated ID unchanged.
    if (value !== this._id) this._explicitId = true;
    this._id = value;
  }

  /**
   * Gets the URL-friendly slug for this object
   */
  get slug(): string | null | undefined {
    return this._slug;
  }

  /**
   * Sets the URL-friendly slug for this object
   *
   * @param value - The slug to set
   * @throws Error if the value is invalid
   */
  set slug(value: string | null | undefined) {
    if (!value || value === 'undefined' || value === 'null') {
      throw new Error(`slug is invalid, ${value} given`);
    }

    this._slug = value;
  }

  /**
   * Gets the context that scopes this object's slug
   */
  get context(): string {
    return this._context || '';
  }

  /**
   * Sets the context that scopes this object's slug
   *
   * @param value - The context to set
   * @throws Error if the value is invalid
   */
  set context(value: string | null | undefined) {
    if (value !== '' && !value) {
      throw new Error(`context is invalid, ${value} given`);
    }
    this._context = value;
  }

  /**
   * Initializes this object and optionally loads its data from the database.
   *
   * Initialization order:
   * 1. Runs TypeScript field initializers (class property defaults)
   * 2. Applies `options` values on top of defaults (options win)
   * 3. If `options.id` is set, calls `loadFromId()` to hydrate from DB
   * 4. If `options.slug` is set (and no id), calls `loadFromSlug()` instead
   *
   * Runtime schema verification is deferred until the first actual DB
   * operation, which keeps initialization safe for SSR and prerendering
   * without mutating application schema.
   *
   * Called automatically by collection methods. Call manually only when
   * constructing objects outside of a collection.
   *
   * @returns This instance, ready to use (enables chaining)
   *
   * @example
   * ```typescript
   * const product = new Product({ db: myDb, id: 'existing-uuid' });
   * await product.initialize(); // loads product data from DB
   * console.log(product.name);
   * ```
   */
  public async initialize(): Promise<this> {
    await super.initialize();

    // Initialize properties from options AFTER all field initializers have run
    // This prevents TypeScript field initializers from overwriting option values
    // This must run for all classes (decorator-based or not) unless explicitly skipped
    if (!this.options._extractingFields) {
      await this.initializePropertiesFromOptions();
      this.installWriteThroughFields();
    }

    // Defer schema verification until an operation actually touches the
    // backing table. That keeps construction lightweight without hiding schema
    // mutation inside normal runtime flows.

    if (this._id && !this.options._skipLoad) {
      await this.loadFromId();
    } else if (this._slug && !this.options._skipLoad) {
      await this.loadFromSlug();
    }

    this._writeThroughOriginalLinks = Object.fromEntries(
      Object.keys(
        ObjectRegistry.getConfig(this.getResolvedQualifiedName())
          .writeThrough ?? {},
      ).map((via) => [via, (this as unknown as Record<string, unknown>)[via]]),
    );
    this.captureGeneratedValues();
    return this;
  }

  private _generatedValues?: Map<string, unknown>;

  private captureGeneratedValues(): void {
    const generated = this.getRegisteredClassInfo()?.generatedFields;
    if (!generated) return;
    const self = this as unknown as Record<string, unknown>;
    this._generatedValues ??= new Map();
    for (const [name] of generated.fields)
      this._generatedValues.set(name, self[name]);
  }

  /**
   * Determines if this class needs automatic property initialization from options
   *
   * Decorator-based classes handle property assignment in their constructor,
   * so they don't need the automatic property initialization logic.
   * This optimization avoids redundant work and Field instance handling.
   *
   * @returns True if property initialization is needed, false otherwise
   * @private
   */
  private needsPropertyInitialization(): boolean {
    const className = this.getResolvedClassName();

    // Check if this class has decorator metadata in the registry
    // If it does, it's using decorators and handles its own initialization
    if (ObjectRegistry.hasClass(className)) {
      const hasDecorators = ObjectRegistry.hasFieldDecorators(className);
      if (hasDecorators) {
        // Class uses decorators - properties are set in constructor
        return false;
      }
    }

    // Default: assume it needs property initialization (field helpers pattern)
    return true;
  }

  /**
   * Loads data from a database row into this object's properties
   *
   * STI Support: If using Single Table Inheritance (tableStrategy: 'sti'):
   * - Merges _meta_data JSONB fields into the main data object
   * - Validates _meta_type discriminator matches class name
   *
   * @param data - Database row data (with snake_case column names)
   * @throws Error if STI validation fails
   */
  async loadDataFromDb(data: Record<string, unknown>) {
    data = await this.canonicalizePersistedUuidRow(data);
    const className = this.getResolvedClassName();

    if (globalThis.process?.env?.DEBUG_STI) {
      logger.debug('[loadDataFromDb] Loading', {
        class: className,
        dataKeys: Object.keys(data),
        metaType: data._meta_type,
      });
    }

    // Get field definitions to pass to formatDataJs
    const fields = await this.getPersistenceFields();

    if (globalThis.process?.env?.DEBUG_STI) {
      logger.debug('[loadDataFromDb] Field definitions', {
        class: className,
        fieldKeys: Object.keys(fields),
      });
    }

    // Format data: Convert snake_case column names to camelCase property names
    // and convert date strings to Date objects (Issue #339)
    const { formatDataJs } = await import('./utils.js');
    const formattedData = formatDataJs(data, fields);

    // Check if this class uses STI (Single Table Inheritance).
    // R5-canon: pass the qualified name so a colliding simple name in
    // another package can't yield the wrong tableStrategy here.
    const tableStrategy = ObjectRegistry.getTableStrategy(
      this.getResolvedQualifiedName(),
    );
    const isSTI = tableStrategy === 'sti';

    if (globalThis.process?.env?.DEBUG_STI) {
      logger.debug('[loadDataFromDb] After formatDataJs', {
        class: className,
        isSTI,
        formattedDataKeys: Object.keys(formattedData),
      });
    }

    // STI: Fail-fast validation for _meta_type discriminator
    if (isSTI) {
      const metaType = formattedData._meta_type;

      // Validation 1: _meta_type must be present in database row
      if (!metaType) {
        throw new Error(
          `STI validation failed: Missing _meta_type discriminator in database row for ${className}. ` +
            `Ensure the row was saved with STI support enabled.`,
        );
      }

      // Validation 2: _meta_type must match the class being instantiated
      // Accept both simple class name and qualified name (namespace isolation - Issue #713)
      if (!isValidMetaType(metaType, this.getResolvedQualifiedName())) {
        throw new Error(
          `STI validation failed: Type mismatch when loading ${className}. ` +
            `Database row has _meta_type='${metaType}' but expected '${getExpectedMetaType(this.getResolvedQualifiedName())}'. ` +
            `This usually means you're trying to load a row with the wrong class.`,
        );
      }

      // Set _meta_type on the object. isValidMetaType() only returns true for a
      // string discriminator, so this narrows safely.
      this.setMetaType(metaType as string);
    }

    // STI: Meta fields are already merged by formatDataJs
    // No additional processing needed

    if (globalThis.process?.env?.DEBUG_STI) {
      logger.debug('[loadDataFromDb] Starting field hydration', {
        class: className,
        fieldCount: Object.keys(fields).length,
      });
    }

    let hydratedCount = 0;
    let skippedCount = 0;

    // Field names come from the manifest, not the static type, so writes go
    // through an indexable view of `this` rather than a typed member.
    const writable = this as unknown as Record<string, unknown>;

    for (const field in fields) {
      if (Object.hasOwn(fields, field)) {
        // `options` is the instance's service options, never row data: a
        // stored column of that name must not replace them.
        if (isReservedInstanceField(field)) {
          skippedCount++;
          continue;
        }
        // Check if property is writable before setting (Issue #63)
        // Get descriptor from instance or entire prototype chain
        let descriptor = Object.getOwnPropertyDescriptor(this, field);
        if (!descriptor) {
          let proto = Object.getPrototypeOf(this);
          while (proto && !descriptor) {
            descriptor = Object.getOwnPropertyDescriptor(proto, field);
            proto = Object.getPrototypeOf(proto);
          }
        }

        // Only set if property has a setter or is writable
        // Skip readonly properties (e.g., tableName getter without setter)
        if (!descriptor || descriptor.set || descriptor.writable === true) {
          // Use formatted data (camelCase) instead of raw data (snake_case)
          // formatDataJs() already handles type conversions (dates, booleans, etc.)
          const value = formattedData[field];

          if (globalThis.process?.env?.DEBUG_STI && value !== undefined) {
            logger.debug(`[loadDataFromDb] Setting field '${field}'`, {
              value,
              valueType: typeof value,
            });
          }

          writable[field] = value;
          hydratedCount++;
        } else {
          skippedCount++;
          if (globalThis.process?.env?.DEBUG_STI) {
            logger.debug(`[loadDataFromDb] Skipping readonly field '${field}'`);
          }
        }
      }
    }

    // Framework timestamps keep their snake_case property names even when a
    // legacy model also declares `createdAt` / `updatedAt`. formatDataJs()
    // correctly hydrates that model alias, but one database column cannot emit
    // both keys; restore the framework slots from the same converted value so
    // persisted saves always retain their revision guard.
    if (Object.hasOwn(data, 'created_at')) {
      this.created_at = (formattedData.created_at ?? formattedData.createdAt) as
        | Date
        | null
        | undefined;
    }
    if (Object.hasOwn(data, 'updated_at')) {
      this.updated_at = (formattedData.updated_at ?? formattedData.updatedAt) as
        | Date
        | null
        | undefined;
    }

    if (globalThis.process?.env?.DEBUG_STI) {
      logger.debug('[loadDataFromDb] Hydration complete', {
        class: className,
        hydratedCount,
        skippedCount,
        totalFields: Object.keys(fields).length,
      });
    }

    this.captureGeneratedValues();
    this.hydrateSyncMetadata(data);

    // The data came from an existing row, so subsequent saves must update
    // that row by primary key even if natural-key fields change (issue #1472).
    this._persisted = true;
  }

  /** Fail closed if a caller tries to hydrate a lossy DuckDB UUID wrapper. */
  protected async canonicalizePersistedUuidRow(
    row: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const schema =
      ObjectRegistry.getSchema(this.getResolvedQualifiedName()) ??
      ObjectRegistry.getSchema(this.getResolvedClassName());
    const registeredFields =
      ObjectRegistry.getFields(this.getResolvedQualifiedName()).size > 0
        ? ObjectRegistry.getFields(this.getResolvedQualifiedName())
        : ObjectRegistry.getFields(this.getResolvedClassName());
    const instanceColumns = new Set([
      'id',
      ...Array.from(registeredFields.keys(), (fieldName) =>
        toSnakeCase(fieldName),
      ),
    ]);
    const uuidColumns = Object.entries(schema?.columns ?? {})
      .filter(
        ([columnName, column]) =>
          instanceColumns.has(columnName) &&
          String(column.type).toUpperCase() === 'UUID',
      )
      .map(([columnName]) => columnName);
    if (
      uuidColumns.length === 0 ||
      !uuidColumns.some((columnName) => isDuckDbHugeInt(row[columnName]))
    ) {
      return row;
    }
    throw RuntimeError.invalidState(
      'Native DuckDB UUID row was not canonicalized before hydration',
      { className: this.getResolvedClassName() },
    );
  }

  /** Fetch one exact row while casting native DuckDB UUIDs in that same read. */
  protected async getCanonicalPersistedRow(
    filter: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    if (!this.isNativeDuckDb()) {
      return (await this.db.get(this.tableName, filter)) as Record<
        string,
        unknown
      > | null;
    }
    return (await this.readNativeDuckDbRows(filter, 1))[0] ?? null;
  }

  /** Every matching row, canonicalized exactly as {@link getCanonicalPersistedRow}. */
  protected async getCanonicalPersistedRows(
    filter: Record<string, unknown>,
  ): Promise<Array<Record<string, unknown>>> {
    if (!this.isNativeDuckDb()) {
      return (await this.db.list(this.tableName, filter)) as Array<
        Record<string, unknown>
      >;
    }
    return await this.readNativeDuckDbRows(filter);
  }

  private async readNativeDuckDbRows(
    filter: Record<string, unknown>,
    limit?: number,
  ): Promise<Array<Record<string, unknown>>> {
    const schema =
      ObjectRegistry.getSchema(this.getResolvedQualifiedName()) ??
      ObjectRegistry.getSchema(this.getResolvedClassName());
    const quote = (identifier: string) =>
      `"${identifier.replaceAll('"', '""')}"`;
    if (Object.keys(filter).length === 0) return [];
    for (const fieldName of Object.keys(filter)) {
      const [, rawColumnName] =
        fieldName.match(/^(.*?)(?:\s+(?:not in|in|like|>=|<=|!=|>|<|=))?$/i) ??
        [];
      const columnName = toFilterColumnName(rawColumnName ?? fieldName);
      if (!schema?.columns[columnName]) {
        throw RuntimeError.invalidState('Invalid persisted-row filter column', {
          className: this.getResolvedClassName(),
          fieldName,
        });
      }
    }
    const { sql: whereSql, values } = buildWhere(filter, 1, 'duckdb');
    const readSql = `SELECT * FROM ${quote(this.tableName)} ${whereSql}${limit === undefined ? '' : ` LIMIT ${limit}`}`;
    const described = await this.db.query(`DESCRIBE ${readSql}`, ...values);
    const uuidColumns = described.rows
      .filter((column) => String(column.column_type).toUpperCase() === 'UUID')
      .map((column) => String(column.column_name));
    const alias = quote('__smrt_uuid_row');
    const sql =
      uuidColumns.length === 0
        ? readSql
        : `SELECT ${alias}.* REPLACE (${uuidColumns
            .map((columnName) => {
              const quoted = quote(columnName);
              return `CAST(${alias}.${quoted} AS VARCHAR) AS ${quoted}`;
            })
            .join(', ')}) FROM (${readSql}) AS ${alias}`;
    const { rows } = await this.db.query(sql, ...values);
    return rows;
  }

  /**
   * Whether this database is POSITIVELY the native DuckDB adapter, never the
   * JSON adapter that shares its client class.
   *
   * {@link isNativeDuckDb} answers "DuckDB dialect": the JSON adapter wraps the
   * same `DuckDBConnection`, and even a `json` type hint maps to `duckdb`. The
   * JSON adapter only persists a table to its `<table>.json` file from its own
   * `insert`/`update`/`upsert`/`delete`; a raw `query()` never does, so a raw
   * write there is visible in-process and lost on the next one. Writers that
   * bypass those methods must therefore gate on this.
   *
   * Identification is deterministic, see `native-duckdb.ts`: a root handle is
   * recognized structurally, and a transaction handle through the root core
   * noted before binding to it (initialize, withDatabase, transactions).
   */
  private isPositivelyNativeDuckDb(): boolean {
    return (
      this.isNativeDuckDb() &&
      isKnownNativeDuckDbHandle(this.db, this.getDatabaseEngineHint())
    );
  }

  private isNativeDuckDb(): boolean {
    const db = this.db as typeof this.db & {
      config?: { type?: string; url?: string };
      type?: string;
      client?: { constructor?: { name?: string }; connection?: unknown };
      exportTable?: unknown;
    };
    const clientName = db.client?.constructor?.name?.toLowerCase() ?? '';
    const isDuckDbConnection =
      clientName.includes('duckdb') ||
      (typeof db.exportTable === 'function' &&
        db.client !== undefined &&
        'connection' in db.client);
    return (
      detectEngine(
        db.url || db.config?.url || '',
        this.getDatabaseEngineHint() ||
          db.type ||
          db.config?.type ||
          (isDuckDbConnection ? 'duckdb' : undefined),
      ) === 'duckdb'
    );
  }

  /**
   * Gets the database table name for this object
   */
  get tableName() {
    // A name derived from a chain whose parent was not yet registered is
    // derived again once the registry has changed.
    if (this._tableName && tableNameDerivationIsStale(this)) {
      this._tableName = undefined as unknown as string;
    }
    assertRuntimeTableBindings({
      qualifiedName: this.getResolvedQualifiedName(),
      tableName: this._tableName,
      instance: this,
    });
    if (!this._tableName) {
      // For STI, use the base class's table name from schema (manifest-derived).
      // R5-canon: use the qualified name as the lookup key so a colliding
      // simple name in another package can't yield the wrong tableStrategy
      // / STI base and route every query through the wrong table.
      const className = this.getResolvedClassName();
      const qualifiedName = this.getResolvedQualifiedName();
      const tableStrategy = ObjectRegistry.getTableStrategy(qualifiedName);

      if (tableStrategy === 'sti') {
        const stiBase = ObjectRegistry.getSTIBase(qualifiedName);
        if (stiBase) {
          // Use base class's schema tableName (from manifest)
          const baseSchema = ObjectRegistry.getSchema(stiBase);
          if (baseSchema?.tableName) {
            this._tableName = baseSchema.tableName;
          } else {
            // Fallback to own schema tableName
            const ownSchema = ObjectRegistry.getSchema(qualifiedName);
            this._tableName =
              ownSchema?.tableName || tableNameFromClass(this.constructor);
          }
        } else {
          // Fallback to own schema tableName
          const ownSchema = ObjectRegistry.getSchema(qualifiedName);
          this._tableName =
            ownSchema?.tableName || tableNameFromClass(this.constructor);
        }
      } else {
        // CTI: Use own schema tableName
        const ownSchema = ObjectRegistry.getSchema(qualifiedName);
        this._tableName =
          ownSchema?.tableName || tableNameFromClass(this.constructor);
      }
      rememberTableNameDerivation(this, ObjectRegistry.getClass(qualifiedName));
    }
    return this._tableName;
  }

  /**
   * Gets field definitions and current values for this object
   *
   * @returns Object containing field definitions with current values
   */
  // Explicit `any` return (documented S4 #1579 leaf): subclasses legitimately
  // OVERRIDE getFields() with domain-specific shapes (e.g. projects'
  // `Project.getFields(): Promise<ProjectField[]>`), which a precise field-map
  // return type would reject. The body below stays internally typed.
  // biome-ignore lint/suspicious/noExplicitAny: subclasses OVERRIDE getFields() with domain shapes (e.g. `Project.getFields(): Promise<ProjectField[]>`); a precise base return type would reject those overrides. S4 #1579.
  async getFields(): Promise<any> {
    return this.getPersistenceFields();
  }

  private async getPersistenceFields() {
    // Hydration uses schema fields even when a domain model overrides getFields.
    // Qualified identity: a simple name can match another package's
    // same-named class (#3098).
    const cachedFields = await ObjectRegistry.getAllFields(
      this.getResolvedQualifiedName(),
    );
    const fields: Record<
      string,
      {
        name: string;
        type: string;
        _meta: Record<string, unknown>;
        value?: unknown;
      }
    > = {};

    for (const [key, field] of cachedFields.entries()) {
      const meta: Record<string, unknown> = { ...(field._meta || {}) };
      delete meta.__smrtSystemField;

      fields[key] = {
        name: key,
        type: field.type || 'TEXT',
        _meta: meta,
      };
    }

    // Add current instance values to the fields
    // Use getPropertyValue to unwrap Field instances. A field named `options`
    // has no value here: that property is the instance's service options.
    for (const key in fields) {
      if (isReservedInstanceField(key)) {
        warnReservedInstanceField(
          this.constructor,
          this.getResolvedQualifiedName(),
        );
        continue;
      }
      fields[key].value = this.getPropertyValue(key);
    }

    return fields;
  }

  /**
   * Override hook for customizing JSON serialization output.
   *
   * This is the **only safe way** to customize serialization. Do **not** override
   * `toJSON()` directly — it manages STI discriminator assignment (`_meta_type`),
   * meta-field extraction into `_meta_data`, and manifest-driven field enumeration.
   * Overriding it will silently break STI persistence.
   *
   * The `data` argument already contains all persisted fields. Return a new object
   * (spread `data` and add/modify/remove keys) to change what is serialized.
   * Non-persisted computed properties added here are excluded from `save()` because
   * the DB write path uses `toJSON()` output, not this hook's additions — unless
   * those keys also correspond to real schema columns.
   *
   * @param data - Fully serialized object produced by the framework's `toJSON()` logic
   * @returns Transformed data to use as the final serialization result
   *
   * @example
   * ```typescript
   * class Article extends SmrtObject {
   *   body: string = '';
   *
   *   protected transformJSON(
   *     data: Record<string, unknown>,
   *   ): Record<string, unknown> {
   *     return {
   *       ...data,
   *       wordCount: this.body.split(/\s+/).length,
   *       preview: this.body.substring(0, 100),
   *     };
   *   }
   * }
   * ```
   *
   * @see {@link toJSON} for the framework implementation (do not override)
   */
  protected transformJSON(
    data: Record<string, unknown>,
  ): Record<string, unknown> {
    return data; // Default: no transformation
  }

  /**
   * Custom JSON serialization
   * Returns a plain object with all field values for proper JSON.stringify() behavior
   * Field instances automatically call their toJSON() method during serialization
   *
   * Issue #205: Filters out undefined values to prevent database errors
   *
   * Note: This method cannot be async because JSON.stringify() expects synchronous toJSON()
   * It uses direct property access instead of getFields() to avoid async issues
   *
   * STI Support: If using Single Table Inheritance (tableStrategy: 'sti'):
   * - Sets _meta_type discriminator to class name
   * - Extracts meta fields to _meta_data JSONB column
   *
   * **Customization:** Override `transformJSON()` instead of this method.
   * See transformJSON() documentation for safe customization patterns.
   */
  toJSON() {
    const className = this.getResolvedClassName();
    const data: Record<string, unknown> = {
      id: this.id,
      slug: this.slug,
      context: this.context,
      created_at: this.created_at,
      updated_at: this.updated_at,
    };

    // Indexable view of `this` for reading runtime fields whose names come
    // from the manifest rather than the static type.
    const self = this as unknown as Record<string, unknown>;

    // Check if this class uses STI (Single Table Inheritance)
    // R5-canon: qualified-key lookup so a colliding simple name in
    // another package can't yield the wrong STI strategy here.
    const tableStrategy = ObjectRegistry.getTableStrategy(
      this.getResolvedQualifiedName(),
    );
    const isSTI = tableStrategy === 'sti';

    // STI meta fields are collected into this bag and written to `data` under
    // `_meta_data`. Holding a typed reference avoids re-indexing `data` (which
    // is `unknown`-valued) on every meta-field write below.
    const metaData: Record<string, unknown> = {};

    // If STI, add discriminator and prepare meta_data container
    if (isSTI) {
      // Use qualified name for STI discriminator (namespace isolation)
      // The qualified name uses the child class's own package, not the parent's
      // This supports multi-package inheritance hierarchies (Issue #713)
      data._meta_type = this.getResolvedQualifiedName();
      data._meta_data = metaData;
    }

    // Get registered field definitions (synchronous access to already-loaded metadata)
    // For inheritance hierarchies, use cached inherited fields if available (populated by getAllFields())
    // This ensures multi-level STI classes serialize all parent fields correctly (Issue #332)
    const registered =
      this.getRegisteredClassInfo() ??
      ObjectRegistry.getClass(this.getResolvedQualifiedName());
    let registeredFields =
      registered?.inheritedFields ||
      ObjectRegistry.getFields(this.getResolvedQualifiedName());

    // In STI mode, we need to know about ALL sibling class fields to provide default values
    // for fields that exist in siblings but not in this class (Issue #391).
    // R5-canon (Copilot follow-up): pass the qualified name so STI
    // sibling discovery is collision-safe across packages.
    // Fields this class itself declares (own + inherited). Anything the
    // sibling merge below adds belongs to another class in the hierarchy.
    const ownFieldKeys = new Set(registeredFields.keys());
    if (isSTI) {
      const descendants = getSTIHierarchyMembers(
        this.getResolvedQualifiedName(),
      );
      if (descendants.length > 0) {
        const allSTIFields = new Map(registeredFields);

        // Merge fields from all sibling classes
        for (const descendant of descendants) {
          const descendantFields =
            ObjectRegistry.getClass(descendant)?.inheritedFields ||
            ObjectRegistry.getFields(descendant);
          for (const [key, value] of descendantFields) {
            if (!allSTIFields.has(key)) {
              allSTIFields.set(key, value);
            }
          }
        }

        registeredFields = allSTIFields;
      }
    }

    // Use manifest fields exclusively (manifest-first architecture)
    // All schema fields are in the manifest from AST scanning
    // Dynamic properties added at runtime are intentionally excluded (not part of schema)
    for (const key of registeredFields.keys()) {
      if (isReservedInstanceField(key))
        warnReservedInstanceField(
          this.constructor,
          this.getResolvedQualifiedName(),
        );
      // Skip private properties, methods, and already-handled core fields
      if (
        key.startsWith('_') ||
        key === 'id' ||
        key === 'slug' ||
        key === 'context' ||
        key === 'created_at' ||
        key === 'updated_at' ||
        key === 'options' || // Skip options object (not a database column)
        typeof self[key] === 'function'
      ) {
        continue;
      }

      // Get field definition (used for transient check and type checking)
      const fieldDef = registeredFields.get(key);

      // Skip transient fields (non-persisted fields like functions, computed properties)
      // NOTE: This filtering logic must match SchemaGenerator.generateColumns()
      // Changes to field filtering should be applied in BOTH places
      if (fieldDef && (fieldDef.transient || fieldDef._meta?.transient)) {
        continue;
      }

      // Skip relationship fields that don't create columns
      // oneToMany and manyToMany are relationship metadata, not actual database columns
      // NOTE: This must match the filtering in SchemaGenerator.generateColumns()
      if (
        fieldDef &&
        (fieldDef.type === 'oneToMany' || fieldDef.type === 'manyToMany')
      ) {
        continue;
      }

      const prop = self[key];
      const value = this.getPropertyValue(key);

      // Handle undefined values (Issue #205, #391)
      // In STI, a child class may not have a property defined on a sibling class.
      // This logic ensures undefined properties are serialized correctly based on their type.
      if (value === undefined) {
        // Get field type from either the property instance (field helper) or the manifest
        const fieldType =
          (prop && typeof prop === 'object' && 'type' in prop && prop.type) ||
          fieldDef?.type;

        // Don't convert tenant ID fields to empty string (Issue #841)
        // Tenant fields should remain null/undefined for interceptor to auto-populate.
        // Check both the property instance and field definition for __tenancy marker.
        // Note: __tenancy can be at fieldDef.__tenancy (from @tenantId decorator) or
        // fieldDef._meta.__tenancy (from @smrt({ tenantScoped: true }))
        // `prop` may be a Field-helper instance carrying a `__tenancy`
        // marker; read it through a narrow indexable view after the
        // `in`-guard. `fieldDef.__tenancy` / `_meta.__tenancy` are typed.
        //
        // Checked before the type switch (#2360): the registry injects the
        // tenant field of a `tenantScoped` class as `foreignKey` when no
        // manifest carries it, and the tenant column is part of the
        // conflict target, so it must reach the row as an explicit NULL —
        // an omitted key would fail `ON CONFLICT` validation ("conflict
        // columns missing from data") instead of taking the null-aware path.
        const propTenancy =
          prop && typeof prop === 'object' && '__tenancy' in prop
            ? (prop as { __tenancy?: { isTenantIdField?: boolean } }).__tenancy
            : undefined;
        const hasTenancyMarker =
          propTenancy?.isTenantIdField ||
          fieldDef?.__tenancy?.isTenantIdField ||
          fieldDef?._meta?.__tenancy?.isTenantIdField;

        if (hasTenancyMarker) {
          // Leave tenant field as null so interceptor can auto-populate
          if (isSTI && fieldDef?.type === 'meta') {
            metaData[key] = null;
          } else {
            data[key] = null;
          }
        } else if (fieldType === 'text') {
          // For regular TEXT fields, convert undefined to an empty string.
          // A sibling class's TEXT field is not this row's data: it stays
          // NULL (#3227). Writing '' there stored a value no class owns and
          // blocked later typed conversions of the shared column (#3226).
          const emptyValue = isSTI && !ownFieldKeys.has(key) ? null : '';
          if (isSTI && fieldDef?.type === 'meta') {
            metaData[key] = emptyValue;
          } else {
            data[key] = emptyValue;
          }
        } else if (fieldType === 'json') {
          // For JSON fields, use the default value from manifest to prevent:
          // 1. Invalid JSON casting errors in DuckDB (empty string "")
          // 2. Runtime errors when code expects arrays/objects (null)
          const defaultValue = fieldDef?.default ?? null;

          if (isSTI && fieldDef?.type === 'meta') {
            metaData[key] = defaultValue;
          } else {
            data[key] = defaultValue;
          }
        }

        // For all cases of 'undefined' (handled or not), we continue to the next field.
        // This prevents the undefined value from being assigned to the data object below,
        // allowing the database to use its default value for unhandled types.
        continue;
      }

      // STI: Separate meta fields from regular fields
      if (isSTI && fieldDef && fieldDef.type === 'meta') {
        // Meta fields go into _meta_data JSONB column
        metaData[key] = value;
      } else {
        // Regular fields become table columns
        data[key] = value;
      }
    }

    // Call transformation hook to allow safe customization
    // This enables subclasses to add/modify fields without overriding toJSON()
    const transformed = this.transformJSON(data);
    if (this._displayLabel !== undefined)
      transformed.displayLabel = this._displayLabel;
    Object.assign(transformed, this._writeThroughRead, this._writeThroughDraft);
    return transformed;
  }

  /**
   * Converts this object to a plain JavaScript object (POJO)
   *
   * Unlike toJSON() which returns an object that can still be a class instance,
   * this method returns a true plain object suitable for:
   * - SvelteKit's load function returns (requires serializable data)
   * - Passing data through web workers
   * - Any context requiring non-class objects
   *
   * @returns Plain JavaScript object with all field values
   *
   * @example
   * ```typescript
   * // In a SvelteKit +page.server.ts load function:
   * const users = await userCollection.list();
   * return {
   *   users: users.map(u => u.toPlainObject())
   * };
   * ```
   */
  toPlainObject(): Record<string, unknown> {
    return toPlainJSONValue(this.toJSON(), '', [], false) as Record<
      string,
      unknown
    >;
  }

  /**
   * Collect public-serialization field policy in one registry traversal.
   *
   * Sensitive/read-permission flags are read from this instance's class and,
   * under STI, every member of its hierarchy because `toJSON()` merges sibling
   * fields into the serialized payload.
   */
  private getPublicFieldPolicies(): {
    sensitive: Set<string>;
    readPermissions: Map<string, string>;
  } {
    const registered =
      this.getRegisteredClassInfo() ??
      ObjectRegistry.getClass(this.getResolvedQualifiedName());
    const fieldMaps: Map<string, RegisteredField>[] = [
      registered?.inheritedFields ||
        ObjectRegistry.getFields(this.getResolvedQualifiedName()),
    ];

    const tableStrategy = ObjectRegistry.getTableStrategy(
      this.getResolvedQualifiedName(),
    );
    if (tableStrategy === 'sti') {
      const descendants = getSTIHierarchyMembers(
        this.getResolvedQualifiedName(),
      );
      for (const descendant of descendants) {
        fieldMaps.push(
          ObjectRegistry.getClass(descendant)?.inheritedFields ||
            ObjectRegistry.getFields(descendant),
        );
      }
    }

    const sensitive = new Set<string>();
    const readPermissions = new Map<string, string>();
    for (const fields of fieldMaps) {
      for (const [key, def] of fields) {
        if (def && (def.sensitive === true || def._meta?.sensitive === true)) {
          sensitive.add(key);
        }
        const permission =
          typeof def?.readPermission === 'string'
            ? def.readPermission
            : typeof def?._meta?.readPermission === 'string'
              ? def._meta.readPermission
              : undefined;
        if (permission) {
          readPermissions.set(key, permission);
        }
      }
    }
    return { sensitive, readPermissions };
  }

  /**
   * Values of this object's `sensitive` fields, masked wherever they appear
   * in a stored AI transcript (#4780): `describe()` / `do()` embed the
   * object's data in the prompt, so its sensitive values could reach one.
   */
  protected override aiTranscriptSensitiveValues(): Array<{
    field: string;
    value: string;
  }> {
    const values: Array<{ field: string; value: string }> = [];
    let sensitive: Set<string>;
    try {
      sensitive = this.getPublicFieldPolicies().sensitive;
    } catch {
      return values;
    }
    for (const field of sensitive) {
      const value = (this as unknown as Record<string, unknown>)[field];
      if (typeof value === 'string' && value.trim() !== '') {
        values.push({ field, value });
      } else if (typeof value === 'number' || typeof value === 'bigint') {
        values.push({ field, value: String(value) });
      } else if (value instanceof Date) {
        // Unquoted, as a date appears in a prompt or a parsed JSON leaf.
        if (!Number.isNaN(value.getTime())) {
          values.push({ field, value: value.toISOString() });
        }
      } else if (value && typeof value === 'object') {
        try {
          values.push({ field, value: JSON.stringify(value) });
        } catch {
          // An unserializable value cannot appear in a prompt verbatim.
        }
      }
    }
    return values;
  }

  /**
   * Public-safe serialization for network surfaces.
   *
   * Returns the same shape as `toJSON()` but with every `sensitive` field
   * removed (including STI meta fields nested under `_meta_data`). This is the
   * serializer used by the generated REST / MCP / SvelteKit routes so that
   * secret columns (API secrets, credentials, tax IDs) are never returned over
   * the wire, while `toJSON()` continues to carry them for database persistence.
   *
   * @returns A plain object safe to send to API consumers.
   */
  toPublicJSON(options?: PublicJsonOptions): Record<string, unknown> {
    return this.projectPublicJSON(
      new WeakSet<SmrtObject>(),
      normalizePublicJsonOptions(options),
    );
  }

  /**
   * Recursive worker behind {@link toPublicJSON}.
   *
   * Strips this instance's sensitive fields (top-level + STI `_meta_data`),
   * then walks the serialized payload and reduces any nested `SmrtObject`
   * value to its OWN public projection. Without this, a nested instance held
   * in a field value (or surfaced by a `transformJSON()` override) would be
   * serialized via `JSON.stringify` -> its `toJSON()`, leaking that nested
   * object's `@field({ sensitive: true })` values to API/MCP/AI consumers
   * (#1580).
   *
   * @param seen - Ancestor path of `SmrtObject` instances on the current
   *   branch, used purely to break reference cycles. An instance already on
   *   the path is dropped rather than recursed into. It is a path set (entries
   *   are removed on the way back up), not a global visited set, so an object
   *   legitimately shared across sibling branches is still projected in each.
   */
  private projectPublicJSON(
    seen: WeakSet<SmrtObject>,
    context: PublicJsonProjectionContext,
  ): Record<string, unknown> {
    const json = this.toJSON() as Record<string, unknown>;
    const { sensitive, readPermissions } = this.getPublicFieldPolicies();
    const metaData =
      json._meta_data && typeof json._meta_data === 'object'
        ? (json._meta_data as Record<string, unknown>)
        : null;

    if (sensitive.size > 0) {
      for (const name of sensitive) {
        delete json[name];
        if (metaData) {
          delete metaData[name];
        }
      }
    }

    if (readPermissions.size > 0) {
      for (const [name, permission] of readPermissions) {
        if (context.permissions.has(permission)) {
          continue;
        }
        delete json[name];
        if (metaData) {
          delete metaData[name];
        }
      }
    }

    seen.add(this);
    try {
      for (const key of Object.keys(json)) {
        json[key] = SmrtObject.sanitizePublicValue(json[key], seen, context);
      }
    } finally {
      seen.delete(this);
    }
    return json;
  }

  /**
   * Reduce an arbitrary serialized value to its public-safe form: a nested
   * `SmrtObject` becomes its `toPublicJSON()` projection; plain objects and
   * arrays are walked; everything else passes through unchanged. Part of the
   * {@link toPublicJSON} recursive sensitive-field strip (#1580).
   */
  private static sanitizePublicValue(
    value: unknown,
    seen: WeakSet<SmrtObject>,
    context: PublicJsonProjectionContext,
  ): unknown {
    if (value instanceof SmrtObject) {
      // Cycle: this instance is already on the current ancestor path.
      // Drop it (undefined serializes away) rather than recurse forever.
      if (seen.has(value)) {
        return undefined;
      }
      return value.projectPublicJSON(seen, context);
    }
    if (Array.isArray(value)) {
      return value.map((item) =>
        SmrtObject.sanitizePublicValue(item, seen, context),
      );
    }
    // Only descend into plain objects (e.g. `_meta_data`, parsed JSON fields).
    // Leave Date / Map / other class instances untouched so we never rewrite
    // their internals.
    if (value !== null && typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (proto === Object.prototype || proto === null) {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(
          value as Record<string, unknown>,
        )) {
          out[key] = SmrtObject.sanitizePublicValue(item, seen, context);
        }
        return out;
      }
    }
    return value;
  }

  /**
   * Gets or generates a unique ID for this object
   *
   * The natural-key lookup runs through the `beforeGet` interceptor pipeline
   * (#2365), so under an active tenant context this can only adopt the id of
   * a row visible to that tenant — never another tenant's same-slug row,
   * which would both disclose the foreign id and steer a subsequent `save()`
   * onto the foreign row.
   *
   * @returns Promise resolving to the object's ID
   */
  async getId() {
    if (this.slug) {
      await this.verifyStorageReady();

      // lookup by slug and context using adapter method
      const filter = await this.interceptGetFilter({
        slug: this.slug,
        context: this.context,
      });
      const saved = await this.getCanonicalPersistedRow(filter);
      if (saved) {
        const persistedId = saved.id;
        if (typeof persistedId !== 'string') {
          throw RuntimeError.invalidState(
            'Persisted object id is not a string',
            {
              className: this.getResolvedClassName(),
            },
          );
        }
        this.id = persistedId;
      }
    }

    if (!this.id) {
      this.id = crypto.randomUUID();
    }
    return this.id;
  }

  /**
   * Returns the slug for this object, generating one if not already set.
   *
   * Generation falls back through the following fields in order:
   * `name` → `title` → `label` → `id`
   *
   * The generated slug is lowercased, with non-alphanumeric characters
   * replaced by hyphens and leading/trailing hyphens stripped.
   *
   * Called automatically by `save()` when no slug is present.
   *
   * @returns The existing slug or a newly generated one (may be `null` if
   *   none of the fallback fields and `id` are set)
   *
   * @example
   * ```typescript
   * const product = new Product({ name: 'My Widget' });
   * console.log(await product.getSlug()); // 'my-widget'
   * ```
   */
  async getSlug() {
    if (!this.slug) {
      // Try multiple fallback fields in order: name, title, label, id.
      // These are subclass-declared fields, not members of the base type, so
      // read them through an indexable view of `this`.
      const self = this as unknown as Record<string, unknown>;
      const slugify = (value: string) =>
        value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');

      // A candidate whose slug is empty (no ASCII letters or digits) is
      // skipped so the next candidate, and finally the id, supplies the slug.
      // Each property is read only when every earlier candidate failed, so a
      // lower-priority getter is never evaluated while a higher one succeeds.
      let derived: string | null = null;
      let source: string | null = null;
      for (const key of ['name', 'title', 'label'] as const) {
        const candidate = self[key];
        if (!candidate) continue;
        const slug = slugify(String(candidate));
        if (slug) {
          derived = slug;
          source = String(candidate);
          break;
        }
      }

      if (derived) {
        this.slug = derived;
        // Only a human value can collide with a different record; an
        // id-derived slug is as unique as the id (a source equal to the id
        // counts as id-derived, as it always has).
        this._derivedSlug = source === String(this.id) ? null : derived;
        this._derivedSlugBase = this._derivedSlug;
      } else if (this.id) {
        // Final fallback: use ID
        this.slug = slugify(String(this.id)) || String(this.id);
        this._derivedSlug = null;
        this._derivedSlugBase = null;
      }
    }

    // Uniqueness is settled at save time: a NEW object whose derived slug is
    // already taken saves under the next free "-2", "-3", … slug.
    return this.slug;
  }

  /**
   * Gets the ID of this object if it's already saved in the database
   *
   * Both lookups run through the `beforeGet` interceptor pipeline (#2365), so
   * under an active tenant context only rows visible to that tenant count as
   * "saved".
   *
   * @returns Promise resolving to the saved ID or null if not saved
   */
  async getSavedId() {
    if (!this.id && !this.slug) {
      return null;
    }

    await this.verifyStorageReady();

    // Try to find by id first
    if (this.id) {
      const filter = await this.interceptGetFilter({ id: this.id });
      const byId = await this.getCanonicalPersistedRow(filter);
      if (byId) return byId.id;
    }

    // Fall back to finding by slug
    if (this.slug) {
      const filter = await this.interceptGetFilter({ slug: this.slug });
      const bySlug = await this.getCanonicalPersistedRow(filter);
      if (bySlug) return bySlug.id;
    }

    return null;
  }

  /**
   * Run the registered `beforeGet` interceptors over a direct hydration filter
   * and return it in database column form (#2365).
   *
   * `loadFromId()`, `loadFromSlug()`, `getSavedId()` and `getId()` query
   * `this.db.get` directly instead of going through `SmrtCollection.get()`, so
   * before this hook they bypassed every read interceptor: under an active tenant context,
   * `new Model({ slug }).initialize()` happily hydrated another tenant's row
   * even though every collection read was filtered. Routing the filter through
   * `GlobalInterceptors.executeBeforeGet` gives hydration the same read
   * predicate as collection reads — the tenancy interceptor adds its tenant
   * filter (or throws `TenantContextError` for `mode: 'required'` classes
   * outside a tenant context), and the existing bypasses (`withSystemContext`,
   * super-admin bypass) keep working because they short-circuit inside the
   * interceptor itself.
   *
   * Interceptors speak field names (`tenantId`); `this.db.get` speaks column
   * names, so the merged filter is converted to snake_case before use (a
   * leading underscore is preserved, as in collection reads). The
   * base filters (`id`, `slug`, `context`) are already column-shaped and pass
   * through unchanged.
   *
   * @param filter - The column-shaped hydration filter to intercept
   * @returns The intercepted filter with all keys in column form
   */
  private async interceptGetFilter(
    filter: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const className = this.getResolvedClassName();
    const interceptorContext = createInterceptorContext(
      className,
      'get',
      undefined,
      undefined,
      this.getResolvedQualifiedName(),
      this._db,
    );
    const intercepted = await GlobalInterceptors.executeBeforeGet(
      className,
      filter,
      interceptorContext,
    );
    // An interceptor may hand back a string (the public beforeGet contract
    // allows it); resolve it the same way SmrtCollection.get() would.
    const resolved =
      typeof intercepted === 'string'
        ? resolveGetStringFilter(intercepted)
        : intercepted;
    const columnFilter: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(
      resolved as Record<string, unknown>,
    )) {
      const columnKey = toFilterColumnName(key);
      // Same rule as collection reads: two keys for one column would leave
      // whichever came last, so the filter is refused instead.
      if (Object.hasOwn(columnFilter, columnKey)) {
        throw new WhereClauseError(
          `Invalid hydration filter: more than one key filters '${columnKey}'.`,
          'INVALID_WHERE_CLAUSE',
          { column: columnKey },
        );
      }
      columnFilter[columnKey] = value;
    }
    return columnFilter;
  }

  /**
   * Checks if this object is already saved in the database
   *
   * @returns Promise resolving to true if saved, false otherwise
   */
  async isSaved() {
    const saved = await this.getSavedId();
    return !!saved;
  }

  /**
   * Resolve the set of snake_case column names whose database type is `UUID`
   * for the table this object writes to.
   *
   * Declared foreign keys (`@foreignKey()`) and cross-package references
   * (`@crossPackageRef()`) generate native `UUID` columns (R11). Their default
   * declared value in TypeScript is the empty string (`''`), which is not a
   * valid UUID literal. Postgres rejects `''` on a `uuid` column with
   * `invalid input syntax for type uuid`, so any optional/unset declared FK
   * (a root entity's self-reference, an optional cross-package link, etc.)
   * would fail to insert. We coerce `''` → `NULL` for these columns before
   * binding (see {@link coerceEmptyUuidValuesToNull}); this method tells that
   * coercion which columns are UUID-typed.
   *
   * Resolution prefers the built schema (`getSchema().columns`), which already
   * reflects all reconciliation — e.g. a `@foreignKey()` whose target class
   * uses `idType: 'text'` is downgraded to `TEXT` and is therefore correctly
   * excluded here. For STI children, columns live on the STI base table, so we
   * union the base schema's columns. When no built schema is available (pure
   * runtime-registered classes without a manifest) we fall back to field
   * metadata, mirroring the schema-builder's field→SQL mapping.
   */
  private async resolveUuidColumnNames(): Promise<Set<string>> {
    const uuidColumns = new Set<string>();

    const collectFromSchema = (schemaName: string | null | undefined): void => {
      if (!schemaName) return;
      const schema = ObjectRegistry.getSchema(schemaName);
      const columns = schema?.columns;
      if (!columns) return;
      for (const [columnName, columnDef] of Object.entries(columns)) {
        if ((columnDef as { type?: string })?.type === 'UUID') {
          uuidColumns.add(columnName);
        }
      }
    };

    // Own schema (covers non-STI and STI-base classes), by qualified identity
    // so another package's same-named class cannot answer (#3098).
    const qualifiedName = this.getResolvedQualifiedName();
    collectFromSchema(qualifiedName);

    // STI children: FK columns are declared on the base table.
    if (ObjectRegistry.getTableStrategy(qualifiedName) === 'sti') {
      collectFromSchema(ObjectRegistry.getSTIBase(qualifiedName));
    }

    if (uuidColumns.size > 0) {
      return uuidColumns;
    }

    // Fallback: derive UUID columns from field metadata when no built schema
    // is available. Mirrors schema-builder's field→SQL mapping so that a
    // text-id cross-package ref is not treated as UUID.
    try {
      const fields = await ObjectRegistry.getAllFields(qualifiedName);
      for (const [fieldName, field] of fields.entries()) {
        if (!field) continue;
        const type = field.type;
        if (type !== 'foreignKey' && type !== 'crossPackageRef') {
          continue;
        }
        const metaSqlType = field._meta?.sqlType;
        if (metaSqlType) {
          if (metaSqlType === 'UUID') {
            uuidColumns.add(toSnakeCase(fieldName));
          }
          continue;
        }
        const isTextIdCrossRef =
          type === 'crossPackageRef' &&
          (field._meta?.idType === 'text' || field.idType === 'text');
        if (!isTextIdCrossRef) {
          uuidColumns.add(toSnakeCase(fieldName));
        }
      }
    } catch {
      // Best-effort fallback; never let UUID-column resolution block a save.
    }

    return uuidColumns;
  }

  /**
   * Coerce empty-string values to `NULL` for UUID-typed columns in the
   * snake_cased write payload.
   *
   * Framework-level fix for the whole class of bug where a declared FK field
   * defaults to `''` (the natural TypeScript default for `string`) and is left
   * unset on insert — e.g. creating a ROOT entity whose optional self-reference
   * (`previousFactId`, `parentPartnerId`, …) is empty. On Postgres `uuid`
   * columns, `''` raises `invalid input syntax for type uuid`. Coercing to
   * `NULL` here fixes every such field uniformly without per-field type churn
   * or consumer-facing type changes. Mutates `data` in place.
   */
  private async coerceEmptyUuidValuesToNull(
    data: Record<string, unknown>,
  ): Promise<void> {
    const uuidColumns = await this.resolveUuidColumnNames();
    if (uuidColumns.size === 0) return;
    for (const columnName of uuidColumns) {
      if (data[columnName] === '') {
        data[columnName] = null;
      }
    }
  }

  /**
   * Conservative eligibility for junction batching. Additional methods are fine;
   * replacing any runtime method/accessor requires the sequential lifecycle.
   * Re-evaluate for every call: registry and interceptor registration is dynamic.
   * @internal
   */
  public supportsJunctionBatch(): boolean {
    return this.supportsBatchLifecycle(false);
  }

  /**
   * Whether this object's whole persistence lifecycle is the framework's own,
   * so `SmrtCollection.createMany` may insert it in a batch. Unlike a junction
   * replacement, a create batch may be single-table-inheritance, insert-only, or
   * the target of other models' references: none of those change an INSERT.
   * @internal
   */
  public supportsBatchCreate(): boolean {
    return this.supportsBatchLifecycle(true);
  }

  private supportsBatchLifecycle(forCreate: boolean): boolean {
    if (!SmrtObject.hasBaseJunctionLifecycle(this)) return false;
    const name = this.getResolvedQualifiedName();
    if (
      (!forCreate &&
        (ObjectRegistry.getTableStrategy(name) === 'sti' ||
          this._insertOnly ||
          buildCascadePlan(ObjectRegistry, name).references.length > 0)) ||
      !GlobalInterceptors.supportsBulkMutation(this.getResolvedClassName()) ||
      ObjectRegistry.resolveEmbeddingConfig(this.getResolvedQualifiedName()) ||
      (forCreate &&
        Object.keys(ObjectRegistry.getConfig(name).writeThrough ?? {}).length >
          0)
    )
      return false;
    const config = this.getRegisteredClassInfo()?.config;
    if (config?.hooks && Object.keys(config.hooks).length > 0) return false;
    // Only declarative validation is known to be free of user I/O/side effects.
    if (
      ObjectRegistry.getValidationRules(this.getResolvedQualifiedName()) ===
        undefined &&
      (
        ObjectRegistry.getValidators(this.getResolvedQualifiedName()) ?? []
      ).some((validator) => !isBatchSafeValidator(validator))
    )
      return false;
    for (const field of ObjectRegistry.getFields(name).values()) {
      if (field.type === 'crossPackageRef' && (field._meta || field).validate)
        return false;
    }
    return true;
  }

  /** Check overrides before initialization can execute custom model code. */
  public static hasBaseJunctionLifecycle(candidate: object): boolean {
    let prototype: object | null = candidate;
    while (prototype && prototype !== SmrtObject.prototype) {
      for (const key of Object.getOwnPropertyNames(prototype)) {
        if (key === 'constructor') continue;
        const own = Object.getOwnPropertyDescriptor(prototype, key);
        if (own?.get || own?.set) return false;
        let base: object | null = SmrtObject.prototype;
        while (base) {
          const original = Object.getOwnPropertyDescriptor(base, key);
          if (original) {
            if (
              (typeof original.value === 'function' &&
                own?.value !== original.value) ||
              (original.get && own?.get !== original.get) ||
              (original.set && own?.set !== original.set)
            )
              return false;
            break;
          }
          base = Object.getPrototypeOf(base);
        }
      }
      prototype = Object.getPrototypeOf(prototype);
    }
    return true;
  }

  /**
   * Persist a bounded compatible junction replacement through owned lifecycle
   * preparation/completion. False means no persistence occurred; callers retain
   * their virtual per-row path. Unsupported shapes never use raw SQL shortcuts.
   * @internal
   */
  public static async tryJunctionBatch(
    removed: SmrtObject[],
    added: SmrtObject[],
  ): Promise<boolean> {
    const all = [...removed, ...added];
    const first = all[0];
    if (!first) return true;
    if (
      all.length > 100 ||
      all.some(
        (item) =>
          item.db !== first.db ||
          item.tableName !== first.tableName ||
          item.constructor !== first.constructor ||
          !SmrtObject.prototype.supportsJunctionBatch.call(item),
      ) ||
      added.some((item) => item.isPersisted || item._explicitId) ||
      removed.some((item) => !item.id)
    )
      return false;
    if (first.getDatabaseEngineHint() === 'json') return false;
    const duck = first.isNativeDuckDb();
    if (duck && !first.isPositivelyNativeDuckDb()) return false;
    const engine = usesPostgresDialect(first.db)
      ? 'postgres'
      : duck
        ? 'duckdb'
        : detectEngine(first.db.url ?? '', first.getDatabaseEngineHint());
    if (!['sqlite', 'duckdb', 'postgres'].includes(engine)) return false;
    const prepared: Array<Awaited<ReturnType<SmrtObject['prepareSave']>>> = [];
    // Eligible preparation is side-effect-free apart from new instance state.
    // On refusal/validation failure, let the legacy path retain its error and
    // partial-progress behavior, including any virtual create implementation.
    try {
      for (const item of added)
        prepared.push(await item.prepareSave(undefined));
    } catch {
      return false;
    }
    const columns = prepared[0] ? Object.keys(prepared[0].data) : [];
    const conflict = prepared[0]?.conflictColumns ?? [];
    // Partial conflict targets need the per-instance identity guard.
    if (ObjectRegistry.getConflictPredicate(first.getResolvedQualifiedName()))
      return false;
    const identities = new Set<string>();
    // The multi-row `DO UPDATE SET` cannot run save()'s natural-key identity
    // guard, so a conflict target that omits an ownership column present in
    // the row takes the per-item path, where a cross-tenant collision is
    // refused instead of rewriting the other tenant's row.
    // Every ownership column counts, exactly as in writeNaturalKeyRow():
    // `tenant_id`, the declared tenant column, and any `@tenantId`-marked
    // field under its own column name.
    const ownershipColumns = SmrtObject.ownershipColumnsFor(
      first.getResolvedQualifiedName(),
    );
    const ownershipUncovered = [...ownershipColumns].some(
      (column) => columns.includes(column) && !conflict.includes(column),
    );
    // After the upsert each stored row is matched to its input by conflict
    // key, compared as the database's own text form of the value. That is
    // exact only for text and integer keys; any other key type (a date, a
    // boolean, a decimal, JSON) takes the per-item path before anything is
    // written, instead of risking a wrong or missed match.
    const textCorrelatable = (value: unknown) =>
      typeof value === 'string' ||
      typeof value === 'bigint' ||
      (typeof value === 'number' && Number.isSafeInteger(value));
    if (
      ownershipUncovered ||
      columns.length * added.length > 900 ||
      prepared.some((entry) => {
        if (
          entry.writePlan.type !== 'upsert' ||
          JSON.stringify(Object.keys(entry.data)) !== JSON.stringify(columns) ||
          JSON.stringify(entry.conflictColumns) !== JSON.stringify(conflict) ||
          conflict.some((key) => entry.data[key] == null) ||
          conflict.some((key) => !textCorrelatable(entry.data[key]))
        )
          return true;
        const identity = JSON.stringify(conflict.map((key) => entry.data[key]));
        if (identities.has(identity)) return true;
        identities.add(identity);
        return false;
      })
    )
      return false;
    const quote = (identifier: string) =>
      `"${identifier.replaceAll('"', '""')}"`;
    const bindValue = (value: unknown): unknown =>
      value instanceof Date
        ? value.toISOString()
        : value === undefined
          ? null
          : value !== null && typeof value === 'object'
            ? JSON.stringify(value)
            : typeof value === 'boolean' && engine === 'sqlite'
              ? Number(value)
              : value;
    // A new item whose natural key already names a row (other than one this
    // batch removes first) takes the per-item path, which can safely adopt
    // an untracked row. Conflict values are never NULL here (checked above),
    // so plain equality matches the index.
    if (added.length > 0 && conflict.length > 0) {
      const probeValues: unknown[] = [];
      const placeholder = () =>
        engine === 'postgres' ? `$${probeValues.length}` : '?';
      const clauses = prepared.map(
        ({ data }) =>
          `(${conflict
            .map((column) => {
              probeValues.push(bindValue(data[column]));
              return `${quote(column)} = ${placeholder()}`;
            })
            .join(' AND ')})`,
      );
      const removedIds = new Set(
        removed.map((item) => String(item.id).toLowerCase()),
      );
      let existingRows: Array<Record<string, unknown>>;
      try {
        existingRows =
          (
            await first.db.query(
              `SELECT ${quote('id')} FROM ${quote(first.tableName)} WHERE ${clauses.join(' OR ')}`,
              ...probeValues,
            )
          )?.rows ?? [];
      } catch {
        return false;
      }
      if (
        existingRows.some(
          (row) => !removedIds.has(String(row.id).toLowerCase()),
        )
      )
        return false;
    }
    const deletions: BulkMutationEntry[] = [];
    if (removed.length > 0) await first.warmChangeFeedOwnerFields();
    for (const instance of removed) {
      const context = createInterceptorContext(
        instance.getResolvedClassName(),
        'delete',
        undefined,
        undefined,
        instance.getResolvedQualifiedName(),
        instance._db,
      );
      await GlobalInterceptors.executeBeforeDelete(instance, context);
      await instance.runHook('beforeDelete');
      await instance.verifyStorageReady();
      deletions.push({ instance, context });
    }
    // Consent is mutable global state; a preparation hook cannot silently
    // introduce an unapproved interceptor before the persistence boundary.
    if (!GlobalInterceptors.supportsBulkMutation(first.getResolvedClassName()))
      return false;
    if (removed.length > 0) {
      // The cascade's owning boundary (#2824): joins a no-savepoint enclosing
      // transaction as before (#2818), and aborts a joined native DuckDB one
      // if the grouped delete fails part-way through it.
      const cascade = await runInOwningCascadeTransaction(
        first.db,
        async (db) => {
          const ids = removed.map((item) => item.id as string);
          const result = await cascadeReferencesTo(db, ObjectRegistry, {
            className: first.getResolvedQualifiedName(),
            tableName: first.tableName,
            ids,
          });
          const model = first.getResolvedQualifiedName();
          // The change feed attributes each tombstone to the owner its row
          // had when this statement removed it, not to the instance fields.
          // One ownership snapshot serves the statement and the attribution.
          const plan = changeFeedOwnerPlan(first);
          const ownerColumns = changeFeedPlanStoredColumns(plan);
          const { owners } = await deleteSyncRows(
            db,
            {
              tableName: first.tableName,
              model,
              tenantColumn: ObjectRegistry.getOwnershipTenantColumn(model),
              ownerColumns: ownerColumns ?? [],
            },
            { 'id in': ids },
            (affected) => recordCascadeWrite(db, { affected }),
          );
          const removedRows = new Map(
            (owners ?? []).map(({ id, columns }) => [
              first.normalizeSyncRowId(id),
              columns,
            ]),
          );
          // A bound id the statement did not remove counts as absent only
          // when no row is stored under it.
          const unmatched = ids.filter(
            (id) => !removedRows.has(first.normalizeSyncRowId(id)),
          );
          const present =
            ownerColumns && ownerColumns.length > 0 && unmatched.length > 0
              ? new Set(
                  (await existingRowIds(db, first.tableName, unmatched)).map(
                    (id) => first.normalizeSyncRowId(id),
                  ),
                )
              : new Set<string>();
          deletions.forEach(({ instance, context }, index) => {
            const rowId = ids[index];
            const key = first.normalizeSyncRowId(rowId);
            noteDeletedRowOwner(
              instance,
              context,
              plan,
              rowId,
              removedRows.get(key),
              !present.has(key),
            );
          });
          return result;
        },
        true,
      );
      for (const instance of removed) {
        instance._persisted = false;
        instance._explicitId = true;
        instance.invalidateCollectionReadCache();
        await instance.runHook('afterDelete');
      }
      for (const table of cascade.affectedTables) {
        first.invalidateCollectionReadCache(
          table,
          cascade.affectedTableClasses.get(table),
        );
      }
      await GlobalInterceptors.executeBulkAfter('afterDelete', deletions);
    }
    if (added.length > 0) {
      const values: unknown[] = [];
      const tuples = prepared.map(
        ({ data }) =>
          `(${columns
            .map((column) => {
              values.push(bindValue(data[column]));
              return engine === 'postgres' ? `$${values.length}` : '?';
            })
            .join(', ')})`,
      );
      // Keep untracked late collisions in place. RETURNING the physical
      // rows works on legacy schemas too; tracked collisions roll back all
      // additions before their hooks or change-feed entries can run.
      const updates = columns
        .filter(
          (column) =>
            column !== 'id' &&
            column !== 'created_at' &&
            !ownershipColumns.has(column),
        )
        .map((column) => `${quote(column)} = excluded.${quote(column)}`)
        .join(', ');
      const sql = `INSERT INTO ${quote(first.tableName)} (${columns.map(quote).join(', ')}) VALUES ${tuples.join(', ')} ON CONFLICT (${conflict.map(quote).join(', ')}) DO UPDATE SET ${updates} RETURNING *, ${[
        `CAST(${quote('id')} AS VARCHAR) AS ${quote(STORED_ID_ALIAS)}`,
        ...conflict.map(
          (column, index) =>
            `CAST(${quote(column)} AS VARCHAR) AS ${quote(`${STORED_KEY_ALIAS}${index}`)}`,
        ),
      ].join(', ')}`;
      let storedRows: Array<Record<string, unknown>> = [];
      await ErrorUtils.withRetry(
        async () => {
          try {
            await withEmbeddedWriteTransaction(
              first.db,
              isEmbeddedDatabase(first.db),
              async (db) => {
                const { rows } = await db.query(sql, ...values);
                storedRows = rows;
                const tracked = rows.find(
                  (row) => row._sync_origin_device_id != null,
                );
                if (!tracked) return;
                if (duck && db === first.db) {
                  await abortJoinedDuckDbTransaction(
                    db,
                    'smrt: tracked junction conflict aborted the caller transaction',
                  );
                }
                const trackedId = tracked[STORED_ID_ALIAS];
                throw first.trackedIdentityWriteError(
                  typeof trackedId === 'string' ? trackedId : undefined,
                );
              },
              duck,
            );
          } catch (error) {
            throw first.toTypedWriteError(
              error,
              `UPSERT INTO ${first.tableName}`,
            );
          }
        },
        3,
        500,
      );
      // A concurrent writer can commit an item's natural key between the probe
      // and the upsert; the upsert then updated that stored row and the
      // proposed id never existed. Correlate each returned row with its input
      // by conflict key and adopt the stored id before completion, so hooks,
      // interceptors and the change feed name the row that is in the table
      // (and record an update, not a create, for a row that already existed).
      // Keys compare exactly as the database stores them (case-sensitive text,
      // integers in their text form); the only folding is a UUID's letter case
      // on engines with a native UUID type, which returns it canonical. Ids
      // and keys are read from text casts in the statement, so a native
      // DuckDB UUID is a string here too. Nothing is adopted unless every
      // input matches exactly one returned row and no two inputs share one.
      const foldsUuidCase = engine === 'postgres' || engine === 'duckdb';
      const keyText = (value: unknown) => {
        const text = String(value);
        return foldsUuidCase && UUID_TEXT.test(text)
          ? text.toLowerCase()
          : text;
      };
      const storedByKey = new Map<string, Record<string, unknown> | null>();
      for (const row of storedRows) {
        const key = JSON.stringify(
          conflict.map((_, index) =>
            keyText(row[`${STORED_KEY_ALIAS}${index}`]),
          ),
        );
        // A key returned twice cannot name one row: mark it unusable.
        storedByKey.set(key, storedByKey.has(key) ? null : row);
      }
      const matches = prepared.map(({ data }) =>
        storedByKey.get(
          JSON.stringify(conflict.map((column) => keyText(data[column]))),
        ),
      );
      const oneToOne =
        storedRows.length === added.length &&
        matches.every(
          (row) => row != null && typeof row[STORED_ID_ALIAS] === 'string',
        ) &&
        new Set(matches).size === matches.length;
      for (let i = 0; oneToOne && i < added.length; i++) {
        const storedId = matches[i]?.[STORED_ID_ALIAS] as string;
        if (
          first.normalizeSyncRowId(storedId) !==
          first.normalizeSyncRowId(String(added[i].id))
        ) {
          added[i].id = storedId;
          const context = prepared[i].interceptorContext;
          // The upsert wrote the stored row, not the id prepareSave bound.
          rebindChangeFeedWriteRowId(context, storedId);
          context.metadata = {
            ...context.metadata,
            [CHANGE_FEED_WAS_PERSISTED_KEY]: true,
          };
        }
      }
      const completions: BulkMutationEntry[] = [];
      for (let i = 0; i < added.length; i++) {
        await added[i].completeSave(prepared[i].interceptorContext, false);
        completions.push({
          instance: added[i],
          context: prepared[i].interceptorContext,
        });
      }
      await GlobalInterceptors.executeBulkAfter('afterSave', completions);
    }
    return true;
  }

  /**
   * Insert brand-new objects of one table as a batch (`createMany`). Returns
   * false when nothing was persisted and the caller must create them one at a
   * time: an ineligible lifecycle, a validation or preparation failure (the
   * per-record path then raises the exact same error), or any collision with a
   * stored row, a sync tombstone or another object in the batch (the per-record
   * path owns adoption and derived-slug renumbering).
   *
   * Preparation, the multi-row `INSERT` and the probes run in one transaction
   * joined to the caller's; completion (generated-value read-back, cache
   * invalidation, `afterSave` interceptors and the change feed) then runs once
   * for the batch, as `save()` runs it after its own write.
   * @internal
   */
  public static async tryCreateBatch(
    instances: SmrtObject[],
  ): Promise<boolean> {
    const first = instances[0];
    if (!first) return true;
    const lifecycle = new Map<unknown, boolean>();
    for (const item of instances) {
      let supported = lifecycle.get(item.constructor);
      if (supported === undefined) {
        supported = item.supportsBatchCreate();
        lifecycle.set(item.constructor, supported);
      }
      if (
        !supported ||
        item.db !== first.db ||
        item.tableName !== first.tableName ||
        item._persisted ||
        item._adoptNaturalKey ||
        Object.keys(item._writeThroughDraft).length > 0
      )
        return false;
    }
    if (first.getDatabaseEngineHint() === 'json') return false;
    if (isJsonAdapterHandle(first.db) || !first.db.transaction) return false;
    const duck = first.isNativeDuckDb();
    if (duck && !first.isPositivelyNativeDuckDb()) return false;
    const engine = usesPostgresDialect(first.db)
      ? 'postgres'
      : duck
        ? 'duckdb'
        : detectEngine(first.db.url ?? '', first.getDatabaseEngineHint());
    if (!['sqlite', 'duckdb', 'postgres'].includes(engine)) return false;
    if (ObjectRegistry.getConflictPredicate(first.getResolvedQualifiedName()))
      return false;

    const prepared: Array<Awaited<ReturnType<SmrtObject['prepareSave']>>> = [];
    try {
      for (const item of instances)
        prepared.push(await item.prepareSave(undefined));
    } catch {
      return false;
    }
    // Consent is mutable global state; a preparation hook cannot silently
    // introduce an unapproved interceptor before the persistence boundary.
    if (!GlobalInterceptors.supportsBulkMutation(first.getResolvedClassName()))
      return false;

    const conflict = prepared[0].conflictColumns;
    const ids = new Set<string>();
    const identities = new Set<string>();
    for (const entry of prepared) {
      if (
        entry.writePlan.type !== 'upsert' ||
        typeof entry.data.id !== 'string' ||
        !entry.data.id ||
        JSON.stringify(entry.conflictColumns) !== JSON.stringify(conflict) ||
        conflict.some((column) => !Object.hasOwn(entry.data, column))
      )
        return false;
      const id = entry.data.id.toLowerCase();
      const identity = JSON.stringify(
        conflict.map((column) => entry.data[column] ?? null),
      );
      if (ids.has(id) || (conflict.length > 0 && identities.has(identity)))
        return false;
      ids.add(id);
      identities.add(identity);
    }

    const quote = (identifier: string) =>
      `"${identifier.replaceAll('"', '""')}"`;
    const bindValue = (value: unknown): unknown =>
      value instanceof Date
        ? value.toISOString()
        : value === undefined
          ? null
          : value !== null && typeof value === 'object'
            ? JSON.stringify(value)
            : typeof value === 'boolean' && engine === 'sqlite'
              ? Number(value)
              : value;
    const placeholder = (values: unknown[]) =>
      engine === 'postgres' ? `$${values.length}` : '?';
    const tracksIdentity = (item: SmrtObject) =>
      item._explicitId === true && !item._persisted;
    const syncIds = instances
      .filter(tracksIdentity)
      .map((item) => first.normalizeSyncRowId(item.id as string));

    // Columns group rows: a statement inserts one column list.
    const groups = new Map<string, Array<Record<string, unknown>>>();
    for (const { data } of prepared) {
      const columns = Object.keys(data).sort();
      const key = JSON.stringify(columns);
      const rows = groups.get(key) ?? [];
      rows.push(Object.fromEntries(columns.map((c) => [c, data[c]])));
      groups.set(key, rows);
    }

    type Outcome = 'inserted' | 'fallback';
    const write = async (tx: DatabaseInterface): Promise<Outcome> => {
      if (engine === 'postgres' && syncIds.length > 0) {
        // The per-row path takes this lock before its write; take them all in
        // one ordered statement so concurrent loaders cannot deadlock.
        const keys = syncIds
          .map((id) =>
            JSON.stringify([SYNC_TOMBSTONES_TABLE, first.tableName, id]),
          )
          .sort();
        for (let at = 0; at < keys.length; at += 500) {
          const chunk = keys.slice(at, at + 500);
          await tx.query(
            `SELECT pg_advisory_xact_lock(hashtextextended(k, 0)) FROM (VALUES ${chunk
              .map((_, i) => `($${i + 1}::text)`)
              .join(', ')}) AS v(k) ORDER BY k`,
            ...chunk,
          );
        }
      }
      for (let at = 0; at < syncIds.length; at += 500) {
        const chunk = syncIds.slice(at, at + 500);
        const values: unknown[] = [first.tableName];
        const marks = chunk.map((id) => {
          values.push(id);
          return placeholder(values);
        });
        const found = await tx.query(
          `SELECT row_id FROM ${quote(SYNC_TOMBSTONES_TABLE)} WHERE table_name = ${engine === 'postgres' ? '$1' : '?'} AND row_id IN (${marks.join(', ')})`,
          ...values,
        );
        if (found.rows.length > 0) return 'fallback';
      }
      // One probe per chunk finds every row the per-record path would adopt,
      // collide with or renumber a derived slug around.
      for (let at = 0; at < prepared.length; at += 200) {
        const chunk = prepared.slice(at, at + 200);
        const values: unknown[] = [];
        const idMarks = chunk.map(({ data }) => {
          values.push(bindValue(data.id));
          return placeholder(values);
        });
        const clauses = [`${quote('id')} IN (${idMarks.join(', ')})`];
        if (conflict.length > 0) {
          for (const { data } of chunk) {
            clauses.push(
              `(${conflict
                .map((column) => {
                  const value = data[column];
                  if (value === null || value === undefined)
                    return `${quote(column)} IS NULL`;
                  values.push(bindValue(value));
                  return `${quote(column)} = ${placeholder(values)}`;
                })
                .join(' AND ')})`,
            );
          }
        }
        const existing = await tx.query(
          `SELECT ${quote('id')} FROM ${quote(first.tableName)} WHERE ${clauses.join(' OR ')} LIMIT 1`,
          ...values,
        );
        if (existing.rows.length > 0) return 'fallback';
      }
      const insertRows = async (target: DatabaseInterface) => {
        for (const rows of groups.values()) {
          const perRow = Object.keys(rows[0]).length || 1;
          const size = Math.max(1, Math.floor(8000 / perRow));
          for (let at = 0; at < rows.length; at += size) {
            await ErrorUtils.withRetry(
              async () => {
                try {
                  await target.insert(
                    first.tableName,
                    rows.slice(at, at + size),
                  );
                } catch (error) {
                  throw first.toTypedWriteError(
                    error,
                    `INSERT INTO ${first.tableName}`,
                  );
                }
              },
              3,
              500,
            );
          }
        }
      };
      // A concurrent loader can commit the same natural key between the probe
      // and this INSERT. PostgreSQL aborts the whole transaction on the
      // violation, so the writes run in a savepoint: on a unique violation the
      // savepoint rolls back and the per-record path adopts the winner's row
      // exactly as create() does. Handles without savepoints keep the
      // fail-closed error (their writers are serialized, so there is no race).
      let entered = false;
      try {
        if (tx.transaction) {
          await tx.transaction(async (savepoint) => {
            entered = true;
            await insertRows(savepoint);
          });
        } else {
          await insertRows(tx);
        }
      } catch (error) {
        if (!entered && error instanceof NestedTransactionError)
          await insertRows(tx);
        else if (
          error instanceof ValidationError &&
          error.code === 'VALIDATION_UNIQUE_CONSTRAINT' &&
          entered
        )
          return 'fallback';
        else throw error;
      }
      if (isPostgresDatabase(tx)) {
        // A concurrent ordinary delete may finish while an INSERT is blocked.
        for (let at = 0; at < syncIds.length; at += 500) {
          const chunk = syncIds.slice(at, at + 500);
          const values: unknown[] = [first.tableName];
          const marks = chunk.map((id) => {
            values.push(id);
            return placeholder(values);
          });
          const found = await tx.query(
            `SELECT row_id FROM ${quote(SYNC_TOMBSTONES_TABLE)} WHERE table_name = $1 AND row_id IN (${marks.join(', ')})`,
            ...values,
          );
          if (found.rows.length > 0)
            throw syncRevisionConflict(String(found.rows[0].row_id));
        }
      }
      return 'inserted';
    };
    // Read-back, completion and the change feed run in the insert's
    // transaction, so a failure there rolls the whole batch back. Instances are
    // bound to that transaction's handle for the duration, as withDatabase()
    // binds one.
    const complete = async () => {
      // One read-back per batch supplies database-generated and calculated
      // values, for the instances whose class declares any.
      const reloaded = new Set<SmrtObject>();
      // Databases canonicalize UUID text (lower case), so match case-blind.
      const byId = new Map<string, SmrtObject>();
      for (const item of instances) {
        if (item.getRegisteredClassInfo()?.generatedFields)
          byId.set(String(item.id).toLowerCase(), item);
      }
      const all = [...byId.values()].map((item) => String(item.id));
      for (let at = 0; at < all.length; at += 500) {
        const filter = await first.interceptGetFilter({
          'id in': all.slice(at, at + 500),
        });
        for (const row of await first.getCanonicalPersistedRows(filter)) {
          const item = byId.get(String(row.id).toLowerCase());
          if (!item) continue;
          await item.loadDataFromDb(row);
          reloaded.add(item);
        }
      }
      const completions: BulkMutationEntry[] = [];
      for (let i = 0; i < instances.length; i++) {
        await instances[i].completeSave(
          prepared[i].interceptorContext,
          false,
          reloaded.has(instances[i]),
        );
        completions.push({
          instance: instances[i],
          context: prepared[i].interceptorContext,
        });
      }
      await GlobalInterceptors.executeBulkAfter('afterSave', completions);
    };
    const insertAndComplete = async (
      tx: DatabaseInterface,
    ): Promise<Outcome> => {
      if ((await write(tx)) === 'fallback') return 'fallback';
      if (tx === first.db) {
        await complete();
        return 'inserted';
      }
      const previous = instances.map((item) => [item._db, item.options.db]);
      try {
        await first.withDatabase(tx, async () => {
          for (const item of instances) {
            item._db = tx;
            item.options.db = tx;
          }
          await complete();
        });
      } catch (error) {
        for (const item of instances) item._persisted = false;
        throw error;
      } finally {
        instances.forEach((item, i) => {
          item._db = previous[i][0] as DatabaseInterface;
          item.options.db = previous[i][1] as DatabaseInterface;
        });
      }
      return 'inserted';
    };
    const embedded = usesEmbeddedRevisionFallback(first.db);
    let outcome: Outcome;
    if (embedded && isKnownDatabaseTransaction(first.db)) {
      outcome = await withEmbeddedWriteQueue(first.db, true, () =>
        insertAndComplete(first.db),
      );
    } else {
      outcome = await withEmbeddedWriteTransaction(
        first.db,
        isEmbeddedDatabase(first.db),
        insertAndComplete,
        embedded,
      );
    }
    if (outcome === 'fallback') return false;
    // Completion invalidated through the transaction handle; the root handle's
    // cached reads must go too.
    first.invalidateCollectionReadCache();
    return true;
  }

  /**
   * The columns that record a row's owner — see
   * {@link ObjectRegistry.getOwnershipColumns} (declared, `@tenantId`-marked
   * and runtime-registered ownership columns, plus `tenant_id`).
   */
  private static ownershipColumnsFor(qualifiedName: string): Set<string> {
    return ObjectRegistry.getOwnershipColumns(qualifiedName);
  }

  /** Shared preparation for ordinary saves and compatible bulk creates. */
  private async prepareSave(
    revisionGuard: Date | string | undefined,
    syncMetadata: SmrtSyncMetadata | null = null,
  ) {
    const className = this.getResolvedClassName();
    if (ObjectRegistry.getConfig(this.getResolvedQualifiedName()).abstract) {
      throw new ValidationError(
        `Cannot save abstract model ${className}`,
        'VALIDATION_ABSTRACT_MODEL',
        { className },
      );
    }
    // Inline creation fills required references after the source tenant guard.
    // Ordinary saves retain their established validation/hook ordering.
    if (!this._writingThrough) {
      await this.validateBeforeSave();
      await this.validateCrossPackageRefs();
      await this.validateTypedStiReferences();
    }

    // Execute beforeSave interceptors (e.g., tenancy validation)
    const interceptorContext = createInterceptorContext(
      className,
      'save',
      undefined,
      undefined,
      this.getResolvedQualifiedName(),
      this._db,
    );
    await GlobalInterceptors.executeBeforeSave(this, interceptorContext);
    if (this._writingThrough) {
      await this.persistWriteThrough();
      await this.validateBeforeSave();
      await this.validateCrossPackageRefs();
      await this.validateTypedStiReferences();
    }

    if (!this.id) {
      this.id = crypto.randomUUID();
    }

    if (!this.slug) {
      this.slug = await this.getSlug();
    }

    // Every persisted write must advance beyond the loaded revision. If an
    // ordinary writer saves in the same clock millisecond and keeps the old
    // timestamp, a later guarded writer could still match and overwrite it.
    this.updated_at = this.nextRevisionTimestamp(revisionGuard);

    if (!this.created_at) {
      this.created_at = new Date();
    }

    await this.verifyStorageReady();

    // Execute save operation with retry logic for transient failures
    // Use per-adapter upsert method instead of generating SQL.
    // R5-canon: qualified-key lookup avoids cross-package collisions.

    const tableStrategy = ObjectRegistry.getTableStrategy(
      this.getResolvedQualifiedName(),
    );

    // Development-mode warning: Detect unsafe toJSON() overrides in STI classes
    if (globalThis.process?.env?.NODE_ENV === 'development') {
      const hasOverride = this.toJSON !== SmrtObject.prototype.toJSON;
      const usesSTI = tableStrategy === 'sti';

      if (hasOverride && usesSTI) {
        logger.warn(
          `[SMRT STI Warning] ${this.constructor.name} overrides toJSON() but uses STI.\n` +
            `Ensure super.toJSON() is called or _meta_type is set manually.\n` +
            `This can cause "Missing _meta_type discriminator" errors.\n` +
            `Prefer using the transformJSON() hook instead of overriding toJSON().\n` +
            `See issue #377: https://github.com/happyvertical/smrt/issues/377`,
        );
      }
    }

    if (tableStrategy === 'sti') {
      // Release C (#1134) retired the SMRT_SKIP_STI_REHYDRATE env flag.
      // PR #1131's unconditional rehydration stays the single behavior:
      // it repairs stale-but-present `inheritedFields` caches that the
      // conservative hydration path would skip (see
      // external-runtime-hydration.test.ts:1071). Further optimizing
      // this loop away via eager invalidation at re-registration time
      // is tracked as a separate follow-up (#1139).
      warnIfSkipRehydrateSet();
      // R5-canon (Copilot follow-up): pass the qualified name to
      // `getSTIHierarchyMembers` so STI sibling discovery is
      // collision-safe across packages with same-simple-name classes.
      const qualifiedName = this.getResolvedQualifiedName();
      const classesNeedingFreshSTIFieldState = Array.from(
        new Set([qualifiedName, ...getSTIHierarchyMembers(qualifiedName)]),
      );
      for (const stiClassName of classesNeedingFreshSTIFieldState) {
        await ObjectRegistry.getAllFields(stiClassName);
      }
    }

    const jsonData = this.toJSON();
    for (const link of Object.values(
      ObjectRegistry.getConfig(this.getResolvedQualifiedName()).writeThrough ??
        {},
    )) {
      for (const name of [
        ...link.fields,
        ...Object.keys(link.virtualFields ?? {}),
      ])
        delete jsonData[name];
    }
    // A computed relationship label never participates in persistence.
    if (
      typeof ObjectRegistry.getConfig(this.getResolvedQualifiedName()).display
        ?.label === 'object'
    )
      delete jsonData.displayLabel;

    // STI: Fail-fast validation for _meta_type discriminator
    if (tableStrategy === 'sti') {
      if (!jsonData._meta_type) {
        throw new Error(
          `STI validation failed: Missing _meta_type discriminator when saving ${className}. ` +
            `This should have been set automatically by toJSON(). Please report this bug.`,
        );
      }
      // Accept both simple class name and qualified name (namespace isolation - Issue #713)
      if (
        !isValidMetaType(jsonData._meta_type, this.getResolvedQualifiedName())
      ) {
        throw new Error(
          `STI validation failed: _meta_type mismatch when saving ${className}. ` +
            `Expected '${getExpectedMetaType(this.getResolvedQualifiedName())}' but got '${jsonData._meta_type}'. ` +
            `This should not happen - please report this bug.`,
        );
      }
    }

    // Convert camelCase keys to snake_case for database columns
    // Preserve leading underscore for special fields like _meta_type, _meta_data
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(jsonData)) {
      if (key.startsWith('_')) {
        // Preserve leading underscore for special fields
        data[key] = value;
      } else {
        data[toSnakeCase(key)] = value;
      }
    }
    // The STI meta blob never carries row identity (#3238): drop `id`,
    // tenant-ownership and `_`-prefixed keys a `transformJSON()` override or
    // caller-shaped meta object put there, so they cannot round-trip back
    // over the real columns on hydration. A JSON-string blob is sanitized too.
    if (data._meta_data) {
      // Inherited fields so a parent's custom tenant field is reserved too.
      const reservedFields = Object.fromEntries(
        this.getRegisteredClassInfo()?.inheritedFields ??
          ObjectRegistry.getFields(this.getResolvedQualifiedName()),
      );
      data._meta_data = sanitizeMetaData(data._meta_data, reservedFields);
    }
    // `updated_at` is the framework revision token. A legacy model field
    // named `updatedAt` also snake-cases to this column, so assert the
    // freshly issued framework value after serializing model fields.
    data.updated_at = this.updated_at;
    // These physical columns cannot be supplied through model serialization.
    delete data._sync_origin_device_id;
    delete data._sync_revision;
    if (syncMetadata) {
      data._sync_origin_device_id = syncMetadata.originDeviceId;
      data._sync_revision = bindSyncRevision(
        syncMetadata.revision,
        this.isPositivelyNativeDuckDb(),
      );
    }

    // Coerce empty-string values to NULL for native UUID columns (declared
    // FKs / cross-package refs). The TypeScript default for an unset
    // `string`-typed FK is `''`, which Postgres rejects on a `uuid` column
    // ("invalid input syntax for type uuid"). This framework-level coercion
    // fixes every optional/unset declared-FK field uniformly.
    await this.coerceEmptyUuidValuesToNull(data);

    // Finalize derived columns after the complete polymorphic serialization
    // chain. Ordinary saves and eligible batches consume this prepared row.
    const conflictColumns = ObjectRegistry.getConflictColumns(
      this.getResolvedQualifiedName(),
    );
    // An unset optional tenant field (`tenantId?: string`) serializes to
    // nothing, but the tenant-owned conflict target leads with its column: a
    // global row is keyed by an explicit NULL owner.
    const ownershipColumn = ObjectRegistry.getOwnershipTenantColumn(
      this.getResolvedQualifiedName(),
    );
    if (
      ownershipColumn &&
      conflictColumns.includes(ownershipColumn) &&
      data[ownershipColumn] === undefined
    ) {
      data[ownershipColumn] = null;
    }
    const generatedFields =
      this.getRegisteredClassInfo()?.generatedFields?.fields;
    if (generatedFields)
      for (const [name] of generatedFields) {
        if (
          !Object.is(
            (this as unknown as Record<string, unknown>)[name],
            this._generatedValues?.get(name),
          )
        ) {
          throw new GeneratedFieldError(
            `Cannot assign database-generated field '${name}'`,
            'VALIDATION_GENERATED_FIELD_WRITE',
            name,
          );
        }
        delete data[toSnakeCase(name)];
      }
    const derivedColumns = this.getPersistenceDerivedColumns();
    const registeredFields = ObjectRegistry.getFields(
      this.getResolvedQualifiedName(),
    );
    const registeredColumns = new Set(
      [...registeredFields]
        .filter(
          ([name, field]) =>
            field.type !== 'oneToMany' &&
            field.type !== 'manyToMany' &&
            !generatedFields?.has(name),
        )
        .map(([name]) => toSnakeCase(name)),
    );
    const protectedColumns = new Set([
      'id',
      'slug',
      'tenant_id',
      'created_at',
      'updated_at',
      '_meta_type',
      '_meta_data',
      '_sync_origin_device_id',
      '_sync_revision',
      ...conflictColumns.map(toSnakeCase),
    ]);
    for (const [name, field] of registeredFields) {
      if (
        field.__tenancy?.isTenantIdField ||
        field._meta?.__tenancy?.isTenantIdField
      ) {
        protectedColumns.add(toSnakeCase(name));
      }
    }
    for (const column of derivedColumns) {
      if (!registeredColumns.has(column) || protectedColumns.has(column)) {
        throw RuntimeError.invalidState(
          `Invalid persistence derived column declaration: ${column}`,
          { className, column },
        );
      }
    }
    const normalizedColumns = this.normalizePersistenceData(
      Object.freeze({ ...data }),
    );
    if (normalizedColumns) {
      for (const column of Object.keys(normalizedColumns)) {
        if (!derivedColumns.includes(column)) {
          throw RuntimeError.invalidState(
            `Undeclared persistence derived column: ${column}`,
            { className, column },
          );
        }
      }
      Object.assign(data, normalizedColumns);
    }

    const writePlan = await this.planPersistenceWrite(
      className,
      tableStrategy,
      data,
      conflictColumns,
    );

    // The change feed records this write under the owner the persisted row
    // carries, which a `transformJSON()` hook may set without the field.
    await this.warmChangeFeedOwnerFields();
    try {
      noteChangeFeedWriteOwner(
        interceptorContext,
        resolveChangeFeedTenantIdFromWrite(
          changeFeedOwnerPlan(this),
          this,
          data,
        ),
        data.id,
      );
    } catch {
      noteChangeFeedWriteOwner(interceptorContext, undefined, data.id);
    }

    return { interceptorContext, data, writePlan, conflictColumns };
  }

  private async completeSave(
    interceptorContext: BulkMutationEntry['context'],
    runInterceptors = true,
    alreadyReloaded = false,
  ): Promise<void> {
    const className = this.getResolvedClassName();
    // The row now exists, so any further save() must update it by primary
    // key even if natural-key fields change afterwards (issue #1472).
    this._persisted = true;

    if (this.getRegisteredClassInfo()?.generatedFields) {
      // A create batch reads every generated row back in one statement.
      if (!alreadyReloaded) await this.loadFromId();
      this.captureGeneratedValues();
    }

    // Bust cached collection reads for this table (issue #1498). SMRT owns
    // every mutation path, so this is the write-invalidation guarantee the
    // opt-in read cache relies on.
    this.invalidateCollectionReadCache();

    // Execute afterSave interceptors (e.g., tenant audit logging)
    if (runInterceptors) {
      await GlobalInterceptors.executeAfterSave(this, interceptorContext);
    }

    // Auto-generate embeddings only when an AI client is configured. Manual
    // generation can still use local embeddings, but save-time background
    // work should not unexpectedly load a local transformer model.
    const embeddingConfig = ObjectRegistry.resolveEmbeddingConfig(
      this.getResolvedQualifiedName(),
    );
    const skipAutoEmbeddings = this.options._skipAutoEmbeddings === true;
    if (
      embeddingConfig &&
      embeddingConfig.autoGenerate !== false &&
      !skipAutoEmbeddings
    ) {
      const aiClient = await this.getOptionalAiClient();

      // Check if any embedding field content has changed
      if (aiClient) {
        const isStale = await this.hasStaleEmbeddings();
        if (isStale) {
          // Generate embeddings in background to avoid blocking save
          this.generateEmbeddings().catch((error) => {
            logger.warn(
              `Failed to auto-generate embeddings for ${this.constructor.name}`,
              { error: error instanceof Error ? error.message : error },
            );
          });
        }
      }
    }
    if (skipAutoEmbeddings) {
      this.options._skipAutoEmbeddings = false;
    }
  }

  /**
   * Persists this object to the database using an upsert (insert or update).
   *
   * Steps performed on every save:
   * 1. Runs field-level validation (`validateBeforeSave()`)
   * 2. Executes `beforeSave` interceptors (e.g. tenant injection)
   * 3. Assigns a UUID `id` if not already set
   * 4. Generates a `slug` via `getSlug()` if not already set
   * 5. Updates `updated_at` (and sets `created_at` on first save)
   * 6. Upserts the row, retrying only failures a later attempt could survive
   * 7. Executes `afterSave` interceptors
   * 8. Triggers embedding generation in the background if configured
   *
   * For STI classes, validates that `_meta_type` is present and correct
   * before writing to the database.
   *
   * **Error contract (#2366).** The driver error is classified through its
   * whole cause chain, because `@happyvertical/sql` wraps it as
   * `DatabaseError('Failed to upsert record into table', …)` and the
   * constraint wording never reaches the outer `message`. A deterministic
   * failure — unique/not-null/foreign-key/check violation, invalid input
   * syntax, missing table, or a statement issued inside an already-aborted
   * PostgreSQL transaction (`25P02`) — is raised on the **first** attempt with
   * no backoff, so the original cause survives instead of being replaced by
   * `25P02` on a doomed retry inside a caller-managed transaction. Only
   * transient failures (serialization failure, deadlock, lock timeout, dropped
   * connection, `SQLITE_BUSY`) are retried: up to 4 attempts total — the
   * initial try plus 3 retries — sleeping 500, 1000 and 2000 ms between them.
   *
   * @returns This instance after saving (enables chaining)
   * @throws {ValidationError} `VALIDATION_UNIQUE_CONSTRAINT` on a unique or
   *   primary-key violation, `VALIDATION_REQUIRED_FIELD` on a NOT NULL
   *   violation — on every adapter, and never retried
   * @throws {DatabaseError} If the table does not exist (`DB_SCHEMA_MISSING`),
   *   or the query fails for any other reason (`DB_QUERY_FAILED`), including
   *   foreign-key and check violations, whose original driver error is
   *   preserved on `cause`
   * @throws {RuntimeError} For any other unexpected failure during save
   *
   * @example
   * ```typescript
   * const product = new Product({ db: myDb, name: 'Widget', price: 9.99 });
   * await product.initialize();
   * await product.save();
   * console.log(product.id); // UUID assigned during save
   *
   * // Update
   * product.price = 14.99;
   * await product.save();
   * ```
   */
  async save(options: SmrtSaveOptions = {}): Promise<this> {
    ObjectRegistry.assertGeneratedAncestry(this.getResolvedQualifiedName());
    if (!this._writingThrough && Object.keys(this._writeThroughDraft).length) {
      const own = this as unknown as Record<string, unknown>;
      const links = Object.keys(
        ObjectRegistry.getConfig(this.getResolvedQualifiedName())
          .writeThrough ?? {},
      );
      const previous = Object.fromEntries(links.map((via) => [via, own[via]]));
      try {
        let repeated = false;
        const result = await this.settleReplacement(() => {
          if (repeated) Object.assign(own, previous);
          repeated = true;
          return this.withTransaction(async () => {
            this._writingThrough = true;
            try {
              return await this.save(options);
            } finally {
              this._writingThrough = false;
            }
          });
        });
        Object.assign(this._writeThroughRead, this._writeThroughDraft);
        this._writeThroughDraft = {};
        this._writeThroughOriginalLinks = Object.fromEntries(
          links.map((via) => [via, own[via]]),
        );
        return result;
      } catch (error) {
        Object.assign(own, previous);
        throw error;
      }
    }

    const className = this.getResolvedClassName();
    const expectedUpdatedAt = options.expectedUpdatedAt;
    const explicitNewId =
      !this._persisted &&
      (this._explicitId || options.sync || options.trackSync) &&
      this.id;
    const previousUpdatedAt = this.updated_at;
    let revisionPersisted = false;
    // Persisted objects always write through a compare-and-swap predicate.
    // This makes revision advancement atomic at the database boundary across
    // processes: only the writer whose loaded revision is still current can
    // replace it, even when separate runtimes propose the same next timestamp.
    const loadedRevision =
      expectedUpdatedAt ??
      (this._persisted ? (this.updated_at ?? undefined) : undefined);
    // Snapshot Date objects as immutable strings before hooks or timestamp
    // issuance can touch instance state during the save lifecycle.
    const revisionGuard =
      loadedRevision instanceof Date
        ? loadedRevision.toISOString()
        : loadedRevision;

    try {
      if (expectedUpdatedAt !== undefined && (!this._persisted || !this.id)) {
        throw RuntimeError.invalidState(
          'A revision-guarded save requires a persisted object',
          { className },
        );
      }
      const syncMetadata = this.nextSyncMetadata(
        options.sync,
        options.trackSync,
      );
      if (
        syncMetadata &&
        (this.getDatabaseEngineHint() === 'json' ||
          isJsonAdapterHandle(this.db))
      ) {
        throw RuntimeError.invalidState(
          'Sync revisions require a SQL database',
          { className },
        );
      }
      if (syncMetadata && !this._persisted) {
        if (!this.id) {
          throw RuntimeError.invalidState(
            'A tracked create requires an explicit id',
            {
              className,
            },
          );
        }
        this.requireInsertOnSave();
      }
      const { interceptorContext, data, writePlan, conflictColumns } =
        await this.prepareSave(revisionGuard, syncMetadata);

      // Issue #1472: objects backed by an existing row must conflict on the
      // primary key. With natural-key conflict columns, editing a natural-key
      // field (e.g. slug) makes the conflict target match no row, so the
      // upsert takes the INSERT path with the existing id and violates
      // `*_pkey`. New objects keep natural-key conflict so ingestion-style
      // dedup (create/getOrUpsert against a known slug) still updates in
      // place. planPersistenceWrite() intentionally still receives the
      // natural-key columns — its legacy-STI probe semantics are unchanged.
      const upsertConflictColumns =
        this._persisted && data.id ? ['id'] : conflictColumns;
      const useEmbeddedRevisionFallback =
        revisionGuard !== undefined && usesEmbeddedRevisionFallback(this.db);

      // A NULL among the conflict values routes the SDK's upsert through its
      // null-aware path — on file-backed SQLite a write transaction on a
      // SECOND connection. Serialize those saves against this process's other
      // writes (see embedded-write-queue.ts): with the tenant-led conflict
      // target (#2360) every NULL-tenant create takes that path, and
      // concurrent creates livelocked into SQLITE_BUSY against the
      // change-feed append on the root connection.
      // Embedded revision CAS is a process-local compare/upsert sequence. All
      // same-process writes must join the same queue or an ordinary save can
      // slip between the compare and upsert and be silently overwritten.
      const serializeEmbeddedWrite = isEmbeddedDatabase(this.db);

      const naturalKeyUpsert =
        writePlan.type === 'upsert' &&
        revisionGuard === undefined &&
        (!(this._insertOnly && !this._persisted) ||
          (this._insertOnlyPreserveDerivedSlug &&
            !this._adoptNaturalKey &&
            upsertConflictColumns.includes('slug') &&
            this._derivedSlug !== null &&
            data.slug === this._derivedSlug)) &&
        !(
          upsertConflictColumns.length === 1 &&
          upsertConflictColumns[0] === 'id'
        );

      let revisionMatched = true;
      // How a NEW object's natural-key save writes (see writeNaturalKeyRow):
      // `insert` — a derived slug that must never adopt a row is written as a
      // plain INSERT, so a concurrent claim raises instead of overwriting;
      // `done` — PostgreSQL already inserted it (ON CONFLICT DO NOTHING).
      let naturalKeyWrite: 'done' | 'insert' | 'upsert' = 'upsert';
      // A same-owner row this save adopts. Applied to the instance only after
      // the write succeeds, so a failed save never leaves it holding another
      // row's id (a cleanup delete() would remove that row).
      const adopted: AdoptedNaturalKeyRow = {};
      const write = () =>
        withEmbeddedWriteQueue(this.db, serializeEmbeddedWrite, async () => {
          const writeGuard = GlobalInterceptors.executeWriteGuard(
            this,
            interceptorContext,
          );
          if (naturalKeyUpsert) {
            naturalKeyWrite = await this.writeNaturalKeyRow(
              data,
              upsertConflictColumns,
              adopted,
            );
            if (naturalKeyWrite === 'done') return;
          } else if (this._insertOnly && !this._persisted) {
            await this.assertNullableNaturalKeyFree(data, conflictColumns);
          }
          const insertUnderFreshSlug = naturalKeyWrite === 'insert';
          return ErrorUtils.withRetry(
            async () => {
              try {
                if (
                  writePlan.type === 'updateById' ||
                  revisionGuard !== undefined
                ) {
                  const { id: _id, ...updateData } = data;
                  // Embedded adapters have no cross-process writers in supported
                  // deployments, and DuckDB cannot type a TIMESTAMP predicate in
                  // this generic UPDATE API. Compare then upsert while holding
                  // the shared per-database embedded-write queue instead.
                  let current: Record<string, unknown> | null = null;
                  if (useEmbeddedRevisionFallback) {
                    // Canonical read: native DuckDB UUIDs come back as text,
                    // so the unchanged-column proof below can compare them.
                    current = this.isPositivelyNativeDuckDb()
                      ? await this.getCanonicalPersistedRow({ id: data.id })
                      : ((await this.db.get(this.tableName, {
                          id: data.id,
                        })) as Record<string, unknown> | null);
                    if (
                      !current ||
                      !this.revisionsEqual(current.updated_at, revisionGuard) ||
                      (writeGuard &&
                        !(await this.db.get(
                          this.tableName,
                          this.guardedWriteFilter({ id: data.id }, writeGuard),
                        )))
                    ) {
                      revisionMatched = false;
                      return;
                    }
                  }
                  const updateResult = useEmbeddedRevisionFallback
                    ? await this.writeEmbeddedRevisionRow(data, current)
                    : await this.db.update(
                        this.tableName,
                        this.guardedWriteFilter(
                          {
                            id: data.id,
                            ...(revisionGuard !== undefined
                              ? this.revisionPredicate(revisionGuard)
                              : {}),
                          },
                          writeGuard,
                        ),
                        updateData,
                      );
                  if (
                    (revisionGuard !== undefined || writeGuard !== undefined) &&
                    updateResult.affected !== 1
                  ) {
                    revisionMatched = false;
                    return;
                  }
                  if (writePlan.type === 'updateById') {
                    this.setMetaType(writePlan.qualifiedMetaType);
                  }
                } else if (
                  (this._insertOnly && !this._persisted) ||
                  insertUnderFreshSlug
                ) {
                  // Strict-insert mode (#1759): row identity is an explicit
                  // client-supplied id, so never adopt an existing row via
                  // conflict resolution — any PK/unique collision must raise.
                  // A derived slug moved to a free one inserts the same way.
                  await this.db.insert(this.tableName, data);
                } else {
                  const naturalKeyConflictColumns =
                    ObjectRegistry.getConflictPredicate(
                      this.getResolvedQualifiedName(),
                    )
                      ? ['id']
                      : upsertConflictColumns;
                  await this.writeNaturalKeyUpsert(
                    data,
                    naturalKeyConflictColumns,
                    adopted,
                    writeGuard,
                  );
                }
              } catch (error) {
                throw this.toTypedWriteError(
                  error,
                  writePlan.type === 'updateById' || revisionGuard !== undefined
                    ? `UPDATE ${this.tableName} (id-targeted)`
                    : (this._insertOnly && !this._persisted) ||
                        insertUnderFreshSlug
                      ? `INSERT INTO ${this.tableName}`
                      : `UPSERT INTO ${this.tableName}`,
                );
              }
            },
            3,
            500,
          );
        });
      await this.settleReplacement(async () => {
        if (
          explicitNewId &&
          this.getDatabaseEngineHint() !== 'json' &&
          !isJsonAdapterHandle(this.db)
        ) {
          const guardedWrite = async (tx: DatabaseInterface) => {
            const rowId = this.normalizeSyncRowId(explicitNewId);
            const filter = { table_name: this.tableName, row_id: rowId };
            await lockSyncRowIdentity(tx, this.tableName, rowId);
            if (await tx.get(SYNC_TOMBSTONES_TABLE, filter))
              throw syncRevisionConflict(rowId);
            await this.withDatabase(tx, write);
            // A concurrent ordinary delete may finish while an INSERT is
            // blocked on the live row's primary-key index.
            if (
              isPostgresDatabase(tx) &&
              (await tx.get(SYNC_TOMBSTONES_TABLE, filter))
            ) {
              throw syncRevisionConflict(rowId);
            }
          };
          const embedded = usesEmbeddedRevisionFallback(this.db);
          if (embedded && isKnownDatabaseTransaction(this.db)) {
            await withEmbeddedWriteQueue(this.db, true, () =>
              guardedWrite(this.db),
            );
          } else {
            // An unmarked no-savepoint handle may still join on typed refusal.
            await withEmbeddedWriteTransaction(
              this.db,
              serializeEmbeddedWrite,
              guardedWrite,
              embedded,
            );
          }
        } else {
          await write();
        }
      });

      if (!revisionMatched) {
        throw new RuntimeError(
          `Revision conflict while saving ${className}`,
          'RUNTIME_REVISION_CONFLICT',
          { className, id: this.id },
        );
      }
      revisionPersisted = true;
      this._syncMetadata = syncMetadata;
      if (adopted.id) {
        this.id = adopted.id;
        // The statement wrote the adopted row, not the id prepareSave bound.
        rebindChangeFeedWriteRowId(interceptorContext, adopted.id);
        if (adopted.createdAt != null) {
          const createdAt = new Date(adopted.createdAt as string | Date);
          if (!Number.isNaN(createdAt.getTime())) this.created_at = createdAt;
        }
      }

      await this.completeSave(interceptorContext);
      this._writeThroughOriginalLinks = Object.fromEntries(
        Object.keys(
          ObjectRegistry.getConfig(this.getResolvedQualifiedName())
            .writeThrough ?? {},
        ).map((via) => [
          via,
          (this as unknown as Record<string, unknown>)[via],
        ]),
      );

      return this;
    } catch (error) {
      // A failed database write did not commit the newly issued revision.
      // Restore the loaded token so correcting the data and retrying this same
      // instance does not compare against a timestamp that never reached the
      // row. Failures after persistence (for example an afterSave hook) keep
      // the committed revision.
      if (!revisionPersisted) {
        this.updated_at = previousUpdatedAt;
      }
      // Re-throw SMRT errors as-is (ValidationError, DatabaseError,
      // TenantIsolationError, etc. all extend SmrtError) so their stable
      // `code`/`instanceof` contract survives the save() boundary.
      if (error instanceof SmrtError) {
        throw error;
      }

      // Preserve tenancy errors thrown by the `beforeSave` interceptor. The
      // `@happyvertical/smrt-tenancy` TenantIsolationError / TenantContextError
      // extend plain `Error` (core cannot depend on the tenancy package), so
      // they are NOT instanceof SmrtError. Re-throw them as-is by their stable
      // `code` (or class name fallback) so handlers can still match
      // `err.code === 'TENANT_ISOLATION_VIOLATION'` / 'TENANT_CONTEXT_REQUIRED'
      // on the write path, just like on the relationship-load path.
      if (this.isTenantContractError(error)) {
        throw error;
      }

      throw RuntimeError.operationFailed(
        'save',
        `${className}#${this.id}`,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Atomically claim the current row revision without running model save hooks.
   *
   * Artifact-producing workflows use this immediately before persisting their
   * artifacts in the same transaction. It provides the same compare-and-swap
   * conflict contract as `save({ expectedUpdatedAt })`, while deliberately not
   * re-running domain mutation, publication, embedding, or relationship hooks.
   */
  async claimRevision(expectedUpdatedAt: Date | string): Promise<this> {
    const className = this.getResolvedClassName();
    if (!this._persisted || !this.id) {
      throw RuntimeError.invalidState(
        'A revision claim requires a persisted object',
        { className },
      );
    }

    // A revision claim is still a write for tenant isolation purposes. Run the
    // same pre-save security interceptors as save(), while intentionally
    // omitting domain mutation and after-save hooks.
    const interceptorContext = createInterceptorContext(
      className,
      'save',
      undefined,
      undefined,
      this.getResolvedQualifiedName(),
      this._db,
    );
    await GlobalInterceptors.executeBeforeSave(this, interceptorContext);

    const updatedAt = this.nextRevisionTimestamp(expectedUpdatedAt);
    const syncMetadata = this.nextSyncMetadata();
    const updates = {
      updated_at: updatedAt.toISOString(),
      ...(syncMetadata && {
        _sync_origin_device_id: syncMetadata.originDeviceId,
        _sync_revision: bindSyncRevision(
          syncMetadata.revision,
          this.isPositivelyNativeDuckDb(),
        ),
      }),
    };
    let result: { affected: number } | undefined;
    let revisionMatched = true;
    // The claim changes only revision columns, so its feed entry belongs to
    // the owner the stored row has, never to an owner field changed in memory.
    let storedOwner:
      | { tenantId: string | null | undefined; rowId: string | null }
      | undefined;
    await this.warmChangeFeedOwnerFields();
    // One ownership snapshot serves the statement and the attribution.
    const ownerPlan = changeFeedOwnerPlan(this);
    const ownerColumns = changeFeedPlanStoredColumns(ownerPlan);
    const claimedRowId =
      typeof this.id === 'string' && this.id ? this.id : null;
    const useEmbeddedRevisionFallback = usesEmbeddedRevisionFallback(this.db);
    await withEmbeddedWriteQueue(
      this.db,
      useEmbeddedRevisionFallback,
      async () => {
        const writeGuard = GlobalInterceptors.executeWriteGuard(
          this,
          interceptorContext,
        );
        let current: Record<string, unknown> | null = null;
        if (useEmbeddedRevisionFallback) {
          const persisted = await this.getCanonicalPersistedRow({
            id: this.id,
          });
          current = persisted;
          if (
            !current ||
            !this.revisionsEqual(current.updated_at, expectedUpdatedAt) ||
            (writeGuard &&
              !(await this.db.get(
                this.tableName,
                this.guardedWriteFilter({ id: this.id }, writeGuard),
              )))
          ) {
            revisionMatched = false;
            return;
          }
          storedOwner = {
            tenantId: resolveChangeFeedTenantIdFromStoredRow(
              ownerPlan,
              this,
              current,
            ),
            rowId: claimedRowId,
          };
        }
        const filter = this.guardedWriteFilter(
          { id: this.id, ...this.revisionPredicate(expectedUpdatedAt) },
          writeGuard,
        );
        if (!useEmbeddedRevisionFallback && isJsonAdapterHandle(this.db)) {
          result = await this.db.update(this.tableName, filter, updates);
        } else if (!useEmbeddedRevisionFallback) {
          // One statement returns the claimed row's owner columns: no
          // separate read can see another row version or abort a
          // caller-managed transaction.
          const claimed = await updateRowsReturning(
            this.db,
            this.tableName,
            filter,
            updates,
            ownerColumns ?? [],
          );
          result = claimed;
          storedOwner = {
            tenantId: claimed.rows[0]
              ? resolveChangeFeedTenantIdFromStoredRow(
                  ownerPlan,
                  this,
                  claimed.rows[0],
                )
              : undefined,
            rowId: claimedRowId,
          };
        } else if (this.isPositivelyNativeDuckDb()) {
          // Native DuckDB rewrites a row whose indexed column is assigned, even
          // unchanged, and a referenced parent then refuses it (#3737). The
          // claim changes only the revision, so it assigns only the revision.
          result = await this.updateDuckDbRowById(this.id, updates);
        } else {
          result = await this.db.upsert(this.tableName, ['id'], {
            ...current,
            ...updates,
          });
        }
      },
    );
    if (!revisionMatched || result?.affected !== 1) {
      throw new RuntimeError(
        `Revision conflict while claiming ${className}`,
        'RUNTIME_REVISION_CONFLICT',
        { className, id: this.id },
      );
    }

    this.updated_at = updatedAt;
    this._syncMetadata = syncMetadata;
    this.invalidateCollectionReadCache();
    // claimRevision intentionally skips domain afterSave hooks, but the public
    // row revision still changed and must remain visible to ETags, delta pull,
    // and SSE. When transaction-bound this feed row shares the transaction.
    await recordInstanceChange(this, 'update', storedOwner);
    return this;
  }

  /**
   * Complete the observation lifecycle for a guarded update implemented by an
   * owning subclass outside save(). The confirmed durable row is hydrated
   * before observers run so cache invalidation, tenant-scoped change feeds,
   * and other after-save consumers all see authoritative state.
   */
  protected async completePersistedUpdate(
    durableRow: Record<string, unknown>,
  ): Promise<void> {
    await this.loadDataFromDb(durableRow);
    this.invalidateCollectionReadCache();
    await this.warmChangeFeedOwnerFields();
    const context = createInterceptorContext(
      this.getResolvedClassName(),
      'save',
    );
    context.metadata = {
      ...context.metadata,
      [CHANGE_FEED_WAS_PERSISTED_KEY]: true,
    };
    await GlobalInterceptors.executeAfterSave(this, context);
  }

  /**
   * Indexed columns of `data` that provably keep the stored row's value, so the
   * write can leave them out (#3737). Native DuckDB only: it rewrites a row
   * when an indexed column is assigned, even to its existing value, which a
   * foreign key still referencing the row then rejects. Other engines assign
   * unchanged columns harmlessly and keep writing exactly what they did.
   *
   * `stored` is the row just read under the embedded write queue, after its
   * revision matched the loaded one, so it is the state this save was loaded
   * from. Anything not provably equal stays assigned.
   */
  private async unchangedIndexedColumnsOf(
    data: Record<string, unknown>,
    stored: Record<string, unknown> | null,
  ): Promise<Set<string>> {
    if (!stored || !this.isPositivelyNativeDuckDb()) return new Set();
    const qualifiedName = this.getResolvedQualifiedName();
    const stiBase = ObjectRegistry.getSTIBase(qualifiedName);
    const schemas = [
      ObjectRegistry.getSchema(qualifiedName),
      ObjectRegistry.getSchema(this.getResolvedClassName()),
      stiBase ? ObjectRegistry.getSchema(stiBase) : undefined,
    ];
    const indexed = collectIndexedColumns(schemas, [
      'slug',
      'context',
      'tenant_id',
      ...ObjectRegistry.getConflictColumns(qualifiedName),
      ...SmrtObject.ownershipColumnsFor(qualifiedName),
    ]);
    const columnTypes: Record<string, { type?: string }> = {};
    for (const schema of schemas) {
      for (const [name, column] of Object.entries(schema?.columns ?? {})) {
        columnTypes[name] ??= column;
      }
    }
    // A hydrated Date keeps only milliseconds while the column holds
    // microseconds, so an indexed timestamp is proven against the stored
    // text, read in this same queue slot.
    const exactTimestamps: Record<string, string> = {};
    const timestamps = timestampColumnsToProve(
      data,
      stored,
      indexed,
      columnTypes,
    );
    if (timestamps.length > 0 && stored.id != null) {
      const quote = (identifier: string) =>
        `"${identifier.replaceAll('"', '""')}"`;
      const { rows } = await this.db.query(
        `SELECT ${timestamps
          .map(
            (column) => `CAST(${quote(column)} AS VARCHAR) AS ${quote(column)}`,
          )
          .join(', ')} FROM ${quote(this.tableName)} WHERE ${quote('id')} = ?`,
        stored.id,
      );
      for (const column of timestamps) {
        const text = rows[0]?.[column];
        if (typeof text === 'string') exactTimestamps[column] = text;
      }
    }
    return unchangedIndexedColumns(
      data,
      stored,
      indexed,
      columnTypes,
      exactTimestamps,
    );
  }

  /**
   * Write an existing row on an embedded engine, after the caller verified its
   * revision under the write queue.
   *
   * Ordinarily one `upsert` by primary key that assigns every column. When
   * {@link unchangedIndexedColumnsOf} proves indexed columns unchanged, those
   * are left out of an id-targeted `UPDATE` instead (the adapter's `upsert`
   * cannot restrict its `DO UPDATE SET`), so a referenced DuckDB parent is not
   * rewritten. Every changed column, including a changed indexed one that
   * DuckDB may still rightly refuse, is assigned as before.
   */
  private async writeEmbeddedRevisionRow(
    data: Record<string, unknown>,
    stored: Record<string, unknown> | null,
  ) {
    const unchanged = await this.unchangedIndexedColumnsOf(data, stored);
    if (unchanged.size === 0) {
      return this.db.upsert(this.tableName, ['id'], data);
    }
    const assignments: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(data)) {
      if (column === 'id' || unchanged.has(column)) continue;
      assignments[column] = value;
    }
    return this.updateDuckDbRowById(data.id, assignments);
  }

  /**
   * The natural-key upsert of a new object. When it adopts an existing row on
   * native DuckDB, the columns the row already holds (its key, ownership and
   * creation time among them) are left out of an id-targeted `UPDATE` rather
   * than reassigned by `DO UPDATE SET`, for the reason given at
   * {@link unchangedIndexedColumnsOf} (#3737). The adopted row was read, and
   * its owner checked, under the same embedded write queue; the conflict
   * columns it matched are never assigned, exactly as in the upsert.
   */
  private guardedWriteFilter(
    filter: Record<string, unknown>,
    guard?: Record<string, unknown>,
  ): Record<string, unknown> {
    for (const [key, value] of Object.entries(guard ?? {})) {
      if (
        Object.hasOwn(filter, key) &&
        JSON.stringify(filter[key]) !== JSON.stringify(value)
      )
        throw new Error(
          'Mandatory write predicate conflicts with write identity',
        );
    }
    return { ...filter, ...guard };
  }

  private async writeNaturalKeyUpsert(
    data: Record<string, unknown>,
    conflictColumns: string[],
    adopted: AdoptedNaturalKeyRow,
    writeGuard?: Record<string, unknown>,
  ): Promise<{ affected: number } | undefined> {
    const existing = adopted.existing ?? null;
    const postgres = isPostgresDatabase(this.db);
    const crossProcess = !usesEmbeddedRevisionFallback(this.db);
    const guardAdoptedSync = crossProcess && existing !== null;
    if (writeGuard || guardAdoptedSync) {
      // A late collision must never enter an unconditional SDK UPSERT. A fresh
      // insert either succeeds or reports a collision; existing rows are changed
      // only by an UPDATE whose mandatory predicate is checked by the database.
      // Only an owner-checked natural-key match may be adopted. An unrelated
      // primary-key collision must retain plain INSERT failure semantics.
      const stored = existing;
      if (!stored) return this.db.insert(this.tableName, data);
      const unchanged = await this.unchangedIndexedColumnsOf(data, stored);
      const assignments = Object.fromEntries(
        Object.entries(data).filter(
          ([column]) =>
            column !== 'id' &&
            (!guardAdoptedSync || column !== 'created_at') &&
            !unchanged.has(column) &&
            !conflictColumns.includes(column),
        ),
      );
      const filter = this.guardedWriteFilter(
        {
          id: stored.id,
          ...(guardAdoptedSync ? { _sync_origin_device_id: null } : {}),
        },
        writeGuard,
      );
      let result: { affected: number };
      if (this.isPositivelyNativeDuckDb()) {
        // Native DuckDB is serialized by the same embedded write queue. Its
        // adapter does not reliably report UPDATE counts; use the owned helper.
        if (!(await this.db.get(this.tableName, filter)))
          throw new Error('Mandatory write predicate denied mutation');
        result = await this.updateDuckDbRowById(stored.id, assignments);
      } else {
        result = await this.db.update(this.tableName, filter, assignments);
      }
      if (result.affected !== 1) {
        if (guardAdoptedSync && !writeGuard)
          throw this.trackedIdentityWriteError(stored.id);
        throw new Error('Mandatory write predicate denied mutation');
      }
      return result;
    }

    const idConflict =
      conflictColumns.length === 1 && conflictColumns[0] === 'id';
    // A caller whose replace decision is required never reaches an
    // unconditional upsert: a row that is not adopted above is a plain INSERT,
    // which raises when another writer takes the key first.
    const insertsOnly = this._mayReplaceRow !== null && !this._persisted;
    if (insertsOnly && idConflict && !existing) {
      return this.db.insert(this.tableName, data);
    }
    // A new object whose id collides with a stored row updates that row only
    // when both have the same owner on every ownership column (an owner the
    // save leaves unset counts as NULL), exactly as a natural-key adoption.
    // A different owner is refused with TenantIsolationError, never
    // rewritten.
    if (!this._persisted && idConflict && postgres) {
      if (!(await this.insertIfAbsent(data, conflictColumns, true))) {
        const current = await this.readNaturalKeyRow({ id: data.id });
        if (current) {
          this.assertSameNaturalKeyOwner(data, current, conflictColumns, {
            id: data.id,
          });
        }
        throw this.trackedIdentityWriteError(data.id);
      }
      return;
    }
    if (
      !this._persisted &&
      ((!crossProcess && idConflict) ||
        !conflictColumns.every((column) => data[column] !== undefined))
    ) {
      const current = await this.readNaturalKeyRow({ id: data.id });
      if (current && idConflict) {
        this.assertSameNaturalKeyOwner(data, current, conflictColumns, {
          id: data.id,
        });
      }
      if (current?._sync_origin_device_id != null) {
        throw this.trackedIdentityWriteError(data.id);
      }
    }

    if (
      !this._persisted &&
      crossProcess &&
      conflictColumns.every((column) => data[column] !== undefined) &&
      (!postgres ||
        (!existing && conflictColumns.some((column) => data[column] === null)))
    ) {
      // LibSQL opens a server-side write transaction. PostgreSQL also
      // serializes nullable natural keys across SMRT connections.
      const filter = Object.fromEntries(
        conflictColumns.map((column) => [column, data[column]]),
      );
      return withEmbeddedWriteTransaction(this.db, false, async (tx) => {
        if (postgres) {
          await tx.query(
            'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
            `smrt.nullable-natural-key:${this.tableName}`,
            JSON.stringify(
              Object.keys(filter)
                .sort()
                .map((column) => [column, filter[column]]),
              (_, value) =>
                typeof value === 'bigint' || typeof value === 'number'
                  ? String(value)
                  : value,
            ),
          );
        }
        return this.withDatabase(tx, async () => {
          const current = await this.readNaturalKeyRow(filter);
          if (!current) {
            if (!postgres) return tx.insert(this.tableName, data);
            if (await this.insertIfAbsent(data, conflictColumns)) return;
          }
          // A PostgreSQL writer outside the advisory lock can still win the
          // unique key. DO NOTHING leaves its ID and creation time intact.
          const winner = current ?? (await this.readNaturalKeyRow(filter));
          if (!winner) {
            throw RuntimeError.invalidState(
              'Natural-key winner disappeared before it could be adopted',
              { className: this.getResolvedClassName() },
            );
          }
          this.adoptNaturalKeyRow(
            data,
            winner,
            conflictColumns,
            filter,
            adopted,
          );
          return this.writeNaturalKeyUpsert(data, conflictColumns, adopted);
        });
      });
    }

    if (insertsOnly && !existing) return this.db.insert(this.tableName, data);

    const unchanged = await this.unchangedIndexedColumnsOf(data, existing);
    if (!existing || unchanged.size === 0 || existing.id == null) {
      return this.db.upsert(this.tableName, conflictColumns, data);
    }
    const assignments: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(data)) {
      if (
        column === 'id' ||
        unchanged.has(column) ||
        conflictColumns.includes(column)
      ) {
        continue;
      }
      assignments[column] = value;
    }
    return Object.keys(assignments).length === 0
      ? { affected: 1 }
      : this.updateDuckDbRowById(existing.id, assignments);
  }

  /**
   * One id-targeted `UPDATE` on native DuckDB (see {@link buildDuckDbIdUpdate}
   * for the quoting and binding). The caller holds the embedded write queue
   * and has already matched the row; `affected` is the driver's own count.
   */
  private async updateDuckDbRowById(
    id: unknown,
    assignments: Record<string, unknown>,
  ): Promise<{ operation: string; affected: number }> {
    const { sql, values } = buildDuckDbIdUpdate(
      this.tableName,
      id,
      assignments,
    );
    const result = await this.db.query(sql, ...values);
    // Fail closed: an absent or non-numeric count must never read as a
    // success, or a zero-row UPDATE would report a write that did not happen.
    const reported = result?.rows?.[0]?.Count;
    const count =
      typeof reported === 'number' || typeof reported === 'bigint'
        ? Number(reported)
        : Number.NaN;
    if (!Number.isInteger(count) || count < 0) {
      throw RuntimeError.invalidState(
        'The DuckDB UPDATE did not report an affected-row count',
        { className: this.getResolvedClassName(), tableName: this.tableName },
      );
    }
    return { operation: 'update', affected: count };
  }

  /**
   * Build the compare-and-swap condition that pins a guarded UPDATE or DELETE
   * to the revision this writer loaded.
   *
   * PostgreSQL stores `updated_at` as `timestamp(6) WITHOUT time zone` and `pg`
   * hydrates it in the process zone, so neither the precision nor the wall clock
   * of a JavaScript `Date` survives the round trip. Exact string equality was
   * therefore unsatisfiable for any row last written by raw SQL, and for every
   * row on a non-UTC host, turning a lost-race guard into a permanent
   * `RUNTIME_REVISION_CONFLICT` (#2620). See `revision-guard.ts` for how the
   * PostgreSQL condition restores both correctness and lost-race semantics.
   *
   * The guarded `delete({ expectedUpdatedAt })` predicate is built here too:
   * it bound the same exact equality into its final `DELETE`, so a microsecond
   * or non-UTC row was permanently undeletable under a revision guard for the
   * same reason.
   *
   * Other server dialects (remote LibSQL) store ISO text that round-trips
   * exactly, and embedded engines never reach here — they take the
   * compare/upsert fallback in {@link usesEmbeddedRevisionFallback}.
   */
  private revisionPredicate(revision: Date | string): Record<string, unknown> {
    if (usesPostgresDialect(this.db)) {
      return postgresRevisionCondition(revision);
    }
    return { updated_at: this.revisionPredicateValue(revision) };
  }

  private revisionPredicateValue(revision: Date | string): Date | string {
    return revision instanceof Date ? revision.toISOString() : revision;
  }

  private revisionsEqual(left: unknown, right: Date | string): boolean {
    const leftTime =
      left instanceof Date
        ? left.getTime()
        : typeof left === 'string'
          ? Date.parse(left)
          : Number.NaN;
    const rightTime =
      right instanceof Date ? right.getTime() : Date.parse(right);
    return Number.isFinite(leftTime) && leftTime === rightTime;
  }

  private nextRevisionTimestamp(expectedUpdatedAt?: Date | string): Date {
    const revisionTimes = [this.updated_at, expectedUpdatedAt]
      .filter((revision): revision is Date | string => revision != null)
      .map((revision) =>
        revision instanceof Date ? revision.getTime() : Date.parse(revision),
      )
      .filter(Number.isFinite);
    const revisionFloor =
      revisionTimes.length > 0
        ? Math.max(...revisionTimes)
        : Number.NEGATIVE_INFINITY;
    const nextRevisionTime = Math.max(Date.now(), revisionFloor + 1);
    return new Date(nextRevisionTime);
  }

  /**
   * Read the row a natural-key write would hit, directly (no read
   * interceptors), retrying only transient failures like the write itself.
   */
  private async readNaturalKeyRow(
    filter: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    return ErrorUtils.withRetry(
      async () => {
        try {
          return await this.getCanonicalPersistedRow(filter);
        } catch (error) {
          if (error instanceof SmrtError) throw error;
          throw DatabaseError.queryFailed(
            `get(${this.tableName}, natural-key identity)`,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
      3,
      500,
    );
  }

  /**
   * Strict inserts (`_insertOnly`, #1759) rely on the unique conflict index to
   * reject a natural-key collision. A NULL in that key (a global row of a
   * tenant-owned table, whose key leads with `tenant_id`) is distinct from
   * every other NULL on SQLite, DuckDB and PostgreSQL before 15, so the index
   * admits the duplicate the upsert path would have deduplicated. Check with
   * the same `IS NULL` match the null-aware upsert uses and raise the unique
   * violation the index would have.
   */
  private async assertNullableNaturalKeyFree(
    data: Record<string, unknown>,
    conflictColumns: string[],
  ): Promise<void> {
    if (
      conflictColumns.length === 0 ||
      (conflictColumns.length === 1 && conflictColumns[0] === 'id') ||
      !conflictColumns.every((column) => Object.hasOwn(data, column)) ||
      !conflictColumns.some((column) => data[column] == null)
    ) {
      return;
    }
    const filter: Record<string, unknown> = {};
    for (const column of conflictColumns) filter[column] = data[column] ?? null;
    this.scopePartialConflictFilter(filter, data);
    const existing = await this.readNaturalKeyRow(filter);
    if (existing && existing.id !== data.id) {
      const column =
        conflictColumns.find((name) => data[name] != null) ??
        conflictColumns[0];
      throw ValidationError.uniqueConstraint(column, data[column]);
    }
  }

  /**
   * Map a failed write to the typed error contract. `@happyvertical/sql` wraps
   * every driver error as `DatabaseError('Failed to upsert record into
   * table', { …, originalError })`, so the constraint wording never reaches
   * `error.message`. Classify through the whole cause chain — driver codes
   * first (SQLSTATE / SQLite result codes), dialect wording only as the
   * DuckDB fallback — to restore the typed-error parity the docs promise
   * (#1378, #2366).
   */
  private toTypedWriteError(error: unknown, operation: string): unknown {
    if (!(error instanceof Error)) return error;
    // The writer's own invalid-state refusal is not a database failure.
    if (error instanceof RuntimeError && error.code === 'RUNTIME_INVALID_STATE')
      return error;
    // An owner refusal is a tenant boundary, not a database failure.
    if (error instanceof TenantIsolationError) return error;
    // A matched row the caller has not decided on yet, or may not replace:
    // `settleReplacement` answers the first, and neither is retried.
    if (
      error instanceof UndecidedReplacement ||
      error instanceof CreateConflictError
    )
      return error;
    const classification = classifyDatabaseError(error);
    if (classification.kind === 'unique_violation') {
      const field = this.extractConstraintFieldFromChain(error, classification);
      return ValidationError.uniqueConstraint(field, this.getFieldValue(field));
    }
    if (classification.kind === 'not_null_violation') {
      const field = this.extractConstraintFieldFromChain(error, classification);
      return ValidationError.requiredField(field, this.getResolvedClassName());
    }
    return DatabaseError.queryFailed(operation, error);
  }

  /**
   * Natural-key write for a NEW object (identity guard).
   *
   * A NEW object upserts on its natural key (`getConflictColumns()`), and the
   * SDK's `ON CONFLICT (…) DO UPDATE SET` rewrites EVERY column of the matched
   * row — including `id` and the tenant column. Two failure modes followed:
   *
   * - **Cross-tenant takeover.** When the conflict target omits the owner (an
   *   explicit key without it, or a live table still carrying a global
   *   `(slug, context)` unique), tenant B's save of a key tenant A already
   *   owns matched A's row and rewrote its `id` and owner; with
   *   `ON UPDATE CASCADE` A's children followed it into tenant B. The tenancy
   *   interceptor cannot prevent this: it filters B's LOOKUP only.
   * - **Primary-key churn.** A fresh instance saved over an existing same-owner
   *   row replaced that row's primary key with the instance's new UUID.
   *
   * The row the conflict target matches is read directly, bypassing read
   * interceptors (the collision is a storage fact whatever the caller may
   * read). A different owner on any ownership column
   * ({@link ObjectRegistry.getOwnershipColumns}: `tenant_id`, the declared
   * tenant column, `@tenantId` fields and runtime tenancy registrations) is
   * refused with {@link TenantIsolationError} (`TENANT_ISOLATION_VIOLATION`)
   * — under `withSystemContext()` too, and an owner the save leaves unset
   * counts as NULL: a tenant save never adopts a global row and a global save
   * never adopts a tenant's row. A same-owner row is adopted: its id and
   * creation time replace the instance's, so `DO UPDATE` keeps the primary
   * key and `created_at`.
   *
   * A slug {@link getSlug} derived from `name`/`title`/`label` is a human
   * value, not an identity: such an object never adopts a row (whoever owns
   * it) and moves to the first free `<slug>-2` … `<slug>-9`, then
   * `<slug>-<id>`, and INSERTs. `getOrUpsert()` opts back into adoption: its
   * create path is keyed by the natural key it would have found.
   *
   * Concurrency. On PostgreSQL, when no conflict value is NULL, the write is
   * `INSERT … ON CONFLICT (…) DO NOTHING RETURNING id` first: a new key costs
   * one statement and no pre-read, and two concurrent first creates can never
   * both take the upsert path — the loser sees the winner's row and adopts it
   * (explicit key) or moves (derived slug), retrying a bounded number of
   * times. Elsewhere (embedded engines, serialized by the in-process write
   * queue, and NULL-bearing keys, which a standard unique index cannot
   * arbitrate) the row is read first.
   *
   * @returns how the caller writes: `'done'` (already inserted), `'insert'`
   *   (plain INSERT) or `'upsert'` (natural-key upsert, identity adopted).
   */
  private async writeNaturalKeyRow(
    data: Record<string, unknown>,
    conflictColumns: string[],
    adopted: AdoptedNaturalKeyRow,
  ): Promise<'done' | 'insert' | 'upsert'> {
    if (
      conflictColumns.length === 0 ||
      !conflictColumns.every((column) => Object.hasOwn(data, column))
    ) {
      return 'upsert';
    }
    const derived =
      !this._adoptNaturalKey &&
      conflictColumns.includes('slug') &&
      this._derivedSlug !== null &&
      data.slug === this._derivedSlug;
    const conflictFilterOf = () => {
      const filter: Record<string, unknown> = {};
      for (const column of conflictColumns) {
        const value = data[column];
        filter[column] = value === undefined ? null : value;
      }
      this.scopePartialConflictFilter(filter, data);
      return filter;
    };
    const atomic =
      isPostgresDatabase(this.db) &&
      conflictColumns.every((column) => data[column] != null);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const conflictFilter = conflictFilterOf();
      if (atomic) {
        try {
          if (await this.insertIfAbsent(data, conflictColumns)) return 'done';
        } catch (error) {
          throw this.toTypedWriteError(error, `INSERT INTO ${this.tableName}`);
        }
      }
      const existing = await this.readNaturalKeyRow(conflictFilter);
      if (!existing) {
        // Atomic: the conflicting row vanished between the two statements;
        // try the insert again. Otherwise nothing is there to adopt.
        if (atomic) continue;
        return derived ||
          ObjectRegistry.getConflictPredicate(this.getResolvedQualifiedName())
          ? 'insert'
          : 'upsert';
      }
      if (derived) {
        // A moved slug INSERTs, so it can never take over anyone's row; no
        // ownership check is needed (and none may refuse it).
        // A numbered slug lost to a concurrent create already: take the
        // id-suffixed slug, which only this object's id can claim.
        await this.moveToFreeDerivedSlug(data, conflictFilter, attempt > 0);
        if (atomic) continue;
        return 'insert';
      }
      this.adoptNaturalKeyRow(
        data,
        existing,
        conflictColumns,
        conflictFilter,
        adopted,
      );
      return 'upsert';
    }
    throw DatabaseError.queryFailed(
      `INSERT INTO ${this.tableName} (natural key)`,
      new Error(
        'The natural key kept colliding with concurrent writes; retry the save.',
      ),
    );
  }

  private adoptNaturalKeyRow(
    data: Record<string, unknown>,
    existing: Record<string, unknown>,
    conflictColumns: string[],
    conflictFilter: Record<string, unknown>,
    adopted: AdoptedNaturalKeyRow,
  ): void {
    try {
      // A key shared across an STI family's types can match a stored row of a
      // type the bound request does not admit: never adopt it (#5375).
      assertAdoptableStoredRow(this.getResolvedQualifiedName(), existing);
      this.assertSameNaturalKeyOwner(
        data,
        existing,
        conflictColumns,
        conflictFilter,
      );
      if (existing._sync_origin_device_id != null) {
        throw this.trackedIdentityWriteError(existing.id);
      }
    } catch (error) {
      // Which rule kept the row would say what kind of row it is.
      if (this._mayReplaceRow) throw new CreateConflictError();
      throw error;
    }
    if (this._mayReplaceRow)
      this.requireReplaceable(this.matchedRowOf(existing));
    const existingId = existing.id;
    if (typeof existingId === 'string' && existingId !== '') {
      data.id = existingId;
      adopted.id = existingId;
      if (existing.created_at != null && existing.created_at !== '') {
        data.created_at = existing.created_at;
        adopted.createdAt = existing.created_at;
      }
    }
    adopted.existing = existing;
  }

  /** Stop the write at a matched row that was not allowed yet. */
  private requireReplaceable(row: MatchedRow, refusal?: () => Error): true {
    if (
      !this._replaceableRows.some(
        ({ id, model, linked }) =>
          id === row.id && model === row.model && linked === row.linked,
      )
    ) {
      throw new UndecidedReplacement(row, refusal);
    }
    return true;
  }

  /** A stored row as the caller's replace decision sees it. */
  private matchedRowOf(stored: Record<string, unknown>): MatchedRow {
    let model: string | undefined = this.getResolvedQualifiedName();
    if (ObjectRegistry.getTableStrategy(model) === 'sti') {
      const type = stored._meta_type;
      const info =
        typeof type === 'string' && type
          ? (ObjectRegistry.getClassByQualifiedName(type) ??
            ObjectRegistry.getClass(type))
          : undefined;
      model = info?.qualifiedName || info?.name;
    }
    return { id: String(stored.id), model };
  }

  private scopePartialConflictFilter(
    filter: Record<string, unknown>,
    data: Record<string, unknown>,
  ): void {
    const className = this.getResolvedQualifiedName();
    const overrides = ObjectRegistry.getSTIConflictOverrides(className);
    if (!overrides.length) return;
    if (overrides.includes(className)) filter._meta_type = data._meta_type;
    else filter['_meta_type not in'] = overrides;
  }

  /**
   * Refuse a natural-key collision with a row owned by someone else. Every
   * ownership column the stored row carries is compared; one the save leaves
   * unset counts as NULL (a global save never adopts a tenant's row).
   */
  private assertSameNaturalKeyOwner(
    data: Record<string, unknown>,
    existing: Record<string, unknown>,
    conflictColumns: string[],
    conflictFilter: Record<string, unknown>,
  ): void {
    const ownershipColumns = SmrtObject.ownershipColumnsFor(
      this.getResolvedQualifiedName(),
    );
    const normalizeOwner = (value: unknown): string | null => {
      if (value === null || value === undefined) return null;
      const owner = String(value).trim().toLowerCase();
      return owner === '' ? null : owner;
    };
    const differing = [...ownershipColumns].filter(
      (column) =>
        Object.hasOwn(existing, column) &&
        normalizeOwner(data[column]) !== normalizeOwner(existing[column]),
    );
    if (differing.length === 0) return;
    const ownTenant = data[differing[0]];
    throw TenantIsolationError.naturalKeyOwnedElsewhere({
      className: this.getResolvedClassName(),
      tableName: this.tableName,
      conflictColumns,
      conflictValues: conflictFilter,
      ownershipColumns: differing,
      tenantId: typeof ownTenant === 'string' ? ownTenant : null,
    });
  }

  private trackedIdentityWriteError(id: unknown): RuntimeError {
    return RuntimeError.invalidState(
      'A tracked row must be loaded by identity before saving',
      { className: this.getResolvedClassName(), id },
    );
  }

  /**
   * This model's ownership columns that exist on its stored table, resolved
   * through the same search_path lookup the INSERT uses. An unresolvable table
   * refuses the save rather than dropping the owner check.
   */
  private async storedOwnershipColumns(): Promise<string[]> {
    const result = await this.db.query(
      `SELECT attname AS column_name FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped`,
      `"${this.tableName.replaceAll('"', '""')}"`,
    );
    const present = new Set<string>(
      (result?.rows ?? []).map((row: Record<string, unknown>) =>
        String(row.column_name),
      ),
    );
    if (present.size === 0) {
      throw new RuntimeError(
        `Cannot verify the owner of "${this.tableName}": its stored columns could not be read`,
        'RUNTIME_INVALID_STATE',
        { tableName: this.tableName },
      );
    }
    return [
      ...SmrtObject.ownershipColumnsFor(this.getResolvedQualifiedName()),
    ].filter((column) => present.has(column));
  }

  /**
   * PostgreSQL: `INSERT … ON CONFLICT (conflict) DO NOTHING RETURNING id`.
   * Values are serialized exactly as the SDK's insert does (undefined
   * omitted, Date → ISO, objects → JSON, buffers as-is). A conflict on the
   * natural key inserts nothing and returns `false`; any other constraint
   * error propagates for the caller's typed classification.
   */
  private async insertIfAbsent(
    data: Record<string, unknown>,
    conflictColumns: string[],
    updateUntrackedId = false,
  ): Promise<boolean> {
    const quote = (identifier: string) =>
      `"${identifier.replaceAll('"', '""')}"`;
    const columns: string[] = [];
    const values: unknown[] = [];
    for (const [column, value] of Object.entries(data)) {
      if (value === undefined) continue;
      columns.push(quote(column));
      values.push(
        value === null
          ? null
          : value instanceof Date
            ? value.toISOString()
            : Buffer.isBuffer(value) || ArrayBuffer.isView(value)
              ? value
              : typeof value === 'object'
                ? JSON.stringify(value)
                : value,
      );
    }
    const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');
    const table = quote(this.tableName);
    const predicate = updateUntrackedId
      ? undefined
      : ObjectRegistry.getConflictPredicate(this.getResolvedQualifiedName());
    const conflictWhere = predicate ? ` WHERE ${predicate}` : '';
    // The id-conflict update also requires the stored row's owner to equal
    // the save's on every ownership column the row carries (normalized as in
    // assertSameNaturalKeyOwner); otherwise nothing is written.
    const normalizedOwner = (reference: string) =>
      `NULLIF(lower(regexp_replace(CAST(${reference} AS TEXT), '^\\s+|\\s+$', '', 'g')), '')`;
    // Only ownership columns the table actually has take part: the registry
    // always lists `tenant_id`, which an unscoped table does not carry.
    const ownerColumns = updateUntrackedId
      ? await this.storedOwnershipColumns()
      : [];
    const ownerPredicate = updateUntrackedId
      ? ownerColumns
          .map((column) =>
            // A column the save leaves out is an unset owner, i.e. NULL.
            Object.hasOwn(data, column)
              ? ` AND ${normalizedOwner(`${table}.${quote(column)}`)} IS NOT DISTINCT FROM ${normalizedOwner(`excluded.${quote(column)}`)}`
              : ` AND ${normalizedOwner(`${table}.${quote(column)}`)} IS NULL`,
          )
          .join('')
      : '';
    const action = updateUntrackedId
      ? `DO UPDATE SET ${columns
          .filter(
            (column) =>
              column !== quote('id') && column !== quote('created_at'),
          )
          .map((column) => `${column} = excluded.${column}`)
          .join(
            ', ',
          )} WHERE ${table}."_sync_origin_device_id" IS NULL${ownerPredicate}`
      : 'DO NOTHING';
    const result = await this.db.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictColumns.map(quote).join(', ')})${conflictWhere} ${action} RETURNING ${quote('id')}`,
      ...values,
    );
    return (result?.rows?.length ?? 0) > 0;
  }

  /**
   * Moves a NEW object's taken derived slug to the first free `<base>-2` …
   * `<base>-9` under the same natural key (any owner's row counts as taken),
   * found with ONE query, then to `<base>-<first 8 id characters>`, which only
   * this object's id can claim (directly, with `idSuffixOnly`, after a
   * numbered slug was lost to a concurrent create). `<base>` is the slug as first derived, so a
   * retried save never compounds suffixes (`foo-2-2`). The caller INSERTs,
   * so a concurrent claim of the same slug raises or retries instead of
   * overwriting.
   */
  private async moveToFreeDerivedSlug(
    data: Record<string, unknown>,
    conflictFilter: Record<string, unknown>,
    idSuffixOnly = false,
  ): Promise<void> {
    const base = this._derivedSlugBase ?? String(data.slug);
    const idSlug = `${base}-${String(data.id).replace(/-/g, '').slice(0, 8)}`;
    if (idSuffixOnly) {
      data.slug = idSlug;
      this.slug = idSlug;
      this._derivedSlug = idSlug;
      return;
    }
    const candidates = Array.from(
      { length: 8 },
      (_, index) => `${base}-${index + 2}`,
    );
    const { slug: _slug, ...scope } = conflictFilter;
    const takenRows = (await ErrorUtils.withRetry(
      async () => {
        try {
          return await this.db.list(this.tableName, {
            ...scope,
            'slug in': candidates,
          });
        } catch (error) {
          if (error instanceof SmrtError) throw error;
          throw DatabaseError.queryFailed(
            `list(${this.tableName}, free derived slug)`,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
      3,
      500,
    )) as Array<Record<string, unknown>>;
    const taken = new Set(takenRows.map((row) => String(row.slug)));
    const slug =
      candidates.find(
        (candidate) => candidate !== data.slug && !taken.has(candidate),
      ) ?? idSlug;
    data.slug = slug;
    this.slug = slug;
    this._derivedSlug = slug;
  }

  /**
   * Detects tenant-boundary errors that must propagate from `save()` unwrapped.
   *
   * Matches both core's {@link TenantIsolationError} and the duck-typed
   * tenancy-package errors (`TenantIsolationError` / `TenantContextError`) that
   * the `beforeSave` interceptor throws. Those tenancy classes extend plain
   * `Error` — core cannot import the tenancy package (the dependency runs the
   * other way) — so they are matched by their stable `code` constants, with a
   * class-name fallback for resilience.
   */
  private isTenantContractError(error: unknown): boolean {
    if (error instanceof TenantIsolationError) {
      return true;
    }
    const candidate = error as
      | { code?: unknown; name?: unknown }
      | null
      | undefined;
    const code = candidate?.code;
    if (
      code === 'TENANT_ISOLATION_VIOLATION' ||
      code === 'TENANT_CONTEXT_REQUIRED'
    ) {
      return true;
    }
    const name = candidate?.name;
    return name === 'TenantIsolationError' || name === 'TenantContextError';
  }

  /** Declare permitted snake-case derived schema columns; preserve super entries. */
  protected getPersistenceDerivedColumns(): readonly string[] {
    return [];
  }

  /**
   * Return derived schema-column values for the final persistence row.
   * Runs synchronously after beforeSave, the complete toJSON/transformJSON
   * chain, snake-case mapping and UUID coercion; returned columns are merged
   * before every save branch. This does not change public serialization.
   * Only derive columns from this read-only snapshot: do not modify source,
   * identity, tenant or revision columns, and do not perform I/O. Overrides
   * should preserve any columns returned by super. Declare permitted snake-case
   * schema columns in getPersistenceDerivedColumns(), preserving super entries.
   * Framework identity, tenant, revision and conflict columns cannot be declared.
   */
  protected normalizePersistenceData(
    _data: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> | undefined {
    return undefined;
  }

  /**
   * Validates object state before saving
   * Override in subclasses to add custom validation logic
   */
  protected async validateBeforeSave(): Promise<void> {
    const className = this.getResolvedClassName();
    // Rules and validators resolve by qualified identity; a simple name can
    // select another package's same-named class (#3098).
    const registryName = this.getResolvedQualifiedName();

    // Priority 1: Use pre-computed validation rules from manifest (Issue #782)
    // This is the fastest path - rules are serializable and don't require closures
    const validationRules = ObjectRegistry.getValidationRules(registryName);

    if (validationRules !== undefined) {
      const errors = await ObjectRegistry.validateWithRules(
        this,
        validationRules,
        className,
      );

      if (errors.length > 0) {
        throw errors[0];
      }
      return;
    }

    // Priority 2: Use compiled validators (backward compatibility)
    const validators = ObjectRegistry.getValidators(registryName);

    if (validators && validators.length > 0) {
      // Execute all cached validators
      const errors: ValidationError[] = [];

      for (const validator of validators) {
        const error = await validator(this);
        if (error) {
          errors.push(error);
        }
      }

      // If there are validation errors, throw the first one
      // (In the future, we could throw all errors as a ValidationReport)
      if (errors.length > 0) {
        throw errors[0];
      }
      return;
    }

    // Priority 3: Fallback to old validation logic if no cached validators
    // (for classes not registered with ObjectRegistry)
    const fields = await fieldsFromClass(
      this.constructor as SmrtObjectConstructor,
    );

    for (const [fieldName, field] of Object.entries(fields)) {
      // With decorators, field definitions are plain objects with nested options
      const options = (field as { options?: { required?: boolean } } | null)
        ?.options;
      if (options?.required) {
        const value = this.getFieldValue(fieldName);
        if (value === null || value === undefined || value === '') {
          throw ValidationError.requiredField(fieldName, className);
        }
      }
    }
  }

  /**
   * Validates cross-package references that opted in via `validate: true`.
   *
   * Iterates registered fields of type `crossPackageRef`. For each one whose
   * field options include `validate: true` AND has a non-empty value, looks up
   * the referenced object via the target package's manifest and throws
   * `ValidationError` if the target row does not exist.
   *
   * Empty/null/undefined values are treated as "no reference set" and skipped.
   * Fields without `validate: true` are always skipped (the registered metadata
   * still powers eager loading and `loadRelated()`).
   */
  protected async validateCrossPackageRefs(): Promise<void> {
    const className = this.getResolvedClassName();
    const registered =
      this.getRegisteredClassInfo() ??
      ObjectRegistry.getClass(this.getResolvedQualifiedName());
    if (!registered) return;

    const fields = registered.inheritedFields || registered.fields;
    if (!fields || fields.size === 0) return;

    type CrossRefCheck = {
      fieldName: string;
      qualifiedTarget: string;
      value: string;
    };
    const checks: CrossRefCheck[] = [];

    for (const [fieldName, field] of fields) {
      if (field?.type !== 'crossPackageRef') continue;
      const opts = field._meta || field;
      if (!opts.validate) continue;
      if (!field.related) continue;

      const value = this.getFieldValue(fieldName);
      if (value === null || value === undefined || value === '') continue;

      checks.push({
        fieldName,
        qualifiedTarget: String(field.related),
        value: String(value),
      });
    }

    if (checks.length === 0) return;

    for (const check of checks) {
      await ObjectRegistry.ensureManifestLoaded(check.qualifiedTarget);

      const targetClass =
        ObjectRegistry.getClassByQualifiedName(check.qualifiedTarget) ??
        ObjectRegistry.getClass(check.qualifiedTarget);

      if (!targetClass) {
        throw new ValidationError(
          `crossPackageRef target ${check.qualifiedTarget} for ${className}.${check.fieldName} is not registered. ` +
            `Ensure the target package's manifest is discoverable at runtime.`,
          'VALIDATION_CROSS_PACKAGE_REF_UNREGISTERED',
          { className, fieldName: check.fieldName, value: check.value },
        );
      }

      const probe = new targetClass.constructor(this.options) as SmrtObject;
      await probe.initialize();
      await probe.verifyStorageReady();
      const row = await probe.db.get(probe.tableName, { id: check.value });
      if (!row) {
        throw new ValidationError(
          `crossPackageRef validation failed: ${className}.${check.fieldName} references ` +
            `${check.qualifiedTarget} id="${check.value}" but no such row exists.`,
          'VALIDATION_CROSS_PACKAGE_REF_MISSING',
          { className, fieldName: check.fieldName, value: check.value },
        );
      }
    }
  }

  /** Check the discriminator that a physical FK to a shared STI table cannot. */
  private async validateTypedStiReferences(): Promise<void> {
    const source = this.getResolvedQualifiedName();
    const registered = this.getRegisteredClassInfo();
    if (!registered) return;
    for (const [fieldName, field] of registered.inheritedFields ||
      registered.fields) {
      if (field.type !== 'foreignKey' && field.type !== 'crossPackageRef')
        continue;
      if (field._meta?.validateSubtype !== true) continue;
      const value = this.getFieldValue(fieldName);
      if (value === null || value === undefined || value === '') continue;
      const target =
        ObjectRegistry.resolveRelationshipTarget(source, fieldName) ??
        field.related?.split('.')[0];
      const unavailable = (cause?: Error) =>
        new ValidationError(
          `${this.constructor.name}.${fieldName} cannot validate its STI reference because target ${target ?? '(unknown)'} is unavailable`,
          'VALIDATION_STI_REFERENCE_TARGET_UNAVAILABLE',
          { className: this.constructor.name, fieldName, target, value },
          cause,
        );
      if (!target) throw unavailable();
      let targetClass = ObjectRegistry.getClass(target);
      if (!targetClass && field.type === 'crossPackageRef') {
        try {
          await ObjectRegistry.ensureManifestLoaded(target);
          targetClass = ObjectRegistry.getClass(target);
        } catch (error) {
          throw unavailable(error instanceof Error ? error : undefined);
        }
      }
      if (!targetClass) throw unavailable();
      const targetName = targetClass.qualifiedName || targetClass.name;
      const root = ObjectRegistry.getSTIBase(targetName);
      if (!root || root === targetName) continue;
      const collection = await ObjectRegistry.getCollection(targetName, {
        ...this.options,
        db: this.db,
      });
      const related = await collection.get({ id: String(value) });
      const ownerTenant = (this as unknown as { tenantId?: string | null })
        .tenantId;
      const relatedTenant = (related as { tenantId?: string | null } | null)
        ?.tenantId;
      if (
        !related ||
        (ownerTenant && relatedTenant && ownerTenant !== relatedTenant)
      ) {
        throw new ValidationError(
          `${this.constructor.name}.${fieldName} must reference ${targetName} or a descendant`,
          'VALIDATION_STI_REFERENCE_TYPE',
          { className: this.constructor.name, fieldName, value },
        );
      }
    }
  }

  /**
   * Gets the value of a field on this object
   */
  protected getFieldValue(fieldName: string): unknown {
    // Field names are resolved dynamically from the manifest, so read through
    // an indexable view of `this` rather than a typed member.
    return (this as unknown as Record<string, unknown>)[fieldName];
  }

  /**
   * Gets the value of a property.
   *
   * @param key - Property name to get value from
   * @returns The property value
   */
  protected getPropertyValue(key: string): unknown {
    // Property names are resolved dynamically, so read through an indexable
    // view of `this` rather than a typed member.
    return (this as unknown as Record<string, unknown>)[key];
  }

  /**
   * Classifies a raw database driver error message as a unique-constraint or
   * not-null-constraint violation, across SQLite, PostgreSQL and DuckDB.
   *
   * `@happyvertical/sql` does not normalize driver errors, so each dialect's
   * native wording is matched case-insensitively. Returns `null` when the
   * message is not a recognized unique/not-null violation (the caller then
   * falls back to a generic `DatabaseError`). Kept as a pure static so the
   * cross-dialect matching can be unit-tested directly without a live PG/DuckDB
   * connection (#1378).
   *
   * @param message - The raw driver error message.
   * @returns `'unique'`, `'not_null'`, or `null`.
   */
  static classifyConstraintError(
    message: string,
  ): 'unique' | 'not_null' | null {
    if (!message) {
      return null;
    }

    // Delegates to the shared dialect matcher in `db-errors` so the wording
    // recognized here and by `classifyDatabaseError()` cannot drift apart
    // (#2366). NOT NULL is matched before UNIQUE there, because DuckDB's
    // "violates" phrasing would otherwise be misread as a unique violation,
    // and foreign-key/check kinds deliberately map back to `null` so they keep
    // falling through to a generic DatabaseError (#1578).
    const kind = classifyDialectMessage(message);
    if (kind === 'not_null_violation') return 'not_null';
    if (kind === 'unique_violation') return 'unique';
    return null;
  }

  /**
   * Recovers the offending column for a constraint violation, searching every
   * message in the driver-error cause chain rather than only the outermost
   * one (#2366).
   *
   * Prefers the column the driver named outright (`node-postgres` sets
   * `error.column` on a `23502`), then falls back to parsing. The adapter's
   * wrapper message ("Failed to upsert record into table") carries no column,
   * and PostgreSQL puts a unique violation's column in the `DETAIL` line
   * ("Key (sku)=(abc) already exists.") — reachable either as `error.detail`
   * on the direct INSERT path or folded into `formatDbError`'s `detail=…`
   * string on the upsert path. Returns `'unknown_field'` only when nothing in
   * the chain names a column.
   */
  protected extractConstraintFieldFromChain(
    error: Error,
    classification: DatabaseErrorClassification,
  ): string {
    if (classification.column) {
      return classification.column;
    }
    for (const message of [error.message, ...classification.driverMessages]) {
      const field = this.extractConstraintField(message);
      if (field !== 'unknown_field') {
        return field;
      }
    }
    return 'unknown_field';
  }

  /**
   * Extracts field name from database constraint error messages.
   *
   * Handles SQLite, PostgreSQL and DuckDB phrasings. Returns
   * `'unknown_field'` when no column name can be recovered.
   */
  protected extractConstraintField(errorMessage: string): string {
    // Try to extract field name from common constraint patterns across dialects.
    const patterns = [
      // SQLite / DuckDB: "UNIQUE constraint failed: products.slug"
      /UNIQUE constraint failed: \w+\.(\w+)/i,
      // SQLite / DuckDB: "NOT NULL constraint failed: products.name"
      /NOT NULL constraint failed: \w+\.(\w+)/i,
      // PostgreSQL not-null: 'null value in column "name" ...'
      /null value in column "([^"]+)"/i,
      // PostgreSQL unique DETAIL line: 'Key (slug)=(foo) already exists.'
      /Key \(([^)]+)\)=/i,
      // SQLite / DuckDB generic fallback: "constraint failed: slug"
      /constraint failed: (\w+)/i,
    ];

    for (const pattern of patterns) {
      const match = errorMessage.match(pattern);
      if (match?.[1]) {
        return match[1];
      }
    }

    return 'unknown_field';
  }

  /**
   * Hydrates this object from the database using its `id` property.
   *
   * Queries the database for a row matching `{ id: this._id }` — after running
   * the filter through the `beforeGet` interceptor pipeline (#2365), so tenant
   * scoping applies to hydration exactly as it does to collection reads — and
   * calls `loadDataFromDb()` if found. Transient failures are retried up to 4 times
   * total — the initial try plus 3 retries — sleeping 250, 500 and 1000 ms
   * between them; deterministic failures are not. A malformed identifier
   * (PostgreSQL `22P02 invalid_text_representation` on a `uuid` column) is a
   * deterministic failure, so it now raises on the first attempt instead of
   * spending three retries re-submitting the same bad literal (#2366).
   *
   * Called automatically by `initialize()` when `options.id` is provided.
   * Typically you do not need to call this directly.
   *
   * @returns Promise that resolves when loading is complete (no-op if not found)
   * @throws {ValidationError} If `this._id` is not set
   * @throws {DatabaseError} If the query fails; the driver error is preserved
   *   on `cause`
   *
   * @example
   * ```typescript
   * const product = new Product({ db: myDb });
   * await product.initialize();
   * product._id = 'some-uuid';
   * await product.loadFromId(); // hydrates from DB
   * ```
   */
  public async loadFromId() {
    if (!this._id) {
      throw ValidationError.requiredField('id', this.constructor.name);
    }

    // Resolve the read filter through beforeGet interceptors before the retry
    // wrapper (#2365): a tenancy error (missing required context, isolation
    // violation) is a caller error that must propagate unchanged, not be
    // wrapped into a retried DatabaseError.
    const filter = await this.interceptGetFilter({ id: this._id });

    try {
      await this.verifyStorageReady();

      await ErrorUtils.withRetry(
        async () => {
          try {
            const existing = await this.getCanonicalPersistedRow(filter);
            if (existing) {
              await this.loadDataFromDb(existing);
            }
          } catch (error) {
            throw DatabaseError.queryFailed(
              `get(${this.tableName}, { id: ${this._id} })`,
              error instanceof Error ? error : new Error(String(error)),
            );
          }
        },
        3,
        250,
      );
    } catch (error) {
      if (error instanceof ValidationError || error instanceof DatabaseError) {
        throw error;
      }

      throw RuntimeError.operationFailed(
        'loadFromId',
        `${this.constructor.name}#${this._id}`,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Hydrates this object from the database using its `slug` (and `context`).
   *
   * Queries for a row matching `{ slug, context }`. The `context` defaults to
   * an empty string when not provided. Calls `loadDataFromDb()` if a matching
   * row is found.
   *
   * Called automatically by `initialize()` when `options.slug` is provided and
   * no `options.id` is set. Typically you do not need to call this directly.
   *
   * @returns Promise that resolves when loading is complete (no-op if not found)
   *
   * @example
   * ```typescript
   * const product = new Product({ db: myDb, slug: 'my-widget', context: 'shop' });
   * await product.initialize(); // calls loadFromSlug() automatically
   * console.log(product.name);
   * ```
   */
  public async loadFromSlug() {
    await this.verifyStorageReady();

    // Route the natural-key lookup through beforeGet interceptors so slug
    // hydration carries the same read predicate as collection reads (#2365).
    const filter = await this.interceptGetFilter({
      slug: this._slug,
      context: this._context || '',
    });
    const existing = await this.getCanonicalPersistedRow(filter);
    if (existing) {
      await this.loadDataFromDb(existing);
    }
  }

  /**
   * Serializes this instance into the "content body" injected into the AI
   * prompts used by {@link is}, {@link do}, and {@link describe} so those
   * methods reason over the object's own field data, not just the caller's
   * instruction string.
   *
   * Uses {@link toPublicJSON} (never {@link toJSON}) so that
   * `@field({ sensitive: true })` values — API secrets, credentials, tax IDs —
   * are never sent to the model. The serialized payload is truncated to
   * `maxLength` characters as a coarse token-budget guard for large instances;
   * truncation appends a clear marker so the model knows the data was cut.
   *
   * @param maxLength - Maximum characters of object data to include
   *   (defaults to {@link AI_PROMPT_DATA_MAX_LENGTH}). A non-positive value
   *   disables truncation.
   * @returns A JSON string of the object's public (sensitive-stripped) fields
   */
  private serializeForAiPrompt(
    maxLength: number = AI_PROMPT_DATA_MAX_LENGTH,
  ): string {
    let serialized: string;
    try {
      serialized = JSON.stringify(this.toPublicJSON(), null, 2);
    } catch (error) {
      // Defensive: never let a serialization edge case break an AI call.
      // The instruction-only prompt still works; we just lose the data context.
      logger.warn(
        `Failed to serialize ${this.constructor.name} for AI prompt: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      serialized = '{}';
    }

    if (
      Number.isFinite(maxLength) &&
      maxLength > 0 &&
      serialized.length > maxLength
    ) {
      const marker = `\n… [truncated: object data exceeded ${maxLength} characters]`;
      // Reserve room for the marker so the returned string never exceeds
      // maxLength — the budget is a hard ceiling, not "data + marker". For a
      // budget smaller than the marker itself, emit just the marker (an
      // unusably small budget still yields a clear truncation signal).
      const keep = Math.max(0, maxLength - marker.length);
      serialized = `${serialized.slice(0, keep)}${marker}`;
    }

    return serialized;
  }

  /**
   * Shape an AI operation's request for the bound model (#4758). Untiered
   * calls and models with every capability keep the request as it was.
   * Without JSON mode the caller switches to a text verdict; without tool
   * calling, optional tools are dropped and required tools throw
   * `InferenceUnavailableError` (`reason: 'capability'`), never dropped
   * silently. Chain targets get the permitted fallbacks as the
   * `capabilityFallback` call option for the executor's per-candidate check.
   */
  private shapeAiRequest(
    prepared: {
      capabilities?: InferenceCapabilities;
      executorRun?: boolean;
      toolUse?: AiToolUse;
    },
    wanted: { json: boolean; tools: AITool[] },
    operation: string,
  ): AiRequestShape {
    const tools = wanted.tools.length > 0 ? wanted.tools : undefined;
    const toolUse = prepared.toolUse ?? 'required';
    if (prepared.executorRun) {
      const capabilityFallback: InferenceCapabilityFallbackOption = {
        ...(wanted.json ? { json: 'text' as const } : {}),
        ...(tools && toolUse === 'optional' ? { tools: 'drop' as const } : {}),
      };
      return {
        json: wanted.json,
        tools,
        fallbacks: [],
        ...(Object.keys(capabilityFallback).length > 0
          ? { capabilityFallback }
          : {}),
      };
    }
    const capabilities = prepared.capabilities;
    if (!capabilities) return { json: wanted.json, tools, fallbacks: [] };
    const fallbacks: string[] = [];
    let json = wanted.json;
    if (json && !capabilities.json) {
      json = false;
      fallbacks.push(JSON_TEXT_FALLBACK);
    }
    let shapedTools = tools;
    if (tools && !capabilities.tools) {
      if (toolUse !== 'optional') {
        throw new InferenceUnavailableError({
          reason: 'capability',
          message: `${this._className}.${operation}() needs its registered tools, but the bound model cannot call tools (capabilities: ${capabilities.source}). Pass toolUse: 'optional' to run without them, or bind a tool-capable model.`,
          context: {
            capability: 'tools',
            operation,
            source: capabilities.source,
          },
        });
      }
      shapedTools = undefined;
      fallbacks.push(TOOLS_DROPPED_FALLBACK);
    }
    return { json, tools: shapedTools, fallbacks };
  }

  /**
   * Build an operation's prompt within the bound model's known context
   * (#4758). `build(maxDataLength)` renders the prompt; when the estimate
   * (plus `maxTokens` reserved for the answer) exceeds `maxContext`, the
   * object data is truncated through the existing `maxDataLength` path and
   * `truncated` is true. A prompt that cannot fit even without its data
   * throws `InferenceUnavailableError` (`reason: 'capability'`) instead of
   * being sent to fail.
   */
  private fitAiPrompt(
    capabilities: InferenceCapabilities | undefined,
    build: (maxDataLength: number | undefined) => string,
    data: { includeData?: boolean; maxDataLength?: number },
    maxTokens: unknown,
    operation: string,
  ): { prompt: string; truncated: boolean } {
    const prompt = build(data.maxDataLength);
    const maxContext = capabilities?.maxContext;
    if (!maxContext) return { prompt, truncated: false };
    const reserve =
      typeof maxTokens === 'number' && Number.isFinite(maxTokens)
        ? Math.max(0, maxTokens)
        : 0;
    const budget = maxContext - reserve;
    if (estimateInferenceTokens(prompt) <= budget) {
      return { prompt, truncated: false };
    }
    const tooLarge = () =>
      new InferenceUnavailableError({
        reason: 'capability',
        message: `${this._className}.${operation}(): the prompt does not fit the bound model's ${maxContext}-token context (capabilities: ${capabilities.source}).`,
        context: {
          capability: 'context',
          operation,
          maxContext,
          source: capabilities.source,
        },
      });
    if (data.includeData === false) throw tooLarge();
    const dataLength = this.serializeForAiPrompt(data.maxDataLength).length;
    // Characters the budget leaves for the data, at the estimate's rate.
    const allowed = budget * 3 - (prompt.length - dataLength);
    if (allowed < 200) throw tooLarge();
    return { prompt: build(Math.floor(allowed)), truncated: true };
  }

  /**
   * The `ai.message()` options for a shaped request (#4758): the caller's
   * options, the capability tags, `responseFormat: json_object` for a
   * verdict in JSON mode, the shaped `tools`, and the executor's
   * `capabilityFallback`. After a `json→text` fallback no `responseFormat`
   * survives, whether it came from the caller or a target's params.
   */
  private shapedMessageOptions(
    aiOptions: Record<string, unknown>,
    shape: AiRequestShape,
    truncated: boolean,
    verdict: boolean,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const options: Record<string, unknown> = {
      ...aiOptions,
      ...this.capabilityUsageTags(
        aiOptions.usageTags as Record<string, string> | undefined,
        shape,
        truncated,
      ),
      ...extra,
      ...(verdict && shape.json
        ? { responseFormat: { type: 'json_object' as const } }
        : {}),
      tools: shape.tools,
      ...(shape.capabilityFallback
        ? { capabilityFallback: shape.capabilityFallback }
        : {}),
    };
    if (shape.fallbacks.includes(JSON_TEXT_FALLBACK)) {
      delete options.responseFormat;
    }
    return options;
  }

  /** `usageTags` with the request shape's fallback and truncation tags. */
  private capabilityUsageTags(
    usageTags: Record<string, string> | undefined,
    shape: AiRequestShape,
    truncated: boolean,
  ): { usageTags?: Record<string, string> } {
    if (shape.fallbacks.length === 0 && !truncated) {
      return usageTags ? { usageTags } : {};
    }
    return {
      usageTags: {
        ...(usageTags ?? {}),
        ...(shape.fallbacks.length > 0
          ? { capabilityFallback: shape.fallbacks.join(',') }
          : {}),
        ...(truncated ? { truncated: 'true' } : {}),
      },
    };
  }

  /**
   * Builds the optional "content body" section prepended to the AI prompts in
   * {@link is}, {@link do}, and {@link describe}.
   *
   * Returns an empty string when the caller opts out with `includeData: false`
   * — used by callers that already curate the object's relevant fields into
   * their own instruction/criteria string (so the data is not duplicated, and
   * the prompt stays exactly as the caller authored it). Otherwise it wraps
   * {@link serializeForAiPrompt} in `--- Beginning/End of content ---`
   * delimiters so the methods reason over the instance's own data by default.
   *
   * @param includeData - `false` to omit the section; any other value (incl.
   *   `undefined`) injects it
   * @param maxLength - Forwarded to {@link serializeForAiPrompt} as the
   *   truncation budget
   * @returns The content-body section (with a trailing newline) or `''`
   */
  private buildAiContentSection(
    includeData: boolean | undefined,
    maxLength?: number,
  ): string {
    if (includeData === false) {
      return '';
    }
    const contentBody = this.serializeForAiPrompt(maxLength);
    return `--- Beginning of content ---\n${contentBody}\n--- End of content ---\n`;
  }

  /**
   * Evaluates whether this object satisfies the given natural-language criteria using AI.
   *
   * Injects the object's own public field data (via {@link toPublicJSON}, so
   * `@field({ sensitive: true })` values are excluded) into the prompt as the
   * "content body", then asks the AI whether that data meets the criteria and
   * to reply with a `{ result: boolean }` JSON response. Uses any AI-callable
   * tools registered on this class (via `@smrt({ ai })`) as part of the
   * function-calling context.
   *
   * @param criteria - Natural-language description of the condition to evaluate
   * @param options - AI message options passed to `ai.message()` (e.g. model
   *   override). Two non-standard control keys are consumed here and not
   *   forwarded to `ai.message()`:
   *   - `includeData: false` — omit the injected object "content body" (for
   *     callers that already curate the relevant fields into `criteria`).
   *   - `maxDataLength` (number of characters) — override the injected
   *     object-data truncation limit.
   *   With configured decisions, accepts {@link EvaluateOptions} controls;
   *   `model` retains its legacy meaning as the generative fallback override.
   * @returns `true` if the object meets the criteria, `false` otherwise
   * @throws Error if the AI returns a non-boolean or malformed JSON response
   *
   * @example
   * ```typescript
   * const article = await articles.get('article-uuid');
   * const isSuitable = await article.is('appropriate for a general audience');
   * if (isSuitable) await article.publish();
   * ```
   *
   * @see {@link do} for open-ended instructions instead of boolean checks
   */
  public async is(
    criteria: string,
    options: AiOperationOptions & EvaluateOptions = {},
  ) {
    const tools = this.getAvailableTools();
    const hasConfiguredDecisions =
      this.options.decisions !== undefined ||
      this.getDecisionConfig() !== undefined ||
      getDecisionTrackResolver() !== undefined;
    // Keep the no-decision path byte-for-byte compatible, including its
    // historical `undefined` result for valid JSON without a boolean `result`.
    // The new evaluate() contract is deliberately stricter.
    const decisionRoute =
      tools.length === 0 ? await this.resolveDecisionRoute(options) : undefined;
    if (decisionRoute) {
      return (
        await this.evaluateWithDecisionRoute(
          criteria,
          {
            ...options,
            // `is()` historically treats `model` as the generative override.
            // Keep that meaning if an explicit uncertainty fallback runs.
            generativeModel: options.model,
          },
          decisionRoute,
        )
      ).result;
    }

    const { maxDataLength, includeData, ...operationOptions } = options ?? {};
    const prepared = await this.prepareAiOperation(operationOptions);
    const { ai } = prepared;
    let aiOptions = prepared.aiOptions;
    if (tools.length > 0 && hasConfiguredDecisions) {
      const {
        threshold: _threshold,
        uncertaintyFallback: _uncertaintyFallback,
        generativeModel: _generativeModel,
        ...generationOptions
      } = aiOptions as typeof aiOptions & Partial<EvaluateOptions>;
      aiOptions = generationOptions;
    }
    const shape = this.shapeAiRequest(prepared, { json: true, tools }, 'is');
    const { prompt, truncated } = this.fitAiPrompt(
      prepared.capabilities,
      (length) =>
        `${this.buildAiContentSection(includeData, length)}--- Beginning of criteria ---\n${criteria}\n--- End of criteria ---\n${shape.json ? JSON_VERDICT_ASK : TEXT_VERDICT_ASK}`,
      { includeData, maxDataLength },
      (aiOptions as { maxTokens?: unknown }).maxTokens,
      'is',
    );

    const message = await ai.message(
      prompt,
      this.shapedMessageOptions(aiOptions, shape, truncated, true),
    );

    if (!shape.json) {
      const verdict = parseInferenceTextVerdict(message);
      if (verdict === undefined) {
        throw new Error(`Unexpected answer: ${message}`);
      }
      return verdict;
    }
    if (shape.capabilityFallback?.json) {
      // A chain candidate may have answered in text (#4758).
      const verdict = parseInferenceTextVerdict(message);
      if (verdict !== undefined) return verdict;
    }

    try {
      const { result } = JSON.parse(message);
      if (result === true || result === false) {
        return result;
      }
    } catch (_e) {
      throw new Error(`Unexpected answer: ${message}`);
    }
  }

  /**
   * Evaluate criteria with an optional typed-decision provider and return the
   * detailed route result. No configured decision provider uses the existing
   * generative route, but its response is strict because this is a new API.
   *
   * Registered tools always select the generative route: typed decisions do
   * not implement tool calling and SMRT must never silently discard tools.
   */
  public async evaluate(
    criteria: string,
    options: EvaluateOptions = {},
  ): Promise<EvaluationResult> {
    if (this.getAvailableTools().length > 0) {
      return this.evaluateWithGenerativeClient(criteria, options);
    }
    const decisionRoute = await this.resolveDecisionRoute(options);
    return this.evaluateWithDecisionRoute(criteria, options, decisionRoute);
  }

  private async evaluateWithDecisionRoute(
    criteria: string,
    options: EvaluateOptions,
    decisionRoute:
      | Awaited<ReturnType<SmrtObject['resolveDecisionRoute']>>
      | undefined,
  ): Promise<EvaluationResult> {
    const binding = decisionRoute?.binding;
    const config = binding?.config ?? this.getDecisionConfig();
    const threshold =
      options.threshold ?? binding?.threshold ?? config?.threshold ?? 0.5;
    assertFiniteUnitInterval(threshold, 'Decision threshold');
    const configuredFallback =
      options.uncertaintyFallback === false
        ? undefined
        : (options.uncertaintyFallback ??
          (binding?.uncertaintyFallback === false
            ? undefined
            : (binding?.uncertaintyFallback ?? config?.uncertaintyFallback)));
    if (configuredFallback) {
      assertFiniteUnitInterval(
        configuredFallback.band,
        'Decision uncertainty fallback band',
      );
    }

    if (!decisionRoute) {
      return this.evaluateWithGenerativeClient(criteria, options);
    }

    const decisionModel = options.model ?? binding?.model;
    const result = await this.attemptDecision(
      {
        state:
          options.includeData === false
            ? {}
            : { content: this.serializeForAiPrompt(options.maxDataLength) },
        questions: {
          result: {
            type: 'predicate',
            instructions: criteria,
          },
        },
      },
      {
        model: decisionModel,
        signal: options.signal,
        timeout: options.timeout,
        usageTags: {
          operation: 'decision',
          className: this._className,
          ...(options.promptKey ? { promptKey: options.promptKey } : {}),
          ...(options.projectId ? { projectId: options.projectId } : {}),
        },
        ...(options.transcript !== undefined
          ? { transcript: options.transcript }
          : {}),
      } as DecisionOptions,
      decisionRoute,
    );
    // `decision` was already resolved above, so a missing result would be an
    // internal contract violation rather than a legacy-route fallback.
    if (!result) {
      throw new Error('Configured decision client was unavailable.');
    }
    const provenance = result.provenance;
    const answer = result.answers.result;
    if (answer?.type !== 'predicate') {
      throw new Error('Decision provider returned no predicate result.');
    }
    const probability = answer.probability;
    assertFiniteUnitInterval(probability, 'Decision probability');
    // Compare against the computed inclusive bounds rather than an absolute
    // difference: the two endpoints follow the same floating-point rounding
    // as the configured threshold plus/minus band.
    const lowerUncertaintyBound =
      configuredFallback === undefined
        ? undefined
        : Math.max(0, threshold - configuredFallback.band);
    const upperUncertaintyBound =
      configuredFallback === undefined
        ? undefined
        : Math.min(1, threshold + configuredFallback.band);
    const inUncertaintyBand =
      lowerUncertaintyBound !== undefined &&
      upperUncertaintyBound !== undefined &&
      probability >= lowerUncertaintyBound &&
      probability <= upperUncertaintyBound;
    if (inUncertaintyBand) {
      const fallback = await this.evaluateWithGenerativeClient(
        criteria,
        options,
      );
      return {
        ...fallback,
        fallback: 'generative',
        initialDecision: {
          probability,
          provenance: {
            provider: provenance.provider,
            model: provenance.model,
          },
          usage: result?.usage as EvaluationResult['usage'],
        },
      };
    }

    return {
      result: probability >= threshold,
      probability,
      provenance: { provider: provenance.provider, model: provenance.model },
      usage: result?.usage as EvaluationResult['usage'],
      route: 'decision',
    };
  }

  private async evaluateWithGenerativeClient(
    criteria: string,
    options: EvaluateOptions,
  ): Promise<EvaluationResult> {
    const {
      maxDataLength,
      includeData,
      threshold,
      uncertaintyFallback,
      model: _decisionModel,
      generativeModel,
      ...generationOptions
    } = options;
    // `generativeModel` is the model this route runs, so capability
    // detection must see it (#4758).
    const prepared = await this.prepareAiOperation(
      generativeModel
        ? { ...generationOptions, model: generativeModel }
        : generationOptions,
    );
    const { ai, aiOptions } = prepared;
    const tools = this.getAvailableTools();
    const shape = this.shapeAiRequest(
      prepared,
      { json: true, tools },
      'evaluate',
    );
    const { prompt, truncated } = this.fitAiPrompt(
      prepared.capabilities,
      (length) =>
        `${this.buildAiContentSection(includeData, length)}--- Beginning of criteria ---\n${criteria}\n--- End of criteria ---\n${shape.json ? JSON_VERDICT_ASK : TEXT_VERDICT_ASK}`,
      { includeData, maxDataLength },
      (aiOptions as { maxTokens?: unknown }).maxTokens,
      'evaluate',
    );
    const message = await ai.message(
      prompt,
      this.shapedMessageOptions(
        aiOptions,
        shape,
        truncated,
        true,
        generativeModel ? { model: generativeModel } : {},
      ),
    );
    if (!shape.json || shape.capabilityFallback?.json) {
      const verdict = parseInferenceTextVerdict(message);
      if (verdict !== undefined)
        return { result: verdict, route: 'generative' };
      if (!shape.json) {
        throw new Error('Unexpected answer from generative evaluation.');
      }
    }
    try {
      const { result } = JSON.parse(message);
      if (result === true || result === false) {
        return { result, route: 'generative' };
      }
    } catch (_error) {
      // Preserve the public error below without exposing provider response data.
    }
    throw new Error('Unexpected answer from generative evaluation.');
  }

  /**
   * Performs a freeform operation on this object using AI instructions.
   *
   * Injects the object's own public field data (via {@link toPublicJSON}, so
   * `@field({ sensitive: true })` values are excluded) into the prompt as the
   * "content body" the instructions operate on, then returns the raw text
   * response. Unlike `is()`, this method does not constrain the response
   * format — use it for transformations, summaries, extractions, or any
   * open-ended AI task.
   *
   * Uses any AI-callable tools registered on this class (via `@smrt({ ai })`)
   * as part of the function-calling context.
   *
   * @param instructions - Natural-language instructions for the AI to follow
   * @param options - AI message options passed to `ai.message()` (e.g. model
   *   override). Two non-standard control keys are consumed here and not
   *   forwarded to `ai.message()`:
   *   - `includeData: false` — omit the injected object "content body" (for
   *     callers that already curate the relevant fields into `instructions`).
   *   - `maxDataLength` (number of characters) — override the injected
   *     object-data truncation limit.
   * @returns The raw AI response string
   *
   * @example
   * ```typescript
   * const article = await articles.get('article-uuid');
   * const summary = await article.do('summarize this article in 3 bullet points');
   * const translated = await article.do('translate the title and body to Spanish');
   * ```
   *
   * @see {@link is} for boolean criteria checks
   */
  public async do(instructions: string, options: AiOperationOptions = {}) {
    const { maxDataLength, includeData, ...operationOptions } = options ?? {};
    const prepared = await this.prepareAiOperation(operationOptions);
    const { ai, aiOptions } = prepared;

    // Get available tools for AI function calling
    const shape = this.shapeAiRequest(
      prepared,
      {
        json: isJsonResponseFormat(aiOptions.responseFormat),
        tools: this.getAvailableTools(),
      },
      'do',
    );
    const { prompt, truncated } = this.fitAiPrompt(
      prepared.capabilities,
      (length) =>
        `${this.buildAiContentSection(includeData, length)}--- Beginning of instructions ---\n${instructions}\n--- End of instructions ---\nBased on the content body, please follow the instructions and provide a response. Never make use of codeblocks.`,
      { includeData, maxDataLength },
      aiOptions.maxTokens,
      'do',
    );

    const result = await ai.message(
      prompt,
      this.shapedMessageOptions(aiOptions, shape, truncated, false),
    );

    return result;
  }

  /**
   * Generates a description of this object using AI (Issue #52)
   *
   * Creates a concise, human-readable description based on the object's content
   * and properties. The object's own public field data (via
   * {@link toPublicJSON}, so `@field({ sensitive: true })` values are excluded)
   * is injected into the prompt as the "content body" the description is built
   * from. Useful for summaries, previews, and documentation.
   *
   * @param options - AI message options (can include style, length, focus,
   *   etc.). Two non-standard control keys are consumed here and not forwarded
   *   to `ai.message()`:
   *   - `includeData: false` — omit the injected object "content body".
   *   - `maxDataLength` (number of characters) — override the injected
   *     object-data truncation limit.
   * @returns Promise resolving to the AI-generated description
   *
   * @example
   * ```typescript
   * const product = await products.get('product-123');
   * const description = await product.describe();
   * // "A high-quality widget for home improvement..."
   *
   * // With custom options
   * const shortDesc = await product.describe({ maxTokens: 50 });
   * // "Premium widget, steel construction"
   * ```
   */
  public async describe(options: AiOperationOptions = {}) {
    const { maxDataLength, includeData, ...operationOptions } = options ?? {};
    const prepared = await this.prepareAiOperation(operationOptions);
    const { ai, aiOptions } = prepared;

    // Get available tools for AI function calling
    const shape = this.shapeAiRequest(
      prepared,
      {
        json: isJsonResponseFormat(aiOptions.responseFormat),
        tools: this.getAvailableTools(),
      },
      'describe',
    );
    const { prompt, truncated } = this.fitAiPrompt(
      prepared.capabilities,
      (length) =>
        `${this.buildAiContentSection(includeData, length)}Generate a concise, professional description of this object based on its content and properties. The description should be clear, informative, and suitable for display to end users. Focus on the most important and distinctive characteristics.`,
      { includeData, maxDataLength },
      aiOptions.maxTokens,
      'describe',
    );

    const result = await ai.message(
      prompt,
      this.shapedMessageOptions(aiOptions, shape, truncated, false),
    );

    return result;
  }

  /**
   * Runs a lifecycle hook if it's defined in the object's configuration
   *
   * @param hookName - Name of the hook to run (e.g., 'beforeDelete', 'afterDelete')
   * @returns Promise that resolves when the hook completes
   */
  protected async runHook(hookName: string): Promise<void> {
    // Bundlers may deconflict the runtime constructor name while generated
    // registration restores its logical package-qualified identity. Prefer
    // exact constructor lookup so preserved function-valued hooks remain
    // reachable after that promotion.
    const config =
      this.getRegisteredClassInfo()?.config ??
      ObjectRegistry.getConfig(this.getResolvedQualifiedName());
    const hook = config.hooks?.[hookName as keyof typeof config.hooks];

    if (!hook) {
      return; // No hook defined, nothing to do
    }

    if (typeof hook === 'string') {
      // Hook is a method name to call on this instance. The hook name is
      // resolved at runtime, so read it through an indexable view of `this`.
      const method = (this as unknown as Record<string, unknown>)[hook];
      if (typeof method === 'function') {
        await (method as (this: SmrtObject) => unknown).call(this);
      } else {
        logger.warn(
          `Hook method '${hook}' not found on ${this.getResolvedClassName()}`,
        );
      }
    } else if (typeof hook === 'function') {
      // Hook is a function to call with this instance as parameter
      await hook(this);
    }
  }

  /**
   * Deletes this object from the database, cascading to the rows that
   * reference it.
   *
   * Runs the full lifecycle in order:
   * 1. `beforeDelete` interceptors (e.g. tenant validation)
   * 2. `beforeDelete` lifecycle hook (defined in `@smrt({ hooks })`)
   * 3. Referential cleanup, {@link beforeRowDelete} and the row deletion (one
   *    transaction when there is anything to clean up — see below)
   * 4. `afterDelete` lifecycle hook
   * 5. `afterDelete` interceptors
   *
   * ## Referential cleanup (#2371)
   *
   * Step 3 enforces the same referential policy as generated same-package
   * database constraints:
   *
   * - `_smrt_embeddings` and `_smrt_contexts` rows owned by this object are
   *   removed, so a deleted object can no longer win a `semanticSearch` slot
   *   or resurrect stale `recall()` values.
   * - Polymorphic association rows whose `(metaType, metaId)` points here are
   *   removed.
   * - `@foreignKey` / `@crossPackageRef` columns pointing at this class are
   *   resolved according to their declared `onDelete` — `'CASCADE'`,
   *   `'SET NULL'` or `'RESTRICT'`. Without a declaration, a column that is
   *   part of the referencing class's `conflictColumns` (junction and
   *   association rows) defaults to `CASCADE`; every other same-package
   *   column defaults to immediate `NO ACTION`.
   *
   * Cascaded rows are removed with set-based statements: their own hooks and
   * interceptors do **not** run and no change-feed tombstone is written for
   * them, exactly as a DB-level `ON DELETE CASCADE` behaves. Only this object
   * runs the lifecycle above.
   *
   * When anything references this class, step 3 runs inside a single
   * transaction when the adapter supports one, so a failed cascade cannot
   * leave the object deleted with its junction rows intact. When nothing
   * references it, there is nothing to keep consistent and the transaction
   * is skipped so an ordinary delete costs no extra round trip — but that
   * skip requires no registered polymorphic association class anywhere in
   * the process, not just no typed reference to this class (see
   * `cascade.ts`'s module doc: a `metaType` column can point at any class at
   * runtime, so a polymorphic association class is always plausibly
   * relevant).
   *
   * Prefer `collection.delete(id)` from application code — it loads the
   * object first (returning `false` when not found) before calling this method.
   *
   * @returns Promise that resolves when deletion is complete
   * @throws {DatabaseError} When a referencing column declares
   *   `onDelete: 'RESTRICT'` and rows still point at this object
   *
   * @example
   * ```typescript
   * const product = await products.get('product-uuid');
   * if (product) await product.delete();
   * ```
   *
   * @see {@link foreignKey} for declaring `onDelete` on the referencing side
   */
  public async delete(options: SmrtDeleteOptions = {}): Promise<void> {
    const className = this.getResolvedClassName();
    const expectedUpdatedAt = options.expectedUpdatedAt;
    const incoming =
      options.sync &&
      validateSyncRevision(options.sync.originDeviceId, options.sync.revision);
    const model = this.getResolvedQualifiedName();
    const identity = {
      tableName: this.tableName,
      model,
      sti: ObjectRegistry.getTableStrategy(model) === 'sti',
      tenantColumn: ObjectRegistry.getOwnershipTenantColumn(model),
    };
    if (incoming && !this.id) {
      throw RuntimeError.invalidState(
        'An incoming deletion requires an explicit id',
        { className },
      );
    }

    if (expectedUpdatedAt !== undefined && (!this._persisted || !this.id)) {
      throw RuntimeError.invalidState(
        'A revision-guarded delete requires a persisted object',
        { className },
      );
    }
    // The change feed's ownership lookups need the merged (inherited) field
    // set; resolve it once before the feed writer's provisional read.
    await this.warmChangeFeedOwnerFields();
    // Execute beforeDelete interceptors (e.g., tenant validation)
    const interceptorContext = createInterceptorContext(
      className,
      'delete',
      undefined,
      undefined,
      this.getResolvedQualifiedName(),
      this._db,
    );
    await GlobalInterceptors.executeBeforeDelete(this, interceptorContext);

    await this.runHook('beforeDelete');

    await this.verifyStorageReady();
    const incomingDeletion = (() => {
      if (!incoming || !this.id) return undefined;
      const tenantId = identity.tenantColumn
        ? (Object.entries(this.toJSON()).find(
            ([key]) => toSnakeCase(key) === identity.tenantColumn,
          )?.[1] ?? null)
        : null;
      if (tenantId !== null && typeof tenantId !== 'string') {
        throw syncRevisionConflict(this.id);
      }
      return {
        rowId: this.normalizeSyncRowId(this.id),
        tenantId,
        revision: incoming,
      };
    })();

    const embeddedRevisionGuard =
      expectedUpdatedAt !== undefined && usesEmbeddedRevisionFallback(this.db);
    const { affectedTables, affectedTableClasses } =
      await withEmbeddedWriteQueue(
        this.db,
        isEmbeddedDatabase(this.db),
        async () => {
          const writeGuard = GlobalInterceptors.executeWriteGuard(
            this,
            interceptorContext,
          );
          // Embedded adapters serialize framework writes through this queue, so
          // a preflight comparison is atomic with the cascade/delete that follows.
          // PostgreSQL instead binds the revision into the final DELETE predicate;
          // runCascadeDelete wraps any preceding cascade in the same transaction.
          if (embeddedRevisionGuard) {
            const current = await this.getCanonicalPersistedRow({
              id: this.id,
            });
            if (
              !current ||
              !this.revisionsEqual(current.updated_at, expectedUpdatedAt)
            ) {
              throw new RuntimeError(
                `Revision conflict while deleting ${className}`,
                'RUNTIME_REVISION_CONFLICT',
                { className, id: this.id },
              );
            }
          }
          return runCascadeDelete(
            this.db,
            ObjectRegistry,
            {
              // R5-canon: the qualified name, not the bare constructor name —
              // two packages can register a same-named class, and a simple-name
              // lookup in ObjectRegistry.getClass()/findClass() can silently
              // resolve the cascade plan against the wrong package's class,
              // leaving its @crossPackageRef references and polymorphic
              // meta_type rows uncleaned (the orphaned-reference bug #2371
              // exists to close, moved to the cross-package case).
              className: this.getResolvedQualifiedName(),
              tableName: this.tableName,
              id: this.id,
            },
            async (db) => {
              await this.beforeRowDelete(db);
              const filter = this.guardedWriteFilter(
                {
                  id: this.id,
                  ...(expectedUpdatedAt !== undefined && !embeddedRevisionGuard
                    ? this.revisionPredicate(expectedUpdatedAt)
                    : {}),
                },
                writeGuard,
              );
              // The change feed attributes the tombstone to the owner the row
              // had when this statement removed it, not to the instance fields.
              // The bound id and one ownership snapshot are captured here, so
              // a later hook or registration change cannot alter either.
              const rowId = this.id;
              const plan = changeFeedOwnerPlan(this);
              const ownerColumns = changeFeedPlanStoredColumns(plan);
              const { affected, owners } = await deleteSyncRows(
                db,
                { ...identity, ownerColumns: ownerColumns ?? [] },
                filter,
                (count) => recordCascadeWrite(db, { affected: count }),
                incomingDeletion,
              );
              const key = this.normalizeSyncRowId(String(rowId));
              const removedRow = owners?.find(
                ({ id }) => this.normalizeSyncRowId(id) === key,
              )?.columns;
              // Zero affected rows proves nothing by itself (a trigger can
              // suppress the delete); the provisional owner applies only to
              // an id with no stored row.
              // A guarded delete that removed nothing throws below instead.
              const absent =
                !removedRow &&
                affected === 0 &&
                expectedUpdatedAt === undefined &&
                writeGuard === undefined &&
                ownerColumns !== undefined &&
                ownerColumns.length > 0 &&
                (await existingRowIds(db, this.tableName, [rowId])).length ===
                  0;
              noteDeletedRowOwner(
                this,
                interceptorContext,
                plan,
                rowId,
                removedRow,
                absent,
              );
              if (
                (expectedUpdatedAt !== undefined || writeGuard !== undefined) &&
                affected !== 1
              ) {
                throw new RuntimeError(
                  `Revision conflict while deleting ${className}`,
                  'RUNTIME_REVISION_CONFLICT',
                  { className, id: this.id },
                );
              }
              if (incomingDeletion && affected === 0) {
                if (await db.get(this.tableName, { id: this.id })) {
                  throw syncRevisionConflict(this.id);
                }
                await putSyncTombstone(
                  db,
                  identity,
                  incomingDeletion.rowId,
                  identity.model,
                  incomingDeletion.tenantId,
                  incomingDeletion.revision,
                );
              }
            },
            incomingDeletion
              ? async (db) => {
                  await lockSyncRowIdentity(
                    db,
                    this.tableName,
                    incomingDeletion.rowId,
                  );
                  return Boolean(
                    await db.get(
                      this.tableName,
                      this.guardedWriteFilter({ id: this.id }, writeGuard),
                    ),
                  );
                }
              : undefined,
          );
        },
      );

    // The backing row is gone — a later save() should go through the
    // natural-key insert path again rather than targeting a deleted id.
    this._persisted = false;
    this._explicitId = true;

    // Bust cached collection reads for this table (issue #1498) and for every
    // table the cascade touched — a stale junction read is as wrong as a stale
    // read of this object.
    this.invalidateCollectionReadCache();
    for (const table of affectedTables) {
      this.invalidateCollectionReadCache(
        table,
        affectedTableClasses.get(table),
      );
    }

    await this.runHook('afterDelete');

    // Execute afterDelete interceptors (e.g., tenant audit logging)
    await GlobalInterceptors.executeAfterDelete(this, interceptorContext);
  }

  /**
   * Invalidate cached collection reads after a successful mutation
   * (issue #1498).
   *
   * Always drops this table's in-process entries — a no-op when nothing
   * opted into caching. When the table is cached cross-process (see
   * {@link shouldBroadcastCacheInvalidation}), the invalidation is also
   * broadcast to peer replicas over the database adapter's notification
   * capability, fire-and-forget. Cache maintenance must never fail the
   * write that triggered it.
   *
   * @param tableName - Table to invalidate; defaults to this object's own.
   * @param ownerQualifiedClassName - Qualified name of the class that owns
   *   `tableName`, when it differs from this object's own class (a
   *   cascade-affected table, #2371) — lets the broadcast decision read
   *   *that* class's `@smrt({ cache })` config instead of only this one's.
   */
  private invalidateCollectionReadCache(
    tableName = this.tableName,
    ownerQualifiedClassName?: string,
  ): void {
    try {
      const dbKey = resolveDbCacheKey(this.db);
      invalidateCollectionCache(dbKey, tableName);

      if (
        this.shouldBroadcastCacheInvalidation(
          dbKey,
          tableName,
          ownerQualifiedClassName,
        )
      ) {
        void broadcastCacheInvalidation(this.db, tableName);
      }
    } catch (error) {
      logger.warn('Failed to invalidate collection read cache after write', {
        table: tableName,
        error: error instanceof Error ? error.message : error,
      });
    }
  }

  /**
   * Decide whether a mutation should broadcast a cross-process cache
   * invalidation. Invalidation is table-scoped, so the decision must be too:
   *
   * 1. A per-call `crossProcess` cached read in this process registered
   *    interest in the table — broadcast even without model-level config.
   * 2. The owning class's resolved `@smrt({ cache })` config sets
   *    `crossProcess`. For this object's own table that class is `this`;
   *    for a cascade-affected table (#2371) it is whatever class the
   *    cascade plan attributed the table to, passed in as
   *    `ownerQualifiedClassName` — a different class's table needs *that*
   *    class's config checked, not this one's.
   * 3. Any other STI hierarchy member sharing the table resolves to a
   *    `crossProcess` config — a child that opted out with `cache: false`
   *    still mutates the shared table its base/siblings are caching.
   *
   * @param ownerQualifiedClassName - Qualified class name to check rules 2
   *   and 3 against. Defaults to this object's own resolved qualified name
   *   when `tableName` is this object's own table; when omitted for a
   *   foreign table (the owning class could not be resolved), rules 2/3 are
   *   skipped and only rule 1 applies.
   */
  private shouldBroadcastCacheInvalidation(
    dbKey: string,
    tableName = this.tableName,
    ownerQualifiedClassName?: string,
  ): boolean {
    if (hasCrossProcessCacheInterest(dbKey, tableName)) {
      return true;
    }

    const qualifiedName =
      ownerQualifiedClassName ??
      (tableName === this.tableName
        ? this.getResolvedQualifiedName()
        : undefined);
    if (!qualifiedName) {
      return false;
    }

    if (
      ObjectRegistry.resolveCollectionCacheConfig(qualifiedName)?.crossProcess
    ) {
      return true;
    }

    for (const member of getSTIHierarchyMembers(qualifiedName)) {
      if (member === qualifiedName) continue;
      if (ObjectRegistry.resolveCollectionCacheConfig(member)?.crossProcess) {
        return true;
      }
    }

    return false;
  }

  /**
   * Check if a relationship has been loaded
   *
   * @param fieldName - Name of the relationship field
   * @returns True if the relationship is loaded, false otherwise
   * @example
   * ```typescript
   * if (order.isRelatedLoaded('customer')) {
   *   console.log('Customer already loaded');
   * }
   * ```
   */
  public isRelatedLoaded(fieldName: string): boolean {
    return this.hasCurrentRelationship(fieldName);
  }

  /**
   * Whether a cached relationship still matches this object. A cached target
   * belongs to the key value the field held when it was cached: once the field
   * names a different row, the entry is dropped so the next load resolves the
   * current one.
   */
  private hasCurrentRelationship(fieldName: string): boolean {
    if (!this._loadedRelationships.has(fieldName)) return false;
    const keys = relationshipCacheKeys.get(this);
    if (
      keys?.has(fieldName) &&
      keys.get(fieldName) !== this[fieldName as keyof this]
    ) {
      this._loadedRelationships.delete(fieldName);
      keys.delete(fieldName);
      return false;
    }
    return true;
  }

  /**
   * Cache a relationship value. A single-target value is tied to `key`, the
   * key field's value it was loaded for (the caller passes the value it read
   * before any await). A collection value (one-to-many / many-to-many) is not
   * derived from a key field on this object, so it carries no key, exactly as
   * the lazy many-side loads cache it.
   */
  private cacheRelationship(
    fieldName: string,
    value: unknown,
    key: unknown = this[fieldName as keyof this],
  ): void {
    this._loadedRelationships.set(fieldName, value);
    let keys = relationshipCacheKeys.get(this);
    if (Array.isArray(value)) {
      keys?.delete(fieldName);
      return;
    }
    if (!keys) {
      keys = new Map();
      relationshipCacheKeys.set(this, keys);
    }
    keys.set(fieldName, key);
  }

  /**
   * Internal: seed the lazy-load relationship cache from an external batch
   * loader.
   *
   * `SmrtCollection`'s eager `include:` and `getOrUpsert` paths resolve
   * relationships in bulk and need to prime each instance's cache so a later
   * {@link loadRelated}/{@link loadRelatedMany} call returns the already-fetched
   * value instead of re-querying. This method is the sanctioned write path into
   * the otherwise-private `_loadedRelationships` map, so collaborators never have
   * to structurally cast into the private field (which the no-private-reach-ins
   * convention forbids). The leading underscore keeps it out of the generated
   * REST/CLI/MCP surface, like other framework-internal members.
   *
   * @param fieldName - Relationship field whose value is being cached
   * @param value - The loaded relationship (a `SmrtObject`, an array of them, or
   *   `null`), stored verbatim
   */
  public _setLoadedRelationship(fieldName: string, value: unknown): void {
    this.cacheRelationship(fieldName, value);
  }

  /**
   * Lazy-loads a `foreignKey` or `crossPackageRef` relationship and caches the
   * result.
   *
   * Looks up the relationship metadata in the ObjectRegistry, reads the
   * foreign key value on this object, and fetches the related object from
   * the database. Subsequent calls return the cached value without hitting
   * the database again.
   *
   * For STI relationships, the correct subclass is determined by reading
   * `_meta_type` from the database row before instantiation.
   *
   * Enforces tenant isolation: if this object and the loaded target both carry
   * a non-null `tenantId` that differ, a {@link TenantIsolationError} is thrown
   * (unless `opts.allowCrossTenant` is set). The check is a no-op for
   * global/null-tenant models and same-tenant loads, so it only catches genuine
   * cross-tenant leaks (Issue #1321).
   *
   * @param fieldName - Name of the `@foreignKey()` or `@crossPackageRef()`
   *   decorated property
   * @param opts - Optional loader options; see {@link LoadRelatedOptions}
   * @returns The related object, or `null` if the foreign key is empty
   * @throws {RuntimeError} If `fieldName` is not a `foreignKey` or
   *   `crossPackageRef` relationship, or the target class is not found in the
   *   ObjectRegistry
   * @throws {TenantIsolationError} If the target belongs to a different,
   *   non-null tenant and `opts.allowCrossTenant` is not set
   *
   * @example
   * ```typescript
   * // class Order { @foreignKey(Customer) customerId: string = ''; }
   * const customer = await order.loadRelated('customerId');
   * console.log(customer?.name);
   * ```
   *
   * @see {@link getRelated} for a convenience wrapper that auto-detects relationship type
   */
  // Returns a polymorphic related object whose concrete subclass type only the
  // CALLER knows (e.g. `metafield.validateValue(...)`). Typed `any` so callers
  // can use the concrete API without a cast at every site; a generic with a
  // `SmrtObject` default wouldn't help untyped callers. Documented S4 #1579 leaf.
  public async loadRelated(
    fieldName: string,
    opts?: LoadRelatedOptions,
    // biome-ignore lint/suspicious/noExplicitAny: returns a polymorphic related object whose concrete subclass only the CALLER knows (e.g. `metafield.validateValue(...)`); `any` lets callers use the concrete API without a cast. S4 #1579.
  ): Promise<any> {
    // Check if already loaded
    if (this.hasCurrentRelationship(fieldName)) {
      const cached = this._loadedRelationships.get(fieldName);
      // Re-validate cached targets: a cache populated by an eager `include`
      // load (or a prior allowCrossTenant load) must not leak cross-tenant data
      // through a later guarded call (Issue #1321).
      this.assertRelatedTenant(cached, fieldName, opts?.allowCrossTenant);
      // The single-target cache is only ever populated below with a SmrtObject
      // or null, so this reasserts the value's known shape at the boundary.
      return cached as SmrtObject | null;
    }

    // Ensure manifest is loaded for external packages before accessing relationships
    // This is critical for cross-package relationship resolution (Issue #746)
    await ObjectRegistry.ensureManifestLoaded(this.getResolvedQualifiedName());

    // Get relationship metadata from ObjectRegistry
    const relationships = ObjectRegistry.getRelationships(
      this.getResolvedQualifiedName(),
    );
    const relationship = relationships.find(
      (r) =>
        r.fieldName === fieldName &&
        (r.type === 'foreignKey' || r.type === 'crossPackageRef'),
    );

    if (!relationship) {
      throw RuntimeError.invalidState(
        `Field ${fieldName} is not a foreignKey or crossPackageRef relationship on ${this.constructor.name}`,
        { fieldName, className: this.constructor.name },
      );
    }

    // Get the foreign key value
    const foreignKeyValue = this[fieldName as keyof this];
    if (!foreignKeyValue) {
      // No related object (foreign key is null)
      this.cacheRelationship(fieldName, null, foreignKeyValue);
      return null;
    }

    const targetName = await resolveRelationshipTargetName(relationship);
    const targetClassInfo = ObjectRegistry.getClassByQualifiedName(targetName);
    if (!targetClassInfo) {
      throw RuntimeError.invalidState(
        `Target class ${relationship.targetClass} not found in ObjectRegistry`,
        { targetClass: relationship.targetClass, fieldName },
      );
    }

    // Check if target class uses STI (Single Table Inheritance)
    const tableStrategy = ObjectRegistry.getTableStrategy(targetName);
    const isSTI = tableStrategy === 'sti';

    // For STI classes, we need to determine the actual subclass from the database row
    let actualClassInfo = targetClassInfo;
    if (isSTI) {
      // First, fetch just the row to get the _meta_type discriminator
      const tempInstance = new targetClassInfo.constructor(this.options);
      await tempInstance.initialize();
      await tempInstance.verifyStorageReady();
      const row = await tempInstance.db.get(tempInstance.tableName, {
        id: foreignKeyValue as string,
      });

      // The key field can change while the stored subtype is read. That row
      // belongs to the old key, so it decides nothing (not even a subtype
      // refusal): it is discarded and the current key loaded instead.
      if (this[fieldName as keyof this] !== foreignKeyValue) {
        return this.loadRelated(fieldName, opts);
      }

      if (row?._meta_type) {
        // Get the actual class from the registry based on _meta_type
        // Support both qualified names (new format: @pkg:Class) and simple names (legacy)
        let actualClass = ObjectRegistry.getClassByQualifiedName(
          row._meta_type,
        );
        if (!actualClass) {
          // Fall back to simple name lookup for legacy data
          actualClass = ObjectRegistry.getClass(row._meta_type);
        }
        if (actualClass) {
          actualClassInfo = actualClass;
        }
      }
      const requiredType =
        targetClassInfo.qualifiedName || targetClassInfo.name;
      const actualType = actualClassInfo.qualifiedName || actualClassInfo.name;
      const validateSubtype =
        ObjectRegistry.getFields(this.getResolvedQualifiedName()).get(fieldName)
          ?._meta?.validateSubtype === true;
      if (
        validateSubtype &&
        actualType !== requiredType &&
        !ObjectRegistry.getInheritanceChain(actualType).includes(requiredType)
      ) {
        throw RuntimeError.invalidState(
          `Relationship ${this.constructor.name}.${fieldName} points to ${actualType}, not ${requiredType}`,
          { fieldName, actualType, requiredType },
        );
      }
    }

    // Create an instance of the correct class and load by ID
    const relatedInstance = new actualClassInfo.constructor({
      ...this.options,
      id: foreignKeyValue as string,
      _skipLoad: false,
    });
    await relatedInstance.initialize();

    // The key field can change while the target loads. A result belongs to
    // the key it was loaded for, so a load whose key is no longer current is
    // discarded and the current key is loaded instead.
    if (this[fieldName as keyof this] !== foreignKeyValue) {
      return this.loadRelated(fieldName, opts);
    }

    // `loadFromId()` deliberately treats a missing row as a no-op. A
    // relationship loader must not return that unpersisted constructor shell:
    // its defaults/options can look like authoritative related data. Cache the
    // miss just as we do for an empty foreign key so repeat reads remain null.
    if (!relatedInstance.isPersisted) {
      this.cacheRelationship(fieldName, null, foreignKeyValue);
      return null;
    }

    // Enforce tenant isolation before caching/returning so a blocked
    // cross-tenant target is never cached (Issue #1321).
    this.assertRelatedTenant(
      relatedInstance,
      fieldName,
      opts?.allowCrossTenant,
    );

    // Cache the loaded object under the key it was loaded for
    this.cacheRelationship(fieldName, relatedInstance, foreignKeyValue);
    return relatedInstance;
  }

  /**
   * Guards a loaded relationship target against cross-tenant access.
   *
   * Throws {@link TenantIsolationError} when this object and `loaded` both carry
   * a non-null `tenantId` that differ — the genuine cross-tenant leak. It is a
   * no-op when `allowCrossTenant === true`, when `loaded` is `null`, when either
   * side has a `null`/`undefined` tenant (global / non-tenant-scoped models),
   * and when both sides share the same tenant (Issue #1321).
   *
   * `loaded` may be a single related object or an array (oneToMany / manyToMany);
   * arrays are validated per item. This runs on both fresh loads and cache hits,
   * so a cache populated by an eager `include` load — or by a prior
   * `allowCrossTenant` load — cannot leak cross-tenant data through a later
   * guarded call.
   *
   * @param loaded - The loaded related object, or array of objects.
   * @param fieldName - The relationship field name (for error context).
   * @param allowCrossTenant - When exactly `true`, bypasses the guard entirely.
   */
  private assertRelatedTenant(
    loaded: unknown,
    fieldName: string,
    allowCrossTenant?: boolean,
  ): void {
    // Strict `=== true`: only the documented opt-in bypasses the guard, never an
    // incidental truthy value passed from untyped JS callers.
    if (allowCrossTenant === true || loaded == null) {
      return;
    }

    if (Array.isArray(loaded)) {
      for (const item of loaded) {
        this.assertRelatedTenant(item, fieldName, allowCrossTenant);
      }
      return;
    }

    const sourceTenantId = (this as { tenantId?: unknown }).tenantId;
    const targetTenantId = (loaded as { tenantId?: unknown }).tenantId;

    if (
      sourceTenantId != null &&
      targetTenantId != null &&
      sourceTenantId !== targetTenantId
    ) {
      throw TenantIsolationError.crossTenantReference({
        sourceClass: this.constructor.name,
        fieldName,
        sourceTenantId: String(sourceTenantId),
        targetClass: (loaded as { constructor?: { name?: string } })
          ?.constructor?.name,
        targetTenantId: String(targetTenantId),
      });
    }
  }

  /**
   * Load related objects for oneToMany or manyToMany fields (lazy loading)
   *
   * Loads all related objects from the database. For oneToMany, queries by
   * the inverse foreign key. For manyToMany, queries through the join table.
   *
   * Enforces tenant isolation per item: if this object and a loaded target both
   * carry a non-null `tenantId` that differ, a {@link TenantIsolationError} is
   * thrown (unless `opts.allowCrossTenant` is set). The check is a no-op for
   * global/null-tenant models and same-tenant loads, so it only catches genuine
   * cross-tenant leaks (Issue #1321).
   *
   * @param fieldName - Name of the oneToMany or manyToMany field
   * @param opts - Optional loader options; see {@link LoadRelatedOptions}
   * @returns Promise resolving to array of related objects
   * @throws {RuntimeError} If the field is not a relationship or not implemented
   * @throws {TenantIsolationError} If any loaded item belongs to a different,
   *   non-null tenant and `opts.allowCrossTenant` is not set
   * @example
   * ```typescript
   * // Given: class Customer with orders = oneToMany(Order)
   * const orders = await customer.loadRelatedMany('orders');
   * console.log(`${orders.length} orders found`);
   * ```
   */
  // Polymorphic related objects; concrete type is caller-known (see loadRelated).
  // Documented S4 #1579 leaf.
  public async loadRelatedMany(
    fieldName: string,
    opts?: LoadRelatedOptions,
    // biome-ignore lint/suspicious/noExplicitAny: polymorphic related objects whose concrete type is caller-known (see loadRelated). S4 #1579.
  ): Promise<any[]> {
    // Check if already loaded
    if (this.hasCurrentRelationship(fieldName)) {
      const cached = this._loadedRelationships.get(fieldName);
      // Re-validate cached targets: a cache populated by an eager `include`
      // load (or a prior allowCrossTenant load) must not leak cross-tenant data
      // through a later guarded call (Issue #1321).
      this.assertRelatedTenant(cached, fieldName, opts?.allowCrossTenant);
      // The many-cache is only ever populated below with a SmrtObject[], so
      // this reasserts the value's known shape at the boundary.
      return cached as SmrtObject[];
    }

    // Ensure manifest is loaded for external packages before accessing relationships
    // This is critical for cross-package relationship resolution (Issue #746)
    await ObjectRegistry.ensureManifestLoaded(this.getResolvedQualifiedName());

    // Get relationship metadata from ObjectRegistry
    const relationships = ObjectRegistry.getRelationships(
      this.getResolvedQualifiedName(),
    );
    const relationship = relationships.find((r) => r.fieldName === fieldName);

    if (!relationship) {
      throw RuntimeError.invalidState(
        `Field ${fieldName} is not a relationship on ${this.constructor.name}`,
        { fieldName, className: this.constructor.name },
      );
    }

    if (relationship.type === 'oneToMany') {
      const targetName = await resolveRelationshipTargetName(relationship);
      const inverseForeignKey = resolveOneToManyInverse(
        this.getResolvedQualifiedName(),
        relationship,
        targetName,
      );
      const collection = await ObjectRegistry.getCollection(
        targetName,
        this.options,
      );

      // Query using the inverse foreign key
      const relatedObjects = await collection.list({
        where: { [inverseForeignKey.fieldName]: this.id },
      });

      // Enforce tenant isolation per item before caching (Issue #1321).
      this.assertRelatedTenant(
        relatedObjects,
        fieldName,
        opts?.allowCrossTenant,
      );

      // Cache the loaded objects
      this._loadedRelationships.set(fieldName, relatedObjects);
      return relatedObjects;
    }

    if (relationship.type === 'manyToMany') {
      const { through, sourceColumn, targetColumn, targetClassName } =
        await this.resolveManyToManyJoin(fieldName, relationship);

      if (!this.id) {
        // No id yet — there can't be any join rows pointing at this instance.
        this._loadedRelationships.set(fieldName, []);
        return [];
      }

      await this.verifyStorageReady();

      // Normalize native DuckDB UUIDs in the data-bearing query, before
      // relationship IDs reach the string-only hydration boundary.
      const targetProjection = this.isNativeDuckDb()
        ? `CAST("${targetColumn}" AS VARCHAR) AS "${targetColumn}"`
        : `"${targetColumn}"`;
      const junctionRows = await this.db.query(
        `SELECT ${targetProjection} FROM "${through}" WHERE "${sourceColumn}" = ?`,
        [this.id],
      );

      const targetIds = junctionRows.rows
        .map((row: Record<string, unknown>) => row[targetColumn])
        .filter(
          (id: unknown): id is string =>
            typeof id === 'string' && id.length > 0,
        );

      if (targetIds.length === 0) {
        this._loadedRelationships.set(fieldName, []);
        return [];
      }

      const targetCollection = await ObjectRegistry.getCollection(
        targetClassName,
        this.options,
      );
      const targetObjects = await targetCollection.list({
        where: { 'id in': targetIds },
      });

      // Enforce tenant isolation per item before caching (Issue #1321).
      this.assertRelatedTenant(
        targetObjects,
        fieldName,
        opts?.allowCrossTenant,
      );

      this._loadedRelationships.set(fieldName, targetObjects);
      return targetObjects;
    }

    throw RuntimeError.invalidState(
      `Field ${fieldName} is not a oneToMany or manyToMany relationship`,
      { fieldName, type: relationship.type },
    );
  }

  /**
   * Resolves the junction-table coordinates for a manyToMany relationship.
   *
   * Discovers `through`, source-side column, and target-side column from the
   * registered field metadata. Falls back to convention (`<class>_id`) when
   * `sourceKey` / `targetKey` are not explicitly set.
   */
  protected async resolveManyToManyJoin(
    fieldName: string,
    relationship: import('./registry').RelationshipMetadata,
  ): Promise<{
    through: string;
    sourceColumn: string;
    targetColumn: string;
    targetClassName: string;
  }> {
    const targetName = await resolveRelationshipTargetName(relationship);
    const opts: Record<string, unknown> = relationship.options || {};
    // `_meta` is an open metadata bag whose junction keys are read positionally
    // through `??` fallbacks; narrow it to an indexable view once here.
    const optsMeta =
      opts._meta && typeof opts._meta === 'object'
        ? (opts._meta as Record<string, unknown>)
        : undefined;

    const through = opts.through ?? optsMeta?.through;
    if (!through) {
      throw RuntimeError.invalidState(
        `manyToMany field ${fieldName} on ${relationship.sourceClass} is missing the 'through' join table name`,
        { fieldName, type: 'manyToMany' },
      );
    }

    // For cross-package qualified targets, derive the simple name for column conventions
    const targetSimpleName = relationship.targetClass.includes(':')
      ? (relationship.targetClass.split(':').pop() ?? relationship.targetClass)
      : relationship.targetClass;
    const sourceSimpleName = relationship.sourceClass.includes(':')
      ? (relationship.sourceClass.split(':').pop() ?? relationship.sourceClass)
      : relationship.sourceClass;

    const sourceColumn =
      opts.sourceKey ??
      optsMeta?.sourceKey ??
      `${toSnakeCase(sourceSimpleName)}_id`;
    const targetColumn =
      opts.targetKey ??
      optsMeta?.targetKey ??
      `${toSnakeCase(targetSimpleName)}_id`;

    return {
      through: String(through),
      sourceColumn: String(sourceColumn),
      targetColumn: String(targetColumn),
      targetClassName: targetName,
    };
  }

  /**
   * Get a related object, loading it if not already loaded
   *
   * Convenience method that checks if the relationship is loaded and
   * loads it if necessary. Automatically detects foreignKey vs oneToMany/manyToMany.
   *
   * Tenant isolation is enforced by the underlying loaders; see
   * {@link loadRelated} and {@link loadRelatedMany}.
   *
   * @param fieldName - Name of the relationship field
   * @param opts - Optional loader options; see {@link LoadRelatedOptions}
   * @returns Promise resolving to the related object(s)
   * @throws {TenantIsolationError} If a loaded target belongs to a different,
   *   non-null tenant and `opts.allowCrossTenant` is not set
   * @example
   * ```typescript
   * // Loads customer if not already loaded
   * const customer = await order.getRelated('customerId');
   *
   * // Loads orders if not already loaded
   * const orders = await customer.getRelated('orders');
   * ```
   */
  // Polymorphic related object(s); concrete type is caller-known (see
  // loadRelated). Documented S4 #1579 leaf.
  public async getRelated(
    fieldName: string,
    opts?: LoadRelatedOptions,
    // biome-ignore lint/suspicious/noExplicitAny: polymorphic related object(s) whose concrete type is caller-known (see loadRelated). S4 #1579.
  ): Promise<any> {
    if (this.hasCurrentRelationship(fieldName)) {
      const cached = this._loadedRelationships.get(fieldName);
      // Re-validate cached targets so an eager `include` load cannot leak
      // cross-tenant data through this convenience accessor (Issue #1321).
      this.assertRelatedTenant(cached, fieldName, opts?.allowCrossTenant);
      // The cache holds what loadRelated()/loadRelatedMany() stored for this
      // field; reassert that known shape at the boundary.
      return cached as SmrtObject | SmrtObject[] | null;
    }

    // Ensure manifest is loaded for external packages before accessing relationships
    // This is critical for cross-package relationship resolution (Issue #746)
    await ObjectRegistry.ensureManifestLoaded(this.getResolvedQualifiedName());

    // Determine relationship type
    const relationships = ObjectRegistry.getRelationships(
      this.getResolvedQualifiedName(),
    );
    const relationship = relationships.find((r) => r.fieldName === fieldName);

    if (!relationship) {
      throw RuntimeError.invalidState(
        `Field ${fieldName} is not a relationship on ${this.constructor.name}`,
        { fieldName, className: this.constructor.name },
      );
    }

    // Load based on relationship type
    if (
      relationship.type === 'foreignKey' ||
      relationship.type === 'crossPackageRef'
    ) {
      return this.loadRelated(fieldName, opts);
    }

    return this.loadRelatedMany(fieldName, opts);
  }

  /**
   * Get available AI-callable tools for this object
   *
   * Returns the pre-generated tool definitions from the manifest.
   * Tools are generated at build time based on the @smrt decorator's AI config.
   *
   * @returns Array of AITool definitions for LLM function calling
   * @example
   * ```typescript
   * const tools = document.getAvailableTools();
   * console.log(`${tools.length} AI-callable methods available`);
   * ```
   */
  public getAvailableTools(): AITool[] {
    const classInfo =
      this.getRegisteredClassInfo() ??
      ObjectRegistry.getClass(this.getResolvedQualifiedName());
    return classInfo?.tools || [];
  }

  /**
   * Execute a tool call from AI on this object instance
   *
   * Validates the tool call against allowed methods and executes it with
   * proper error handling and timing.
   *
   * @param toolCall - Tool call from AI response
   * @returns Promise resolving to the tool call result
   * @example
   * ```typescript
   * const toolCall = {
   *   id: 'call_123',
   *   type: 'function',
   *   function: {
   *     name: 'analyze',
   *     arguments: '{"type": "detailed"}'
   *   }
   * };
   *
   * const result = await document.executeToolCall(toolCall);
   * console.log(result.success ? result.result : result.error);
   * ```
   */
  public async executeToolCall(toolCall: ToolCall): Promise<ToolCallResult> {
    const tools = this.getAvailableTools();
    const allowedMethods = tools.map((tool) => tool.function.name);

    return executeToolCallInternal(this, toolCall, allowedMethods);
  }

  /**
   * Stores a named value in the `_smrt_contexts` system table, scoped to this object.
   *
   * Context entries are keyed by `(owner_class, owner_id, scope, key, version)` and
   * support an optional `confidence` score (0–1, default 1.0) for learned patterns.
   * Calling `remember()` with the same scope+key upserts the existing entry.
   *
   * Requires `initialize()` to have been called (needs `this.systemDb`).
   *
   * @param options.id - Optional explicit ID for the context entry (auto-generated if omitted)
   * @param options.scope - Hierarchical path scoping the context (e.g. `'parser/example.com'`)
   * @param options.key - Lookup key within the scope (e.g. a normalized URL)
   * @param options.value - Any JSON-serializable value to store
   * @param options.metadata - Optional additional JSON metadata
   * @param options.confidence - Confidence score (0–1, default 1.0)
   * @param options.version - Schema version for the stored value (default 1)
   * @param options.expiresAt - Optional expiry timestamp stored on the row.
   *   Storage only: {@link recall} and {@link recallAll} do **not** filter on it,
   *   so an expired entry is still returned. Callers that need primitive expiry
   *   semantics should include the expiry in the stored value and enforce it before
   *   use, or use `LearningMemory`, which filters expired rows through a public API.
   * @returns Promise that resolves when the context is stored
   * @throws Error if `initialize()` has not been called
   *
   * @example
   * ```typescript
   * await agent.remember({
   *   scope: 'parser/example.com',
   *   key: normalizedUrl,
   *   value: { patterns: ['regex1', 'regex2'] },
   *   confidence: 0.9,
   * });
   * ```
   *
   * @see {@link recall} to retrieve a single entry
   * @see {@link recallAll} to retrieve all entries in a scope
   * @see {@link forget} to delete a specific entry
   */
  public async remember(options: {
    id?: string;
    scope: string;
    key: string;
    value: unknown;
    metadata?: unknown;
    confidence?: number;
    version?: number;
    expiresAt?: Date;
  }): Promise<void> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    const id = options.id || crypto.randomUUID();
    const now = new Date();

    // Ensure the object has an ID - generate one if it doesn't exist
    if (!this.id) {
      this._id = crypto.randomUUID();
    }

    await this.systemDb.upsert(
      '_smrt_contexts',
      ['owner_class', 'owner_id', 'scope', 'key', 'version'],
      {
        id,
        owner_class: this._className,
        owner_id: this.id,
        scope: options.scope,
        key: options.key,
        value: JSON.stringify(options.value),
        metadata: options.metadata ? JSON.stringify(options.metadata) : null,
        version: options.version ?? 1,
        confidence: options.confidence ?? 1.0,
        created_at: now,
        updated_at: now,
        last_used_at: now,
        expires_at: options.expiresAt ?? null,
      },
    );
  }

  /**
   * Retrieves a single remembered context value for this object.
   *
   * Looks up the most recent (highest confidence, then highest version) entry
   * matching `(owner_class, owner_id, scope, key)`. Returns the JSON-parsed value
   * or `null` if no matching entry exists.
   *
   * When `includeAncestors: true`, walks up the scope hierarchy by progressively
   * removing the last path segment (e.g. `'a/b/c'` → `'a/b'` → `'a'` → `'global'`)
   * until a match is found.
   *
   * Expiry is **not** applied here: a row whose `expires_at` has already passed is
   * still returned. `expiresAt` is caller-managed metadata (see {@link remember}).
   *
   * @param options.scope - Scope path to search (e.g. `'parser/example.com/article'`)
   * @param options.key - Lookup key within the scope
   * @param options.includeAncestors - If `true`, fall back to parent scopes (default `false`)
   * @param options.minConfidence - Only return entries at or above this confidence (0–1)
   * @returns The stored value (parsed from JSON), or `null` if not found
   * @throws Error if `initialize()` has not been called
   *
   * @example
   * ```typescript
   * const strategy = await agent.recall({
   *   scope: 'parser/example.com/article',
   *   key: normalizedUrl,
   *   includeAncestors: true,
   *   minConfidence: 0.6,
   * });
   * ```
   *
   * @see {@link remember} to store a context entry
   * @see {@link recallAll} to retrieve all entries in a scope
   */
  public async recall(options: {
    scope: string;
    key: string;
    includeAncestors?: boolean;
    minConfidence?: number;
  }): Promise<unknown> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    // Use single() with template literals for custom SQL query
    let result: Record<string, unknown> | null;
    if (options.minConfidence !== undefined) {
      result = await this.systemDb.single`
        SELECT value, confidence
        FROM _smrt_contexts
        WHERE owner_class = ${this._className}
          AND owner_id = ${this.id}
          AND scope = ${options.scope}
          AND key = ${options.key}
          AND confidence >= ${options.minConfidence}
        ORDER BY confidence DESC, version DESC
        LIMIT 1
      `;
    } else {
      result = await this.systemDb.single`
        SELECT value, confidence
        FROM _smrt_contexts
        WHERE owner_class = ${this._className}
          AND owner_id = ${this.id}
          AND scope = ${options.scope}
          AND key = ${options.key}
        ORDER BY confidence DESC, version DESC
        LIMIT 1
      `;
    }

    if (result) {
      // Guard against a corrupted _smrt_contexts row: a single malformed value
      // must not throw an uncaught SyntaxError out of recall(). Treat it as a
      // miss and continue to the ancestor fallback (#1378).
      try {
        return JSON.parse(String(result.value));
      } catch (error) {
        logger.warn('Skipping corrupted _smrt_contexts value in recall()', {
          ownerClass: this._className,
          ownerId: this.id,
          scope: options.scope,
          key: options.key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Hierarchical fallback to parent scopes
    if (options.includeAncestors) {
      const scopeParts = options.scope.split('/');
      while (scopeParts.length > 0) {
        scopeParts.pop();
        const parentScope = scopeParts.join('/') || 'global';

        const parentResult = await this.recall({
          ...options,
          scope: parentScope,
          includeAncestors: false,
        });

        if (parentResult) return parentResult;
      }
    }

    return null;
  }

  /**
   * Retrieves all remembered context entries for this object in a scope.
   *
   * Returns a `Map<key, value>` for every entry owned by this object that matches
   * the scope and optional filters. When `includeDescendants: true`, a LIKE query
   * (`scope%`) matches the scope itself and all child scopes.
   *
   * Expiry is **not** applied here either: expired rows are included in the result
   * (see {@link remember}).
   *
   * @param options.scope - Optional scope path filter; omit to retrieve all scopes
   * @param options.includeDescendants - If `true`, match `scope` and all child scopes (default `false`)
   * @param options.minConfidence - Only include entries at or above this confidence (0–1)
   * @returns `Map<string, any>` of key → JSON-parsed value pairs
   * @throws Error if `initialize()` has not been called
   *
   * @example
   * ```typescript
   * const strategies = await agent.recallAll({
   *   scope: 'parser/example.com',
   *   minConfidence: 0.5,
   * });
   * for (const [url, pattern] of strategies) {
   *   console.log(`Cached pattern for ${url}:`, pattern);
   * }
   * ```
   *
   * @see {@link recall} to retrieve a single entry by key
   * @see {@link forgetScope} to delete all entries in a scope
   */
  public async recallAll(
    options: {
      scope?: string;
      includeDescendants?: boolean;
      minConfidence?: number;
    } = {},
  ): Promise<Map<string, unknown>> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    const results = new Map<string, unknown>();

    // Build where clause for db.list()
    const where: Record<string, unknown> = {
      owner_class: this._className,
      owner_id: this.id,
    };

    if (options.scope) {
      if (options.includeDescendants) {
        // Use LIKE pattern to match scope and all descendants
        // Pattern 'scope%' matches both 'scope' and 'scope/child'
        where['scope like'] = `${options.scope}%`;
      } else {
        where.scope = options.scope;
      }
    }

    if (options.minConfidence !== undefined) {
      where['confidence >='] = options.minConfidence;
    }

    const rows = await this.systemDb.list('_smrt_contexts', where);

    for (const row of rows) {
      // Skip a corrupted row rather than aborting the whole recallAll() (#1378).
      try {
        results.set(row.key, JSON.parse(row.value));
      } catch (error) {
        logger.warn('Skipping corrupted _smrt_contexts value in recallAll()', {
          ownerClass: this._className,
          ownerId: this.id,
          scope: options.scope,
          key: row.key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return results;
  }

  /**
   * Deletes a specific remembered context entry for this object.
   *
   * Removes the entry matching `(owner_class, owner_id, scope, key)`. A no-op
   * if the entry does not exist.
   *
   * @param options.scope - Scope path of the entry to delete
   * @param options.key - Key of the entry to delete
   * @returns Promise that resolves when the entry is deleted
   * @throws Error if `initialize()` has not been called
   *
   * @example
   * ```typescript
   * await agent.forget({ scope: 'parser/example.com', key: normalizedUrl });
   * ```
   *
   * @see {@link forgetScope} to delete all entries in a scope at once
   * @see {@link remember} to store a context entry
   */
  public async forget(options: { scope: string; key: string }): Promise<void> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    await this.systemDb.delete('_smrt_contexts', {
      owner_class: this._className,
      owner_id: this.id,
      scope: options.scope,
      key: options.key,
    });
  }

  /**
   * Deletes all remembered context entries in a scope for this object.
   *
   * When `includeDescendants: true`, uses a LIKE query (`scope%`) that matches
   * the scope itself and all child scopes (e.g. `'parser/example.com'` also
   * deletes `'parser/example.com/article'`).
   *
   * @param options.scope - Scope path to clear
   * @param options.includeDescendants - If `true`, also delete all child scopes (default `false`)
   * @returns Number of context entries deleted
   * @throws Error if `initialize()` has not been called
   *
   * @example
   * ```typescript
   * const count = await agent.forgetScope({
   *   scope: 'parser/example.com',
   *   includeDescendants: true,
   * });
   * console.log(`Cleared ${count} cached strategies`);
   * ```
   *
   * @see {@link forget} to delete a single entry by key
   * @see {@link recallAll} to bulk-retrieve before clearing
   */
  public async forgetScope(options: {
    scope: string;
    includeDescendants?: boolean;
  }): Promise<number> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    // Build where clause for db.delete()
    const where: Record<string, unknown> = {
      owner_class: this._className,
      owner_id: this.id,
    };

    if (options.includeDescendants) {
      // Use LIKE pattern to match scope and all descendants
      where['scope like'] = `${options.scope}%`;
    } else {
      where.scope = options.scope;
    }

    const result = await this.systemDb.delete('_smrt_contexts', where);
    return result.affected || 0;
  }

  // ============================================================================
  // Embedding Methods for Semantic Search
  // ============================================================================

  /**
   * Generate embeddings for configured fields
   *
   * Creates embedding vectors for fields configured in the @smrt decorator
   * and stores them in the _smrt_embeddings system table. Uses content hashing
   * to detect changes and avoid regenerating unchanged content.
   *
   * @param options - Generation options
   * @returns Promise that resolves when embeddings are generated
   * @throws Error if no embedding configuration or database not initialized
   *
   * @example
   * ```typescript
   * // Generate embeddings for all configured fields
   * await article.generateEmbeddings();
   *
   * // Generate only for specific fields
   * await article.generateEmbeddings({ fields: ['title'] });
   *
   * // Force regeneration (ignore content hash)
   * await article.generateEmbeddings({ force: true });
   * ```
   */
  public async generateEmbeddings(
    options: GenerateEmbeddingsOptions = {},
  ): Promise<void> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    if (!this.id) {
      throw new Error('Object must have an ID before generating embeddings.');
    }

    // Get embedding configuration for this class.
    // Known limitation (#1579, won't-fix): keyed by the *simple* runtime class
    // name (`this.constructor.name`), so two classes with the same simple name
    // in different packages but different embeddings config could collide
    // (R5-canon). Unlike relationship I/O, this config lookup still uses the
    // legacy simple-name key. Accepted as low-risk: duplicate simple class
    // names carrying *different* embeddings config is rare, and switching to
    // qualified names would need consistent instance→qualified-name resolution
    // across STI and non-STI, a coordinated change beyond this config lookup.
    const objectClassName = this.getResolvedClassName();
    const config =
      ObjectRegistry.resolveEmbeddingConfig(this.getResolvedQualifiedName()) ??
      ObjectRegistry.resolveEmbeddingConfig(objectClassName);
    if (!config) {
      throw new Error(
        `No embedding configuration found for ${objectClassName}. ` +
          `Add embeddings config to the @smrt() decorator.`,
      );
    }

    // Determine which fields to process
    const fieldsToProcess = options.fields || config.fields;
    const provider = options.provider || config.provider;
    const aiClient = await this.getOptionalAiClient();

    // Create embedding provider
    const embeddingProvider = new EmbeddingProvider(
      {
        dimensions: config.dimensions,
        provider,
        localModel: config.localModel,
        aiModel: config.aiModel,
        fallbackToAI: config.fallbackToAI,
      },
      aiClient,
    );

    // Resolve vector capabilities for native storage
    const projectConfig = ObjectRegistry.getProjectEmbeddingConfig();
    const vector =
      projectConfig?.storage === 'native' ? this.systemDb.vector : undefined;

    // Process each field
    for (const fieldName of fieldsToProcess) {
      const content = this.getPropertyValue(fieldName);
      if (!content || typeof content !== 'string') {
        continue; // Skip empty or non-string fields
      }

      // Check content hash to avoid regenerating unchanged content
      const contentHash = ContentHasher.hash(content);

      if (!options.force) {
        const existing = await EmbeddingStorage.get(
          this.systemDb,
          objectClassName,
          this.id,
          fieldName,
          embeddingProvider.getModelName(),
        );

        if (existing && existing.content_hash === contentHash) {
          continue; // Content unchanged, skip regeneration
        }
      }

      // Generate embedding
      const embeddings = await embeddingProvider.embed(content);
      const embedding = embeddings[0];

      // Store embedding (with optional native vector storage)
      await EmbeddingStorage.upsert(
        this.systemDb,
        {
          objectClass: objectClassName,
          objectId: this.id,
          fieldName,
          contentHash,
          embedding,
          model: embeddingProvider.getModelName(),
          dimensions: config.dimensions,
          provider,
        },
        vector,
      );
    }

    // Handle combined field if configured
    if (config.combinedField) {
      const { name, template } = config.combinedField;

      // Build combined content from template
      let combinedContent = template;
      for (const fieldName of config.fields) {
        const value = this.getPropertyValue(fieldName) || '';
        combinedContent = combinedContent.replace(
          new RegExp(`\\{${fieldName}\\}`, 'g'),
          String(value),
        );
      }

      if (combinedContent.trim()) {
        const contentHash = ContentHasher.hash(combinedContent);

        if (!options.force) {
          const existing = await EmbeddingStorage.get(
            this.systemDb,
            objectClassName,
            this.id,
            name,
            embeddingProvider.getModelName(),
          );

          if (existing && existing.content_hash === contentHash) {
            return; // Combined content unchanged
          }
        }

        const embeddings = await embeddingProvider.embed(combinedContent);
        const embedding = embeddings[0];

        await EmbeddingStorage.upsert(
          this.systemDb,
          {
            objectClass: objectClassName,
            objectId: this.id,
            fieldName: name,
            contentHash,
            embedding,
            model: embeddingProvider.getModelName(),
            dimensions: config.dimensions,
            provider,
          },
          vector,
        );
      }
    }
  }

  /**
   * Get stored embedding for a field
   *
   * Retrieves the embedding vector for a specific field from storage.
   * Returns null if no embedding exists for the field.
   *
   * @param fieldName - Name of the field to get embedding for
   * @param model - Optional model name (defaults to configured model)
   * @returns Promise resolving to embedding vector or null
   *
   * @example
   * ```typescript
   * const embedding = await article.getEmbedding('title');
   * if (embedding) {
   *   console.log(`Embedding has ${embedding.length} dimensions`);
   * }
   * ```
   */
  public async getEmbedding(
    fieldName: string,
    model?: string,
  ): Promise<number[] | null> {
    if (!this.systemDb) {
      throw new Error('Database not initialized. Call initialize() first.');
    }

    if (!this.id) {
      return null;
    }

    const objectClassName = this.getResolvedClassName();
    // Determine model name using EmbeddingProvider for consistency with generateEmbeddings()
    let modelName = model;
    if (!modelName) {
      const config =
        ObjectRegistry.resolveEmbeddingConfig(
          this.getResolvedQualifiedName(),
        ) ?? ObjectRegistry.resolveEmbeddingConfig(objectClassName);
      if (config) {
        const aiClient = await this.getOptionalAiClient();
        // Create EmbeddingProvider to get consistent model name
        const provider = new EmbeddingProvider(
          {
            dimensions: config.dimensions,
            provider: config.provider,
            localModel: config.localModel,
            aiModel: config.aiModel,
            fallbackToAI: config.fallbackToAI,
          },
          aiClient,
        );
        modelName = provider.getModelName();
      } else {
        // Fallback to default
        modelName = 'Xenova/bge-base-en-v1.5';
      }
    }

    const stored = await EmbeddingStorage.get(
      this.systemDb,
      objectClassName,
      this.id,
      fieldName,
      modelName,
    );

    return stored?.embedding || null;
  }

  /**
   * Check if any embeddings are stale (content has changed)
   *
   * Compares content hashes of configured fields with stored embeddings
   * to determine if regeneration is needed.
   *
   * @returns Promise resolving to true if any embeddings are stale
   *
   * @example
   * ```typescript
   * if (await article.hasStaleEmbeddings()) {
   *   await article.generateEmbeddings();
   * }
   * ```
   */
  public async hasStaleEmbeddings(): Promise<boolean> {
    if (!this.systemDb || !this.id) {
      return false;
    }

    const objectClassName = this.getResolvedClassName();
    const config =
      ObjectRegistry.resolveEmbeddingConfig(this.getResolvedQualifiedName()) ??
      ObjectRegistry.resolveEmbeddingConfig(objectClassName);
    if (!config) {
      return false;
    }

    const aiClient = await this.getOptionalAiClient();
    const embeddingProvider = new EmbeddingProvider(
      {
        dimensions: config.dimensions,
        provider: config.provider,
        localModel: config.localModel,
        aiModel: config.aiModel,
        fallbackToAI: config.fallbackToAI,
      },
      aiClient,
    );
    const modelName = embeddingProvider.getModelName();

    // Get stored embeddings for this object
    const storedEmbeddings = await EmbeddingStorage.getForObject(
      this.systemDb,
      objectClassName,
      this.id,
    );

    // Check each configured field
    for (const fieldName of config.fields) {
      const content = this.getPropertyValue(fieldName);
      if (!content || typeof content !== 'string') {
        continue;
      }

      const currentHash = ContentHasher.hash(content);
      const stored = storedEmbeddings.find(
        (e) => e.field_name === fieldName && e.model === modelName,
      );

      if (!stored) {
        return true; // No embedding exists for the current provider/model
      }

      if (stored.content_hash !== currentHash) {
        return true; // Content has changed
      }
    }

    // Check combined field if configured
    if (config.combinedField) {
      let combinedContent = config.combinedField.template;
      for (const fieldName of config.fields) {
        const value = this.getPropertyValue(fieldName) || '';
        combinedContent = combinedContent.replace(
          new RegExp(`\\{${fieldName}\\}`, 'g'),
          String(value),
        );
      }

      const currentHash = ContentHasher.hash(combinedContent);
      const stored = storedEmbeddings.find(
        (e) =>
          e.field_name === config.combinedField?.name && e.model === modelName,
      );

      if (!stored || stored.content_hash !== currentHash) {
        return true;
      }
    }

    return false;
  }

  /**
   * Clear all embeddings for this object
   *
   * Removes all stored embeddings from the _smrt_embeddings table.
   * Useful when deleting objects or resetting embedding state.
   *
   * @returns Promise that resolves when embeddings are cleared
   *
   * @example
   * ```typescript
   * await article.clearEmbeddings();
   * ```
   */
  public async clearEmbeddings(): Promise<void> {
    if (!this.systemDb || !this.id) {
      return;
    }

    await EmbeddingStorage.deleteForObject(
      this.systemDb,
      this.getResolvedClassName(),
      this.id,
    );
  }
}
