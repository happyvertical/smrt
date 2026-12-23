import {
  type AssistantApprovalBridge,
  type AssistantApprovalPolicy,
  requestsOwnApproval,
  requiresOwnerApproval,
} from './assistant-approvals.js';
import {
  type AssistantRunTypeOptions,
  assertToolRunType,
  mayEscalateToWorkflow,
  reportExecution,
  ToolRunTypeRefusal,
  TURN_ACCOUNTING,
  turnExecution,
} from './tool-run-types.js';
import {
  type DescribeAssistantTool,
  describeAssistantTool,
} from './tool-summary.js';
/**
 * Streamed assistant turn over the bounded tool loop (#2908).
 *
 * One call runs one assistant turn — model ↔ tools, up to `maxSteps` rounds —
 * and yields {@link AssistantTurnEvent}s as it goes: a generic `status` line,
 * `step`s ("calling X", "X done"), live `token` previews, each persisted
 * `message`, and one terminal event. It is the engine behind an assistant
 * dock's send route; the host owns authentication, tenancy, and persistence
 * of the user message, and hands this module an already-authorized principal.
 *
 * Tools come from three places, all fail-closed:
 *
 * - **manifest tools** (`tools`) and **server tools** (`extraTools`, e.g.
 *   `createDataSurfaceTools()`), run in-process by {@link runToolLoop} under
 *   the principal. `extraTools` is narrowed to `principal.allowedTools` here
 *   (the offer gate) and each tool re-asserts it (the execution gate).
 * - **browser tools** (`clientTools`): the page's WebMCP tools and view
 *   intents, declared by the browser. Validate and allow-list them with
 *   {@link sanitizeClientToolDeclarations} first. The server never runs them:
 *   when the model calls one, the turn SUSPENDS — the transcript is saved in
 *   the host's {@link AssistantContinuationStore} and a `client_tool_calls`
 *   event ends the stream. The browser runs the calls through its own
 *   registry (reads run; writes and destructive calls wait for the user's
 *   confirmation) and resumes the turn with `resume`. Results are fed back to
 *   the model marked untrusted.
 *
 * Suspension instead of an open connection keeps a turn independent of which
 * server replica receives the resume, and the `maxSteps` bound spans every
 * leg of the turn.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { AIInterface, AIMessage, ChatOptions } from '@happyvertical/ai';
import type {
  PrincipalAuditSink,
  PrincipalBinding,
  PrincipalTool,
} from '@happyvertical/smrt-agents';
import {
  type AiRunBudget,
  AiRunStoppedError,
  AiRunTrackingDisabledError,
  type SmrtClassOptions,
} from '@happyvertical/smrt-core';
import type { EngineExecution } from '@happyvertical/smrt-inference';
import type {
  AssistantApprovalWaiter,
  AssistantTurnDriver,
  AssistantTurnDriverContext,
} from './assistant-turn-driver.js';
import {
  recordWorkflowHandoff,
  runExternalAssistantTurn,
} from './assistant-turn-driver.js';
import type {
  AssistantStatus,
  AssistantTurnEvent,
  AssistantTurnStopReason,
} from './assistant-turn-events.js';
import { encodeAssistantTurnEvent } from './assistant-turn-events.js';
import type { AgentReplyService } from './services/ChatService.js';
import {
  appendClientToolResults,
  CLIENT_TOOL_RESULT_GUIDANCE,
  type ClientToolDefinition,
  type ClientToolResultInput,
  DEFAULT_MAX_STEPS,
  type ManifestTool,
  type PendingClientToolCall,
  replyMetadataFor,
  resolveTurnReply,
  runToolLoop,
  type ToolFailureRecord,
  type ToolInvocation,
  type ToolLoopOptions,
  type ToolLoopResult,
  type ToolLoopUsage,
  toolFailureRecord,
} from './tool-loop.js';
import {
  AssistantTurnRun,
  type AssistantTurnTracking,
  TURN_RUN,
} from './turn-tracking.js';

/** How long a suspended turn waits for the browser's results. */
export const DEFAULT_CONTINUATION_TTL_MS = 15 * 60 * 1000;

/**
 * A suspended turn: everything needed to resume it once the browser answers
 * its tool calls. Serializable JSON, so a host can keep it anywhere.
 */
export interface AssistantTurnContinuation {
  version: 1;
  id: string;
  /** `Date.now()` when it was saved. */
  createdAt: number;
  /** Tool rounds already used; the resumed leg continues the count. */
  steps: number;
  /** The loop transcript up to the suspension. */
  messages: AIMessage[];
  /** The browser calls the turn is waiting on. */
  pending: PendingClientToolCall[];
  /** The browser tools offered when it suspended. */
  clientTools: ClientToolDefinition[];
  /** Tokens the turn used so far (for `maxTurnTokens`). Absent: 0. */
  tokens?: number;
  /** Whether every earlier completion explicitly reported token counts. */
  usageKnown?: boolean;
  /** `Date.now()` when the turn started (for `maxTurnMs`). Absent: `createdAt`. */
  startedAt?: number;
  /**
   * The message that started the turn (`AssistantTurnOptions.originMessageId`),
   * kept server-side so a resume restores it from here, never from the
   * request.
   */
  originMessageId?: string;
}

/**
 * Where suspended turns wait. `take` is single-use: it returns the
 * continuation once and removes it, so a result can never be replayed into a
 * turn twice. `key` scopes continuations (e.g. to one thread) — a resume
 * under another key never finds them.
 */
export interface AssistantContinuationStore {
  save(key: string, continuation: AssistantTurnContinuation): Promise<void>;
  take(key: string, id: string): Promise<AssistantTurnContinuation | null>;
  /**
   * Whether `id` is still waiting under `key` (present and unexpired, or
   * claimed by a resume that is still activating), without consuming it.
   * Optional; both built-in stores implement it.
   */
  has?(key: string, id: string): Promise<boolean>;
  /**
   * Forget a continuation `take` returned. The built-in stores' `take`
   * CLAIMS the entry (no second `take` can return it, and `has` stays true)
   * instead of deleting it, so a resume is never invisible between taking
   * its continuation and recording that it runs; the runner calls `release`
   * once that is recorded. An unreleased claim expires after
   * {@link CONTINUATION_CLAIM_TTL_MS}. Optional.
   */
  release?(key: string, id: string): Promise<void>;
}

/** How long a claimed (taken, unreleased) continuation still counts. */
export const CONTINUATION_CLAIM_TTL_MS = 60 * 1000;

type StoredContinuation = AssistantTurnContinuation & { claimedAt?: number };

function liveFor(
  entry: StoredContinuation | undefined,
  id: string,
  ttl: number,
  at: number,
): boolean {
  if (!entry || entry.id !== id) return false;
  // An active claim lives from its claim time, whatever the original
  // lifetime; an unclaimed (or lapsed-claim) entry from its creation.
  if (claimActive(entry, at)) return true;
  return at - Number(entry.createdAt) <= ttl;
}

function claimActive(entry: StoredContinuation, at: number): boolean {
  return (
    entry.claimedAt !== undefined &&
    at - Number(entry.claimedAt) <= CONTINUATION_CLAIM_TTL_MS
  );
}

function unclaimed(entry: StoredContinuation): AssistantTurnContinuation {
  const { claimedAt: _claimedAt, ...continuation } = entry;
  return continuation;
}

