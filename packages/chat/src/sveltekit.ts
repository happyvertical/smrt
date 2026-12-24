import type { AiRunBudget, AiRunContext } from '@happyvertical/smrt-core';
import type {
  AssistantSettings,
  EngineExecution,
} from '@happyvertical/smrt-inference';
import type { ResolvedPrompt } from '@happyvertical/smrt-prompts';
import {
  ASSISTANT_INTERFACE_MESSAGE_METADATA,
  type AssistantThreadContextScope,
  ownedAssistantContentKey,
  parseAssistantThreadContextScope,
  sanitizeAssistantThreadContextScope,
} from './interface-messages.js';
import {
  boundLocalOllamaChat,
  localOllamaContext,
} from './local-ollama-context.js';
import type {
  AssistantModelSelection,
  AssistantRunTypeOptions,
} from './tool-run-types.js';

export {
  type AssistantModelSelection,
  type AssistantRunTypeOptions,
  assertToolRunType,
  ToolRunTypeRefusal,
} from './tool-run-types.js';
export { resolveChatAssistantTier } from './turn-tracking.js';

import {
  executeAsPrincipal,
  PrincipalToolNotAllowedError,
} from '@happyvertical/smrt-agents';
import {
  createSqliteOwnerApprovalStore,
  isApprovalOwner,
  OwnerApprovalAuthority,
  OwnerApprovalError,
} from '@happyvertical/smrt-app-runtime';
import {
  type AssistantApprovalBridge,
  type AssistantApprovalPolicy,
  approvalIsStale,
  createAssistantApprovalBridge,
} from './assistant-approvals.js';
import { sendAgentReply } from './services/ChatService.js';
import {
  type DescribeAssistantTool,
  describeAssistantTool,
} from './tool-summary.js';
import {
  type AssistantTurnTracking,
  bindAssistantAI,
  chatAssistantSystemText,
  chatClientForTracking,
  getAssistantAiProvenance,
  resolveChatAssistantPrompt,
} from './turn-tracking.js';
/**
 * Mountable SvelteKit routes for the AssistantDock (#3368).
 *
 * One call serves everything the dock's HTTP transport
 * (`createAssistantHttpTransport` / `createSmrtAssistantTransport`) and HTTP
 * action client (`createAssistantHttpActionClient`) call:
 *
 * ```ts
 * // src/routes/api/assistant/[...path]/+server.ts
 * import { mountAssistantRoutes } from '@happyvertical/smrt-chat/sveltekit';
 * import { runtime } from '#lib/server/smrt.js';
 * export const { GET, POST } = mountAssistantRoutes({
 *   allowedTools: ['notes.read', 'notes.create'],
 *   runtime,
 * });
 * ```
 *
 * `ai` defaults to the `smrt.config` `ai` block (resolved per turn through
 * `@happyvertical/smrt-config`); `allowedTools` alone offers the manifest
 * operations it names; `runtime` supplies the per-request database and the
 * streamed turn's own database lifetime (`db` may instead be a per-request
 * resolver).
 *
 *   GET  threads                        member-scoped thread list
 *   POST threads                        { title } → { thread }
 *   GET  threads/:id/messages           member-scoped, chronological
 *   POST threads/:id/messages           { content, clientRequestId, ... } → SSE turn
 *   POST threads/:id/resume             { continuationId, results, ... } → SSE turn
 *   POST attachments                    multipart `file` (host storage only)
 *   POST actions/preview | actions/apply  DataSurfaceActionWireRequest → { result }
 *
 * Trust boundary: the principal comes from SvelteKit `event.locals` (as
 * populated by `createSessionHandler` from `@happyvertical/smrt-users/sveltekit`)
 * or an injected resolver — never from a header, hostname or request body.
 * Every actor gets ONE assistant `AgentSession` per tenant (keyed, so it never
 * reuses another feature's session); threads are readable and writable only
 * when they live in that session's room. Reads never create anything. Model
 * tools run under `executeAsPrincipal` (inside `runToolLoop`) with a
 * fail-closed allow-list: no `allowedTools` means no tools.
 *
 * Server-only: imports no Svelte or browser code.
 *
 * @packageDocumentation
 */

import './__smrt-register__.js';

import type { AIInterface, AIMessage } from '@happyvertical/ai';
import type {
  PrincipalAuditSink,
  PrincipalTool,
} from '@happyvertical/smrt-agents';
import type { DataSurfaceActionAdapter } from '@happyvertical/smrt-agents/server';
import {
  AIProviderNotConfiguredError,
  getConfig,
  loadConfig,
  toAIClientOptions,
} from '@happyvertical/smrt-config';
import {
  type AiUsageRecorder,
  createAiUsageRecorder,
  createTrackedAiClient,
  inferenceTargetKind,
  ObjectRegistry,
  resolveDatabase,
  resolveInferenceTarget,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import { getCurrentTenant, withTenant } from '@happyvertical/smrt-tenancy';
import {
  getCurrentSessionPermissionContext,
  getRequestScopedDatabase,
  PermissionResolver,
} from '@happyvertical/smrt-users';
import { chatUnavailableBody, chatUnconfiguredBody } from './ai-unavailable.js';
import {
  ASSISTANT_TURN_GENERIC_ERROR,
  type AssistantContinuationStore,
  type AssistantTurnErrorLogger,
  type AssistantTurnState,
  AssistantTurnUserError,
  type AuthoredToolReply,
  createAssistantTurnResponse,
  createSessionContinuationStore,
  DEFAULT_CONTINUATION_TTL_MS,
  type ProviderErrorFallback,
  runAssistantTurn,
} from './assistant-turn.js';
import type {
  AssistantApprovalWaiter,
  AssistantTurnDriver,
} from './assistant-turn-driver.js';

export type * from './assistant-turn-driver.js';
export {
  type AssistantService,
  configuredServiceConnection,
} from './configured-service.js';
export { bindAssistantAI } from './turn-tracking.js';

import type {
  AssistantApprovalView,
  AssistantTurnEvent,
} from './assistant-turn-events.js';
import { MAX_CHAT_STREAM_CONTENT_LENGTH } from './chat-stream.js';
import {
  type AssistantService,
  configuredServiceConnection,
} from './configured-service.js';
import type { AgentSession } from './models/AgentSession.js';
import type { ChatMessage } from './models/ChatMessage.js';
import type { ChatThread } from './models/ChatThread.js';
import {
  ChatClientRequestConflictError,
  type ChatClientRequestOutcome,
  type ChatMessageAttachment,
  ChatService,
  clientRequestMessageId,
} from './services/ChatService.js';
import {
  buildManifestToolCatalog,
  type ClientToolResultInput,
  FALLBACK_HISTORY_PLACEHOLDER,
  invokeManifestTool,
  isFallbackReply,
  MAX_CLIENT_TOOL_RESULT_CHARS,
  MAX_CLIENT_TOOLS,
  type ManifestTool,
  sanitizeClientToolDeclarations,
  type ToolInvocation,
  type ToolLoopUsage,
} from './tool-loop.js';
import type { ChatMessageRole } from './types.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** The slice of a SvelteKit `RequestEvent` these handlers read. */
export interface AssistantRouteEvent {
  request: Request;
  url: URL;
  params?: Partial<Record<string, string>>;
  locals?: unknown;
}

/** A SvelteKit `+server.ts` handler with no `@sveltejs/kit` dependency. */
export type AssistantRouteHandler = (
  event: AssistantRouteEvent,
) => Promise<Response>;

/** The authenticated caller, resolved server-side. */
export interface AssistantPrincipal {
  /** The user whose live permissions bound every tool call (`runAsUserId`). */
  userId: string;
  /** The user's Profile: the chat actor that owns the assistant session. */
  profileId: string;
  /** The active, session-authorized tenant. */
  tenantId: string;
  /** Optional permission snapshot; omitted resolves live permissions. */
  permissions?: string[];
}

/**
 * Resolves the caller. Return `null` for an unauthenticated request (401);
 * throw {@link AssistantRouteError} for any other refusal.
 */
export type AssistantPrincipalResolver = (
  event: AssistantRouteEvent,
) =>
  | AssistantPrincipal
  | null
  | undefined
  | Promise<AssistantPrincipal | null | undefined>;

/** What every per-request option callback receives. */
export interface AssistantRequestContext {
  /** Server-selected engine, tier, model and effort; never from request input. */
  selection?: AssistantModelSelection;
  event: AssistantRouteEvent;
  principal: AssistantPrincipal;
  /**
   * The client-supplied `context` object of a send or resume body (for
   * example the surfaces the page has mounted), validated to be a plain JSON
   * object of at most {@link MAX_ASSISTANT_REQUEST_CONTEXT_BYTES} bytes.
   * Present only on the callbacks of a send or resume; absent when the client
   * sent none. It is untrusted request input: use it to narrow, never to
   * grant.
   */
  requestContext?: Readonly<Record<string, unknown>>;
}

/** A value, or a per-request callback producing it. */
export type AssistantRouteValue<T> =
  | T
  | ((context: AssistantRequestContext) => T | Promise<T>);

/** A stored attachment, as the host's storage reports it. */
export interface AssistantAttachmentRecord {
  id: string;
  name: string;
  contentType: string;
  size: number;
  url?: string;
}

/**
 * Host-owned attachment storage. Without it, uploads and sends with
 * attachments are refused: the chat package stores no files.
 */
export interface AssistantAttachmentStorage {
  /** Store an upload for the principal and describe it. */
  upload(
    file: File,
    context: AssistantRequestContext,
  ): Promise<AssistantAttachmentRecord>;
  /**
   * Check that the references a send names belong to the principal and
   * return the records to store on the message, or `null` to refuse. The
   * references are request input: never trust their `url`/`size` as given.
   */
  verify(
    references: unknown[],
    context: AssistantRequestContext,
  ): Promise<AssistantAttachmentRecord[] | null>;
  /** Largest accepted upload, bytes. Default 10 MiB. */
  maxBytes?: number;
}

/** The two adapter calls the action routes make. */
export type AssistantActionAdapter = Pick<
  DataSurfaceActionAdapter,
  'preview' | 'apply'
>;

/** Selectable model, the same shape the dock's `ModelPicker` uses. */
export interface AssistantRouteModel {
  id: string;
  label?: string;
}

/**
 * The two application-runtime calls the routes use; the runtime from
 * `@happyvertical/smrt-app-runtime/sveltekit` satisfies it as is.
 */
export interface AssistantRouteRuntime {
  /** The request's database (its RLS transaction inside one). */
  databaseConfig(): SmrtClassOptions['db'];
  /**
   * Run `fn` as a principal: under `database-rls` in a fresh transaction
   * publishing that user, tenant and live permissions (capped to `scopes`;
   * omitted means no cap), which `databaseConfig()` returns inside `fn`.
   * `fn` receives the bound principal, whose `scopes` are the effective set.
   */
  runAsPrincipal<T>(
    principal: {
      readonly id: string;
      readonly tenantId: string;
      readonly scopes?: readonly string[];
    },
    fn: (bound: AssistantRouteBoundPrincipal) => Promise<T>,
  ): Promise<T>;
}

/** What {@link AssistantRouteRuntime.runAsPrincipal} hands its callback. */
export interface AssistantRouteBoundPrincipal {
  /** The effective permissions: live at bind time, capped to the scopes. */
  readonly scopes: readonly string[];
}

/** A host's trusted internal turn: see `internalTurn`. */
interface AssistantInternalTurn {
  userMessage: string;
  originMessageId?: string;
  step?: {
    /** The workflow run's context for this step (its run, db and fence). */
    parent: AiRunContext;
    /** The step's registered prompt, resolved by the host. */
    prompt: ResolvedPrompt;
    stepIndex?: number | null;
    name?: string | null;
  };
}

/** Options for {@link mountAssistantRoutes}. */
export interface MountAssistantRoutesOptions {
  deferWorkflowTurn?: AssistantRouteValue<boolean>;
  /**
   * Trusted detached turn binding (a host's workflow step), never a request
   * body flag. Does not author a user message. With `step`, the turn runs as
   * that workflow step: its `turn` run is a child of the workflow run (a
   * `handoff` event there, the parent's claim fence), and its calls are
   * tracked under the step's registered prompt, whose text follows the
   * host's system prompt.
   */
  internalTurn?(
    context: AssistantRequestContext,
  ):
    | AssistantInternalTurn
    | undefined
    | Promise<AssistantInternalTurn | undefined>;
  /**
   * Authenticated host selection of the turn's engine, tier, model and
   * effort (#5005); a request body model is never accepted with one.
   */
  resolveSelection?(
    context: AssistantRequestContext,
  ): Promise<AssistantModelSelection | undefined>;
  /** The owner's assistant settings; absent ones are on. */
  assistantSettings?(
    context: AssistantRequestContext,
  ): Promise<AssistantSettings | undefined>;
  /** The turn's budget, stored on its `turn` run and enforced by the loop. */
  turnBudget?: AssistantRouteValue<AiRunBudget | undefined>;
  /** Longest tool result kept in the conversation (characters). */
  toolResultChars?: AssistantRouteValue<number | undefined>;
  /** App tools limited to workflow runs, besides annotated ones. */
  workflowTools?: readonly string[];
  /** What the turn ran with and used; never stored on a message. */
  onExecution?(
    context: AssistantRequestContext,
    execution: EngineExecution,
  ): void;
  formatAssistantReply?(
    content: string,
    context: AssistantRequestContext,
  ): { content: string; metadata?: Record<string, unknown> };
  onWorkflowEscalation?(
    context: AssistantRequestContext,
    input: Parameters<
      NonNullable<AssistantRunTypeOptions['onWorkflowEscalation']>
    >[0],
  ): Promise<{ runId: string; message?: string }>;
  /** External loop; omitted uses the built-in model/tool loop. */
  turnDriver?: AssistantTurnDriver;
  /** Resolved once per send/resume, before writes. Undefined selects `turnDriver`. */
  resolveTurnDriver?: (
    context: AssistantRequestContext & { model?: string },
  ) =>
    | AssistantTurnDriver
    | undefined
    | Promise<AssistantTurnDriver | undefined>;
  /** C3 seam: host persists and waits for an owner decision; absent fails closed. */
  waitForApproval?: AssistantApprovalWaiter;
  /** Host authority override; default uses the runtime database and live owner membership. */
  approvals?: AssistantRouteValue<OwnerApprovalAuthority>;
  /** How long the default authority keeps a request open for the owner. */
  approvalTtlMs?: number;
  /**
   * Ids of earlier replies this turn's model must not be sent, such as ones a
   * model on this device wrote from something the owner has not shared online.
   * A fixed marker takes their place.
   */
  withheldReplies?(
    context: AssistantRequestContext,
    threadId: string,
    messages: readonly ChatMessage[],
  ): Promise<ReadonlySet<string>>;
  /** Shared non-thread tool continuations; the host binds original-principal executors. */
  approvalContinuations?: AssistantRouteValue<
    import('@happyvertical/smrt-app-runtime').OwnerApprovalContinuations
  >;
  approvalPolicy?: AssistantRouteValue<AssistantApprovalPolicy>;
  /**
   * The AI client, or a factory called once per turn. Omitted, each turn
   * builds a client from the principal's stored inference binding (#4756,
   * through core's `resolveInferenceTarget()`) over the `smrt.config` `ai`
   * block through the shared resolver (`resolveConfiguredAIProvider` →
   * `toAIClientOptions` → `getAI`), loading the config file first if nothing
   * has. A factory that
   * throws (including `AIProviderNotConfiguredError` when nothing is
   * configured) answers 503 before anything is written; the error goes to
   * `onError` only. Passing `ai` explicitly as `undefined`/`null` is a mount
   * error, not a fallback. A host returning a client it has already selected
   * and authorized for this request can use {@link bindAssistantAI}.
   */
  ai?:
    | Pick<AIInterface, 'chat'>
    | ((
        context: AssistantRequestContext & { model?: string },
      ) => Pick<AIInterface, 'chat'> | Promise<Pick<AIInterface, 'chat'>>);
  /**
   * Database for chat persistence, the tool catalog and the principal run:
   * a fixed value, or a resolver called once per request (and once more
   * inside a streamed turn's own database lifetime, see `runtime`). Default
   * with `runtime`: `() => runtime.databaseConfig()`.
   */
  db?: AssistantRouteValue<SmrtClassOptions['db']>;
  /**
   * The application runtime (`runtime` from
   * `@happyvertical/smrt-app-runtime/sveltekit`). A request inside an RLS
   * transaction (`database-rls`) ends, committing that transaction, when the
   * handler returns its streaming response, so a turn never keeps it: with
   * `runtime`, a streamed turn waits for the request's transaction to end and
   * then runs, persists its reply and records its outcome in its own
   * transaction for the same principal (`runtime.runAsPrincipal`). Without
   * it, such a turn runs to completion before the response is returned (the
   * events arrive at once, not incrementally). Outside an RLS transaction
   * (SQLite, the local profile) the turn streams as before either way.
   */
  runtime?: AssistantRouteRuntime;
  /** Default: {@link resolveAssistantPrincipalFromLocals}. */
  resolvePrincipal?: AssistantPrincipalResolver;
  /** The assistant's agent id (its `bot` profile slug). Default `smrt-assistant`. */
  agentId?: string;
  /**
   * Session key of the dock's `AgentSession`. Default
   * {@link ASSISTANT_DOCK_SESSION_KEY} (`assistant-dock`). A host whose
   * assistant threads already live in another session passes that session's
   * key to list and continue them: `null` adopts the person's unkeyed session
   * (what `ChatService.createAgentSession` opens without a `sessionKey`), a
   * string adopts the session stored under that key. Sessions are matched on
   * the key exactly, so a host changing it from the default stops seeing the
   * threads of the old key.
   */
  sessionKey?: string | null;
  systemPrompt?: AssistantRouteValue<string | undefined>;
  /**
   * Server tool allow-list, fail-closed: absent or empty offers NO tools.
   * Gates `extraTools`, `tools` and the data-surface action adapter. Without
   * `tools`, the route offers the manifest operations named here
   * (`buildManifestToolCatalog`), except names an `extraTools` entry serves.
   * A name nothing provides is a configuration error: at mount when its
   * collection is already registered, otherwise the turn answers 503 (the
   * check is skipped when `actions` is set, since action tools may be named).
   */
  allowedTools?: AssistantRouteValue<readonly string[]>;
  /** Server tools (e.g. `createDataSurfaceTools()`), narrowed by `allowedTools`. */
  extraTools?: AssistantRouteValue<readonly PrincipalTool[]>;
  /**
   * Manifest tools, narrowed by `allowedTools`. Omitted, they are built from
   * `allowedTools`; pass a value (even `[]`) to supply them yourself.
   */
  tools?: AssistantRouteValue<readonly ManifestTool[]>;
  /**
   * Browser tools the page may declare (exact names or `prefix*`). Empty
   * (the default) admits none.
   */
  clientToolAllowList?: readonly string[];
  /**
   * Where suspended turns wait. Default: the actor's assistant session
   * context (`createSessionContinuationStore`), re-read before every write.
   * A shared store must keep keys private to the session it is given.
   */
  continuations?: (
    context: AssistantRequestContext & { session: AgentSession },
  ) => AssistantContinuationStore;
  /** When set, a requested model must be listed; otherwise it is ignored. */
  models?: readonly AssistantRouteModel[];
  /** Model used when the request names none. */
  defaultModel?: string;
  maxSteps?: number;
  /** Repeated-call stop (see `AssistantTurnOptions`, #4391). */
  maxRepeatedCalls?: number;
  /** The loop's token limit for the turn; per request when a function. */
  maxTurnTokens?: AssistantRouteValue<number | undefined>;
  /** The loop's time limit for the turn; per request when a function. */
  maxTurnMs?: AssistantRouteValue<number | undefined>;
  /** The turn's reply must be one JSON object of this schema. */
  replySchema?: AssistantRouteValue<Record<string, unknown> | undefined>;
  /** Per-model-call timeout in ms (see `AssistantTurnOptions`, #4379). */
  requestTimeoutMs?: number;
  /** Reply stored when the turn produced no answer (#4379). */
  emptyAnswerFallback?: string;
  /**
   * Reply stored when a model call throws, as text or a function of the
   * error `code` (see `AssistantTurnOptions`, #4454). Unset: an error event
   * and nothing stored.
   */
  providerErrorFallback?: ProviderErrorFallback;
  /** Output tokens per model call; per request when a function. */
  maxTokens?: AssistantRouteValue<number | undefined>;
  temperature?: number;
  /**
   * Earlier user and assistant turns sent with a new turn; persisted tool
   * rows do not count (#4458). Default 20.
   */
  historyLimit?: number;
  /**
   * A stored send with no reply and no recorded outcome (e.g. its process
   * died) counts as failed after this long. Default 15 minutes.
   */
  abandonedTurnMs?: number;
  /**
   * How long a streamed turn waits for its request's RLS transaction to end
   * before it reports an error instead of running (see `runtime`). It then
   * keeps watching, up to `abandonedTurnMs`, and settles a send that
   * committed late as `failed`. Default 60 s.
   */
  turnStartTimeoutMs?: number;
  describeTool?: DescribeAssistantTool;
  /** Trusted host presentation. Tool payloads stay in storage/provider history, not public messages. */
  toolPresentation?: 'generic';
  /**
   * With `generic` presentation, the turn error codes whose fixed sentence this
   * host wrote for people. Any other failure keeps the generic one.
   */
  publicTurnErrors?: readonly string[];
  /**
   * A stable digest of what the owner is shown for a hold, published on each
   * approval view so the client can send it back as `expectedRevision`.
   */
  approvalRevision?(
    record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
  ): string;
  /** Trusted presentation of an authorized canonical hold; never reads model-selected UI flags. */
  presentApproval?(
    record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
  ):
    | AssistantApprovalView['presentation']
    | Promise<AssistantApprovalView['presentation']>;
  /**
   * Persist a successful server tool invocation (default: short summary). Its
   * tool name must be on `allowedTools`, which is mirrored onto the session.
   */
  authorInvocation?: (invocation: ToolInvocation) => AuthoredToolReply | null;
  /**
   * Keep a rejected call out of the thread when a later call of the same
   * tool in the same turn succeeded (#4505; see
   * `AssistantTurnAuthor.collapseRecoveredFailures`). Only `recoverable`
   * (validation-class) failures are collapsed. Default `false`.
   */
  collapseRecoveredFailures?: boolean;
  onUsage?: (usage: ToolLoopUsage, context: AssistantRequestContext) => void;
  audit?: PrincipalAuditSink;
  postgresRls?: boolean;
  /** Host attachment storage; absent refuses attachments. */
  attachments?: AssistantAttachmentStorage;
  /** Data-surface action adapter; absent answers the action routes 404. */
  actions?: {
    adapter: AssistantRouteValue<AssistantActionAdapter>;
  };
  /**
   * Refuse mutating requests whose `Origin` (or `Sec-Fetch-Site`/`Referer`)
   * is not this origin. Default `true`.
   */
  checkOrigin?: boolean;
  /** Extra origins accepted by the origin check (e.g. behind a proxy). */
  trustedOrigins?: readonly string[];
  /** Largest JSON body, bytes. Default 1 MiB. */
  maxBodyBytes?: number;
  /** Longest user message, characters. Default 12,000. */
  maxContentLength?: number;
  /** SSE keep-alive interval. */
  heartbeatMs?: number;
  /** Server-side log for failures withheld from the browser. */
  onError?: AssistantTurnErrorLogger;
  /** Rest parameter name of the mounting route. Default `path`. */
  paramName?: string;
  /** Used when the route has no rest parameter: the prefix to strip. */
  basePath?: string;
}

/** The handlers {@link mountAssistantRoutes} returns. */
/** One call from a surface that is not the browser. */
export interface AssistantTrustedCall {
  method: 'GET' | 'POST';
  /** Route path under the mount, such as `threads`. */
  path: string;
  body?: Record<string, unknown>;
  /** What the host's own hooks would have put on the request. */
  locals?: unknown;
}

export interface AssistantRoutes {
  /**
   * Run a conversation route (`threads` and `threads/:id/messages`, nothing
   * else) in process for a principal the caller has authenticated. Origin and
   * `resolvePrincipal` are skipped; ownership rules still apply, and
   * `permissions` is capped at what the person holds now. Server code only: never build the principal from
   * request input. `deferred` means a turn waits for the current database
   * request to end, so its response must not be awaited inside it.
   */
  asPrincipal(
    principal: AssistantPrincipal,
    call: AssistantTrustedCall,
  ): Promise<{ response: Response; deferred: boolean }>;
  GET: AssistantRouteHandler;
  POST: AssistantRouteHandler;
  /** Method-agnostic entry point (GET and POST both delegate here). */
  handle: AssistantRouteHandler;
}

/** A refusal with an HTTP status and a stable, user-safe code. */
export class AssistantRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra user-safe body fields (the #4757 `unavailable` answer). */
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AssistantRouteError';
  }
}