/** In-memory store, for tests and single-process demos. */
export function createMemoryContinuationStore(
  options: { ttlMs?: number; now?: () => number } = {},
): AssistantContinuationStore {
  const ttl = options.ttlMs ?? DEFAULT_CONTINUATION_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const entries = new Map<string, StoredContinuation>();
  return {
    async save(key, continuation) {
      // One suspended turn per key: a new suspension replaces an old one.
      entries.set(key, continuation);
    },
    async take(key, id) {
      const entry = entries.get(key);
      // An active claim is single-use; a lapsed one (its activation never
      // became durable) is claimable again within the original lifetime.
      if (!entry || entry.id !== id || claimActive(entry, now())) {
        return null;
      }
      if (now() - entry.createdAt > ttl) {
        entries.delete(key);
        return null;
      }
      // Claimed, not deleted: single-use, and still visible until released.
      entries.set(key, { ...entry, claimedAt: now() });
      return unclaimed(entry);
    },
    async has(key, id) {
      return liveFor(entries.get(key), id, ttl, now());
    },
    async release(key, id) {
      if (entries.get(key)?.id === id) entries.delete(key);
    },
  };
}

/** The slice of `AgentSession` {@link createSessionContinuationStore} uses. */
export interface ContinuationSessionLike {
  getSessionContext(): Record<string, unknown>;
  updateSessionContext(updates: Record<string, unknown>): Promise<void>;
}

/** Reserved `AgentSession.sessionContext` field holding suspended turns. */
export const SESSION_CONTINUATIONS_FIELD = '__assistantContinuations';

/**
 * A store kept in an `AgentSession`'s `sessionContext` (reserved field
 * {@link SESSION_CONTINUATIONS_FIELD}), keyed by `key` — typically the thread
 * id. Needs no schema: the session is already tenant-bound and
 * participant-checked by the host that loaded it. Expired entries are pruned
 * on every write.
 *
 * Pass a LOADER rather than a session instance whenever the turn also writes
 * chat messages: authoring a reply updates the session row, so an instance
 * loaded at the start of the request is stale by the time the turn suspends,
 * and saving it fails its revision check. The loader is called before every
 * read-modify-write so each one starts from the current row.
 */
export function createSessionContinuationStore(
  session:
    | ContinuationSessionLike
    | (() => Promise<ContinuationSessionLike | null | undefined>),
  options: { ttlMs?: number; now?: () => number } = {},
): AssistantContinuationStore {
  const ttl = options.ttlMs ?? DEFAULT_CONTINUATION_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const load = async (): Promise<ContinuationSessionLike> => {
    const current = typeof session === 'function' ? await session() : session;
    if (!current) {
      throw new AssistantTurnUserError(
        'The assistant session is no longer active.',
        'session_inactive',
      );
    }
    return current;
  };
  const read = (
    current: ContinuationSessionLike,
  ): Record<string, StoredContinuation> => {
    const raw = current.getSessionContext()[SESSION_CONTINUATIONS_FIELD];
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? { ...(raw as Record<string, StoredContinuation>) }
      : {};
  };
  const prune = (all: Record<string, StoredContinuation>) => {
    for (const [key, entry] of Object.entries(all)) {
      if (!entry || !liveFor(entry, entry.id, ttl, now())) delete all[key];
    }
    return all;
  };
  return {
    async save(key, continuation) {
      const current = await load();
      const all = prune(read(current));
      all[key] = continuation;
      await current.updateSessionContext({
        [SESSION_CONTINUATIONS_FIELD]: all,
      });
    },
    async take(key, id) {
      const current = await load();
      const all = read(current);
      const entry = all[key];
      // An active claim is single-use; a lapsed one is claimable again.
      if (!entry || entry.id !== id || claimActive(entry, now())) {
        return null;
      }
      const expired = now() - Number(entry.createdAt) > ttl;
      if (expired) delete all[key];
      // Claimed, not deleted: single-use (the session row's revision check
      // refuses a concurrent claim), and still visible until released.
      else all[key] = { ...entry, claimedAt: now() };
      await current.updateSessionContext({
        [SESSION_CONTINUATIONS_FIELD]: prune(all),
      });
      return expired ? null : unclaimed(entry);
    },
    async has(key, id) {
      return liveFor(read(await load())[key], id, ttl, now());
    },
    async release(key, id) {
      const current = await load();
      const all = read(current);
      if (all[key]?.id !== id) return;
      delete all[key];
      await current.updateSessionContext({
        [SESSION_CONTINUATIONS_FIELD]: prune(all),
      });
    },
  };
}

/** A tool invocation the host wants persisted into the conversation. */
export interface AuthoredToolReply {
  content: string;
  messageType?: 'tool_call' | 'tool_result' | 'text';
  toolCallData?: Record<string, unknown> | null;
}

/** Where and how a turn persists its messages (the trusted agent bridge). */
export interface AssistantTurnAuthor {
  chatService: AgentReplyService;
  agentSessionId: string;
  tenantId: string;
  threadId?: string | null;
  /** Trusted per-turn provenance stamped on every agent-authored row. Never request input. */
  metadata?: Readonly<Record<string, unknown>>;
  /**
   * Maps a SUCCESSFUL server tool invocation to a persisted message, or
   * `null` to keep it out of the conversation. The default is a short summary. Failed calls go through {@link authorFailedInvocation}, which
   * persists them by default (#4383, a behaviour change: before, nothing was
   * persisted for a failed call). The message's `toolCallData` tool name
   * must be on the session's `allowedTools` — `sendAgentReply`'s gate is
   * unchanged.
   */
  authorInvocation?: (invocation: ToolInvocation) => AuthoredToolReply | null;
  /**
   * Maps a FAILED, rejected or denied server tool invocation to a persisted
   * message (#4383). Default: a `tool_result` row with the exact text the
   * model was shown and `toolCallData`/`metadata` carrying the tool status
   * and a value-free error code. Return `null` to keep one out. A call to a
   * tool the session does not allow-list is refused by `sendAgentReply`'s
   * gate and is reported to the audit sink only.
   */
  authorFailedInvocation?: (
    invocation: ToolInvocation,
  ) => AuthoredToolReply | null;
  /**
   * Keep a recovered rejection out of the thread (#4505). Default `false`:
   * every failed call is persisted as it happens. When `true`, a
   * `recoverable` failure (the tool refused the arguments, see
   * {@link ToolFailureRecord.recoverable}) is held until the turn's tool
   * loop ends and dropped if a later call of the same tool in the same turn
   * succeeded; otherwise it is persisted then, in call order. Denials and
   * execution errors are never held. The audit sink still receives every
   * failure.
   */
  collapseRecoveredFailures?: boolean;
}

/** The default persisted row for a failed server tool call (#4383). */
function defaultFailedInvocationReply(
  failure: ToolFailureRecord,
): AuthoredToolReply {
  return {
    content: failure.shown,
    messageType: 'tool_result',
    toolCallData: {
      name: failure.name,
      args: failure.args,
      status: failure.status,
      errorCode: failure.errorCode,
      ...(failure.recoverable ? { recoverable: true } : {}),
    },
  };
}

/** Options for {@link runAssistantTurn}. */
export interface AssistantTurnOptions<M = Record<string, unknown>>
  extends AssistantRunTypeOptions {
  /** Required for the default tool loop; unused by an external driver. */
  ai?: Pick<AIInterface, 'chat'>;
  /**
   * Track this turn as an AI run (#5005): it opens a `turn` run before the
   * first model call, every call of the tool loop is a tracked call of it,
   * and tool use and approvals are events of its trajectory. The loop then
   * calls the tracked client instead of `ai`.
   * Throws the turn's `ai_tracking_disabled` error while usage persistence
   * is off. An external driver's turn (a Claude Code or Codex engine) opens
   * the same run and records the engine's turn as one tracked call of it.
   */
  tracking?: AssistantTurnTracking;
  /** Internal: the open run an external driver's turn records its call in. */
  [TURN_RUN]?: AssistantTurnRun;
  /** Omitted: today's bounded tool loop, including browser continuations. */
  turnDriver?: AssistantTurnDriver;
  /** Host-owned durable approval bridge. Absent: approval requests fail closed. */
  waitForApproval?: AssistantApprovalWaiter;
  /** Durable host gate. Default destructive policy fails closed without a store. */
  approvals?: AssistantApprovalBridge;
  /** Trusted policy retained when an external driver owns its approval waiter. */
  approvalPolicy?: AssistantApprovalPolicy;
  /** Server-selected thread identity passed to an external driver. */
  thread?: AssistantTurnDriverContext['thread'];
  /** The already-authorized principal every server tool runs as. */
  principal: PrincipalBinding;
  db?: SmrtClassOptions['db'];
  systemPrompt?: string;
  /** Earlier turns, oldest first. Ignored on resume. */
  history?: AIMessage[];
  /** This turn's user message. Exactly one of `userMessage` / `resume`. */
  userMessage?: string;
  /** Resume a suspended turn with the browser's results. */
  resume?: { continuationId: string; results: ClientToolResultInput[] };
  /**
   * The message that started this turn (e.g. the user's send). Every reply
   * the turn authors links to it (`replyToMessageId`), and a suspension keeps
   * it with the continuation. Ignored on resume: the consumed continuation's
   * value is used instead.
   */
  originMessageId?: string;
  /**
   * The turn's own lifecycle, reported (and awaited) by the runner at the
   * moment each fact becomes true, whether or not anyone still reads the
   * events: `running` when a fresh turn starts or a resume has consumed its
   * continuation, `suspended` once the continuation is stored (before its
   * `client_tool_calls` event), and `completed` / `cancelled` / `failed`
   * when the leg ends (`completed` after the reply is stored). A throw is
   * logged and never breaks the turn, except for a resume's `running`: when
   * that report throws or returns `false` (not recorded), the leg stops
   * before any model or tool call with `resume_not_recorded`, and its
   * continuation stays claimed (claimable again after
   * {@link CONTINUATION_CLAIM_TTL_MS}). Not called for a resume whose
   * continuation is missing, foreign or expired. Resolve `false` (or throw)
   * for "not recorded"; any other value counts as recorded.
   */
  onState?: (state: AssistantTurnState) => unknown;
  tools?: ManifestTool[];
  /** Server tools, narrowed to `principal.allowedTools`. */
  extraTools?: PrincipalTool[];
  /** Validated, allow-listed browser tools (see `sanitizeClientToolDeclarations`). */
  clientTools?: ClientToolDefinition[];
  /** Required when `clientTools` are offered or `resume` is used. */
  continuations?: AssistantContinuationStore;
  /** Scope for `continuations` (e.g. the thread id). */
  continuationKey?: string;
  maxSteps?: number;
  /**
   * Deduped repeats of one read-only call that end the tool phase (#4391;
   * forwarded to `runToolLoop`). Default `DEFAULT_MAX_REPEATED_CALLS` (2);
   * `0` turns it off. Counted per leg: a resume starts at zero.
   */
  maxRepeatedCalls?: number;
  /**
   * Token budget for the whole turn, across every browser round trip. Once
   * spent, the model gets one last round without tools to answer, and the
   * turn ends with `stoppedReason: 'budget'`. Unset: no budget.
   */
  maxTurnTokens?: number;
  /**
   * Wall-clock budget for the whole turn (ms from its first leg, including
   * time spent waiting on the browser). Same ending as `maxTurnTokens`.
   */
  maxTurnMs?: number;
  /** The reply must be one JSON object of this schema (see the tool loop). */
  replySchema?: Record<string, unknown>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  toolChoice?: ChatOptions['toolChoice'];
  /**
   * Per-model-call timeout in ms (forwarded as `requestTimeoutMs`, #4379).
   * Unset: the provider default. A timed-out call ends the turn with
   * `stoppedReason: 'timeout'` and the fallback reply.
   */
  requestTimeoutMs?: number;
  /**
   * The turn's budget (#5005; ai-runs section 6.1), stored on its `turn` run
   * (core enforces it on every tracked call) and applied to the loop:
   * `maxSteps` → `maxSteps`, `maxTokens` → `maxTurnTokens`, `maxDurationMs`
   * → `maxTurnMs`, `callTimeoutMs` → `requestTimeoutMs`. A key it sets wins
   * over the matching option. A call core refuses at a limit ends the turn
   * `budget`. Core's `maxCallTokens` counts input too, so a per-call output
   * cap stays the `maxTokens` option.
   */
  budget?: AiRunBudget;
  /** Longest tool result kept in the conversation (characters). */
  toolResultChars?: number;
  /**
   * Reply stored when the turn produced no answer (#4379; `stoppedReason`
   * `empty` or `timeout`, or blank content). Default
   * `DEFAULT_EMPTY_ANSWER_FALLBACK`. Replaces the old `'Done.'`.
   */
  emptyAnswerFallback?: string;
  /**
   * Reply stored when a model call throws (#4454): a provider failure such
   * as an `AIError` with code `API_ERROR`. A string, or a function of the
   * error's `code` (and the error itself) returning the text; a blank or
   * `undefined` result declines, and the turn fails as it does with no option
   * set. The reply is stored like `emptyAnswerFallback`, with
   * `metadata.fallback: 'provider_error'`, and the turn ends with
   * `stoppedReason: 'provider_error'`. The error is still passed to
   * `onError`. Unset: an `error` event and nothing stored. A cancelled turn
   * and the turn's own user-facing errors are never answered this way.
   */
  providerErrorFallback?: ProviderErrorFallback;
  /**
   * Host opt-in: answer from the model's reasoning text when the final round
   * and its retry are blank (forwarded, see `ToolLoopOptions`). Default false.
   */
  answerFromReasoning?: boolean;
  /**
   * Reasoning-text sink (forwarded, see `ToolLoopOptions.onReasoning`).
   * Reasoning can quote documents and tool results: send it only to logs
   * with the same protection as the conversation itself.
   */
  onReasoning?: ToolLoopOptions['onReasoning'];
  /** Cancels the turn (e.g. the request's own abort signal). */
  signal?: AbortSignal;
  /** Per-round token usage, for the host's usage attribution. */
  onUsage?: (usage: ToolLoopUsage) => void;
  permissions?: string[];
  audit?: PrincipalAuditSink;
  postgresRls?: boolean;
  onBehalfOfUserId?: string | null;
  agentClass?: string;
  /** Persist tool results and the reply. Without it nothing is persisted. */
  author?: AssistantTurnAuthor;
  /** Maps a persisted chat message to the wire. Default: its `toJSON()`. */
  serializeMessage?: (message: unknown) => M;
  /**
   * A plain-language label for a tool, used in steps and the status line.
   * On a tool call it also gets the call's arguments, so a label can name
   * the target ("Opening Events"); keep it free of ids and raw values.
   */
  describeTool?: DescribeAssistantTool;
  /** Mint continuation ids (tests). Default `crypto.randomUUID()`. */
  createId?: () => string;
  /**
   * Server-side log for an unexpected failure (default `console.error`). The
   * browser only ever gets a generic message and code for these.
   */
  onError?: AssistantTurnErrorLogger;
  now?: () => number;
}