// ---------------------------------------------------------------------------
// Wire shapes (mirrors `AssistantThreadSummary` / `AssistantMessage`)
// ---------------------------------------------------------------------------

/** Thread summary as the routes send it. */
export interface AssistantThreadWire {
  id: string;
  title: string;
  isResolved: boolean;
  messageCount: number;
  lastMessageAt: string | null;
  contextScope?: AssistantThreadContextScope | null;
}

/** Message as the routes send it (chronological in lists). */
export interface AssistantMessageWire {
  /** Sanitized package-authored fallback presentation; canonical content stays unchanged. */
  contentKey?: string;
  /** Explicit host design output only. */
  metadata?: {
    runId?: string;
  };
  id: string;
  threadId: string;
  content: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  createdAt: string;
  attachments?: AssistantAttachmentRecord[];
  toolCallData?: Record<string, unknown>;
  clientRequestId?: string;
}

/**
 * JSON answer to a send whose `clientRequestId` is already stored for this
 * thread and actor. `outcome`: `completed` (a reply follows), `cancelled`
 * (stopped, no reply), or `in_progress` (still running, or waiting on
 * browser tools). A failed or abandoned turn answers 409 `turn_failed`.
 */
export interface AssistantDuplicateSendWire {
  duplicate: true;
  inProgress: boolean;
  outcome: 'completed' | 'cancelled' | 'in_progress';
  userMessage: AssistantMessageWire;
  assistantMessage?: AssistantMessageWire;
  messages: AssistantMessageWire[];
}

// ---------------------------------------------------------------------------
// Defaults and helpers
// ---------------------------------------------------------------------------

/** Default assistant agent id. */
export const DEFAULT_ASSISTANT_AGENT_ID = 'smrt-assistant';

/** The roles the assistant route replays as history (#4458). */
const WITHHELD_HISTORY_PLACEHOLDER =
  '(This answer used something the owner keeps on this computer, so it is not shown here.)';
const HISTORY_REPLAY_ROLES: readonly ChatMessageRole[] = ['user', 'assistant'];
/** Session key isolating the dock's session from other uses of the agent id. */
export const ASSISTANT_DOCK_SESSION_KEY = 'assistant-dock';
/** Largest serialized `context` object a send or resume body may carry. */
export const MAX_ASSISTANT_REQUEST_CONTEXT_BYTES = 8 * 1024;
/** Default JSON body cap. */
export const DEFAULT_ASSISTANT_MAX_BODY_BYTES = 1024 * 1024;
/** Default attachment cap. */
export const DEFAULT_ASSISTANT_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const MAX_ID_LENGTH = 128;
/**
 * The latest tool messages of a thread a turn reads approval ids from (#5005):
 * an approval older than that is no longer looked up for its decision.
 */
const APPROVAL_LOOKUP_MESSAGES = 200;
const CLIENT_REQUEST_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
/** Default age after which an unanswered, unsettled send counts as failed. */
export const DEFAULT_ASSISTANT_ABANDONED_TURN_MS = 15 * 60 * 1000;
const GENERIC_ERROR = 'The assistant request failed.';

/**
 * The default principal resolver: SvelteKit `event.locals` as populated by
 * `createSessionHandler` (`user`, `tenantId`). No user → `null` (401); a user
 * without a Profile or an active tenant is refused with 403.
 */
export function resolveAssistantPrincipalFromLocals(
  locals: unknown,
): AssistantPrincipal | null {
  const record = (locals ?? {}) as {
    user?: { id?: unknown; profileId?: unknown } | null;
    tenantId?: unknown;
  };
  const user = record.user;
  const userId = nonEmpty(user?.id);
  if (!user || !userId) return null;
  const profileId = nonEmpty(user.profileId);
  if (!profileId) {
    throw new AssistantRouteError(
      403,
      'profile_required',
      'Your account has no profile, so it cannot use the assistant.',
    );
  }
  const tenantId = nonEmpty(record.tenantId);
  if (!tenantId) {
    throw new AssistantRouteError(
      403,
      'tenant_required',
      'Select an organization to use the assistant.',
    );
  }
  return { userId, profileId, tenantId };
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function json(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  const out = new Headers(headers);
  out.set('content-type', 'application/json; charset=utf-8');
  out.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: out });
}

function errorResponse(error: AssistantRouteError): Response {
  return json(
    { ...(error.body ?? {}), error: error.message, code: error.code },
    error.status,
  );
}

/**
 * The structured 503 for unavailable AI (#4757): core's
 * `InferenceUnavailableError`, or smrt-config's "no provider" error from the
 * default factory (`unconfigured`). `undefined` for anything else.
 */
function unavailableRouteError(
  error: unknown,
): AssistantRouteError | undefined {
  const body =
    chatUnavailableBody(error) ??
    (error instanceof AIProviderNotConfiguredError
      ? chatUnconfiguredBody()
      : undefined);
  if (!body) return undefined;
  return new AssistantRouteError(503, body.code, body.error, {
    type: body.type,
    unavailable: body.unavailable,
  });
}

const notFound = () =>
  new AssistantRouteError(404, 'not_found', 'Conversation not found.');
const badRequest = (message: string, code = 'invalid_request') =>
  new AssistantRouteError(400, code, message);

async function resolveValue<T>(
  value: AssistantRouteValue<T> | undefined,
  context: AssistantRequestContext,
): Promise<T | undefined> {
  if (typeof value === 'function') {
    return (value as (c: AssistantRequestContext) => T | Promise<T>)(context);
  }
  return value;
}