/**
 * One lifecycle fact of a turn leg, for {@link AssistantTurnOptions.onState}.
 * `resumedFrom` is the continuation this leg consumed (`null` for the first
 * leg), so a recorder can refuse a write from a leg that is no longer
 * current. `continuationId` is set for `suspended`.
 */
export interface AssistantTurnState {
  state: 'running' | 'suspended' | 'completed' | 'cancelled' | 'failed';
  originMessageId?: string;
  resumedFrom: string | null;
  continuationId?: string;
}

/** `tool` of a step for a call whose name is not a registered tool (#4453). */
export const UNKNOWN_TOOL_STEP_NAME = 'unknown_tool';
/** `label` of that step; the model's requested name is never echoed. */
export const UNKNOWN_TOOL_STEP_LABEL = 'Unknown tool';

/**
 * Host text for a failed model call (see
 * {@link AssistantTurnOptions.providerErrorFallback}). The function gets the
 * error's string `code` when it has one.
 */
export type ProviderErrorFallback =
  | string
  | ((code: string | undefined, error: unknown) => string | undefined);

function providerErrorReplyText(
  error: unknown,
  fallback: ProviderErrorFallback | undefined,
  signal: AbortSignal | undefined,
): string | undefined {
  if (fallback === undefined || signal?.aborted) return undefined;
  if (error instanceof AssistantTurnUserError) return undefined;
  const code = (error as { code?: unknown } | null)?.code;
  let text: string | undefined;
  try {
    text =
      typeof fallback === 'function'
        ? fallback(typeof code === 'string' ? code : undefined, error)
        : fallback;
  } catch {
    return undefined;
  }
  return typeof text === 'string' && text.trim() ? text.trim() : undefined;
}

/** Record one turn event in the turn's run (#5005). */
async function observeTurnRunEvent<M>(
  run: AssistantTurnRun,
  event: AssistantTurnEvent<M>,
): Promise<void> {
  if (event.type === 'step') {
    const { step } = event;
    if (step.kind === 'tool_call') {
      await run.step({
        type: 'tool_call',
        slug: step.tool,
        callId: step.callId,
        location: step.location,
      });
    } else if (step.kind === 'tool_result') {
      await run.step({
        type: 'tool_result',
        slug: step.tool,
        callId: step.callId,
        ok: step.ok,
        ...(step.error ? { error: step.error } : {}),
      });
    }
  } else if (event.type === 'approval_needed') {
    await run.approvalRequested(event.approval, event.approval.callId);
  } else if (event.type === 'done') {
    await run.replied((event.message as { id?: unknown } | undefined)?.id);
  }
}

/** What {@link runAssistantTurn} returns when its generator completes. */
export interface AssistantTurnResult {
  runId?: string;
  stoppedReason: AssistantTurnStopReason | 'client_tools' | 'error';
  /** Why tools were withdrawn on the final round, when they were (#4379). */
  capReason?: 'max_steps' | 'budget' | 'repeated_calls';
  content: string;
  loop?: ToolLoopResult;
  /** The turn's origin message (from the continuation on a resume). */
  originMessageId?: string;
}

function defaultSerialize<M>(message: unknown): M {
  const candidate = message as { toJSON?: () => unknown } | null;
  return (
    typeof candidate?.toJSON === 'function' ? candidate.toJSON() : message
  ) as M;
}

/** What the browser is told when a turn fails unexpectedly. */
export const ASSISTANT_TURN_GENERIC_ERROR =
  'The assistant ran into a problem. Please try again.';

/**
 * A failure whose message is deliberately written for the user (an expired
 * step, an empty message). Only these reach the browser verbatim, with their
 * `code`; every other error is replaced by {@link ASSISTANT_TURN_GENERIC_ERROR}
 * and code `internal_error`, and its detail goes to the server-side log.
 */
export class AssistantTurnUserError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AssistantTurnUserError';
  }
}

/** Server-side sink for an unexpected turn failure. */
export type AssistantTurnErrorLogger = (error: unknown) => void;

function defaultLogError(error: unknown): void {
  // biome-ignore lint/suspicious/noConsole: the server-side default for detail withheld from the browser; hosts pass `onError` to route it to their logger
  console.error('[smrt-chat] assistant turn failed:', error);
}

/** The wire form of a failure; logs anything that is not user-facing. */
function wireError(
  error: unknown,
  log: AssistantTurnErrorLogger,
): { error: string; code: string } {
  if (error instanceof AssistantTurnUserError) {
    return { error: error.message, code: error.code };
  }
  try {
    log(error);
  } catch {
    // Logging never breaks the response.
  }
  return { error: ASSISTANT_TURN_GENERIC_ERROR, code: 'internal_error' };
}

/**
 * Run one streamed assistant turn. Never throws: a failure is reported as an
 * in-band `error` event (a streaming response has already committed its
 * status by then). The generator's return value summarizes the turn.
 */