let configLoad: Promise<unknown> | undefined;
const configuredClients = new WeakMap<
  Request,
  {
    principal: AssistantRequestContext['principal'];
    selection: AssistantRequestContext['selection'];
    client: Promise<AIInterface>;
  }
>();

const routeConfiguredUsage = new WeakMap<
  object,
  (db: Awaited<ReturnType<typeof resolveDatabase>>) => void
>();

/**
 * The same assistant client with another `chat` around its own, for a host
 * that translates what a model is sent and answers. Its attribution and usage
 * recording stay with it.
 */
export function wrapAssistantAI<T extends Pick<AIInterface, 'chat'>>(
  ai: T,
  wrap: (chat: T['chat']) => T['chat'],
): T {
  const chat = wrap(ai.chat.bind(ai) as T['chat']);
  const wrapped = new Proxy(ai, {
    get(target, property) {
      if (property === 'chat') return chat;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const record = routeConfiguredUsage.get(ai);
  if (record) routeConfiguredUsage.set(wrapped, record);
  const provenance = getAssistantAiProvenance(ai);
  return provenance ? bindAssistantAI(wrapped, provenance) : wrapped;
}

/**
 * The default AI factory: the principal's stored inference binding (a
 * per-user / per-tenant resolver registered with core, #4756) over the
 * `smrt.config` `ai` block (plus its key variable) through the shared
 * resolver. Loads the config file once when no one has; throws
 * `AIProviderNotConfiguredError` (variable names only, never values) when
 * neither a binding nor the config names a provider. Usage is recorded
 * through the public recorder (#3077) with the binding's `source` tag; it
 * reaches `config({ usage: { handlers } })`, not `_smrt_ai_usage`, because a
 * turn's request database does not outlive the turn.
 */
export function configuredAssistantAI(
  context: AssistantRequestContext,
  /**
   * The service the person chose, read once per request. Only a connection it
   * accepts may answer then, never another service's configured key.
   */
  service?: () => Promise<AssistantService | undefined>,
): Promise<AIInterface> {
  const request = context.event.request;
  const existing = configuredClients.get(request);
  if (
    existing?.principal === context.principal &&
    existing.selection === context.selection
  ) {
    return existing.client;
  }
  const client = prepareConfiguredAssistantAI(context, service);
  configuredClients.set(request, {
    principal: context.principal,
    selection: context.selection,
    client,
  });
  return client;
}

async function prepareConfiguredAssistantAI(
  context: AssistantRequestContext,
  service?: () => Promise<AssistantService | undefined>,
): Promise<AIInterface> {
  return (await prepareAssistantApiTarget(context, service)).connect();
}

/** Prepare one target. The host can verify its identity before creating a client. */
export async function prepareAssistantApiTarget(
  context: AssistantRequestContext,
  service?: () => Promise<AssistantService | undefined>,
) {
  if (getConfig() === null) {
    configLoad ??= loadConfig().catch((error: unknown) => {
      configLoad = undefined;
      throw error;
    });
    await configLoad;
  }
  let base: Record<string, unknown> | undefined;
  let notConfigured: unknown;
  let chosen = false;
  let otherService = false;
  const named = await service?.();
  try {
    const configured = configuredServiceConnection(named);
    chosen = configured?.chosen === true;
    otherService = !configured;
    if (configured)
      base = toAIClientOptions(configured.connection) as Record<
        string,
        unknown
      >;
  } catch (error) {
    if (!(error instanceof AIProviderNotConfiguredError)) throw error;
    notConfigured = error;
  }
  const { principal } = context;
  // The resolver reads the ambient principal; enter the route's
  // authenticated one for the resolution only.
  const resolved = await withTenant(
    { tenantId: principal.tenantId, userId: principal.userId },
    () =>
      resolveInferenceTarget({
        ...(base ? { base } : {}),
        tenantId: principal.tenantId,
        className: 'AssistantRoute',
        ...(context.selection ? { tier: context.selection.tier } : {}),
        usage: { className: 'AssistantRoute', tenantId: principal.tenantId },
        // smrt-chat stores the conversation itself: never a second copy in
        // `_smrt_ai_transcripts` (#4780, owner decision).
        transcript: false,
      }),
  );
  // A tier bound to another service would run on that service's key.
  if (
    resolved.source === 'app' &&
    (otherService || (chosen && resolved.options?.apiKey !== base?.apiKey))
  )
    throw new AIProviderNotConfiguredError(
      'The configured AI is not the service that was chosen.',
    );
  if (!resolved.options) throw notConfigured;
  const { provider, model, baseUrl, source } = resolved.resolution.target;
  return {
    target: {
      kind: inferenceTargetKind(resolved.resolution.target),
      provider,
      model,
      baseUrl,
      source,
    },
    bound: resolved.bound,
    capabilities: resolved.capabilities,
    connect: () => connectAssistantApiTarget(context, resolved),
  };
}

async function connectAssistantApiTarget(
  context: AssistantRequestContext,
  resolved: Awaited<ReturnType<typeof resolveInferenceTarget>>,
): Promise<AIInterface> {
  const { principal } = context;
  const resolvedOptions = resolved.options;
  if (!resolvedOptions)
    throw new Error('The prepared AI target has no options.');
  const localContext = localOllamaContext(resolved.resolution.target);
  // Imported per turn, as the dev routes do: mounting (and SvelteKit's
  // build-time route analysis) never loads a provider SDK.
  const { getAI } = await import('@happyvertical/ai');
  const selectedModel = localContext?.model ?? context.selection?.model;
  const options = {
    ...resolvedOptions,
    ...(localContext
      ? {
          contextLength: localContext.contextLength,
          strictContext: localContext.strictContext,
          rejectRedirects: localContext.rejectRedirects,
        }
      : {}),
    ...(selectedModel
      ? { model: selectedModel, defaultModel: selectedModel }
      : {}),
  };
  if (
    !localContext &&
    !resolved.bound &&
    (!selectedModel ||
      inferenceTargetKind(resolved.resolution.target) !== 'single')
  ) {
    return getAI(options as Parameters<typeof getAI>[0]);
  }

  // These are the allowlisted identity fields of the resolved SDK options.
  // Keep the actual credentialed client and carry only its safe attribution.
  const provider = resolvedOptions.type ?? resolvedOptions.provider;
  const model =
    selectedModel ?? resolvedOptions.defaultModel ?? resolvedOptions.model;
  const label =
    typeof provider === 'string'
      ? { provider, ...(typeof model === 'string' ? { model } : {}) }
      : undefined;
  let record = resolvedOptions.onUsage as AiUsageRecorder;
  const sdkClient = await getAI({
    ...options,
    onUsage: (event: unknown) => {
      if (
        localContext &&
        event &&
        typeof event === 'object' &&
        'model' in event &&
        event.model === localContext.wireModel
      ) {
        return record({ ...event, model: localContext.model });
      }
      return record(event);
    },
  } as Parameters<typeof getAI>[0]);
  const ai = localContext
    ? await boundLocalOllamaChat(
        sdkClient,
        localContext,
        resolvedOptions.contextLength,
        resolvedOptions.maxTokens,
      )
    : sdkClient;
  routeConfiguredUsage.set(ai, (db) => {
    // SDK events join the active call on the turn's database. The settled
    // run then dispatches usage once, including to configured handlers.
    record = createAiUsageRecorder({
      db,
      tenantId: principal.tenantId,
      className: 'AssistantRoute',
      aiConfig: label,
      tags: resolved.usageTags,
    });
  });
  return bindAssistantAI(ai, { label, source: resolved.source });
}

/**
 * Allow-listed names that neither `extraTools` nor the manifest catalog
 * provides. With `registeredOnly`, only names whose collection the registry
 * already knows: a class may not be registered yet when a route module is
 * imported (e.g. during SvelteKit's build analysis), so only those prove a
 * typo at mount.
 */
function unprovidedToolNames(
  requested: readonly string[],
  offered: readonly ManifestTool[],
  registeredOnly: boolean,
): string[] {
  const provided = new Set(offered.map((tool) => tool.slug));
  const missing = requested.filter((name) => !provided.has(name));
  if (!registeredOnly || missing.length === 0) return missing;
  // `all: true` only lists collections for this check; nothing it returns is
  // ever offered to a model.
  const collections = new Set(
    buildManifestToolCatalog({ all: true }).map((tool) => tool.collection),
  );
  return missing.filter((name) => {
    const dot = name.lastIndexOf('.');
    return dot > 0 && collections.has(name.slice(0, dot));
  });
}

async function readBounded(request: Request, max: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length'));
  const tooLarge = () =>
    new AssistantRouteError(
      413,
      'payload_too_large',
      'The request is too large.',
    );
  if (Number.isFinite(declared) && declared > max) throw tooLarge();
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readJsonObject(
  request: Request,
  max: number,
): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) {
    throw new AssistantRouteError(415, 'unsupported_media_type', 'Send JSON.');
  }
  const bytes = await readBounded(request, max);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw badRequest('The request body is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('The request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function requireId(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_ID_LENGTH
  ) {
    throw badRequest(`${label} is missing or invalid.`);
  }
  return value;
}

function originAllowed(
  request: Request,
  url: URL,
  trusted: readonly string[],
): boolean {
  const allowed = new Set([url.origin, ...trusted]);
  const origin = request.headers.get('origin');
  if (origin) return allowed.has(origin);
  const site = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (site) return site === 'same-origin';
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

function toIso(value: unknown): string | null {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const SESSION_THREAD_SCOPES_FIELD = '__threadContextScopes';

function readThreadContextScopes(
  session: AgentSession | null,
): Record<string, AssistantThreadContextScope> {
  if (!session) return {};
  const raw = session.getSessionContext()[SESSION_THREAD_SCOPES_FIELD];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, AssistantThreadContextScope> = {};
  for (const [threadId, value] of Object.entries(
    raw as Record<string, unknown>,
  )) {
    const scope = sanitizeAssistantThreadContextScope(value);
    if (scope) out[threadId] = scope;
  }
  return out;
}

const sessionScopeLocks = new Map<string, Promise<void>>();

/**
 * The send whose turn runs in this process, by tenant and thread. Shared by
 * every mount; claimed without an await in between, so it is atomic here.
 */
const runningSends = new Map<string, { id: string; until: number }>();

async function withSessionScopeLock<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = sessionScopeLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  sessionScopeLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (sessionScopeLocks.get(key) === chained) {
      sessionScopeLocks.delete(key);
    }
  }
}

async function waitForPendingScopeWrites(key: string): Promise<void> {
  while (true) {
    const pending = sessionScopeLocks.get(key);
    if (!pending) return;
    await pending;
  }
}

/** Map a persisted thread to the wire. */
export function toAssistantThreadWire(
  thread: ChatThread,
  contextScope?: AssistantThreadContextScope | null,
): AssistantThreadWire {
  return {
    id: String(thread.id),
    title: thread.title ?? '',
    isResolved: Boolean(thread.isResolved),
    messageCount: Number(thread.messageCount) || 0,
    lastMessageAt: toIso(thread.lastMessageAt),
    ...(contextScope ? { contextScope } : {}),
  };
}

/** Map a persisted message to the wire. */
export function toAssistantMessageWire(
  message: ChatMessage,
): AssistantMessageWire {
  const metadata = parseObject(message.metadata);
  const toolCallData = parseObject(message.toolCallData);
  const attachments = parseArray(message.attachments)
    .map((entry): AssistantAttachmentRecord | null => {
      const a = entry as Record<string, unknown> | null;
      const id = nonEmpty(a?.id);
      const name = nonEmpty(a?.filename) ?? nonEmpty(a?.name);
      if (!id || !name) return null;
      return {
        id,
        name,
        contentType: nonEmpty(a?.contentType) ?? 'application/octet-stream',
        size: Number(a?.size) || 0,
        ...(nonEmpty(a?.url) ? { url: a?.url as string } : {}),
      };
    })
    .filter((a): a is AssistantAttachmentRecord => a !== null);
  const clientRequestId = nonEmpty(metadata?.clientRequestId);
  const contentKey = ownedAssistantContentKey(metadata, message.role);
  return {
    id: String(message.id),
    threadId: message.threadId ?? '',
    content: message.content ?? '',
    role: message.role,
    createdAt: toIso(message.created_at) ?? new Date(0).toISOString(),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(contentKey ? { contentKey } : {}),
    ...(toolCallData ? { toolCallData } : {}),
    ...(metadata && typeof metadata.runId === 'string'
      ? { metadata: { runId: metadata.runId } }
      : {}),
    ...(clientRequestId ? { clientRequestId } : {}),
  };
}

function isAuthorizationFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /authorization denied|not found|not active/i.test(message);
}

// ---------------------------------------------------------------------------
// mountAssistantRoutes
// ---------------------------------------------------------------------------

type RouteMatch =
  | { route: 'owner-approvals' }
  | { route: 'approvals'; threadId: string }
  | { route: 'decide-approval'; id: string }
  | { route: 'threads' }
  | { route: 'thread-messages'; threadId: string }
  | { route: 'thread-resume'; threadId: string }
  | { route: 'attachments' }
  | { route: 'actions'; phase: 'preview' | 'apply' };

const ROUTE_METHODS: Record<RouteMatch['route'], readonly string[]> = {
  'owner-approvals': ['GET'],
  approvals: ['GET'],
  'decide-approval': ['POST'],
  threads: ['GET', 'POST'],
  'thread-messages': ['GET', 'POST'],
  'thread-resume': ['POST'],
  attachments: ['POST'],
  actions: ['POST'],
};

function matchRoute(segments: string[]): RouteMatch | null {
  const [a, b, c, ...rest] = segments;
  if (rest.length > 0) return null;
  if (a === 'approvals' && b === undefined) return { route: 'owner-approvals' };
  if (a === 'threads' && b && c === 'approvals')
    return { route: 'approvals', threadId: b };
  if (a === 'approvals' && b && c === 'decide')
    return { route: 'decide-approval', id: b };
  if (a === 'threads' && b === undefined) return { route: 'threads' };
  if (a === 'threads' && b && c === 'messages') {
    return { route: 'thread-messages', threadId: b };
  }
  if (a === 'threads' && b && c === 'resume') {
    return { route: 'thread-resume', threadId: b };
  }
  if (a === 'attachments' && b === undefined) return { route: 'attachments' };
  if (a === 'actions' && (b === 'preview' || b === 'apply') && !c) {
    return { route: 'actions', phase: b };
  }
  return null;
}

/**
 * Build the AssistantDock's server routes for one SvelteKit rest route
 * (e.g. `src/routes/api/assistant/[...path]/+server.ts`).
 */
export function mountAssistantRoutes(
  options: MountAssistantRoutesOptions = {},
): AssistantRoutes {
  if ('ai' in options && options.ai == null) {
    throw new Error(
      'mountAssistantRoutes: `ai` was passed but is empty. Pass an AI client ' +
        'or a factory, or omit `ai` to use the smrt.config `ai` block.',
    );
  }
  const aiSource = options.ai ?? configuredAssistantAI;
  if (
    options.tools === undefined &&
    !options.actions &&
    Array.isArray(options.allowedTools) &&
    typeof options.extraTools !== 'function'
  ) {
    // Fail fast on a name nothing can provide (a typo), when knowable now.
    const extra = new Set(
      ((options.extraTools ?? []) as readonly PrincipalTool[]).map(
        (tool) => tool.slug,
      ),
    );
    const requested = (options.allowedTools as readonly unknown[]).filter(
      (name): name is string =>
        typeof name === 'string' && name.length > 0 && !extra.has(name),
    );
    if (requested.length > 0) {
      const unknown = unprovidedToolNames(
        requested,
        buildManifestToolCatalog({ allowedTools: requested }),
        true,
      );
      if (unknown.length > 0) {
        throw new Error(
          `mountAssistantRoutes: allowedTools names ${unknown.join(', ')}, ` +
            'which no manifest operation or extraTools entry provides.',
        );
      }
    }
  }
  const agentId = options.agentId ?? DEFAULT_ASSISTANT_AGENT_ID;
  const dockSessionKey =
    options.sessionKey === undefined
      ? ASSISTANT_DOCK_SESSION_KEY
      : options.sessionKey;
  if (dockSessionKey !== null && !dockSessionKey.trim()) {
    throw new Error(
      'mountAssistantRoutes: sessionKey must be a non-empty string or null.',
    );
  }
  const paramName = options.paramName ?? 'path';
  const maxBody = options.maxBodyBytes ?? DEFAULT_ASSISTANT_MAX_BODY_BYTES;
  const maxContent = options.maxContentLength ?? MAX_CHAT_STREAM_CONTENT_LENGTH;
  const historyLimit = Math.max(0, options.historyLimit ?? 20);
  const internalRequests = new WeakMap<
    Request,
    AssistantInternalTurn['step'] | null
  >();
  const publicMessage = (message: ChatMessage): AssistantMessageWire => {
    const wire = toAssistantMessageWire(message);
    if (options.toolPresentation !== 'generic' || wire.role !== 'tool')
      return wire;
    const approval = parseObject(wire.toolCallData?.approval);
    if (typeof approval?.id === 'string')
      return {
        ...wire,
        content: 'Review this change',
        toolCallData: {
          approval: {
            id: approval.id,
            tool: 'change',
            callId: approval.id,
            summary: 'Review this change',
          },
        },
      };
    const tool = wire.toolCallData;
    const name =
      typeof tool?.name === 'string'
        ? tool.name
        : typeof tool?.tool === 'string'
          ? tool.tool
          : '';
    const ok = !['error', 'refused', 'rejected', 'denied'].includes(
      String(tool?.status),
    );
    const label = describeAssistantTool(
      name,
      undefined,
      { ok, observation: undefined },
      { recordLabels: 'generic' },
    );
    return {
      ...wire,
      content: label,
      toolCallData: { label, status: ok ? 'success' : 'error' },
    };
  };
  const checkOrigin = options.checkOrigin ?? true;
  const trustedOrigins = options.trustedOrigins ?? [];
  const resolvePrincipal: AssistantPrincipalResolver =
    options.resolvePrincipal ??
    ((event) => resolveAssistantPrincipalFromLocals(event.locals));
  const logError: AssistantTurnErrorLogger =
    options.onError ??
    ((error) => {
      // biome-ignore lint/suspicious/noConsole: server-side default for detail withheld from the browser; hosts pass `onError`
      console.error('[smrt-chat] assistant route failed:', error);
    });
  const safeLog = (error: unknown) => {
    try {
      logError(error);
    } catch {
      // Logging never breaks a response.
    }
  };
  const abandonedTurnMs =
    options.abandonedTurnMs ?? DEFAULT_ASSISTANT_ABANDONED_TURN_MS;
  const turnStartTimeoutMs =
    options.turnStartTimeoutMs ?? DEFAULT_ASSISTANT_TURN_START_TIMEOUT_MS;

  const segmentsOf = (event: AssistantRouteEvent): string[] | null => {
    const param = event.params?.[paramName];
    let path: string | undefined =
      typeof param === 'string' ? param : undefined;
    if (path === undefined && options.basePath) {
      const base = options.basePath.replace(/\/+$/, '');
      const pathname = event.url.pathname;
      if (pathname === base || pathname.startsWith(`${base}/`)) {
        path = pathname.slice(base.length);
      }
    }
    if (path === undefined) return null;
    return path.split('/').filter((segment) => segment.length > 0);
  };

  const runtime = options.runtime;
  const dbOption: AssistantRouteValue<SmrtClassOptions['db']> | undefined =
    options.db !== undefined || !runtime
      ? options.db
      : () => runtime.databaseConfig();

  // The database is resolved once per context (a resolver may return the
  // request's own RLS transaction) and never shared across requests. A
  // streamed turn's own lifetime gets a fresh context, so it resolves anew.
  const requestDbs = new WeakMap<
    AssistantRequestContext,
    Promise<SmrtClassOptions['db'] | undefined>
  >();
  const dbFor = (context: AssistantRequestContext) => {
    let db = requestDbs.get(context);
    if (!db) {
      db = resolveValue(dbOption, context);
      requestDbs.set(context, db);
    }
    return db;
  };

  const chatFor = async (context: AssistantRequestContext) => {
    const db = await dbFor(context);
    const chat = await ChatService.create({
      tenantId: context.principal.tenantId,
      ...(db ? { db } : {}),
    } as Parameters<typeof ChatService.create>[0]);
    await chat.initialize();
    return chat;
  };

  const findSession = async (
    chat: ChatService,
    principal: AssistantPrincipal,
  ): Promise<AgentSession | null> => {
    const sessions = await chat.findActiveAgentSessions({
      tenantId: principal.tenantId,
      agentId,
      participantProfileId: principal.profileId,
    });
    return (
      sessions.find(
        (session) =>
          session.getSessionKey() === dockSessionKey &&
          session.participantProfileId === principal.profileId &&
          session.tenantId === principal.tenantId &&
          Boolean(session.chatRoomId),
      ) ?? null
    );
  };

  const requireOwnThread = async (
    chat: ChatService,
    principal: AssistantPrincipal,
    session: AgentSession | null,
    threadId: string,
  ): Promise<ChatThread> => {
    if (!session?.chatRoomId) throw notFound();
    const thread = await chat.getThread({
      threadId,
      tenantId: principal.tenantId,
    });
    if (
      !thread ||
      thread.roomId !== session.chatRoomId ||
      thread.tenantId !== principal.tenantId
    ) {
      throw notFound();
    }
    return thread;
  };

  const allowedToolsFor = async (context: AssistantRequestContext) => {
    const list = await resolveValue(options.allowedTools, context);
    return Array.isArray(list)
      ? list.filter(
          (tool): tool is string => typeof tool === 'string' && tool.length > 0,
        )
      : [];
  };

  const resolveModel = (requested: unknown): string | undefined => {
    if (requested === undefined || requested === null || requested === '') {
      return options.defaultModel;
    }
    if (typeof requested !== 'string' || requested.length > MAX_ID_LENGTH) {
      throw badRequest('The model is invalid.', 'model_not_allowed');
    }
    if (!options.models || options.models.length === 0) {
      return options.defaultModel;
    }
    if (!options.models.some((model) => model.id === requested)) {
      throw badRequest('That model is not available.', 'model_not_allowed');
    }
    return requested;
  };

  const resolveAI = async (
    context: AssistantRequestContext,
    model: string | undefined,
  ): Promise<Pick<AIInterface, 'chat'>> => {
    try {
      const ai =
        typeof aiSource === 'function'
          ? await aiSource({ ...context, ...(model ? { model } : {}) })
          : aiSource;
      if (!ai || typeof ai.chat !== 'function') {
        throw new Error('The AI factory returned no client.');
      }
      return ai;
    } catch (error) {
      // AI off / not set up is a state, not a fault (#4757): answer it
      // structured. A chosen mode `off` is not logged; the default
      // factory's "no provider" error still reaches `onError` (it names
      // the config the operator must add).
      const unavailable = unavailableRouteError(error);
      if (unavailable) {
        if (error instanceof AIProviderNotConfiguredError) safeLog(error);
        throw unavailable;
      }
      if (error instanceof AssistantTurnUserError)
        throw new AssistantRouteError(503, error.code, error.message);
      safeLog(error);
      throw new AssistantRouteError(
        503,
        'assistant_unavailable',
        'The assistant is unavailable right now. Please try again later.',
      );
    }
  };

  /**
   * The manifest tools a turn is offered: `tools` when given, otherwise the
   * catalog entries for the allow-listed names `extraTools` does not serve.
   * A name nothing provides refuses the turn (503, detail to `onError`)
   * unless `actions` is set (action tools are allow-listed too).
   */
  const manifestToolsFor = async (
    context: AssistantRequestContext,
    allowedTools: readonly string[],
    extraTools: readonly PrincipalTool[],
    db: SmrtClassOptions['db'] | undefined,
  ): Promise<readonly ManifestTool[]> => {
    if (options.tools !== undefined) {
      return (await resolveValue(options.tools, context)) ?? [];
    }
    const extra = new Set(extraTools.map((tool) => tool.slug));
    const requested = allowedTools.filter((name) => !extra.has(name));
    if (requested.length === 0) return [];
    const tools = buildManifestToolCatalog({
      ...(db ? { db } : {}),
      allowedTools: requested,
    });
    if (!options.actions) {
      const unknown = unprovidedToolNames(requested, tools, false);
      if (unknown.length > 0) {
        safeLog(
          new Error(
            `mountAssistantRoutes: allowedTools names ${unknown.join(', ')}, ` +
              'which no manifest operation or extraTools entry provides.',
          ),
        );
        throw new AssistantRouteError(
          503,
          'assistant_unavailable',
          'The assistant is unavailable right now. Please try again later.',
        );
      }
    }
    return tools;
  };

  /** The store suspended turns of this actor's session wait in. */
  const continuationStoreFor = (
    context: AssistantRequestContext,
    chat: ChatService,
    session: AgentSession,
  ): AssistantContinuationStore => {
    if (options.continuations) {
      return options.continuations({ ...context, session });
    }
    const { principal } = context;
    return createSessionContinuationStore(async () => {
      const current = await chat.getAgentSession({
        agentSessionId: String(session.id),
        tenantId: principal.tenantId,
      });
      return current &&
        current.participantProfileId === principal.profileId &&
        current.isActive()
        ? current
        : null;
    });
  };

  /**
   * Attach a body's optional `context` object to the request context: a plain
   * JSON object (not an array) of bounded size, else 400.
   */
  const withRequestContext = (
    context: AssistantRequestContext,
    value: unknown,
  ): AssistantRequestContext => {
    if (value === undefined || value === null) return context;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw badRequest('context must be an object.', 'invalid_context');
    }
    if (
      new TextEncoder().encode(JSON.stringify(value)).length >
      MAX_ASSISTANT_REQUEST_CONTEXT_BYTES
    ) {
      throw badRequest(
        `context is limited to ${MAX_ASSISTANT_REQUEST_CONTEXT_BYTES} bytes.`,
        'invalid_context',
      );
    }
    return {
      ...context,
      requestContext: value as Readonly<Record<string, unknown>>,
    };
  };

  /**
   * The request-bound part of a turn (model, allow-list, AI client, abort),
   * resolved once per request before anything is stored.
   */
  const prepareTurn = async (
    context: AssistantRequestContext,
    body: Record<string, unknown>,
  ) => {
    const selection = await options.resolveSelection?.(context);
    context = selection ? { ...context, selection } : context;
    // The selection's model (an engine's tier binding) wins; a body model is
    // honoured where the selection names none (an API key).
    const model = selection?.model ?? resolveModel(body.model);
    const allowedTools = await allowedToolsFor(context);
    const clientTools = sanitizeClientToolDeclarations(
      body.clientTools,
      options.clientToolAllowList ?? [],
    );
    let turnDriver: AssistantTurnDriver | undefined;
    try {
      turnDriver =
        (await options.resolveTurnDriver?.({ ...context, model })) ??
        options.turnDriver;
      if (turnDriver && typeof turnDriver.run !== 'function') {
        throw new Error('The turn driver has no run method.');
      }
    } catch (error) {
      const unavailable = unavailableRouteError(error);
      if (unavailable) throw unavailable;
      if (error instanceof AssistantTurnUserError)
        throw new AssistantRouteError(503, error.code, error.message);
      safeLog(error);
      throw new AssistantRouteError(
        503,
        'assistant_unavailable',
        'The assistant is unavailable right now. Please try again later.',
      );
    }
    const ai = turnDriver ? undefined : await resolveAI(context, model);
    // The turn stops when the request is aborted OR the response body is
    // cancelled (a client that left), whichever the adapter reports.
    const abort = new AbortController();
    const requestSignal = context.event.request.signal;
    if (requestSignal.aborted) abort.abort();
    else {
      requestSignal.addEventListener('abort', () => abort.abort(), {
        once: true,
      });
    }
    return {
      abort,
      ai,
      turnDriver,
      model,
      allowedTools,
      clientTools,
      selection,
    };
  };
  type PreparedTurn = Awaited<ReturnType<typeof prepareTurn>>;

  /**
   * What tracks a turn as an AI run (#5005): the tracked client of the
   * principal's tenant and the request's database over the turn's client, the
   * resolved system prompt, and the approval decisions made since the last
   * turn (recorded once, in this turn's run). The conversation is stored by
   * smrt-chat itself, so no transcript copy is made.
   */
  const trackingFor = async (
    context: AssistantRequestContext,
    ai: Pick<AIInterface, 'chat'> | undefined,
    db: NonNullable<SmrtClassOptions['db']>,
    systemPrompt: string | undefined,
    thread: ChatThread,
    session: AgentSession,
    selection: AssistantModelSelection | undefined,
  ): Promise<AssistantTurnTracking> => {
    const { principal } = context;
    const database = await resolveDatabase(db);
    const step = internalRequests.get(context.event.request) ?? undefined;
    const provenance = ai ? getAssistantAiProvenance(ai) : undefined;
    const client = ai ? chatClientForTracking(ai) : undefined;
    const binding =
      provenance && client ? { ...provenance, ai: client } : undefined;
    if (ai && binding) routeConfiguredUsage.get(ai)?.(database);
    const tracked = createTrackedAiClient({
      db: database,
      tenantId: principal.tenantId,
      className: 'AssistantRoute',
      // An external driver's turn makes no call through a client: the
      // engine's turn is recorded as one call of the run (#5005).
      ...(binding
        ? { binding }
        : {
            ...(client ? { ai: client } : {}),
            ...(selection && selection.engine !== 'api'
              ? {
                  label: {
                    provider: selection.engine,
                    ...(selection.model ? { model: selection.model } : {}),
                  },
                }
              : {}),
          }),
      transcript: false,
    });
    const threadId = String(thread.id);
    return {
      tracked,
      prompt: step
        ? step.prompt
        : await resolveChatAssistantPrompt({
            db: database,
            tenantId: principal.tenantId,
            ...(systemPrompt ? { systemPrompt } : {}),
          }),
      ...(step
        ? {
            parent: {
              context: step.parent,
              stepIndex: step.stepIndex ?? null,
              name: step.name ?? null,
            },
          }
        : {}),
      threadId,
      agentSessionId: String(session.id),
      decisions: {
        // The approvals the thread's latest tool messages name: a request
        // carries `approval.id`, a result `approvalId`. Read from the thread,
        // never from the approval store.
        asked: async () => {
          const chat = await chatFor(context);
          const messages = await chat.getThreadMessages({
            threadId,
            actorProfileId: principal.profileId,
            tenantId: principal.tenantId,
            roles: ['tool'],
            limit: APPROVAL_LOOKUP_MESSAGES,
          });
          const ids = new Set<string>();
          for (const message of messages) {
            const data = parseObject(message.toolCallData);
            const requested = parseObject(data?.approval)?.id;
            if (typeof requested === 'string') ids.add(requested);
            if (typeof data?.approvalId === 'string') ids.add(data.approvalId);
          }
          return [...ids];
        },
        decided: async () => {
          const decided: Array<{
            approvalId: string;
            status: 'approved' | 'refused';
          }> = [];
          for (const record of await ownedThreadApprovals(context, threadId)) {
            if (
              record.status === 'approved' ||
              record.status === 'executing' ||
              record.status === 'succeeded' ||
              record.status === 'failed'
            ) {
              decided.push({ approvalId: record.id, status: 'approved' });
            } else if (record.status === 'denied') {
              decided.push({ approvalId: record.id, status: 'refused' });
            }
          }
          return decided;
        },
      },
    };
  };

  /**
   * Everything a turn needs that is bound to a database: built for the
   * request (where every refusal happens), and again inside a streamed
   * turn's own database lifetime (`mirror: false`: the request already
   * mirrored the allow-list).
   */
  const turnSetup = async (
    context: AssistantRequestContext,
    chat: ChatService,
    session: AgentSession,
    thread: ChatThread,
    prepared: PreparedTurn,
    mirror = true,
  ) => {
    const { principal } = context;
    const { abort, ai, model, allowedTools, clientTools } = prepared;
    const [extraTools, systemPrompt, db] = await Promise.all([
      resolveValue(options.extraTools, context),
      resolveValue(options.systemPrompt, context),
      dbFor(context),
    ]);
    const tools = await manifestToolsFor(
      context,
      allowedTools,
      extraTools ?? [],
      db,
    );
    // Mirror the allow-list onto the session so the authoring gate
    // (`sendAgentReply`) agrees with the loop's offer gate.
    if (mirror) {
      const current = session.getAllowedTools();
      if (
        current.length !== allowedTools.length ||
        current.some((tool, index) => tool !== allowedTools[index])
      ) {
        await chat.updateAgentSessionConfig({
          agentSessionId: String(session.id),
          actorProfileId: principal.profileId,
          tenantId: principal.tenantId,
          allowedTools,
        });
      }
    }
    const approvalPolicy = await resolveValue(options.approvalPolicy, context);
    let bridge: Promise<AssistantApprovalBridge> | undefined;
    const bridgeFor = () =>
      (bridge ??= authorityFor(context).then(async (authority) =>
        createAssistantApprovalBridge({
          authority,
          tenantId: principal.tenantId,
          requestedBy: principal.userId,
          policy: approvalPolicy,
          context: JSON.parse(
            JSON.stringify({
              principal,
              permissionCeiling: principal.permissions ?? [
                ...(
                  await (
                    await PermissionResolver.create({ ...(db ? { db } : {}) })
                  ).resolvePermissions(principal.userId, principal.tenantId)
                ).permissions,
              ],
              threadId: String(thread.id),
              agentSessionId: String(session.id),
              driver: prepared.turnDriver ? 'external' : 'builtin',
              allowedTools,
            }),
          ),
        }),
      ));
    const approvals: AssistantApprovalBridge = {
      policy: approvalPolicy,
      request: async (call) => (await bridgeFor()).request(call),
      wait: async (request, driverContext) =>
        (await bridgeFor()).wait!(request, driverContext),
      complete: async (request, ok, result) =>
        (await bridgeFor()).complete!(request, ok, result),
    };
    const continuations = continuationStoreFor(context, chat, session);
    // The turn is an AI run on this tenant's database (#5005): its calls go
    // through core's tracked client (an external engine's turn is one call of
    // it), and its system prompt is the registered `chat.assistant.system`
    // prompt with the host's text as its runtime layer.
    const tracking =
      db && (ai || prepared.turnDriver)
        ? await trackingFor(
            context,
            prepared.turnDriver ? undefined : ai,
            db,
            systemPrompt,
            thread,
            session,
            prepared.selection,
          )
        : undefined;
    // A workflow step's turn sends the host's system prompt, then the step's
    // registered prompt (an external engine's step too).
    const stepPrompt = internalRequests.get(context.event.request)?.prompt;
    const systemText = stepPrompt
      ? [systemPrompt, stepPrompt.text].filter(Boolean).join('\n\n')
      : tracking
        ? chatAssistantSystemText(tracking.prompt)
        : systemPrompt;
    // The turn's effort (#5005): the assistant prompt's `ai.effort`, else the
    // tier binding's the host selected. A turn without a tracked prompt
    // resolves the prompt here for its effort.
    const selection = prepared.selection
      ? withPromptEffort(
          prepared.selection,
          tracking?.prompt ??
            (db
              ? await resolveChatAssistantPrompt({
                  db: await resolveDatabase(db),
                  tenantId: principal.tenantId,
                  ...(systemPrompt ? { systemPrompt } : {}),
                }).catch(() => undefined)
              : undefined),
        )
      : undefined;
    return {
      abort,
      ai,
      model,
      clientTools,
      continuations,
      continuationKey: String(thread.id),
      turn: {
        ai,
        turnDriver: prepared.turnDriver,
        ...(selection ? { selection } : {}),
        ...(options.assistantSettings
          ? { assistantSettings: await options.assistantSettings(context) }
          : {}),
        deferWorkflowTurn: await resolveValue(
          options.deferWorkflowTurn,
          context,
        ),
        workflowTools: options.workflowTools,
        ...(await resolveValue(options.turnBudget, context).then((budget) =>
          budget ? { budget } : {},
        )),
        ...(await resolveValue(options.toolResultChars, context).then(
          (toolResultChars) =>
            toolResultChars !== undefined ? { toolResultChars } : {},
        )),
        ...(options.onExecution
          ? {
              onExecution: (execution: EngineExecution) =>
                options.onExecution!(context, execution),
            }
          : {}),
        ...(options.formatAssistantReply
          ? {
              formatAssistantReply: (content: string) =>
                options.formatAssistantReply!(content, context),
            }
          : {}),
        ...(options.onWorkflowEscalation
          ? {
              onWorkflowEscalation: (
                input: Parameters<
                  NonNullable<AssistantRunTypeOptions['onWorkflowEscalation']>
                >[0],
              ) => options.onWorkflowEscalation!(context, input),
            }
          : {}),
        waitForApproval: options.waitForApproval,
        approvalPolicy,
        approvals:
          prepared.turnDriver &&
          (options.waitForApproval || prepared.turnDriver.waitForApproval) &&
          !options.approvals
            ? undefined
            : approvals,
        thread: {
          id: String(thread.id),
          roomId: String(session.chatRoomId),
          agentSessionId: String(session.id),
        },
        principal: {
          runAsUserId: principal.userId,
          tenantId: principal.tenantId,
          allowedTools,
        },
        ...(db ? { db } : {}),
        ...(systemText ? { systemPrompt: systemText } : {}),
        ...(tracking ? { tracking } : {}),
        extraTools: [...(extraTools ?? [])],
        tools: [...tools],
        clientTools,
        continuations,
        continuationKey: String(thread.id),
        ...(model ? { model } : {}),
        ...(options.maxSteps !== undefined
          ? { maxSteps: options.maxSteps }
          : {}),
        ...(options.maxRepeatedCalls !== undefined
          ? { maxRepeatedCalls: options.maxRepeatedCalls }
          : {}),
        ...(await resolveValue(options.maxTurnTokens, context).then(
          (maxTurnTokens) =>
            maxTurnTokens !== undefined ? { maxTurnTokens } : {},
        )),
        ...(await resolveValue(options.maxTurnMs, context).then((maxTurnMs) =>
          maxTurnMs !== undefined ? { maxTurnMs } : {},
        )),
        ...(await resolveValue(options.replySchema, context).then(
          (replySchema) => (replySchema ? { replySchema } : {}),
        )),
        ...(options.requestTimeoutMs !== undefined
          ? { requestTimeoutMs: options.requestTimeoutMs }
          : {}),
        ...(options.emptyAnswerFallback !== undefined
          ? { emptyAnswerFallback: options.emptyAnswerFallback }
          : {}),
        ...(options.providerErrorFallback !== undefined
          ? { providerErrorFallback: options.providerErrorFallback }
          : {}),
        ...(await resolveValue(options.maxTokens, context).then((maxTokens) =>
          maxTokens !== undefined ? { maxTokens } : {},
        )),
        ...(options.temperature !== undefined
          ? { temperature: options.temperature }
          : {}),
        ...(principal.permissions
          ? { permissions: principal.permissions }
          : {}),
        ...(options.audit ? { audit: options.audit } : {}),
        ...(options.postgresRls !== undefined
          ? { postgresRls: options.postgresRls }
          : {}),
        onBehalfOfUserId: principal.userId,
        signal: abort.signal,
        ...(options.onUsage
          ? {
              onUsage: (usage: ToolLoopUsage) => {
                try {
                  options.onUsage?.(usage, context);
                } catch (error) {
                  safeLog(error);
                }
              },
            }
          : {}),
        ...(options.describeTool ? { describeTool: options.describeTool } : {}),
        onError: safeLog,
        serializeMessage: (message: unknown) => {
          if (!internalRequests.has(context.event.request))
            return publicMessage(message as ChatMessage);
          const wire = toAssistantMessageWire(message as ChatMessage);
          const metadata = parseObject((message as ChatMessage).metadata);
          return {
            ...wire,
            ...(metadata && 'workflowOutput' in metadata
              ? {
                  metadata: {
                    ...wire.metadata,
                    workflowOutput: metadata.workflowOutput,
                  },
                }
              : {}),
          };
        },
        author: {
          chatService: chat,
          agentSessionId: String(session.id),
          tenantId: principal.tenantId,
          threadId: String(thread.id),
          ...(internalRequests.has(context.event.request)
            ? { metadata: { assistantInternalTurn: true } }
            : {}),
          ...(options.authorInvocation
            ? { authorInvocation: options.authorInvocation }
            : {}),
          ...(options.collapseRecoveredFailures
            ? { collapseRecoveredFailures: true }
            : {}),
        },
      },
    };
  };

  const stream = (
    events: AsyncGenerator<AssistantTurnEvent<AssistantMessageWire>, unknown>,
    abort: AbortController,
    internalTurn = false,
  ) =>
    createAssistantTurnResponse(
      (async function* () {
        for await (const event of events) {
          if (internalTurn || options.toolPresentation !== 'generic') {
            yield event;
            continue;
          }
          // Provisional model text may describe internal work before the host
          // formats its final answer. The persisted answer remains public.
          if (event.type === 'token') continue;
          if (event.type === 'step' && event.step.kind !== 'thinking') {
            const step = event.step;
            const label = describeAssistantTool(
              step.tool,
              undefined,
              step.kind === 'tool_result'
                ? { ok: step.ok, observation: undefined }
                : undefined,
              { recordLabels: 'generic' },
            );
            yield {
              ...event,
              step: {
                ...step,
                tool: 'change',
                label:
                  step.kind === 'tool_call' ? 'Working on this action' : label,
                ...(step.kind === 'tool_result' ? { error: undefined } : {}),
              },
            };
          } else if (event.type === 'status') {
            yield {
              ...event,
              status: {
                ...event.status,
                label:
                  event.status.state === 'working'
                    ? 'Working on your request'
                    : event.status.state === 'done'
                      ? 'Done'
                      : event.status.state === 'error'
                        ? 'Could not complete this request'
                        : null,
              },
            };
          } else if (event.type === 'approval_needed') {
            yield {
              ...event,
              approval: {
                id: event.approval.id,
                callId: event.approval.id,
                tool: 'change',
                summary: 'Review this change',
              },
            };
          } else if (
            event.type === 'error' &&
            !options.publicTurnErrors?.includes(event.code ?? '')
          ) {
            yield { ...event, error: 'Could not complete this request.' };
          } else yield event;
        }
      })(),
      {
        ...(options.heartbeatMs !== undefined
          ? { heartbeatMs: options.heartbeatMs }
          : {}),
        onError: safeLog,
        // A cancelled body cancels the turn, even when the adapter never
        // aborts the request signal on disconnect.
        onCancel: () => abort.abort(),
      },
    );

  type TurnSetup = Awaited<ReturnType<typeof turnSetup>>;
  type TurnEvent = AssistantTurnEvent<AssistantMessageWire>;

  /**
   * Answer with a turn's events. `start` runs the turn on a chat service
   * and setup bound to the database it may use. Outside an RLS request
   * transaction that is the request's own, and the turn is detached. Inside
   * one, the transaction commits when the handler returns, so the turn never
   * keeps it: with `runtime` it runs, once that transaction has ended, in its
   * own principal-bound transaction (rebinding chat, tools and continuations
   * there, and first checking that `durableSend`, the stored user message,
   * committed); without `runtime` it runs to completion before returning.
   */
  const respondWithTurn = async (
    context: AssistantRequestContext,
    chat: ChatService,
    session: AgentSession,
    thread: ChatThread,
    prepared: PreparedTurn,
    setup: TurnSetup,
    first: TurnEvent | null,
    start: (
      chat: ChatService,
      setup: TurnSetup,
    ) => AsyncGenerator<TurnEvent, unknown>,
    durableSend?: string,
    turnEnded: () => void = () => {},
  ): Promise<Response> => {
    const internalTurn = internalRequests.has(context.event.request);
    const transaction = requestTransaction();
    const { principal } = context;
    const hosted =
      prepared.ai && getAssistantAiProvenance(prepared.ai)?.source === 'hosted';
    const produce =
      (turnChat: ChatService, turnSetup: TurnSetup) =>
      (emit: (event: TurnEvent) => void) => {
        const run = () => pump(start(turnChat, turnSetup))(emit);
        if (!hosted) return run();
        const current = getCurrentTenant();
        if (
          current?.tenantId === principal.tenantId &&
          current.userId === principal.userId
        ) {
          return run();
        }
        return withTenant(
          { tenantId: principal.tenantId, userId: principal.userId },
          run,
        );
      };
    if (!transaction) {
      const turn = detached(first, produce(chat, setup));
      void turn.settled.finally(turnEnded);
      return stream(turn.events, prepared.abort, internalTurn);
    }
    const isActive = transaction.isActive;
    if (!runtime || typeof isActive !== 'function') {
      const turn = detached(first, produce(chat, setup));
      await turn.settled;
      turnEnded();
      return stream(turn.events, prepared.abort, internalTurn);
    }
    // The request's authority, frozen before the response returns (an empty
    // set stays empty): the principal's snapshot, else the permissions the
    // request's RLS context published. Always the cap, so the turn runs with
    // (this snapshot ∩ live at bind) and never gains a later grant.
    const bound = {
      id: principal.userId,
      tenantId: principal.tenantId,
      scopes: Object.freeze([
        ...(principal.permissions ??
          getCurrentSessionPermissionContext()?.permissions ??
          []),
      ]),
    };
    /** Record the stored send as failed, in a fresh lifetime. */
    const settleFailed = async (messageId: string, onlyIfStored = false) => {
      try {
        await runtime.runAsPrincipal(bound, async () => {
          const settleChat = await chatFor({ event: context.event, principal });
          if (onlyIfStored) {
            const stored = await settleChat.getThreadMessageReplies({
              threadId: String(thread.id),
              messageId,
              actorProfileId: principal.profileId,
              tenantId: principal.tenantId,
            });
            if (!stored?.message) return;
          }
          await settleOutcome(
            settleChat,
            principal,
            String(thread.id),
            messageId,
          )('failed');
        });
      } catch (settleError) {
        safeLog(settleError);
      }
    };
    /** After a timed-out start: settle the send once its request ends. */
    const settleLateSend = async (
      requestActive: () => boolean,
      messageId: string,
    ) => {
      try {
        if (await requestEnded(requestActive, abandonedTurnMs)) {
          await settleFailed(messageId, true);
        } else {
          safeLog(
            new Error(
              'mountAssistantRoutes: the request transaction never ended; its send was not settled.',
            ),
          );
        }
      } catch (error) {
        safeLog(error);
      }
    };
    const ownLifetime = async (emit: (event: TurnEvent) => void) => {
      // Events after which the browser acts on stored state (resume, retry,
      // reload) wait until this lifetime has committed, with all that follow.
      const held: TurnEvent[] = [];
      let sendConfirmed = false;
      const requestActive = () => isActive.call(transaction) as boolean;
      try {
        if (!(await requestEnded(requestActive, turnStartTimeoutMs))) {
          // Never abandon the send: once the request's transaction ends,
          // settle it if it committed (a rollback stored nothing).
          if (durableSend) void settleLateSend(requestActive, durableSend);
          throw new Error(
            'mountAssistantRoutes: the request transaction did not end; the turn did not run.',
          );
        }
        await runtime.runAsPrincipal(bound, async (granted) => {
          // The turn's authority is the bound principal's effective set, as
          // narrowed at bind time; the pre-bind snapshot never reaches it.
          const turnContext: AssistantRequestContext = {
            event: context.event,
            ...(context.requestContext
              ? { requestContext: context.requestContext }
              : {}),
            principal: {
              ...principal,
              permissions: effectiveScopes(granted, bound.scopes),
            },
          };
          const turnChat = await chatFor(turnContext);
          if (durableSend) {
            const stored = await turnChat.getThreadMessageReplies({
              threadId: String(thread.id),
              messageId: durableSend,
              actorProfileId: principal.profileId,
              tenantId: principal.tenantId,
            });
            if (!stored?.message) {
              throw new Error(
                'mountAssistantRoutes: the send was not stored; the turn did not run.',
              );
            }
            sendConfirmed = true;
          }
          const turnSetupInLifetime = await turnSetup(
            turnContext,
            turnChat,
            session,
            thread,
            prepared,
            false,
          );
          await produce(
            turnChat,
            turnSetupInLifetime,
          )((event) => {
            if (held.length > 0 || HELD_UNTIL_COMMIT.has(event.type)) {
              held.push(event);
            } else {
              emit(event);
            }
          });
        });
        for (const event of held) emit(event);
      } catch (error) {
        // Nothing the turn wrote committed: settle the send as failed (in a
        // fresh lifetime) so it does not wait out `abandonedTurnMs`.
        safeLog(error);
        if (durableSend && sendConfirmed) await settleFailed(durableSend);
        emit({
          type: 'error',
          error: ASSISTANT_TURN_GENERIC_ERROR,
          code: 'internal_error',
        });
        emit({
          type: 'status',
          status: { state: 'error', label: ASSISTANT_TURN_GENERIC_ERROR },
        });
      }
    };
    const turn = detached(first, ownLifetime);
    void turn.settled.finally(turnEnded);
    return stream(turn.events, prepared.abort, internalTurn);
  };

  // ---- route bodies ------------------------------------------------------

  const listThreads = async (context: AssistantRequestContext) => {
    const { principal } = context;
    const scopeLockKey = `${principal.tenantId}:${agentId}:${principal.profileId}:${dockSessionKey ?? ''}`;
    await waitForPendingScopeWrites(scopeLockKey);
    const chat = await chatFor(context);
    const session = await findSession(chat, principal);
    if (!session?.chatRoomId) return json({ items: [] });
    const threads = await chat.listRoomThreads({
      roomId: session.chatRoomId,
      actorProfileId: principal.profileId,
      tenantId: principal.tenantId,
    });
    // Refresh by the same session ID (not findSession, which could return a
    // replacement session after expiry/rollover) so scopes match `session.chatRoomId`.
    const refreshedSession = session.id
      ? await chat.getAgentSession({
          agentSessionId: String(session.id),
          tenantId: principal.tenantId,
        })
      : null;
    const scopes = readThreadContextScopes(
      refreshedSession &&
        refreshedSession.participantProfileId === principal.profileId
        ? refreshedSession
        : session,
    );
    return json({
      items: threads.map((thread) =>
        toAssistantThreadWire(thread, scopes[String(thread.id)] ?? null),
      ),
    });
  };

  const createThread = async (context: AssistantRequestContext) => {
    const body = await readJsonObject(context.event.request, maxBody);
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > MAX_TITLE_LENGTH) {
      throw badRequest(
        `A title of 1 to ${MAX_TITLE_LENGTH} characters is required.`,
      );
    }
    const parsedScope = parseAssistantThreadContextScope(body.contextScope);
    if (parsedScope.error) {
      throw badRequest(parsedScope.error);
    }
    const { principal } = context;
    const chat = await chatFor(context);
    const allowedTools = await allowedToolsFor(context);
    const scopeLockKey = `${principal.tenantId}:${agentId}:${principal.profileId}:${dockSessionKey ?? ''}`;
    const { thread, scope } = await withSessionScopeLock(
      scopeLockKey,
      async () => {
        const { thread: createdThread } = await chat.startScopedAgentThread({
          tenantId: principal.tenantId,
          agentId,
          actorProfileId: principal.profileId,
          allowedTools,
          sessionKey: dockSessionKey,
          title,
          ...(parsedScope.scope
            ? {
                contextUpdater: (session, t) => ({
                  [SESSION_THREAD_SCOPES_FIELD]: {
                    ...readThreadContextScopes(session),
                    [String(t.id)]: parsedScope.scope,
                  },
                }),
              }
            : {}),
        });
        return { thread: createdThread, scope: parsedScope.scope };
      },
    );
    return json({ thread: toAssistantThreadWire(thread, scope) }, 201);
  };

  const loadMessages = async (
    context: AssistantRequestContext,
    threadId: string,
  ) => {
    const { principal } = context;
    const chat = await chatFor(context);
    const session = await findSession(chat, principal);
    await requireOwnThread(chat, principal, session, threadId);
    const messages = await chat.getThreadMessages({
      threadId,
      actorProfileId: principal.profileId,
      tenantId: principal.tenantId,
      limit: 200,
      visibility: 'conversation',
    });
    let items = messages.map(publicMessage);
    if (options.approvals || options.approvalContinuations) {
      let approvals: Awaited<ReturnType<typeof ownedThreadApprovals>> = [];
      try {
        approvals = await ownedThreadApprovals(context, threadId);
      } catch (error) {
        // Reading one's conversation does not require being a tenant owner.
        // Only the owner-authorized projection disappears when authority is revoked.
        if (
          !(error instanceof OwnerApprovalError) ||
          error.code !== 'forbidden'
        )
          throw error;
      }
      const shown = new Set(
        items.flatMap((message) => {
          const approval = parseObject(message.toolCallData?.approval);
          return typeof approval?.id === 'string' ? [approval.id] : [];
        }),
      );
      const oldestPersisted = items.length
        ? Math.min(...items.map((message) => Date.parse(message.createdAt)))
        : -Infinity;
      const unsettled = new Set(
        approvals
          .filter(
            (record) =>
              record.continuation &&
              ['pending', 'approved', 'executing'].includes(record.status),
          )
          .map((record) => record.id),
      );
      for (const record of approvals) {
        if (
          !record.continuation ||
          (!unsettled.has(record.id) && record.createdAt < oldestPersisted) ||
          shown.has(record.id)
        )
          continue;
        const view = await publicApproval(record);
        items.push({
          id: `approval:${record.id}`,
          threadId,
          role: 'tool',
          content: view.summary,
          createdAt: new Date(record.createdAt).toISOString(),
          toolCallData: { approval: view },
        });
        shown.add(record.id);
      }
      // Recent native outcomes share the historical page's 200-item bound;
      // outstanding decisions remain visible even when older than that page.
      items.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const outstanding = items.filter((message) => {
        const approval = parseObject(message.toolCallData?.approval);
        return typeof approval?.id === 'string' && unsettled.has(approval.id);
      });
      const outstandingIds = new Set(outstanding.map((message) => message.id));
      items = [
        ...items
          .filter((message) => !outstandingIds.has(message.id))
          .slice(-200),
        ...outstanding,
      ].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    }
    return json({ items });
  };

  /**
   * The answer for a send whose reservation (its deterministic user-message
   * id) is already stored, or `null` when it is not. Replies are the
   * messages linked to the send (`replyToMessageId`), never "whatever
   * follows it", so overlapping sends in one thread keep their own replies.
   * Legacy replies written without the link are not attributed.
   */
  const reservationAnswer = async (
    context: AssistantRequestContext,
    chat: ChatService,
    session: AgentSession,
    threadId: string,
    messageId: string,
  ): Promise<Response | null> => {
    const { principal } = context;
    const stored = await chat.getThreadMessageReplies({
      threadId,
      messageId,
      actorProfileId: principal.profileId,
      tenantId: principal.tenantId,
      visibility: 'conversation',
    });
    const anchor = stored?.message;
    if (
      !stored ||
      anchor?.role !== 'user' ||
      anchor.senderProfileId !== principal.profileId
    ) {
      return null;
    }
    const userMessage = publicMessage(anchor);
    const after = stored.replies.map(publicMessage);
    const assistantMessage = [...after]
      .reverse()
      .find((message) => message.role === 'assistant');
    const answer = (
      outcome: AssistantDuplicateSendWire['outcome'],
    ): Response => {
      const body: AssistantDuplicateSendWire = {
        duplicate: true,
        inProgress: outcome === 'in_progress',
        outcome,
        userMessage,
        ...(assistantMessage ? { assistantMessage } : {}),
        messages: after,
      };
      return json(body, 200);
    };
    const turnFailed = () =>
      new AssistantRouteError(
        409,
        'turn_failed',
        'The assistant could not answer this message. Send it again.',
      );
    const metadata = parseObject(anchor.metadata) ?? {};
    const recorded = metadata.turnOutcome;
    // A linked assistant reply is the turn's final answer (the runner
    // stores exactly one, when the turn finishes; tool results are role
    // `tool`; a suspension stores none), so it is completion evidence even
    // if the outcome marker is stale or its write was lost.
    if (assistantMessage) return answer('completed');
    if (recorded === 'failed') throw turnFailed();
    if (recorded === 'cancelled') return answer('cancelled');
    if (recorded === 'completed') return answer('completed');
    if (recorded === 'suspended') {
      // Waiting on the browser: alive exactly as long as its continuation.
      const continuationId = nonEmpty(metadata.turnContinuationId);
      if (!continuationId) throw turnFailed();
      const store = continuationStoreFor(context, chat, session);
      const alive = store.has
        ? await store.has(threadId, continuationId)
        : Date.now() - new Date(String(metadata.turnSettledAt)).getTime() <=
          DEFAULT_CONTINUATION_TTL_MS;
      if (!alive) throw turnFailed();
      return answer('in_progress');
    }
    // Not settled yet (no marker), or a resumed leg running: abandoned once
    // older than `abandonedTurnMs`, measured from when it last started.
    const since =
      recorded === 'running' ? metadata.turnSettledAt : anchor.created_at;
    const age = Date.now() - new Date(String(since)).getTime();
    if (Number.isFinite(age) && age > abandonedTurnMs) throw turnFailed();
    return answer('in_progress');
  };

  /**
   * Whether a stored send of this thread, other than `ownId`, still has its
   * turn running: unsettled or `running`, unanswered, and not abandoned. A
   * turn waiting on the browser (`suspended`) is not running.
   */
  const otherTurnRunning = async (
    context: AssistantRequestContext,
    chat: ChatService,
    threadId: string,
    ownId: string,
  ): Promise<boolean> => {
    const { principal } = context;
    const scope = {
      threadId,
      actorProfileId: principal.profileId,
      tenantId: principal.tenantId,
    };
    const recent = await chat.getThreadMessages({
      ...scope,
      limit: 20,
      roles: ['user'],
    });
    for (const message of recent) {
      if (String(message.id) === ownId) continue;
      if (message.senderProfileId !== principal.profileId) continue;
      const metadata = parseObject(message.metadata) ?? {};
      if (!nonEmpty(metadata.clientRequestId)) continue;
      const outcome = metadata.turnOutcome ?? null;
      if (outcome !== null && outcome !== 'running') continue;
      const since =
        outcome === 'running' ? metadata.turnSettledAt : message.created_at;
      if (!(Date.now() - new Date(String(since)).getTime() <= abandonedTurnMs))
        continue;
      const stored = await chat.getThreadMessageReplies({
        ...scope,
        messageId: String(message.id),
        visibility: 'conversation',
      });
      if (stored?.replies.some((reply) => reply.role === 'assistant')) continue;
      return true;
    }
    return false;
  };

  /**
   * Take the thread for one send, or refuse. Atomic within this process;
   * across processes it rests on the stored state, so two sends that arrive
   * at the same instant on different processes can both be accepted.
   */
  const claimThread = async (
    context: AssistantRequestContext,
    chat: ChatService,
    threadId: string,
    sendId: string,
  ) => {
    const key = `${context.principal.tenantId}:${threadId}`;
    const busy = () =>
      new AssistantRouteError(
        409,
        'turn_in_progress',
        'The assistant is still answering the previous message. Wait for it, then send again.',
      );
    const held = runningSends.get(key);
    const live = held && held.until > Date.now() ? held : undefined;
    if (live && live.id !== sendId) throw busy();
    runningSends.set(key, { id: sendId, until: Date.now() + abandonedTurnMs });
    const release = () => {
      if (runningSends.get(key)?.id === sendId) runningSends.delete(key);
    };
    try {
      if (await otherTurnRunning(context, chat, threadId, sendId)) throw busy();
    } catch (error) {
      release();
      throw error;
    }
    return {
      release,
      // A repeat of the claiming send leaves the claim to the first.
      abandon: live ? () => {} : release,
    };
  };

  /** Record the turn's outcome on its send; never fails the response. */
  const settleOutcome =
    (
      chat: ChatService,
      principal: AssistantPrincipal,
      threadId: string,
      messageId: string,
    ) =>
    async (
      outcome: ChatClientRequestOutcome,
      settings: { quiet?: boolean } = {},
    ) => {
      try {
        await chat.recordClientRequestOutcome({
          tenantId: principal.tenantId,
          threadId,
          messageId,
          actorProfileId: principal.profileId,
          outcome,
          resumedFrom: null,
        });
      } catch (error) {
        // `quiet`: the send may never have been stored.
        if (!settings.quiet) safeLog(error);
      }
    };

  /**
   * The turn runner's own lifecycle reports (`onState`), recorded on the send
   * they belong to. The send comes from the runner: the user message for a
   * first leg, the consumed continuation for a resumed one — never from the
   * request. Writes are monotonic compare-and-set (`ChatService`).
   */
  const recordTurnState =
    (chat: ChatService, principal: AssistantPrincipal, threadId: string) =>
    async (state: AssistantTurnState): Promise<boolean> => {
      // A continuation without an origin has no send to record against.
      if (!state.originMessageId) return true;
      return chat.recordClientRequestOutcome({
        tenantId: principal.tenantId,
        threadId,
        messageId: state.originMessageId,
        actorProfileId: principal.profileId,
        outcome: state.state,
        resumedFrom: state.resumedFrom,
        continuationId: state.continuationId ?? null,
      });
    };

  const sendMessage = async (
    baseContext: AssistantRequestContext,
    threadId: string,
  ) => {
    const body = await readJsonObject(baseContext.event.request, maxBody);
    const context = withRequestContext(baseContext, body.context);
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) throw badRequest('The message is empty.', 'empty_message');
    if (content.length > maxContent) {
      throw new AssistantRouteError(
        413,
        'message_too_long',
        `Messages are limited to ${maxContent} characters.`,
      );
    }
    const clientRequestId = body.clientRequestId;
    if (
      typeof clientRequestId !== 'string' ||
      !CLIENT_REQUEST_ID.test(clientRequestId)
    ) {
      throw badRequest('clientRequestId is missing or invalid.');
    }
    const references = body.attachments;
    if (
      references !== undefined &&
      references !== null &&
      (!Array.isArray(references) ||
        references.length > MAX_ATTACHMENTS_PER_MESSAGE)
    ) {
      throw badRequest('attachments must be a short list.');
    }
    const hasAttachments = Array.isArray(references) && references.length > 0;
    if (hasAttachments && !options.attachments) {
      throw badRequest(
        'This assistant does not accept attachments.',
        'attachments_unsupported',
      );
    }
    // Validate the model before any write.
    resolveModel(body.model);

    const { principal } = context;
    const chat = await chatFor(context);
    const session = await findSession(chat, principal);
    const thread = await requireOwnThread(chat, principal, session, threadId);
    if (!session?.chatRoomId) throw notFound();

    const internal = await options.internalTurn?.(context);
    if (internal) {
      if (!internal.userMessage.trim())
        throw badRequest('The pass input is empty.');
      if (internal.originMessageId) {
        const original = await chat.getThreadMessageReplies({
          threadId,
          messageId: internal.originMessageId,
          actorProfileId: principal.profileId,
          tenantId: principal.tenantId,
        });
        if (
          original?.message?.role !== 'user' ||
          original.message.senderProfileId !== principal.profileId
        )
          throw notFound();
      }
      internalRequests.set(context.event.request, internal.step ?? null);
      const prepared = await prepareTurn(context, body);
      const setup = await turnSetup(context, chat, session, thread, prepared);
      const earlier =
        historyLimit > 0
          ? await chat.getThreadMessages({
              threadId,
              actorProfileId: principal.profileId,
              tenantId: principal.tenantId,
              limit: historyLimit,
              roles: HISTORY_REPLAY_ROLES,
            })
          : [];
      const withheld = await options.withheldReplies?.(
        context,
        threadId,
        earlier,
      );
      const history: AIMessage[] = earlier
        .filter(
          (message) => message.role === 'user' || message.role === 'assistant',
        )
        .map((message) => ({
          role: message.role as 'user' | 'assistant',
          content:
            message.role === 'assistant' && isFallbackReply(message)
              ? FALLBACK_HISTORY_PLACEHOLDER
              : withheld?.has(String(message.id))
                ? WITHHELD_HISTORY_PLACEHOLDER
                : message.content,
        }));
      return respondWithTurn(
        context,
        chat,
        session,
        thread,
        prepared,
        setup,
        null,
        (_turnChat, turnSetupFor) =>
          runAssistantTurn<AssistantMessageWire>({
            ...turnSetupFor.turn,
            history,
            userMessage: internal.userMessage,
            originMessageId: internal.originMessageId,
          }),
      );
    }

    // The reservation is the user message's deterministic primary key, scoped
    // to tenant, room, thread, actor and clientRequestId: the database's
    // primary-key uniqueness makes it atomic and durable across replicas.
    const reservationId = clientRequestMessageId({
      tenantId: principal.tenantId,
      roomId: session.chatRoomId,
      threadId,
      actorProfileId: principal.profileId,
      clientRequestId,
    });
    const known = await reservationAnswer(
      context,
      chat,
      session,
      threadId,
      reservationId,
    );
    if (known) return known;

    // One running turn per thread, whichever surface sends.
    const claim = await claimThread(context, chat, threadId, reservationId);
    const room = session.chatRoomId;
    const storeAndRun = async (): Promise<Response> => {
      let attachments: ChatMessageAttachment[] | null = null;
      if (hasAttachments && options.attachments) {
        const verified = await options.attachments.verify(
          references as unknown[],
          context,
        );
        if (!verified || verified.length !== (references as unknown[]).length) {
          throw badRequest(
            'An attachment could not be found.',
            'attachment_not_found',
          );
        }
        attachments = verified.map((record) => ({
          id: record.id,
          filename: record.name,
          contentType: record.contentType,
          size: record.size,
          ...(record.url ? { url: record.url } : {}),
        }));
      }

      // Everything that can refuse (the AI factory's 503 included) runs before
      // the reservation, so a refused send stores nothing.
      const prepared = await prepareTurn(context, body);
      const setup = await turnSetup(context, chat, session, thread, prepared);

      // A failure after the reservation may have been stored settles it as
      // failed (a no-op when nothing was stored), so a retry is told so at
      // once instead of waiting out `abandonedTurnMs`.
      const recordFailure = settleOutcome(
        chat,
        principal,
        threadId,
        reservationId,
      );
      let userMessage: ChatMessage;
      try {
        userMessage = await chat.sendMessage({
          tenantId: principal.tenantId,
          roomId: room,
          threadId,
          actorProfileId: principal.profileId,
          agentSessionId: String(session.id),
          content,
          clientRequestId,
          attachments,
        });
      } catch (error) {
        if (error instanceof ChatClientRequestConflictError) {
          // Another request (any replica) took this reservation first.
          const answer = await reservationAnswer(
            context,
            chat,
            session,
            threadId,
            reservationId,
          );
          if (answer) {
            claim.abandon();
            return answer;
          }
        } else {
          await recordFailure('failed', { quiet: true });
        }
        throw error;
      }
      const userWire = toAssistantMessageWire(userMessage);

      try {
        const history: AIMessage[] = [];
        if (historyLimit > 0) {
          // `historyLimit` counts replayed turns, not raw rows (#4458): the
          // role filter runs in SQL, so persisted tool rows never take a
          // slot. `+ 1` covers this send, which is already stored. The read
          // is bounded by the limit whatever the thread holds.
          const earlier = await chat.getThreadMessages({
            threadId,
            actorProfileId: principal.profileId,
            tenantId: principal.tenantId,
            limit: historyLimit + 1,
            roles: HISTORY_REPLAY_ROLES,
          });
          const withheld = await options.withheldReplies?.(
            context,
            threadId,
            earlier,
          );
          for (const message of earlier) {
            if (String(message.id) === userWire.id) continue;
            if (message.role !== 'user' && message.role !== 'assistant') {
              continue;
            }
            if (!message.content) continue;
            // A fallback reply is not a model answer: never replay it as one
            // (#4379); a fixed marker keeps the roles alternating.
            history.push({
              role: message.role,
              content:
                message.role === 'assistant' && isFallbackReply(message)
                  ? FALLBACK_HISTORY_PLACEHOLDER
                  : withheld?.has(String(message.id))
                    ? WITHHELD_HISTORY_PLACEHOLDER
                    : message.content,
            });
          }
        }

        const transcript = history.slice(-historyLimit);
        return await respondWithTurn(
          context,
          chat,
          session,
          thread,
          prepared,
          setup,
          { type: 'message', message: userWire },
          (turnChat, turnSetupFor) =>
            runAssistantTurn<AssistantMessageWire>({
              ...turnSetupFor.turn,
              history: transcript,
              userMessage: content,
              // Every reply links to this send, and a suspension keeps it.
              originMessageId: userWire.id,
              onState: async (state) => {
                const recorded = await recordTurnState(
                  turnChat,
                  principal,
                  threadId,
                )(state);
                if (state.state !== 'running') claim.release();
                return recorded;
              },
            }),
          userWire.id,
          claim.release,
        );
      } catch (error) {
        claim.release();
        await recordFailure('failed');
        throw error;
      }
    };
    try {
      return await storeAndRun();
    } catch (error) {
      claim.abandon();
      throw error;
    }
  };

  const resumeTurn = async (
    baseContext: AssistantRequestContext,
    threadId: string,
  ) => {
    const body = await readJsonObject(baseContext.event.request, maxBody);
    const context = withRequestContext(baseContext, body.context);
    const continuationId = requireId(body.continuationId, 'continuationId');
    if (
      !Array.isArray(body.results) ||
      body.results.length > MAX_CLIENT_TOOLS
    ) {
      throw badRequest('results must be a list of tool results.');
    }
    const results: ClientToolResultInput[] = body.results.map((raw) => {
      const entry = raw as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object') {
        throw badRequest('Each result must be an object.');
      }
      const id = requireId(entry.id, 'result id');
      if (typeof entry.ok !== 'boolean') {
        throw badRequest('Each result needs an ok flag.');
      }
      const result =
        typeof entry.result === 'string'
          ? entry.result.slice(0, MAX_CLIENT_TOOL_RESULT_CHARS)
          : undefined;
      const error =
        typeof entry.error === 'string' ? entry.error.slice(0, 500) : undefined;
      return {
        id,
        ok: entry.ok,
        ...(result !== undefined ? { result } : {}),
        ...(error !== undefined ? { error } : {}),
      };
    });
    resolveModel(body.model);

    const { principal } = context;
    const chat = await chatFor(context);
    const session = await findSession(chat, principal);
    const thread = await requireOwnThread(chat, principal, session, threadId);
    if (!session) throw notFound();
    const prepared = await prepareTurn(context, body);
    const setup = await turnSetup(context, chat, session, thread, prepared);
    // The send this leg belongs to comes only from the continuation it
    // consumes (stored server-side when the turn suspended), reported by the
    // runner; a request's `clientRequestId` is ignored here. A missing,
    // foreign or expired continuation is never consumed, so it changes no
    // send.
    return respondWithTurn(
      context,
      chat,
      session,
      thread,
      prepared,
      setup,
      null,
      (turnChat, turnSetupFor) =>
        runAssistantTurn<AssistantMessageWire>({
          ...turnSetupFor.turn,
          resume: { continuationId, results },
          onState: recordTurnState(turnChat, principal, threadId),
        }),
    );
  };

  const uploadAttachment = async (context: AssistantRequestContext) => {
    const storage = options.attachments;
    if (!storage) {
      throw new AssistantRouteError(
        404,
        'attachments_unsupported',
        'This assistant does not accept attachments.',
      );
    }
    const request = context.event.request;
    const type = request.headers.get('content-type') ?? '';
    if (!/^multipart\/form-data\b/i.test(type)) {
      throw new AssistantRouteError(
        415,
        'unsupported_media_type',
        'Upload a file as multipart/form-data.',
      );
    }
    const maxBytes = storage.maxBytes ?? DEFAULT_ASSISTANT_MAX_ATTACHMENT_BYTES;
    const bytes = await readBounded(request, maxBytes + 64 * 1024);
    let form: FormData;
    try {
      form = await new Response(
        bytes as unknown as ConstructorParameters<typeof Response>[0],
        {
          headers: { 'content-type': type },
        },
      ).formData();
    } catch {
      throw badRequest('The upload could not be read.');
    }
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      throw badRequest('Attach the upload as the `file` field.');
    }
    if (file.size > maxBytes) {
      throw new AssistantRouteError(
        413,
        'payload_too_large',
        'The file is too large.',
      );
    }
    const record = await storage.upload(file as File, context);
    return json(
      {
        attachment: {
          id: record.id,
          name: record.name,
          contentType: record.contentType,
          size: record.size,
          ...(record.url ? { url: record.url } : {}),
        },
      },
      201,
    );
  };

  const runAction = async (
    context: AssistantRequestContext,
    phase: 'preview' | 'apply',
  ) => {
    if (!options.actions) {
      throw new AssistantRouteError(
        404,
        'actions_unsupported',
        'This assistant has no actions.',
      );
    }
    const body = await readJsonObject(context.event.request, maxBody);
    if (body.phase !== phase) {
      throw badRequest(`Expected a ${phase} request.`);
    }
    const adapter = await resolveValue(options.actions.adapter, context);
    if (!adapter) throw new Error('No data-surface action adapter resolved.');
    const { principal } = context;
    const allowedTools = await allowedToolsFor(context);
    const db = await dbFor(context);
    const actionContext = {
      principal: {
        ...(db ? { db } : {}),
        principal: {
          runAsUserId: principal.userId,
          tenantId: principal.tenantId,
          allowedTools,
        },
        onBehalfOfUserId: principal.userId,
        ...(principal.permissions
          ? { permissions: principal.permissions }
          : {}),
        ...(options.audit ? { audit: options.audit } : {}),
        ...(options.postgresRls !== undefined
          ? { postgresRls: options.postgresRls }
          : {}),
      },
    } as Parameters<AssistantActionAdapter['preview']>[1];
    const request = body as unknown as Parameters<
      AssistantActionAdapter['preview']
    >[0];
    try {
      const result =
        phase === 'preview'
          ? await adapter.preview(request, actionContext)
          : await adapter.apply(request, actionContext);
      return json({ result });
    } catch (error) {
      safeLog(error);
      return json(
        {
          error:
            phase === 'apply'
              ? 'The change may or may not have been applied. Check again.'
              : GENERIC_ERROR,
          code: phase === 'apply' ? 'outcome_unknown' : 'internal_error',
        },
        500,
      );
    }
  };

  // Approval identity/arguments come exclusively from the saved server envelope.
  const authorityFor = async (context: AssistantRequestContext) => {
    const supplied = await resolveValue(options.approvals, context);
    if (supplied) return supplied;
    const configured = await dbFor(context);
    const db = configured
      ? await resolveDatabase(configured)
      : (
          await ObjectRegistry.getCollection(
            '@happyvertical/smrt-chat:AgentSession',
            {},
          )
        ).db;
    return new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      (actor) => isApprovalOwner(db, actor),
      Date.now,
      options.approvalTtlMs ? { ttlMs: options.approvalTtlMs } : {},
    );
  };
  const approvalActor = (context: AssistantRequestContext) => ({
    id: context.principal.userId,
    tenantId: context.principal.tenantId,
  });
  const publicApproval = async (
    record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
  ) => {
    const presentation =
      options.toolPresentation === 'generic'
        ? await options.presentApproval?.(record)
        : undefined;
    return {
      id: record.id,
      tool: options.toolPresentation === 'generic' ? 'change' : record.tool,
      callId:
        record.continuation || options.toolPresentation === 'generic'
          ? record.id
          : record.callId,
      summary:
        options.toolPresentation === 'generic'
          ? (presentation?.summary ?? 'Review this change')
          : record.summary,
      ...(presentation
        ? {
            presentation: {
              summary: presentation.summary,
              ...(presentation.details?.length
                ? { details: presentation.details }
                : {}),
            },
          }
        : {}),
      status: record.status,
      decidedBy: record.decidedBy,
      decidedAt: record.decidedAt,
      ...(options.approvalRevision
        ? { revision: options.approvalRevision(record) }
        : {}),
      ...(options.toolPresentation === 'generic' ||
      record.continuation ||
      record.result === undefined
        ? {}
        : { result: record.result }),
    };
  };
  const ownedThreadApprovals = async (
    context: AssistantRequestContext,
    threadId: string,
  ) => {
    const chat = await chatFor(context);
    await requireOwnThread(
      chat,
      context.principal,
      await findSession(chat, context.principal),
      threadId,
    );
    const rows = await (await authorityFor(context)).list(
      approvalActor(context),
      false,
    );
    return rows.filter((record) => {
      const principal = parseObject(record.context.principal);
      return (
        record.tenantId === context.principal.tenantId &&
        record.requestedBy === context.principal.userId &&
        record.context.threadId === threadId &&
        principal?.userId === context.principal.userId &&
        principal.tenantId === context.principal.tenantId &&
        principal.profileId === context.principal.profileId
      );
    });
  };
  const listApprovals = async (
    context: AssistantRequestContext,
    threadId: string,
  ) =>
    json({
      approvals: await Promise.all(
        (await ownedThreadApprovals(context, threadId)).map(publicApproval),
      ),
    });
  const decideApproval = async (
    context: AssistantRequestContext,
    id: string,
  ) => {
    const body = await readJsonObject(context.event.request, maxBody);
    if (typeof body.approve !== 'boolean')
      throw badRequest('Choose approve or deny.');
    const authority = await authorityFor(context);
    await authority.authorize(approvalActor(context));
    const record = await authority.get(context.principal.tenantId, id);
    if (!record) throw notFound();
    if (record.continuation) {
      const continuations = await resolveValue(
        options.approvalContinuations,
        context,
      );
      if (!continuations) throw notFound();
      return json({
        approval: await publicApproval(
          await continuations.decide(approvalActor(context), id, body.approve),
        ),
      });
    }
    const original = record.context.principal as unknown as AssistantPrincipal;
    const originalContext: AssistantRequestContext = {
      event: context.event,
      principal: original,
    };
    const chat = await chatFor(originalContext);
    const session = await findSession(chat, original);
    const threadId = String(record.context.threadId);
    await requireOwnThread(chat, original, session, threadId);
    if (!session || String(session.id) !== record.context.agentSessionId)
      throw notFound();
    let decision = await authority.decide(
      approvalActor(context),
      id,
      body.approve,
    );
    const authorResult = async (
      content: string,
      ok: boolean,
      refused = false,
      label = content,
    ) =>
      sendAgentReply(chat, {
        tenantId: original.tenantId,
        agentSessionId: String(session.id),
        threadId,
        replyToMessageId:
          typeof record.context.originMessageId === 'string'
            ? record.context.originMessageId
            : null,
        kind: 'tool',
        messageType: 'tool_result',
        content,
        toolCallData: {
          id: record.callId,
          name: record.tool,
          args: record.args,
          status: refused ? 'refused' : ok ? 'success' : 'error',
          approvalId: id,
          label,
        },
      });
    if (decision.status === 'denied') {
      await authorResult(
        'The owner denied this tool call. It did not run.',
        false,
      );
      await sendAgentReply(chat, {
        tenantId: original.tenantId,
        agentSessionId: String(session.id),
        threadId,
        kind: 'assistant',
        messageType: 'text',
        content: 'The owner denied this tool call. It did not run.',
        metadata: {
          approvalId: id,
          approvalStatus: 'denied',
          [ASSISTANT_INTERFACE_MESSAGE_METADATA]: 'approval-denied',
        },
      });
    } else if (
      decision.status === 'approved' &&
      record.context.driver === 'builtin'
    ) {
      await authority.consume(original.tenantId, id);
      let result: unknown;
      let ok = false;
      let refused = false;
      let stale = false;
      try {
        stale = await approvalIsStale(
          record,
          await resolveValue(options.approvalPolicy, originalContext),
        );
        if (stale) throw new Error('The approved values changed.');
        // Re-resolve offerings and permissions: the original ceiling can only shrink.
        const allowed = (await allowedToolsFor(originalContext)).filter(
          (name) =>
            (record.context.allowedTools as string[]).includes(name) &&
            session.getAllowedTools().includes(name),
        );
        const db = await dbFor(originalContext);
        const resolver = await PermissionResolver.create({
          ...(db ? { db } : {}),
        });
        const live = (
          await resolver.resolvePermissions(original.userId, original.tenantId)
        ).permissions;
        const permissions = [...live].filter((permission) =>
          (record.context.permissionCeiling as string[]).includes(permission),
        );
        const extra = [
          ...((await resolveValue(options.extraTools, originalContext)) ?? []),
        ];
        const tools = await manifestToolsFor(
          originalContext,
          allowed,
          extra,
          db,
        );
        result = await executeAsPrincipal(
          {
            principal: {
              runAsUserId: original.userId,
              tenantId: original.tenantId,
              allowedTools: allowed,
              bindingMetadata: { threadId },
            },
            ...(db ? { db } : {}),
            permissions,
            postgresRls: options.postgresRls,
            audit: options.audit,
          },
          async (run) => {
            run.assertToolAllowed(record.tool);
            const tool = tools.find((tool) => tool.slug === record.tool);
            if (tool)
              return invokeManifestTool(run, tool, record.args, {
                db: run.context.database ?? db,
              });
            const custom = extra.find((tool) => tool.slug === record.tool);
            if (!custom)
              throw new Error('The approved tool is no longer offered.');
            return custom.execute({
              run,
              args: record.args,
              db: run.context.database ?? db,
            });
          },
        );
        ok = !(
          result &&
          typeof result === 'object' &&
          'isError' in result &&
          result.isError === true
        );
      } catch (error) {
        safeLog(error);
        refused = error instanceof PrincipalToolNotAllowedError;
        result = {
          ...(refused ? { status: 'refused' } : {}),
          error: stale
            ? 'This record changed after the change was asked for, so nothing was done. Ask again to change it.'
            : 'The approved tool could not run.',
        };
      }
      // Complete before authoring: transcript failure must never make effects retryable.
      await authority.complete(original.tenantId, id, ok, result);
      const completed = await authority.get(original.tenantId, id);
      if (!completed) throw notFound();
      decision = completed;
      let label = describeAssistantTool(record.tool, record.args, {
        ok,
        observation: completed.result,
      });
      try {
        label =
          options.describeTool?.(record.tool, record.args, {
            ok,
            observation: completed.result,
          }) || label;
      } catch {
        // A host display callback cannot undo an already completed effect.
      }
      await authorResult(
        ok ? label : JSON.stringify(completed.result ?? null),
        ok,
        refused,
        label,
      );
    }
    return json({ approval: await publicApproval(decision) });
  };

  // ---- dispatch ----------------------------------------------------------

  // Principals a server caller vouched for, by the request built for it.
  const vouched = new WeakMap<Request, AssistantPrincipal>();

  const handle: AssistantRouteHandler = async (event) => {
    try {
      const segments = segmentsOf(event);
      const match = segments ? matchRoute(segments) : null;
      if (!match) {
        throw new AssistantRouteError(404, 'not_found', 'Not found.');
      }
      const method = event.request.method.toUpperCase();
      const allowed = ROUTE_METHODS[match.route];
      if (!allowed.includes(method)) {
        return json(
          { error: 'Method not allowed.', code: 'method_not_allowed' },
          405,
          { allow: allowed.join(', ') },
        );
      }
      const trusted = vouched.get(event.request);
      if (
        !trusted &&
        method !== 'GET' &&
        checkOrigin &&
        !originAllowed(event.request, event.url, trustedOrigins)
      ) {
        throw new AssistantRouteError(
          403,
          'invalid_origin',
          'Invalid request origin.',
        );
      }
      const principal = trusted ?? (await resolvePrincipal(event));
      if (!principal) {
        throw new AssistantRouteError(
          401,
          'unauthenticated',
          'Sign in to use the assistant.',
        );
      }
      if (
        !nonEmpty(principal.userId) ||
        !nonEmpty(principal.profileId) ||
        !nonEmpty(principal.tenantId)
      ) {
        throw new AssistantRouteError(
          403,
          'principal_incomplete',
          'Your session cannot use the assistant.',
        );
      }
      const context: AssistantRequestContext = { event, principal };
      switch (match.route) {
        case 'owner-approvals':
          return json({
            approvals: await Promise.all(
              (
                await (
                  await authorityFor(context)
                ).list(approvalActor(context), false)
              ).map(publicApproval),
            ),
          });
        case 'approvals':
          return await listApprovals(
            context,
            requireId(match.threadId, 'thread id'),
          );
        case 'decide-approval':
          return await decideApproval(
            context,
            requireId(match.id, 'approval id'),
          );
        case 'threads':
          return method === 'GET'
            ? await listThreads(context)
            : await createThread(context);
        case 'thread-messages': {
          const threadId = requireId(match.threadId, 'thread id');
          return method === 'GET'
            ? await loadMessages(context, threadId)
            : await sendMessage(context, threadId);
        }
        case 'thread-resume':
          return await resumeTurn(
            context,
            requireId(match.threadId, 'thread id'),
          );
        case 'attachments':
          return await uploadAttachment(context);
        case 'actions':
          return await runAction(context, match.phase);
      }
    } catch (error) {
      if (error instanceof OwnerApprovalError)
        return json(
          { error: error.message, code: error.code },
          error.code === 'forbidden'
            ? 403
            : error.code === 'not_found'
              ? 404
              : error.code === 'invalid_request'
                ? 400
                : 409,
        );
      if (error instanceof AssistantRouteError) return errorResponse(error);
      if (isAuthorizationFailure(error)) return errorResponse(notFound());
      safeLog(error);
      return json({ error: GENERIC_ERROR, code: 'internal_error' }, 500);
    }
  };

  const asPrincipal: AssistantRoutes['asPrincipal'] = async (
    principal,
    call,
  ) => {
    // Conversations only: approval decisions, actions, uploads and resume are
    // never reachable without the browser's own checks.
    const match = matchRoute(call.path.split('/').filter(Boolean));
    if (match?.route !== 'threads' && match?.route !== 'thread-messages') {
      return {
        response: errorResponse(
          new AssistantRouteError(404, 'not_found', 'Not found.'),
        ),
        deferred: false,
      };
    }
    const url = new URL(`http://assistant.invalid/${call.path}`);
    const request = new Request(url, {
      method: call.method,
      ...(call.body
        ? {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(call.body),
          }
        : {}),
    });
    const event: AssistantRouteEvent = {
      request,
      url,
      params: { [paramName]: call.path },
      locals: call.locals ?? {},
    };
    // A credential's snapshot may be older than the person's grants.
    const db = await resolveValue(dbOption, { event, principal });
    const live = new Set(
      (
        await (
          await PermissionResolver.create({ ...(db ? { db } : {}) })
        ).resolvePermissions(principal.userId, principal.tenantId)
      ).permissions,
    );
    vouched.set(request, {
      ...principal,
      permissions: (principal.permissions ?? [...live]).filter((permission) =>
        live.has(permission),
      ),
    });
    const deferred =
      !!runtime && typeof requestTransaction()?.isActive === 'function';
    return { response: await handle(event), deferred };
  };

  return { GET: handle, POST: handle, handle, asPrincipal };
}