export async function* runAssistantTurn<M = Record<string, unknown>>(
  options: AssistantTurnOptions<M>,
): AsyncGenerator<AssistantTurnEvent<M>, AssistantTurnResult> {
  const serialize = options.serializeMessage ?? defaultSerialize<M>;
  const describe: DescribeAssistantTool = (...args) => {
    try {
      return options.describeTool?.(...args) || describeAssistantTool(...args);
    } catch {
      return describeAssistantTool(...args);
    }
  };
  const status = (value: AssistantStatus): AssistantTurnEvent<M> => ({
    type: 'status',
    status: value,
  });

  // A small producer/consumer bridge: the loop reports through callbacks,
  // this generator yields in order.
  const queue: AssistantTurnEvent<M>[] = [];
  let notify: (() => void) | null = null;
  let finished = false;
  // Wake a parked consumer (if any) exactly once.
  const wake = () => {
    const resume = notify;
    notify = null;
    resume?.();
  };
  const emit = (event: AssistantTurnEvent<M>) => {
    queue.push(event);
    wake();
  };

  let result: AssistantTurnResult = { stoppedReason: 'error', content: '' };
  const leg: TurnLeg = {
    originMessageId: options.resume ? undefined : options.originMessageId,
    resumedFrom: null,
    started: !options.resume,
  };
  const report = reporter(options, leg);

  const work = (async () => {
    let turnRun: AssistantTurnRun | null = null;
    let tracked = Promise.resolve();
    try {
      let runOptions = options;
      let runEmit = emit;
      if (options.tracking && (options.ai || options.turnDriver)) {
        try {
          turnRun = await AssistantTurnRun.open(
            options.budget
              ? { ...options.tracking, budget: options.budget }
              : options.tracking,
            {
              ...(leg.originMessageId
                ? { originMessageId: leg.originMessageId }
                : {}),
            },
          );
        } catch (error) {
          if (error instanceof AiRunTrackingDisabledError) {
            throw new AssistantTurnUserError(
              'The assistant is unavailable: AI usage tracking is turned off.',
              'ai_tracking_disabled',
            );
          }
          throw error;
        }
        const run = turnRun;
        // The built-in loop calls the tracked client; an external engine's
        // turn is recorded as one call of the run by the driver bridge.
        runOptions = options.turnDriver
          ? { ...options, [TURN_RUN]: run }
          : {
              ...options,
              ai: (await run.client(options.selection)) as unknown as Pick<
                AIInterface,
                'chat'
              >,
            };
        // The trajectory follows the turn's own events, in order, without
        // slowing the stream.
        runEmit = (event) => {
          tracked = tracked.then(() => observeTurnRunEvent(run, event));
          emit(event);
        };
      }
      result = await runTurn(
        runOptions,
        runEmit,
        status,
        serialize,
        describe,
        leg,
      );
      if (turnRun) {
        await tracked;
        await turnRun.finish(
          result.stoppedReason === 'cancelled'
            ? 'cancelled'
            : result.stoppedReason === 'error'
              ? 'failed'
              : 'done',
        );
      }
    } catch (error) {
      if (turnRun) {
        await tracked;
        await turnRun.finish('failed');
      }
      const wire = wireError(error, options.onError ?? defaultLogError);
      // A resume that never consumed its continuation changes nothing.
      if (leg.started) await report('failed');
      emit({ type: 'error', ...wire });
      emit(status({ state: 'error', label: wire.error }));
      result = {
        stoppedReason: 'error',
        content: '',
        ...(leg.originMessageId
          ? { originMessageId: leg.originMessageId }
          : {}),
      };
    } finally {
      finished = true;
      wake();
    }
  })();

  try {
    for (;;) {
      if (queue.length > 0) {
        yield queue.shift() as AssistantTurnEvent<M>;
        continue;
      }
      if (finished) break;
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  } finally {
    // The turn persists what it did even if the reader went away.
    await work;
  }
  return result;
}

/** The leg the runner is on: what `onState` reports. */
interface TurnLeg {
  originMessageId?: string;
  resumedFrom: string | null;
  /** False until a resume has consumed its continuation. */
  started: boolean;
}

function reporter<M>(options: AssistantTurnOptions<M>, leg: TurnLeg) {
  // Resolves whether the report was recorded (no `onState`: nothing to
  // record, so yes; `false` or a throw: no).
  return async (
    state: AssistantTurnState['state'],
    continuationId?: string,
  ): Promise<boolean> => {
    if (!options.onState) return true;
    try {
      const recorded = await options.onState({
        state,
        ...(leg.originMessageId
          ? { originMessageId: leg.originMessageId }
          : {}),
        resumedFrom: leg.resumedFrom,
        ...(continuationId ? { continuationId } : {}),
      });
      return recorded !== false;
    } catch (error) {
      try {
        (options.onError ?? defaultLogError)(error);
      } catch {
        // Logging never breaks the turn.
      }
      return false;
    }
  };
}

async function runTurn<M>(
  options: AssistantTurnOptions<M>,
  emit: (event: AssistantTurnEvent<M>) => void,
  status: (value: AssistantStatus) => AssistantTurnEvent<M>,
  serialize: (message: unknown) => M,
  describe: DescribeAssistantTool,
  leg: TurnLeg,
): Promise<AssistantTurnResult> {
  options = applyTurnBudget(options);
  options = {
    ...options,
    [TURN_ACCOUNTING]: options[TURN_ACCOUNTING] ?? {
      startedAt: Date.now(),
      tokens: 0,
      usageKnown: true,
      toolCalls: 0,
    },
  };
  const accounting = options[TURN_ACCOUNTING]!;
  const { principal, author } = options;
  const report = reporter(options, leg);
  const now = options.now ?? (() => Date.now());
  const createId =
    options.createId ??
    (() =>
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  emit(status({ state: 'working', label: 'Thinking…', cancellable: true }));

  if (
    options.deferWorkflowTurn &&
    options.onWorkflowEscalation &&
    !options.resume
  ) {
    await report('running');
    const accepted = await options.onWorkflowEscalation({
      tool: '',
      history: options.history ?? [],
      userMessage: options.userMessage,
      thread: options.thread,
      originMessageId: options.originMessageId,
    });
    const { content, message } = await recordWorkflowHandoff(
      options,
      accepted,
      emit,
      serialize,
    );
    emit(status({ state: 'working', label: content, cancellable: true }));
    await report('completed');
    emit({
      type: 'done',
      stoppedReason: 'stop',
      runId: accepted.runId,
      ...(message ? { message } : {}),
    });
    return {
      content,
      stoppedReason: 'stop',
      runId: accepted.runId,
      originMessageId: options.originMessageId,
    };
  }

  if (options.turnDriver) {
    if (options.resume)
      throw new AssistantTurnUserError(
        'External turns cannot resume browser tool calls.',
        'driver_resume_unsupported',
      );
    await report('running');
    return runExternalAssistantTurn(options, emit, serialize, describe, report);
  }
  if (!options.ai)
    throw new Error('The default turn driver needs an AI client.');

  // ---- the transcript: a fresh turn, or a resumed suspension -------------
  let messages: AIMessage[];
  let initialSteps = 0;
  let initialTokens = 0;
  let startedAt = now();
  let clientTools = options.clientTools ?? [];
  let originMessageId = leg.originMessageId;
  if (options.resume) {
    if (!options.continuations || !options.continuationKey) {
      throw new Error('Resuming a turn needs a continuation store and key.');
    }
    const continuation = await options.continuations.take(
      options.continuationKey,
      options.resume.continuationId,
    );
    if (!continuation) {
      throw new AssistantTurnUserError(
        'This step expired or was already answered. Ask again to continue.',
        'continuation_expired',
      );
    }
    originMessageId = continuation.originMessageId;
    leg.originMessageId = originMessageId;
    leg.resumedFrom = continuation.id;
    if (!(await report('running'))) {
      // The activation is not durable: never run the leg. The continuation
      // stays claimed (has() true) and is claimable again after the claim
      // lapses.
      throw new AssistantTurnUserError(
        'This step could not be resumed right now. Try again in a minute.',
        'resume_not_recorded',
      );
    }
    leg.started = true;
    // `running` is recorded: the claimed continuation can go.
    try {
      await options.continuations.release?.(
        options.continuationKey,
        continuation.id,
      );
    } catch (error) {
      (options.onError ?? defaultLogError)(error);
    }
    messages = appendClientToolResults(
      continuation.messages,
      continuation.pending,
      options.resume.results,
    );
    initialSteps = continuation.steps;
    initialTokens = Number(continuation.tokens) || 0;
    accounting.tokens = initialTokens;
    accounting.usageKnown = continuation.usageKnown === true;
    startedAt = Number(continuation.startedAt) || continuation.createdAt;
    accounting.startedAt = startedAt;
    // A fresh declaration reflects the page as it is now; fall back to what
    // was offered when the turn suspended.
    if (clientTools.length === 0) clientTools = continuation.clientTools;
    for (const call of continuation.pending) {
      const answer = options.resume.results.find((r) => r.id === call.id);
      emit({
        type: 'step',
        step: {
          kind: 'tool_result',
          callId: call.id,
          tool: call.name,
          label: describe(call.name),
          ok: answer?.ok === true,
          ...(answer && answer.ok !== true && answer.error
            ? { error: answer.error }
            : {}),
        },
      });
    }
  } else {
    await report('running');
    const userMessage = options.userMessage?.trim();
    if (!userMessage) {
      throw new AssistantTurnUserError(
        'No user message to respond to.',
        'empty_message',
      );
    }
    const system = [
      options.systemPrompt?.trim(),
      clientTools.length > 0 ? CLIENT_TOOL_RESULT_GUIDANCE : undefined,
    ]
      .filter((part): part is string => Boolean(part))
      .join('\n\n');
    messages = [
      ...(system ? [{ role: 'system' as const, content: system }] : []),
      ...(options.history ?? []),
      { role: 'user', content: userMessage },
    ];
  }
  if (
    clientTools.length > 0 &&
    (!options.continuations || !options.continuationKey)
  ) {
    throw new Error('Browser tools need a continuation store and key.');
  }

  // Offer gate for server tools, as the persona path does.
  const allowed = new Set(principal.allowedTools ?? []);
  const extraTools = (options.extraTools ?? []).filter((tool) =>
    allowed.has(tool.slug),
  );

  const labels = new Map<string, string>();
  const labelFor = (name: string) => {
    let label = labels.get(name);
    if (!label) {
      label = describe(name);
      labels.set(name, label);
    }
    return label;
  };

  // Names the model called that resolved to a registered tool. A step for any
  // other name must not echo model-chosen text as its tool or label (#4453).
  const registered = new Set<string>();
  const resultLabels = new Map<string, string>();
  const sendAgentReply = author
    ? (await import('./services/ChatService.js')).sendAgentReply
    : null;

  // Recoverable rejections held until a later success or the turn's end
  // (#4505, `collapseRecoveredFailures`).
  const collapseRecovered = author?.collapseRecoveredFailures === true;
  const heldFailures: Array<{
    invocation: ToolInvocation;
    failure: ToolFailureRecord;
  }> = [];
  const persistInvocation = async (
    invocation: ToolInvocation,
    failure: ToolFailureRecord | null,
  ): Promise<void> => {
    if (!author || !sendAgentReply) return;
    const reply = failure
      ? author.authorFailedInvocation
        ? author.authorFailedInvocation(invocation)
        : defaultFailedInvocationReply(failure)
      : author.authorInvocation
        ? author.authorInvocation(invocation)
        : {
            content: describe(invocation.slug, invocation.args, invocation),
            toolCallData: {
              name: invocation.slug,
              args: invocation.args,
              status: 'success',
            },
          };
    if (!reply) return;
    try {
      const message = await sendAgentReply(author.chatService, {
        tenantId: author.tenantId,
        agentSessionId: author.agentSessionId,
        threadId: author.threadId ?? null,
        replyToMessageId: originMessageId ?? null,
        kind: 'tool',
        content: reply.content,
        messageType: reply.messageType ?? 'tool_result',
        toolCallData: {
          ...reply.toolCallData,
          label: describe(invocation.slug, invocation.args, invocation),
        },
        metadata: {
          ...author.metadata,
          ...(failure
            ? {
                toolStatus: failure.status,
                errorKind: failure.errorKind,
                errorCode: failure.errorCode,
                ...(failure.recoverable ? { recoverable: true } : {}),
              }
            : {}),
        },
      });
      emit({ type: 'message', message: serialize(message) });
    } catch (error) {
      // A failed call's diagnostic row is best-effort (the session gate
      // refuses an unoffered tool's name): never a dock step (#4383).
      if (failure) return;
      // The tool ran; only its transcript entry failed. Keep the turn going
      // and say so in the step log rather than failing the whole reply.
      emit({
        type: 'step',
        step: {
          kind: 'tool_result',
          callId: `author-${invocation.slug}`,
          tool: invocation.slug,
          label: labelFor(invocation.slug),
          ok: false,
          error: 'not_saved',
        },
      });
      try {
        (options.onError ?? defaultLogError)(error);
      } catch {
        // Logging never breaks the turn.
      }
    }
  };

  const runLoop = () =>
    runToolLoop({
      ai: options.ai!,
      toolResultChars: options.toolResultChars,
      ...(turnEffort(options)
        ? { reasoning: { effort: turnEffort(options)! } }
        : {}),
      messages,
      tools: options.tools ?? [],
      extraTools,
      clientTools,
      beforeToolExecution: (tool) => assertToolRunType(options, tool),
      holdTool: async ({ id, tool, args, permissions, authorize }) => {
        const asks = requestsOwnApproval(tool);
        if (
          !asks &&
          !requiresOwnerApproval(
            tool,
            args,
            options.approvals?.policy ?? options.approvalPolicy,
          )
        )
          return;
        await authorize();
        await (options.approvals?.policy ?? options.approvalPolicy)?.check?.({
          tool,
          args,
          permissions,
        });
        if (!options.approvals)
          throw new AssistantTurnUserError(
            'Owner approval is unavailable.',
            'approval_unavailable',
          );
        const request = asks
          ? await tool.requestApproval({ callId: id, args, permissions })
          : await options.approvals.request({
              id,
              tool,
              args,
              permissions,
              ...(originMessageId ? { originMessageId } : {}),
            });
        if (author && sendAgentReply) {
          const message = await sendAgentReply(author.chatService, {
            tenantId: author.tenantId,
            agentSessionId: author.agentSessionId,
            threadId: author.threadId ?? null,
            replyToMessageId: originMessageId ?? null,
            kind: 'tool',
            messageType: 'tool_call',
            content: request.summary,
            toolCallData: { id, name: tool.slug, args, approval: request },
            metadata: author.metadata,
          });
          emit({ type: 'message', message: serialize(message) });
        }
        emit({ type: 'approval_needed', approval: request });
        return request;
      },
      initialSteps,
      // The server-selected thread, for tools that must scope to one conversation.
      principal: options.thread?.id
        ? {
            ...principal,
            bindingMetadata: {
              ...principal.bindingMetadata,
              threadId: options.thread.id,
            },
          }
        : principal,
      db: options.db,
      maxSteps: options.maxSteps ?? DEFAULT_MAX_STEPS,
      ...(options.maxRepeatedCalls !== undefined
        ? { maxRepeatedCalls: options.maxRepeatedCalls }
        : {}),
      ...(options.maxTurnTokens !== undefined
        ? { maxTotalTokens: options.maxTurnTokens, initialTokens }
        : {}),
      ...(options.maxTurnMs !== undefined
        ? { deadline: startedAt + options.maxTurnMs, now }
        : {}),
      ...(options.replySchema ? { replySchema: options.replySchema } : {}),
      model: options.model,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      toolChoice: options.toolChoice,
      ...(options.requestTimeoutMs !== undefined
        ? { requestTimeoutMs: options.requestTimeoutMs }
        : {}),
      ...(options.answerFromReasoning ? { answerFromReasoning: true } : {}),
      ...(options.onReasoning ? { onReasoning: options.onReasoning } : {}),
      signal: options.signal,
      onModel: (model) => {
        accounting.model = model;
      },
      onUsageUnknown: () => {
        accounting.usageKnown = false;
      },
      onUsage: (usage) => {
        accounting.tokens += usage.totalTokens ?? 0;
        options.onUsage?.(usage);
      },
      permissions: options.permissions,
      audit: options.audit,
      postgresRls: options.postgresRls,
      onBehalfOfUserId: options.onBehalfOfUserId,
      agentClass: options.agentClass,
      onToken: (text) => {
        if (text) emit({ type: 'token', text });
      },
      onStep: (event) => {
        // A blank round is retried inside the loop (#4379); it is not a step
        // the dock shows.
        if (event.type === 'empty_round') return;
        if (event.type === 'round') {
          if (event.step > initialSteps) {
            emit({
              type: 'step',
              step: { kind: 'thinking', step: event.step },
            });
            emit(
              status({
                state: 'working',
                label: 'Thinking…',
                cancellable: true,
              }),
            );
          }
          return;
        }
        if (event.type === 'tool_call') {
          registered.add(event.slug);
          let label = labelFor(event.slug);
          try {
            label = describe(event.slug, event.args) || label;
          } catch {
            // A host label callback never breaks the turn.
          }
          emit({
            type: 'step',
            step: {
              kind: 'tool_call',
              callId: event.callId,
              tool: event.slug,
              label,
              location: event.location,
            },
          });
          if (event.location === 'server') {
            emit(
              status({
                state: 'working',
                label: `${label}…`,
                cancellable: true,
              }),
            );
          }
          return;
        }
        const known = registered.has(event.slug);
        emit({
          type: 'step',
          step: {
            kind: 'tool_result',
            callId: event.callId,
            tool: known ? event.slug : UNKNOWN_TOOL_STEP_NAME,
            label: known
              ? (resultLabels.get(event.slug) ?? labelFor(event.slug))
              : UNKNOWN_TOOL_STEP_LABEL,
            ok: event.ok,
            ...(event.error ? { error: event.error } : {}),
          },
        });
      },
      onInvocation: async (invocation) => {
        accounting.toolCalls++;
        if (invocation.approvalId) return;
        resultLabels.set(
          invocation.slug,
          describe(invocation.slug, invocation.args, invocation),
        );
        if (!author || !sendAgentReply) return;
        const failure = toolFailureRecord(invocation);
        // A deduped repeat of a failed call (#4382) has no failure record and
        // is not a success either: keep it out of `authorInvocation`.
        if (!invocation.ok && !failure) return;
        if (collapseRecovered) {
          if (invocation.ok) {
            // A later success of the same tool recovers its held rejections.
            for (let index = heldFailures.length - 1; index >= 0; index -= 1) {
              if (heldFailures[index].invocation.slug === invocation.slug) {
                heldFailures.splice(index, 1);
              }
            }
          } else if (failure?.recoverable) {
            heldFailures.push({ invocation, failure });
            return;
          }
        }
        await persistInvocation(invocation, failure);
      },
    });
  let outcome: { loop: ToolLoopResult } | { failure: unknown };
  try {
    let loop: ToolLoopResult;
    try {
      loop = await runLoop();
    } catch (error) {
      if (!(error instanceof ToolRunTypeRefusal)) throw error;
      if (!mayEscalateToWorkflow(options)) throw refusedInTurn(error);
      const accepted = await options.onWorkflowEscalation!({
        tool: error.tool,
        history: error.messages ?? options.history ?? [],
        userMessage: options.userMessage,
        thread: options.thread,
        originMessageId: options.originMessageId,
      });
      const { content, message } = await recordWorkflowHandoff(
        options,
        accepted,
        emit,
        serialize,
      );
      emit({
        type: 'status',
        status: { state: 'working', label: content, cancellable: true },
      });
      await report('completed');
      emit({
        type: 'done',
        stoppedReason: 'stop',
        runId: accepted.runId,
        ...(message ? { message } : {}),
      });
      return {
        content,
        stoppedReason: 'stop',
        originMessageId: options.originMessageId,
        runId: accepted.runId,
      };
    }
    outcome = { loop };
  } catch (failure) {
    outcome = { failure };
  }
  // Rejections no later call of their tool recovered are persisted now, in
  // call order, before the turn's reply (#4505).
  for (const held of heldFailures.splice(0)) {
    await persistInvocation(held.invocation, held.failure);
  }

  if ('failure' in outcome) {
    // The turn's run stopped at a limit of its budget (#5005): the turn ends
    // `budget` with a plain reply, as a loop budget end does.
    const budgetStop = isRunBudgetStop(outcome.failure);
    const stoppedReason = budgetStop ? 'budget' : 'provider_error';
    const text = budgetStop
      ? TURN_BUDGET_REPLY
      : providerErrorReplyText(
          outcome.failure,
          options.providerErrorFallback,
          options.signal,
        );
    // No fallback configured (or none for this failure): the turn fails as it
    // always did, an error event with nothing stored.
    if (text === undefined) throw outcome.failure;
    if (!budgetStop) {
      try {
        (options.onError ?? defaultLogError)(outcome.failure);
      } catch {
        // Logging never breaks the turn.
      }
    }
    let finalMessage: M | undefined;
    if (author && sendAgentReply) {
      const message = await sendAgentReply(author.chatService, {
        tenantId: author.tenantId,
        agentSessionId: author.agentSessionId,
        threadId: author.threadId ?? null,
        replyToMessageId: originMessageId ?? null,
        kind: 'assistant',
        content: text,
        metadata: {
          ...(budgetStop ? { _smrtInterfaceMessage: 'turn-budget' } : {}),
          ...(budgetStop
            ? replyMetadataFor({ stoppedReason }, { content: text })
            : replyMetadataFor(
                { stoppedReason: 'provider_error' },
                { content: text, fallback: 'provider_error' },
              )),
          ...author.metadata,
        },
      });
      finalMessage = serialize(message);
      emit({ type: 'message', message: finalMessage });
    }
    await report('completed');
    emit({
      type: 'done',
      ...(finalMessage ? { message: finalMessage } : {}),
      stoppedReason,
    });
    emit(status({ state: 'done', label: 'Done' }));
    return {
      stoppedReason,
      content: text,
      ...(originMessageId ? { originMessageId } : {}),
    };
  }
  const loop = outcome.loop;

  if (loop.stoppedReason === 'client_tools') {
    if (!options.continuations || !options.continuationKey) {
      throw new Error('Browser tools need a continuation store and key.');
    }
    const continuation: AssistantTurnContinuation = {
      version: 1,
      id: createId(),
      createdAt: now(),
      steps: loop.steps,
      messages: loop.messages,
      pending: loop.pendingClientToolCalls,
      clientTools,
      tokens: initialTokens + loop.totalTokens,
      usageKnown: accounting.usageKnown,
      startedAt,
      ...(originMessageId ? { originMessageId } : {}),
    };
    await options.continuations.save(options.continuationKey, continuation);
    // Recorded before the browser can see (and resume) the suspension.
    await report('suspended', continuation.id);
    emit(
      status({
        state: 'working',
        label: `${
          loop.pendingClientToolCalls[0]
            ? describe(
                loop.pendingClientToolCalls[0].name,
                loop.pendingClientToolCalls[0].args,
              )
            : labelFor('page tool')
        }…`,
        cancellable: true,
      }),
    );
    emit({
      type: 'client_tool_calls',
      continuationId: continuation.id,
      calls: loop.pendingClientToolCalls.map((call) => ({
        id: call.id,
        name: call.name,
        args: call.args,
        effect: call.effect,
      })),
    });
    return {
      stoppedReason: 'client_tools',
      content: loop.content,
      loop,
      ...(originMessageId ? { originMessageId } : {}),
    };
  }

  if (loop.stoppedReason === 'cancelled') {
    await report('cancelled');
    emit({ type: 'done', stoppedReason: 'cancelled' });
    emit(status({ state: 'idle', label: 'Stopped' }));
    return {
      stoppedReason: 'cancelled',
      content: '',
      loop,
      ...(originMessageId ? { originMessageId } : {}),
    };
  }

  // Never store `''` or a content-free 'Done.' (#4379). A fallback reply is
  // marked `metadata.fallback` so it is never replayed as a model answer.
  const reply = resolveTurnReply(loop, options.emptyAnswerFallback);
  const formatted = !reply.fallback
    ? options.formatAssistantReply?.(reply.content)
    : undefined;
  const content = formatted?.content ?? reply.content;
  const replyMetadata = {
    ...replyMetadataFor(loop, reply),
    ...(reply.fallback && !options.emptyAnswerFallback?.trim()
      ? { _smrtInterfaceMessage: 'empty-answer' }
      : {}),
    ...(loop.stoppedReason === 'approval'
      ? { _smrtInterfaceMessage: 'approval-waiting' }
      : {}),
    ...formatted?.metadata,
  };
  reportExecution(
    options,
    turnExecution(
      options,
      accounting,
      (
        options.ai as
          | { getEngineExecution?(): EngineExecution | undefined }
          | undefined
      )?.getEngineExecution?.(),
    ),
  );
  let finalMessage: M | undefined;
  if (author && sendAgentReply) {
    const message = await sendAgentReply(author.chatService, {
      tenantId: author.tenantId,
      agentSessionId: author.agentSessionId,
      threadId: author.threadId ?? null,
      replyToMessageId: originMessageId ?? null,
      kind: 'assistant',
      content,
      metadata: { ...replyMetadata, ...author.metadata },
    });
    finalMessage = serialize(message);
    emit({ type: 'message', message: finalMessage });
  }
  await report('completed');
  emit({
    type: 'done',
    ...(finalMessage ? { message: finalMessage } : {}),
    stoppedReason: loop.stoppedReason,
    ...(loop.capReason ? { capReason: loop.capReason } : {}),
  });
  emit(status({ state: 'done', label: 'Done' }));
  return {
    stoppedReason: loop.stoppedReason,
    ...(loop.capReason ? { capReason: loop.capReason } : {}),
    content,
    loop,
    ...(originMessageId ? { originMessageId } : {}),
  };
}

/** Default SSE keep-alive for {@link createAssistantTurnResponse}. */
export const DEFAULT_ASSISTANT_TURN_HEARTBEAT_MS = 15_000;

/**
 * Wrap a turn's events as a `text/event-stream` `Response`. Heartbeat
 * comments keep idle intermediaries from cutting a quiet tool round; a
 * client disconnect ends the generator (the turn still persists what it did).
 *
 * The body is pulled by the runtime after the handler returns, outside the
 * handler's async context. Every `next()` therefore runs in the async context
 * captured here (`AsyncLocalStorage.snapshot()`), so a turn started inside
 * `withTenant(...)` keeps its tenant scope for every step, including the
 * reply it persists at the end.
 */
export function createAssistantTurnResponse(
  events: AsyncGenerator<AssistantTurnEvent<unknown>, unknown>,
  options: {
    heartbeatMs?: number;
    headers?: Record<string, string>;
    /** Server-side log for a failure while pulling (default `console.error`). */
    onError?: AssistantTurnErrorLogger;
    /**
     * Called synchronously when the reader cancels the body (a client that
     * went away), before the generator is closed — e.g. to abort the turn.
     */
    onCancel?: () => void;
  } = {},
): Response {
  const encoder = new TextEncoder();
  const inCallerContext = AsyncLocalStorage.snapshot();
  const heartbeatMs =
    options.heartbeatMs ?? DEFAULT_ASSISTANT_TURN_HEARTBEAT_MS;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!Number.isFinite(heartbeatMs) || heartbeatMs <= 0) return;
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          stop();
        }
      }, heartbeatMs);
      (heartbeat as { unref?: () => void }).unref?.();
    },
    async pull(controller) {
      try {
        const { value, done } = await inCallerContext(() => events.next());
        if (done) {
          stop();
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(encodeAssistantTurnEvent(value)));
      } catch (error) {
        stop();
        controller.enqueue(
          encoder.encode(
            encodeAssistantTurnEvent({
              type: 'error',
              ...wireError(error, options.onError ?? defaultLogError),
            }),
          ),
        );
        controller.close();
      }
    },
    async cancel() {
      stop();
      try {
        options.onCancel?.();
      } catch {
        // A host callback never breaks the close.
      }
      await events.return?.(undefined);
    },
  });
  const headers = new Headers(options.headers);
  headers.set('content-type', 'text/event-stream; charset=utf-8');
  headers.set('cache-control', 'no-cache, no-transform');
  headers.set('x-accel-buffering', 'no');
  return new Response(body, { status: 200, headers });
}