/**
 * Events after which the browser acts on stored state (resumes a
 * suspension, retries, reloads the thread): a turn in its own database
 * lifetime holds them, and every event after them, until it commits.
 */
const HELD_UNTIL_COMMIT: ReadonlySet<string> = new Set([
  'client_tool_calls',
  'done',
  'error',
]);

/** Default for `turnStartTimeoutMs`. */
export const DEFAULT_ASSISTANT_TURN_START_TIMEOUT_MS = 60_000;

/**
 * The RLS request transaction this call runs in (`database-rls`), when
 * there is one. It commits when the request's handler chain returns.
 */
function requestTransaction(): { isActive?: unknown } | null {
  if (getCurrentSessionPermissionContext()?.postgresRls !== true) return null;
  return (
    (getRequestScopedDatabase() as { isActive?: unknown } | undefined) ?? null
  );
}

/**
 * The permissions a turn in its own lifetime runs with: the bound
 * principal's effective `scopes` (live at bind time, capped by the runtime),
 * kept within `cap` as well so a runtime that ignored the cap cannot widen
 * them. Malformed scopes refuse the turn.
 */
function effectiveScopes(
  granted: AssistantRouteBoundPrincipal | undefined,
  cap: readonly string[] | undefined,
): string[] {
  const scopes = granted?.scopes;
  if (
    !Array.isArray(scopes) ||
    !scopes.every((scope) => typeof scope === 'string')
  ) {
    throw new Error(
      'mountAssistantRoutes: runtime.runAsPrincipal bound no effective scopes.',
    );
  }
  const allowed = cap ? new Set(cap) : undefined;
  return scopes.filter((scope) => !allowed || allowed.has(scope));
}