/** The turn's budget applied to the loop's own limits (#5005). */
function applyTurnBudget<M>(
  options: AssistantTurnOptions<M>,
): AssistantTurnOptions<M> {
  const budget = options.budget;
  if (!budget) return options;
  return {
    ...options,
    ...(budget.maxSteps !== undefined ? { maxSteps: budget.maxSteps } : {}),
    ...(budget.maxTokens !== undefined
      ? { maxTurnTokens: budget.maxTokens }
      : {}),
    ...(budget.maxDurationMs !== undefined
      ? { maxTurnMs: budget.maxDurationMs }
      : {}),
    ...(budget.callTimeoutMs !== undefined
      ? { requestTimeoutMs: budget.callTimeoutMs }
      : {}),
  };
}

/**
 * The reasoning effort the turn's calls send: the assistant prompt's
 * `effort`, else the selection's (the tier binding's); none: the provider's
 * default.
 */
function turnEffort<M>(options: AssistantTurnOptions<M>) {
  return options.tracking?.prompt.ai.effort ?? options.selection?.effort;
}

/** A refused workflow-only tool, as the turn's user-facing error. */
export function refusedInTurn(
  error: ToolRunTypeRefusal,
): AssistantTurnUserError {
  return new AssistantTurnUserError(
    'This change needs a workflow run, and chat cannot start one here. Turn on handing changes to a workflow run in the assistant settings, then ask again.',
    error.code,
  );
}

/** The reply of a turn whose run stopped at a budget limit. */
export const TURN_BUDGET_REPLY =
  'I reached the limit for this turn before finishing. Ask again to continue.';

/** A run stop at one of its budget limits (ai-runs section 6.4). */
export function isRunBudgetStop(error: unknown): boolean {
  return (
    error instanceof AiRunStoppedError &&
    error.status === 'stopped' &&
    typeof error.stopReason === 'string' &&
    error.stopReason.startsWith('max_')
  );
}