/** Resolves `true` once `isActive()` is false, `false` after `timeoutMs`. */
async function requestEnded(
  isActive: () => boolean,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let delay = 2;
  while (isActive()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 50);
  }
  return true;
}

/** A producer that forwards a turn's events. */
function pump<M>(
  events: AsyncGenerator<AssistantTurnEvent<M>, unknown>,
): (emit: (event: AssistantTurnEvent<M>) => void) => Promise<void> {
  return async (emit) => {
    for await (const event of events) emit(event);
  };
}

/**
 * Run a turn to its end regardless of the reader. `produce` starts at once
 * and its events go into a buffer the response reads from (after `first`,
 * when given); a reader that leaves only stops reading, and `settled`
 * resolves when the producer has finished. The turn itself records its
 * outcome (`onState`), so nothing here depends on how far the reader got. A
 * client disconnect cancels the turn — through the request's abort signal,
 * or the response body's cancellation when the adapter does not abort the
 * request — as the dock's Stop does; the runner then records `cancelled`
 * (or `completed`, if the reply was already stored).
 */
function detached<M>(
  first: AssistantTurnEvent<M> | null,
  produce: (emit: (event: AssistantTurnEvent<M>) => void) => Promise<void>,
): {
  events: AsyncGenerator<AssistantTurnEvent<M>, void>;
  settled: Promise<void>;
} {
  const buffer: AssistantTurnEvent<M>[] = first ? [first] : [];
  let finished = false;
  let notify: (() => void) | null = null;
  const wake = () => {
    const resume = notify;
    notify = null;
    resume?.();
  };
  const settled = (async () => {
    try {
      await produce((event) => {
        buffer.push(event);
        wake();
      });
    } catch {
      // Producers report failures in-band and do not throw.
    } finally {
      finished = true;
      wake();
    }
  })();
  const events = (async function* () {
    for (;;) {
      if (buffer.length > 0) {
        yield buffer.shift() as AssistantTurnEvent<M>;
        continue;
      }
      if (finished) return;
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  })();
  return { events, settled };
}

/** The selection with the assistant prompt's effort over the tier binding's. */
function withPromptEffort(
  selection: AssistantModelSelection,
  prompt: { ai: { effort?: AssistantModelSelection['effort'] } } | undefined,
): AssistantModelSelection {
  const effort = prompt?.ai.effort ?? selection.effort;
  return effort ? { ...selection, effort } : selection;
}
