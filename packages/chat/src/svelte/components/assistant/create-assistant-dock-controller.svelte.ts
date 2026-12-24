/**
 * Headless AssistantDock state (#2904).
 *
 * Composes: route-scoped `DataSurfaceDescriptor` discovery from a
 * `DataSurfaceRegistry` (`@happyvertical/smrt-ui/data-surface`), an
 * `AssistantTransport` (`./assistant-transport.js`) for thread/message I/O,
 * and an `AssistantActionClient` for action preview/apply.
 *
 * Action preview/apply is NOT routed through `DataSurfaceCommandBridge`
 * (`../../../data-surface-bridge.js`) — that bridge is the live-collaboration
 * query/select command channel (see its own tests in
 * `data-surface-conformance.integration.svelte.test.ts` around `ackBridge`).
 * The actual action pathway is `DataSurfaceActionAdapter.preview()`/`.apply()`
 * (`@happyvertical/smrt-agents/server`, exercised directly in
 * `packages/smrt-svelte/src/web/__tests__/data-surface-conformance.integration.svelte.test.ts:1221-1441`).
 * That adapter is server-only (it needs a `DataSurfaceExecutionContext` with a
 * principal/tenant the browser cannot self-assert). `AssistantActionClient` is
 * the client-side seam a host application implements to reach it — typically
 * an authenticated HTTP call to a server route that wraps the adapter. Tests
 * use an in-process implementation that calls the real adapter directly with
 * a fixed context, the same shape the conformance exemplar uses.
 *
 * Polling and stale-send recovery follow the pattern in anytown's
 * `PortalChatTool.svelte` (read in full for #2904 phase 2):
 *  - `clientRequestId` is generated once per distinct (threadId, content) draft
 *    and reused on retry until the send resolves or errors — mirrors
 *    `clientRequestIdForDraft`/`clearPendingRequest`,
 *    `PortalChatTool.svelte:304-322`.
 *  - A still-processing send (`inProgress: true`, mirrors
 *    `payload.inProgress`, `PortalChatTool.svelte:391`) schedules a poll of
 *    `loadMessages` rather than blocking — mirrors `scheduleThreadPoll`,
 *    `PortalChatTool.svelte:339-353` (there: fixed 8 attempts / 1500ms). This
 *    controller generalizes that into a configurable interval plus an
 *    absolute staleness timeout (default 90s) after which the pending send is
 *    marked `'stale'` and the composer can offer "retry", reusing the same
 *    `clientRequestId` so the transport dedups it (`assistant-transport.ts`
 *    `createInMemoryAssistantTransport.sendMessage`).
 */

import {
  type DataSurfaceActionRequest,
  type DataSurfaceActionResult,
  type DataSurfaceIdentity,
  type DataSurfaceRegistry,
  normalizeDataSurfaceActionRequest,
  whenSurfaceNavigationSettled,
} from '@happyvertical/smrt-ui/data-surface';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { ASSISTANT_CONVERSATION_TOOL_PREFIX } from '../../../assistant-conversation-operations.js';
import {
  type AssistantClientToolCall,
  type AssistantClientToolResult,
  type AssistantStatus,
  type AssistantTurnStep,
  AssistantTurnStreamError,
} from '../../../assistant-turn-events.js';
import {
  type OwnedFeedback,
  stockHttpFailureFeedback,
} from '../../feedback.js';
import {
  type AssistantChoiceSet,
  type AssistantChoiceSourceRegistry,
  AssistantChoices,
} from './assistant-choices.svelte.js';
import { stockHttpFailureStatus } from './assistant-http-client.js';
import {
  type AssistantQuestion,
  type AssistantQuestionAnswer,
  describeAssistantQuestionAnswer,
  validateAssistantQuestionAnswer,
} from './assistant-question.js';
import {
  type AssistantDockStatus,
  createWorkflowStatus,
} from './assistant-status.js';
import type {
  AssistantAttachmentRef,
  AssistantCreateThreadOptions,
  AssistantMessage,
  AssistantSendMessageResult,
  AssistantThreadSummary,
  AssistantTransport,
  AssistantTransportEvent,
  AssistantWorkflowRun,
  ModelOption,
} from './assistant-transport.js';
import { normalizeAssistantWorkflowRun } from './assistant-transport.js';
import {
  ASSISTANT_PROPOSE_ACTION_TOOL,
  type AssistantClientTool,
  type AssistantClientToolPolicy,
  type AssistantClientToolSource,
  type AssistantToolRequest,
  declareClientTools,
  resolveClientToolPolicy,
} from './client-tools.js';

export type AssistantPendingSendStatus =
  | 'sending'
  | 'processing'
  | 'stale'
  | 'failed';

export interface AssistantPendingSend {
  clientRequestId: string;
  threadId: string;
  content: string;
  status: AssistantPendingSendStatus;
  /** Safe transport failure, owned by this send's retry presentation. */
  error?: string;
  /** Presentation provenance for a streamed send failure. */
  streamError?: AssistantTurnStreamError;
  /** Status only for the browser transport’s own HTTP fallback. */
  stockHttpStatus?: number;
  sentAt: number;
  attachments?: AssistantAttachmentRef[];
}

/** Client-side seam to a server-hosted `DataSurfaceActionAdapter`. */
export interface AssistantActionClient {
  preview(request: DataSurfaceActionRequest): Promise<DataSurfaceActionResult>;
  /** `idempotencyKey` is distinct from the send transport's `clientRequestId`
   * (binding decision #2904) and maps to
   * `DataSurfaceActionWireRequest.idempotencyKey`
   * (`packages/types/src/data-surface.ts:274`), which the host's actionClient
   * implementation attaches when calling the server-side adapter. */
  apply(
    request: DataSurfaceActionRequest,
    idempotencyKey: string,
  ): Promise<DataSurfaceActionResult>;
}

export interface AssistantActionState {
  request: DataSurfaceActionRequest;
  previewResult?: DataSurfaceActionResult;
  applyResult?: DataSurfaceActionResult;
  status: 'previewing' | 'previewed' | 'applying' | 'applied' | 'failed';
  error?: string;
  /** Minted once when the preview is created and reused for every apply
   * attempt on this proposed action (including retries after a failure), so
   * a retried Confirm click after a timeout where the server DID apply
   * dedups against that earlier attempt instead of re-executing. */
  idempotencyKey: string;
  /** Cycle-4 final finding 2: true only when a genuine APPLY attempt itself
   * failed (the apply-time mount re-check, `actionClient.apply` throwing, or
   * resolving `{ ok: false }`) — never for a preview-phase failure. This is
   * the ONLY thing `applyAction`'s guard consults to permit a retry on a
   * `'failed'` entry; deriving retry eligibility from `status === 'failed'`
   * plus a mutated `request.phase` (the earlier approach) let a refusal for
   * an already-terminal state (e.g. `'applied'`) itself manufacture this
   * condition by downgrading the entry to `'failed'`, permitting a SECOND
   * `applyAction` call to replay an already-applied action. Cleared
   * (`false`) whenever an apply attempt succeeds. */
  retryable?: boolean;
  /** #2990: true when an apply attempt reached no server decision, so the
   * mutation may or may not have committed: `actionClient.apply` rejected
   * (transport failure, 5xx, timeout), or it resolved `ok: false` with a
   * reason in `ASSISTANT_ACTION_UNKNOWN_OUTCOME_REASONS` (for example
   * `idempotency_in_progress`). Distinct from a refusal, where the server
   * decided and said no. While it is set, the entry keeps its
   * `idempotencyKey`: `applyAction` retries with that same key (a replay,
   * never a second mutation), and neither `rejectAction` nor a new
   * `previewAction` for the same request id can discard it. Cleared once an
   * apply attempt gets a decision (applied or refused). The entry's
   * `status` stays `'failed'` and `retryable` stays `true`. */
  outcomeUnknown?: boolean;
}

/** `DataSurfaceActionResult.reason` values that mean an apply reached no
 * decision (#2990). An `AssistantActionClient` reports "no decision" by
 * rejecting, or by resolving `{ ok: false, reason }` with one of these, for
 * example mapping an HTTP 5xx to `'outcome_unknown'`. The server's own
 * adapter returns `idempotency_in_progress` while an earlier attempt with the
 * same key is still running. */
export const ASSISTANT_ACTION_UNKNOWN_OUTCOME_REASONS: readonly string[] =
  Object.freeze(['idempotency_in_progress', 'outcome_unknown']);

/** How a proposed action ended, as reported to `onActionSettled`.
 * - `applied`: the server accepted an apply; `result` is its own result.
 * - `rejected` `by: 'server'`: the server decided and refused the apply;
 *   `result` carries its `reason`. The entry stays retryable with its key.
 * - `rejected` `by: 'user'`: the user discarded the proposal
 *   (`rejectAction` succeeded). Nothing was sent to apply.
 * - `unknown`: the apply reached no decision (see
 *   `AssistantActionState.outcomeUnknown`). The change may have landed; the
 *   entry keeps its key, and a later retry reports its own outcome. `result`
 *   is set when the client resolved an unknown-outcome reason, `error` when
 *   it rejected. */
export type AssistantActionOutcome =
  | { status: 'applied'; result: DataSurfaceActionResult }
  | { status: 'rejected'; by: 'server'; result: DataSurfaceActionResult }
  | { status: 'rejected'; by: 'user' }
  | { status: 'unknown'; result?: DataSurfaceActionResult; error?: string };

function isUnknownOutcomeReason(reason: string | undefined): boolean {
  return (
    reason !== undefined &&
    ASSISTANT_ACTION_UNKNOWN_OUTCOME_REASONS.includes(reason)
  );
}

/**
 * One supervised assistant run (#assistant-watch): the work behind one user
 * message, from the send until the turn ends, across every browser round
 * trip. A host shows it as a status ("watch it work"); the dock keeps it.
 *
 * - `running`: the turn is working;
 * - `paused`: the person paused it; the next step waits (`continueRun`);
 * - `waiting`: the person is needed — see `waitingFor`;
 * - `done`, `failed`, `cancelled`: it ended (`stoppedReason` says why).
 */
export type AssistantRunState =
  | 'running'
  | 'paused'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'cancelled';

/**
 * What a `waiting` run needs from the person:
 * - `confirm`: a browser tool call waits for Allow/Decline in the chat;
 * - `choice`: a host asked the person to pick (see `holdForUser`);
 * - `review`: a proposal is ready — a previewed action, a staged form value,
 *   or a host hold of kind `review`;
 * - `continue`: the run stopped at its step or budget limit; the person can
 *   ask it to continue. A run that stopped on `repeated_calls` (#4391) is
 *   not offered this: it already had the answer it kept asking for, and
 *   another leg would repeat the call.
 */
export interface AssistantRunWaiting {
  kind: 'confirm' | 'choice' | 'review' | 'continue';
  /** How many things wait (at least 1). */
  count: number;
  /** A host hold's own label, when the newest wait is a hold. */
  label?: string;
}

/** Why a run ended. */
export type AssistantRunStopReason =
  | 'max_steps'
  | 'budget'
  /** The model kept repeating one call; it answered without tools (#4391). */
  | 'repeated_calls'
  | 'paused_too_long'
  | 'user'
  | 'error';

export interface AssistantRun {
  /** The send's `clientRequestId`. */
  id: string;
  /** What the person asked, trimmed to one line (at most 80 characters). */
  goal: string;
  state: AssistantRunState;
  /** The current step in plain language ("Opening Events"), if any. */
  step: string | null;
  /** Tool steps taken so far (server and browser). */
  stepCount: number;
  /** Browser tools that ran, in order (names; at most 50). A host decides
   * from these whether the run has acted on the page yet. */
  pageTools: string[];
  waitingFor: AssistantRunWaiting | null;
  stoppedReason: AssistantRunStopReason | null;
  /** The failure message for `failed`. */
  error: string | null;
  startedAt: number;
  endedAt: number | null;
}

/**
 * A decision a host is waiting on the person for, while the run is shown
 * (`holdForUser`). The generic seam for "the assistant presents choices, the
 * person picks": while any hold is registered, the run is `waiting`.
 */
export interface AssistantUserHold {
  /** Unique per hold; registering the same id again replaces it. */
  id: string;
  kind: 'choice' | 'review' | 'confirm';
  /** Plain-language line for the status ("Pick a picture"). */
  label?: string;
}

export interface AssistantDockControllerOptions {
  transport: AssistantTransport;
  registry: DataSurfaceRegistry;
  /** Explicit surface narrowing filter (design decision #2904: `AssistantDock`
   * accepts `registry` plus an optional `surfaces` override rather than only
   * ever trusting live discovery). When set, only identities present in
   * BOTH this list and `registry.list()` are ever mounted (Copilot PR #2919
   * jAwr0) — an override entry that isn't genuinely registered is never
   * treated as mounted. */
  surfaces?: DataSurfaceIdentity[];
  actionClient?: AssistantActionClient;
  now?: () => number;
  createClientRequestId?: () => string;
  /** Generator for the per-action idempotency key minted at preview time;
   * defaults to `crypto.randomUUID()`. */
  createIdempotencyKey?: () => string;
  /** Poll cadence while a send is in flight. Default 3000ms. */
  activePollIntervalMs?: number;
  /** Poll cadence while idle (thread open, no send in flight). Default 15000ms. */
  idlePollIntervalMs?: number;
  /** Absolute age after which a pending send is marked stale. Default 90000ms. */
  staleAfterMs?: number;
  /** Whether the dock is currently visible; polling pauses when false. */
  visible?: () => boolean;
  /** Called once per apply that the server accepted (`result.ok`) in the
   * current context (#2989), so a host can refresh whatever the action
   * changed. `result` is the server's own apply result: read ids and
   * details from it, never from the request you sent. Not called for a
   * refusal, a failed or unknown outcome, or an apply whose context was
   * swapped (registry/transport change) while it was in flight. A throw
   * from the callback is caught and never changes the action's state. */
  onActionApplied?: (
    request: DataSurfaceActionRequest,
    result: DataSurfaceActionResult,
  ) => void;
  /** Called each time a proposed action reaches an outcome (#2991): an
   * accepted apply, a server refusal, a user reject, or an apply with no
   * decision. See `AssistantActionOutcome`. Unlike `onActionApplied` it also
   * covers the outcomes that did not apply, so a host can update its own UI
   * without watching `actions`. It can fire more than once per request: an
   * `unknown` outcome is followed by the outcome of the retry. Same rules as
   * `onActionApplied` otherwise: not called for an outcome whose context was
   * swapped while in flight, for a refused `rejectAction`, or for an apply
   * that never reached the server (surface not mounted). A throw from the
   * callback is caught and never changes the action's state. For an applied
   * outcome it fires after `onActionApplied`. Covers the apply phase and user
   * rejects only: a preview that fails or is refused (or is invalidated when
   * its surface unmounts) ends `failed` without a call; a host that proposed
   * it reads `actions.get(requestId)` after `previewAction` resolves. */
  onActionSettled?: (
    request: DataSurfaceActionRequest,
    outcome: AssistantActionOutcome,
  ) => void;
  /** Initial composer draft text (#2991). Seeds the composer; it is never
   * sent until the user sends it. */
  initialDraft?: string;
  /** The page's browser tools (#2908), offered to the model each turn and
   * run here when it calls them — typically
   * `@happyvertical/smrt-web/webmcp-page-tools`'s page registry. See
   * `./client-tools.ts` for when a call runs and when it waits for the
   * user. */
  pageTools?: AssistantClientToolSource;
  /** Narrows when a browser tool call waits for the user. A destructive
   * tool always waits, whatever this returns. */
  clientToolPolicy?: (tool: AssistantClientTool) => AssistantClientToolPolicy;
  /** Called whenever `status` changes (#2908). */
  onStatus?: (status: AssistantStatus) => void;
  /** Called when a message sent (or retried) from this dock starts a turn. */
  onTurnStart?: () => void;
  /** Called once with the reply when a turn sent from this dock finishes, for
   * a host that reads replies aloud. Never called for history, a poll, a
   * stopped or failed turn, or a conversation that is no longer open. */
  onReply?: (message: AssistantMessage) => void;
  /**
   * Waits for the page to settle after the browser tools of one step ran,
   * before the turn resumes and the model is shown the page's tools again
   * (e.g. SvelteKit: resolve once `navigating` is null). The dock also waits
   * for navigations tracked on `registry` (`registerLinkSurface`) and for the
   * registry and `pageTools` to go quiet, so the next step sees the new
   * page's tools rather than the old page's or none. Bounded by
   * `settleTimeoutMs`; a throw is ignored.
   */
  settle?: () => Promise<void> | void;
  /** Longest wait for the page to settle after a step. Default 5000ms. */
  settleTimeoutMs?: number;
  /**
   * Narrows which page tools the dock declares and runs (e.g. a person's
   * setting that turns off moving around the site). A tool it rejects is
   * never offered to the model; a call to one is refused as `not_available`.
   * The dock's own `assistant_propose_action` is not affected.
   */
  clientToolFilter?: (tool: AssistantClientTool) => boolean;
  /**
   * How long a run may stay paused before it is stopped (reason
   * `paused_too_long`). Match the server's continuation TTL. Default 15 min.
   */
  maxPauseMs?: number;
  /** Called whenever `run` changes (#assistant-watch). */
  onRun?: (run: AssistantRun | null) => void;
  /**
   * Features on the page that can offer the person a few options to pick
   * from (see `./assistant-choices.svelte.ts`). Each is offered to the model
   * as `assistant_offer_<id>`; the person's click applies the option.
   */
  choiceSources?: AssistantChoiceSourceRegistry;
}

export interface AssistantDockController {
  readonly workflowRun: AssistantWorkflowRun | undefined;
  resumeWorkflowRun(): Promise<void>;
  readonly threads: AssistantThreadSummary[];
  /** Whether the current context's conversation list is still loading. */
  readonly threadsLoading: boolean;
  readonly activeThreadId: string | null;
  readonly messages: AssistantMessage[];
  readonly pendingSends: AssistantPendingSend[];
  readonly surfaces: DataSurfaceIdentity[];
  readonly actions: Map<string, AssistantActionState>;
  readonly models: ModelOption[];
  readonly selectedModel: string | undefined;
  /** A background failure (e.g. a failed `loadThreads`/`loadModels` call the
   * mount effect couldn't surface any other way) for the dock to render
   * (#2904 review finding 4). `null` when nothing is wrong. Set via
   * `setError`; a host or the dock's own `handleSend` can also report a
   * failure here. */
  readonly error: string | null;
  /** Presentation provenance when the current dock error came from an SSE turn. */
  readonly streamError?: AssistantTurnStreamError | undefined;
  /** The composer's current draft text (#2991). Two-way: it follows what
   * the user types, and `setDraft` replaces it. Cleared after a send the
   * transport accepted when the draft is still the text that was sent;
   * text changed while the send was in flight is kept. */
  readonly draft: string;
  /** Replaces the composer draft (#2991) so a host can seed a prompt for the
   * user to edit. Never sends. Survives registry/transport swaps: it is the
   * user's unsent text, not conversation state. */
  setDraft(text: string): void;
  /** What the assistant is doing, as one generic status (#2908): `working`
   * with a plain-language label while a turn, a browser tool, or an action
   * runs; `done` (with the number of changes applied) or `error` after;
   * `idle` otherwise. `cancellable` is true while `cancel()` can stop it. */
  readonly status: AssistantDockStatus;
  /** The current turn's progress steps (#2908), newest last. */
  readonly steps: AssistantTurnStep[];
  /** Live preview of the reply being generated (#2908). Cleared once the
   * persisted reply arrives. */
  readonly streamingText: string;
  /** Browser tool calls that wait for the user's decision (#2908). */
  readonly toolRequests: AssistantToolRequest[];
  /** Options the assistant offered, newest last (see `choiceSources`). */
  readonly choices: AssistantChoiceSet[];
  /** The person picked an option: apply it through its source. */
  chooseOption(setId: string, optionId: string): Promise<void>;
  /** Show a card of a previewable offer in place on the page (nothing applied). */
  previewOption(setId: string, optionId: string): Promise<void>;
  /** Apply the previewed option (the commit button); resolves the offer. */
  commitOption(setId: string): Promise<void>;
  /** Restore the original and close the offer (Cancel, Escape). */
  cancelChoices(setId: string): void;
  /** The person wants none of the offered options. */
  dismissChoices(setId: string): void;
  /** Lets a waiting browser tool call run. */
  approveToolRequest(id: string): void;
  /** Refuses a waiting browser tool call; the model is told it was declined. */
  declineToolRequest(id: string): void;
  /** Stops the turn in flight (#2908): aborts the stream and declines every
   * waiting browser tool call. A no-op when nothing is running. */
  cancel(): void;
  /** The current or last supervised run (#assistant-watch), or `null`. */
  readonly run: AssistantRun | null;
  /** Pause the run: the next step waits until `continueRun`, bounded by
   * `maxPauseMs`. A no-op unless a turn is running. */
  pauseRun(): void;
  /** Continue a paused run. */
  continueRun(): void;
  /**
   * The person has seen what the run left for them (a staged value to
   * review, a limit to continue from): those stop counting as `waiting`.
   * Previewed actions, tool requests and holds still count until decided.
   */
  acknowledgeRun(): void;
  /** Forget a finished run (the host hid its status). No-op while running. */
  dismissRun(): void;
  /**
   * Register a decision the host waits on the person for. While any hold is
   * registered the run is `waiting` (kind from the hold). Returns the release
   * function; call it once the person decided.
   */
  holdForUser(hold: AssistantUserHold): () => void;
  /** Records (or clears, with `null`) a background failure for `error` to
   * report. Distinct from a failed `AssistantPendingSend`/`AssistantActionState`,
   * which already carry their own `error` field — this is for failures with
   * no narrower place to live (a failed `loadThreads`/`loadModels`, or a
   * `send()` rejection AssistantDock's `handleSend` wants surfaced at the
   * dock level in addition to the pending send's own `'failed'` status). */
  setError(cause: string | Error | null): void;
  loadThreads(): Promise<void>;
  loadModels(): Promise<void>;
  setSelectedModel(modelId: string | undefined): void;
  openThread(threadId: string): Promise<void>;
  createThread(
    title: string,
    options?: AssistantCreateThreadOptions,
  ): Promise<AssistantThreadSummary>;
  send(content: string, attachments?: AssistantAttachmentRef[]): Promise<void>;
  retry(clientRequestId: string): Promise<void>;
  /** Answers recorded for structured questions, by `<messageId>:<questionId>`. */
  readonly answeredQuestions: Readonly<Record<string, AssistantQuestionAnswer>>;
  /**
   * Answer a structured question on `messageId` with its form's values: the
   * transport's `answerQuestion` when it has one (the turn continues in code),
   * else the answer goes out as an ordinary message. Answers once.
   */
  answerQuestion(
    messageId: string,
    question: AssistantQuestion,
    values: AssistantQuestionAnswer,
  ): Promise<void>;
  previewAction(request: DataSurfaceActionRequest): Promise<void>;
  /** Applies the action using the idempotency key minted at preview time
   * (`AssistantActionState.idempotencyKey`) — never a fresh key per call. */
  applyAction(requestId: string): Promise<void>;
  /** Discards a proposed action. Refused, with `error` set, while an apply
   * is in flight or its outcome is unknown (#2990): the entry holds the only
   * idempotency key that keeps a retry from applying twice. */
  rejectAction(requestId: string): void;
  startPolling(): void;
  stopPolling(): void;
  /** Re-checks whether the host has reassigned the `registry` prop to a
   * different instance and, if so, re-subscribes, resyncs `surfaces`
   * (#2904 review finding B), and clears/reloads conversation state
   * (threads, threadsLoading, activeThreadId, messages, pendingSends, actions,
   * error, draftIds — Copilot PR #2919 jAwsd). A no-op when unchanged. Call from a
   * `registry`-scoped effect, never from the mount effect (see
   * AssistantDock.svelte — F1 requires that one to run exactly once). */
  syncRegistry(): void;
  /** Re-reads the `surfaces` override getter (and falls back to the live
   * registry contents when unset) and invalidates outstanding previews for
   * any surface that fell out of scope on a narrowing change (#2904 review,
   * cycle-2 second final finding 1). A no-op when the effective set is
   * unchanged. Call from a `surfaces`-scoped effect, never from the mount
   * effect (see AssistantDock.svelte — F1 requires that one to run exactly
   * once). */
  syncSurfaces(): void;
  /** Re-checks whether the host has reassigned the `transport` prop to a
   * different instance and, if so, clears conversation state (threads,
   * threadsLoading, activeThreadId, messages, pendingSends, actions, error,
   * draftIds) and
   * reloads threads/models from the new transport (Copilot PR #2919 jAwsd —
   * mirrors `syncRegistry()`'s reset for the identical class of stale-context
   * bug). A no-op when unchanged. Call from a `transport`-scoped effect,
   * never from the mount effect (see AssistantDock.svelte — F1 requires that
   * one to run exactly once). */
  syncTransport(): void;
  dispose(): void;
}

function defaultClientRequestId(threadId: string): string {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `assistant-message-${threadId}-${random}`;
}

// Mirrors the registry's own private `identityKey` tuple exactly
// (`packages/smrt-ui/src/components/data/data-surface.ts:501-507`, not
// exported so it can't be reused directly): kind + surfaceId + subject
// type/id, with an absent subject treated as a distinct third value (`null`)
// rather than collapsing into the same key as any subject-bearing identity.
// Dropping `subject` here (#2904 review F6) let a same-kind/same-surfaceId
// identity for a DIFFERENT subject (e.g. another tenant, site, or project
// instance) pass the mount gate — the client-side fail-closed scoping this
// component exists to provide.
function surfaceKey(identity: DataSurfaceIdentity): string {
  return JSON.stringify([
    identity.kind,
    identity.surfaceId,
    identity.subject ? [identity.subject.type, identity.subject.id] : null,
  ]);
}

export function createAssistantDockController(
  options: AssistantDockControllerOptions,
): AssistantDockController {
  return createAssistantDockControllerView(options).controller;
}

interface AttachmentUploadError {
  message: string;
  feedback: OwnedFeedback;
}

// Internal presentation for the dock component. The public controller exposes error text.
export function createAssistantDockControllerView(
  options: AssistantDockControllerOptions,
) {
  const now = options.now ?? (() => Date.now());
  const activePollIntervalMs = options.activePollIntervalMs ?? 3_000;
  const idlePollIntervalMs = options.idlePollIntervalMs ?? 15_000;
  const staleAfterMs = options.staleAfterMs ?? 90_000;
  const isVisible = options.visible ?? (() => true);

  let threads = $state<AssistantThreadSummary[]>([]);
  let threadsLoading = $state(true);
  let activeThreadId = $state<string | null>(null);
  let workflowRun = $state<AssistantWorkflowRun | undefined>();
  let messages = $state<AssistantMessage[]>([]);
  let answeredQuestions = $state<Record<string, AssistantQuestionAnswer>>({});
  let pendingSends = $state<AssistantPendingSend[]>([]);
  let surfaces = $state<DataSurfaceIdentity[]>(options.surfaces ?? []);
  let models = $state<ModelOption[]>([]);
  let selectedModel = $state<string | undefined>(undefined);
  let error = $state<
    string | AssistantTurnStreamError | AttachmentUploadError | null
  >(null);
  let draft = $state<string>(options.initialDraft ?? '');

  // ---- streamed turns and browser tools (#2908) ---------------------------
  let turnActive = $state(false);
  let turnStatus = $state<AssistantStatus | null>(null);
  let lastStatus = $state<AssistantStatus>({ state: 'idle', label: null });
  let changesThisTurn = $state(0);
  let steps = $state<AssistantTurnStep[]>([]);
  let streamingText = $state('');
  let toolRequests = $state<AssistantToolRequest[]>([]);
  let turnAbort: AbortController | null = null;
  const decisionWaiters = new Map<string, (approved: boolean) => void>();
  // An offer waiting for the person's pick is a `choice` hold, so a
  // supervised run shows "waiting for you" until they pick or dismiss it.
  const choices = new AssistantChoices(
    () => options.choiceSources,
    (set) =>
      holdForUser({ id: `choice:${set.id}`, kind: 'choice', label: set.title }),
  );

  // ---- the supervised run (#assistant-watch) -------------------------------
  interface RunCore {
    id: string;
    goal: string;
    state: 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
    step: string | null;
    stepCount: number;
    pageTools: string[];
    /** Proposal-only writes that ran (staged form values). */
    staged: number;
    acknowledged: boolean;
    stoppedReason: AssistantRunStopReason | null;
    error: string | null;
    startedAt: number;
    endedAt: number | null;
  }
  let runCore = $state<RunCore | null>(null);
  const holds = new SvelteMap<string, AssistantUserHold>();
  let pauseWaiter: ((proceed: boolean) => void) | null = null;
  let pausedAt = 0;
  // Read per pause, so a host that learns its limit later is observed.
  const maxPauseMs = () => options.maxPauseMs ?? 15 * 60 * 1000;

  function patchRun(id: string, patch: Partial<RunCore>) {
    if (runCore && runCore.id === id) runCore = { ...runCore, ...patch };
  }

  function goalFrom(content: string): string {
    const line = content.replace(/\s+/g, ' ').trim();
    return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
  }

  function startRun(id: string, content: string) {
    releasePauseWaiter(false);
    runCore = {
      id,
      goal: goalFrom(content),
      state: 'running',
      step: null,
      stepCount: 0,
      pageTools: [],
      staged: 0,
      acknowledged: false,
      stoppedReason: null,
      error: null,
      startedAt: now(),
      endedAt: null,
    };
  }

  function finishRun(outcome: 'done' | 'cancelled' | 'error', cause?: unknown) {
    const core = runCore;
    if (!core || core.endedAt !== null) return;
    runCore = {
      ...core,
      state:
        outcome === 'done'
          ? 'done'
          : outcome === 'cancelled'
            ? 'cancelled'
            : 'failed',
      stoppedReason:
        outcome === 'error'
          ? 'error'
          : outcome === 'cancelled'
            ? (core.stoppedReason ?? 'user')
            : core.stoppedReason,
      error:
        outcome === 'error'
          ? cause instanceof Error
            ? cause.message
            : String(cause)
          : null,
      endedAt: now(),
    };
  }

  function releasePauseWaiter(proceed: boolean) {
    const waiter = pauseWaiter;
    pauseWaiter = null;
    waiter?.(proceed);
  }

  /** Resolves `true` to take the next step, `false` when the run stopped. */
  function pauseGate(turn: AbortController): Promise<boolean> {
    if (turn.signal.aborted) return Promise.resolve(false);
    if (runCore?.state !== 'paused') return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(
        () => {
          if (runCore)
            runCore = { ...runCore, stoppedReason: 'paused_too_long' };
          cancel();
        },
        Math.max(0, pausedAt + maxPauseMs() - now()),
      );
      pauseWaiter = (proceed) => {
        clearTimeout(timer);
        resolve(proceed && !turn.signal.aborted);
      };
    });
  }

  function recordPageTool(
    tool: AssistantClientTool,
    policy: AssistantClientToolPolicy,
  ) {
    const core = runCore;
    if (!core || core.endedAt !== null) return;
    runCore = {
      ...core,
      pageTools: [...core.pageTools, tool.name].slice(-50),
      staged:
        tool.effect === 'write' && policy === 'run'
          ? core.staged + 1
          : core.staged,
    };
  }

  function pauseRun() {
    if (!turnActive || runCore?.state !== 'running') return;
    pausedAt = now();
    runCore = { ...runCore, state: 'paused' };
  }

  function continueRun() {
    if (runCore?.state !== 'paused') return;
    runCore = { ...runCore, state: 'running' };
    releasePauseWaiter(true);
  }

  function acknowledgeRun() {
    if (runCore && !runCore.acknowledged) {
      runCore = { ...runCore, acknowledged: true };
    }
  }

  function dismissRun() {
    if (turnActive) return;
    runCore = null;
  }

  function holdForUser(hold: AssistantUserHold): () => void {
    const stored: AssistantUserHold = { ...hold };
    holds.set(stored.id, stored);
    return () => {
      if (holds.get(stored.id) === stored) holds.delete(stored.id);
    };
  }

  function computeWaiting(core: RunCore): AssistantRunWaiting | null {
    const confirms = turnActive
      ? toolRequests.filter((r) => r.status === 'waiting').length
      : 0;
    if (confirms > 0) return { kind: 'confirm', count: confirms };
    const held = [...holds.values()];
    const newest = held.at(-1);
    if (newest) {
      return {
        kind: newest.kind,
        count: held.length,
        ...(newest.label ? { label: newest.label } : {}),
      };
    }
    if (core.state !== 'done') return null;
    const previewed = [...actions.values()].filter(
      (a) => a.status === 'previewed',
    ).length;
    const review = previewed + (core.acknowledged ? 0 : core.staged);
    if (review > 0) return { kind: 'review', count: review };
    if (
      !core.acknowledged &&
      (core.stoppedReason === 'max_steps' || core.stoppedReason === 'budget')
    ) {
      return { kind: 'continue', count: 1 };
    }
    return null;
  }

  function computeRun(): AssistantRun | null {
    const core = runCore;
    if (!core) return null;
    const waitingFor =
      core.state === 'running' || core.state === 'done'
        ? computeWaiting(core)
        : null;
    return {
      id: core.id,
      goal: core.goal,
      state: waitingFor ? 'waiting' : core.state,
      step: core.step,
      stepCount: core.stepCount,
      pageTools: [...core.pageTools],
      waitingFor,
      stoppedReason: core.stoppedReason,
      error: core.error,
      startedAt: core.startedAt,
      endedAt: core.endedAt,
    };
  }

  function setError(cause: string | Error | null) {
    error =
      cause instanceof Error && !(cause instanceof AssistantTurnStreamError)
        ? cause.message
        : cause;
  }

  function setDraft(text: string) {
    draft = text;
  }
  // SvelteMap (not a plain Map) so `.set()` mutations are reactive to
  // template reads of `controller.actions`, matching Svelte 5's `$state`
  // proxy behavior for built-in objects it doesn't already deep-proxy.
  const actions = new SvelteMap<string, AssistantActionState>();

  // Cache of the in-flight/most-recent clientRequestId per (threadId,
  // content, attachments) draft — mirrors PortalChatTool.svelte:304-322: a
  // resend of the same unsent draft reuses the id instead of minting a new
  // one. Copilot PR #2919 jAwwB: the key was previously (threadId, content)
  // only, even though attachments are part of the send input — after an
  // in-progress send('same text', [A]) cleared the composer, a second send
  // with [B] before polling resolved reused the FIRST clientRequestId, and a
  // deduplicating transport returned the first request's cached result,
  // silently dropping attachment B. Attachment identity (id, falling back to
  // url then name) is now part of the key, sorted so the same SET of
  // attachments (regardless of staging order) still binds to one key —
  // retries of the exact same draft (same text AND same attachments) still
  // reuse it.
  const draftIds = new Map<string, string>();
  function draftKey(
    threadId: string,
    content: string,
    attachments?: AssistantAttachmentRef[],
  ): string {
    const attachmentIdentity = (attachments ?? [])
      .map((a) => a.id || a.url || a.name)
      .sort()
      .join('\u0000');
    return `${threadId}\n${content}\n${attachmentIdentity}`;
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribeRegistry: (() => void) | null = null;
  // Finding B (#2904 review, third final pass): the registry SUBSCRIPTION
  // used to bind once, at construction, to whatever `options.registry`
  // happened to be at that instant — even though `options.registry` is a
  // getter and AssistantDock.svelte documents that reassigning the prop is
  // observed. `subscribedRegistry` is the instance we're CURRENTLY
  // subscribed to, so `syncRegistry()` (below) can detect a swap.
  let subscribedRegistry: DataSurfaceRegistry | null = null;
  // Copilot PR #2919 jAwsd: the transport isn't subscribed to like the
  // registry, but a host CAN reassign it (it's a getter, same as `registry`)
  // — `subscribedTransport` is the instance last seen, so `syncTransport()`
  // (below) can detect a swap the same way `syncRegistry()` detects a
  // registry swap.
  let subscribedTransport: AssistantTransport | null = null;
  // F3 (#2904 review): pollTick's loadMessages await can outlive dispose();
  // this flag lets it (and resetPollInterval) bail instead of re-arming a
  // timer past unmount.
  let disposed = false;
  // Cycle-2 second final finding 2: tracks whether the CURRENT value of
  // `error` was set by pollTick itself, so a failing poll records the
  // failure once (not once per tick — `setInterval` would otherwise spam an
  // identical assignment every 3-15s) and pollTick clears only an error it
  // owns on the next successful poll, rather than clobbering an unrelated
  // failure (e.g. a send or thread-open error) that hasn't been resolved.
  let pollErrorActive = false;
  // Cycle-3 first final finding 2: `stopPolling()` only cleared the timer —
  // it never recorded that polling was explicitly stopped. A tick's
  // `loadMessages` await can still be in flight when `stopPolling()` runs;
  // its post-await `resetPollInterval(...)` call then immediately re-arms a
  // NEW timer, undoing the stop. This flag is the `stopPolling()` analogue
  // of `disposed` for that same in-flight-await race — set by
  // `stopPolling()`, cleared by `startPolling()`.
  let pollingStopped = false;
  // Cycle-3 first final sweep: monotonic counter guarding openThread()'s
  // post-await write — see openThread() below.
  let openThreadRequestId = 0;
  // Cycle-4 final finding 1: `openThreadRequestId` only guards openThread()
  // — `resetConversationStateForContextSwap()`'s own invariant ("an old
  // in-flight load could still write it back") had NO guard at all for
  // loadThreads()/loadModels()/createThread()/doSend()/retry()/pollTick()/
  // previewAction()/applyAction(). `contextEpoch` is the general-purpose
  // counterpart: bumped by resetConversationStateForContextSwap() on every
  // registry/transport swap, captured before each of those functions'
  // await(s), and compared after — if it changed, the write is dropped, on
  // top of (not instead of) each function's existing disposed/stopped/
  // requestId checks.
  let contextEpoch = 0;

  // Cycle-2 second final finding 1: `options.surfaces` is a getter (a live
  // prop passthrough from AssistantDock.svelte), so it must be RE-READ on
  // every call, not captured once. Previously this function early-returned
  // whenever an override was present at construction time, which froze
  // `surfaces` at whatever `options.surfaces` first returned and also
  // suppressed all future registry-driven resyncs — a host reassigning the
  // `surfaces` prop (exactly what docs/assistant-dock.md's "Tenant scoping"
  // recipe describes) was never observed, and neither was the
  // override→registry (undefined) transition.
  // Copilot PR #2919 jAwr0: `options.surfaces` previously REPLACED
  // `registry.list()` wholesale, so an override identity that was never
  // genuinely registered still passed `isSurfaceMounted` — an override
  // could make an unmounted (or entirely fictitious) surface "appear"
  // mounted while the live registry had nothing, breaking the documented
  // fail-closed route scoping. The override is now a NARROWING filter: only
  // identities present in BOTH the override and the live registry are ever
  // mounted.
  function syncSurfacesFromRegistry() {
    const liveIdentities = options.registry
      .list()
      .map((descriptor) => descriptor.identity);
    if (!options.surfaces) {
      surfaces = liveIdentities;
      return;
    }
    const liveKeys = new Set(
      liveIdentities.map((identity) => surfaceKey(identity)),
    );
    surfaces = options.surfaces.filter((identity) =>
      liveKeys.has(surfaceKey(identity)),
    );
  }

  function isSurfaceMounted(identity: DataSurfaceIdentity): boolean {
    return surfaces.some((s) => surfaceKey(s) === surfaceKey(identity));
  }

  // F2 (#2904 review): a route change can unmount a surface between preview
  // and Confirm. Fail its outstanding preview closed rather than let a stale
  // Confirm reach applyAction.
  function invalidatePreviewedActionsFor(identity: DataSurfaceIdentity) {
    for (const [requestId, state] of actions) {
      if (
        surfaceKey(state.request.identity) === surfaceKey(identity) &&
        (state.status === 'previewed' || state.status === 'previewing')
      ) {
        actions.set(requestId, {
          ...state,
          status: 'failed',
          error: `AssistantDock: surface "${surfaceKey(identity)}" was unmounted before this action was applied`,
        });
      }
    }
  }

  // Finding B: a whole-registry swap (e.g. a host switching tenant/workspace
  // context) invalidates every outstanding preview, not just one surface's —
  // the new registry instance is a different trust boundary, so a preview
  // taken under the old one must never be confirmable against it. Copilot PR
  // #2919 jAwsd: superseded by `resetConversationStateForContextSwap()`'s
  // `actions.clear()` (called from `syncRegistry()`), which drops every
  // action entry outright rather than marking it 'failed' — removed as dead
  // code.

  function subscribeToRegistry(registry: DataSurfaceRegistry) {
    return registry.subscribe((event) => {
      if (event.type === 'registered' || event.type === 'unregistered') {
        syncSurfacesFromRegistry();
      }
      if (event.type === 'unregistered') {
        invalidatePreviewedActionsFor(event.identity);
      }
    });
  }

  // Copilot PR #2919 jAwsd: a registry (or transport) swap is documented as
  // covering tenant/workspace changes, but previously only invalidated
  // action previews and resynced `surfaces` — it left `threads`,
  // `activeThreadId`, `messages`, and pending sends from the OLD context in
  // place, so the mounted dock could go on displaying the previous tenant's
  // conversation after a context swap, and an old in-flight `loadMessages`
  // could still write it back. Called from both `syncRegistry()` and
  // `syncTransport()` below on an actual swap: clears every piece of
  // conversation state and reloads threads/models from the (now-current)
  // transport. Bumping `openThreadRequestId` here reuses `openThread()`'s
  // own "most recently started call wins" guard to drop an in-flight load
  // that was still in flight under the old context.
  // Cycle-4 second final finding 1: full audit of every `$state`/`let` in
  // this closure, with the reset/kept rationale for each (also recorded in
  // the commit body):
  //  RESET here — old-context data that must never survive a swap:
  //   threads, threadsLoading, activeThreadId, messages, pendingSends,
  //   actions (.clear()), error, draftIds (.clear()), models, selectedModel,
  //   pollErrorActive.
  //  BUMPED here (not reset to a value, but advanced) — these ARE the
  //  swap-detection/invalidation counters themselves:
  //   openThreadRequestId, contextEpoch.
  //  KEPT — not conversation/context data, or managed by the swap's OWN
  //  caller rather than by this function:
  //   surfaces (resynced by syncRegistry()'s own syncSurfacesFromRegistry()
  //     call immediately before this function runs — see syncRegistry()
  //     below);
  //   pollTimer, unsubscribeRegistry (interval/subscription handles —
  //     lifecycle-managed elsewhere, not per-context data; a live poll
  //     interval continuing into the new context is correct, since
  //     pollTick()'s own contextEpoch guard already drops a stale RESULT);
  //   subscribedRegistry, subscribedTransport (these are the "what are we
  //     currently watching" markers syncRegistry()/syncTransport() update
  //     themselves, immediately before calling this function — resetting
  //     them here would make the swap they just detected undetectable);
  //   disposed (component lifecycle, orthogonal to which context is
  //     active — a disposed controller must stay disposed across a swap
  //     that can no longer reach it anyway);
  //   pollingStopped (an explicit host stopPolling() call is a polling
  //     preference, not context data — a swap must not silently resume
  //     polling the host asked to stop);
  //   draft (#2991: the user's own unsent composer text, not data read from
  //     the old context — nothing is sent until the user sends it, and then
  //     under the new context; a host that seeded a context-specific prompt
  //     replaces it with setDraft()).
  function resetConversationStateForContextSwap() {
    cancel();
    runCore = null;
    holds.clear();
    threads = [];
    threadsLoading = true;
    activeThreadId = null;
    workflowRun = undefined;
    messages = [];
    answeredQuestions = {};
    pendingSends = [];
    actions.clear();
    choices.clear();
    error = null;
    draftIds.clear();
    // Cycle-4 second final finding 1: `models`/`selectedModel` previously
    // survived a swap untouched — loadModels() below only re-defaults
    // `selectedModel` when it's falsy (`if (models.length > 0 &&
    // !selectedModel)`), so a model id chosen under the OLD transport's
    // catalog kept flowing into every `doSend`'s `model: selectedModel`
    // under the NEW one, and `AssistantDock.svelte`'s `<Select>` bound a
    // value with no matching `<option>` in the new catalog. `models` is
    // cleared immediately for the same reason `threads` already is — the
    // stale list must not render even for the brief window before
    // loadModels() below resolves.
    models = [];
    selectedModel = undefined;
    // Cycle-4 second final finding 1: `pollErrorActive`'s "record once"
    // gate stayed armed across a swap, so the FIRST loadMessages() failure
    // in the NEW context was silently swallowed (error stayed null) — the
    // exact failure mode cycle-2 finding 2 closed, reopened across a swap.
    pollErrorActive = false;
    openThreadRequestId += 1;
    // Cycle-4 final finding 1: bump BEFORE the reload calls below so their
    // own captured-epoch checks see this swap.
    contextEpoch += 1;
    void loadThreads();
    void loadModels();
  }

  // Finding B: re-checks whether `options.registry` (the getter) now returns
  // a DIFFERENT instance than the one we're subscribed to, and if so,
  // unsubscribes the old one, subscribes the new one, invalidates every
  // outstanding preview (they were taken under the old registry's trust
  // boundary), and resyncs `surfaces` from the new instance. A no-op when
  // the registry hasn't changed. Called once at construction and again by
  // the host's own `registry`-scoped effect (see AssistantDock.svelte) —
  // never from inside the mount effect that must run exactly once (F1).
  function syncRegistry() {
    if (disposed) return;
    const current = options.registry;
    if (current === subscribedRegistry) return;
    // Only reached on an actual swap: the constructor sets
    // `subscribedRegistry` directly (bypassing this function), so every call
    // that gets here past the guard above is a genuine registry change. The
    // subscription is kept live even while `surfaces` is overridden (cycle-2
    // second final finding 1) so a later override→registry transition has a
    // subscription already in place instead of needing its own bootstrap.
    unsubscribeRegistry?.();
    subscribedRegistry = current;
    unsubscribeRegistry = subscribeToRegistry(current);
    // Copilot PR #2919 jAwsd: `invalidateAllPreviewedActions` is now
    // superseded by `resetConversationStateForContextSwap`'s `actions.clear()`
    // below — every action entry is dropped outright on a registry swap, not
    // just marked 'failed'.
    syncSurfacesFromRegistry();
    resetConversationStateForContextSwap();
  }

  // Copilot PR #2919 jAwsd: the transport counterpart of `syncRegistry()` —
  // a host can reassign the `transport` prop too (e.g. switching tenant
  // context via both a new registry AND a new transport instance), and that
  // swap needs the identical conversation-state reset. `AssistantDock.svelte`
  // calls this from a `transport`-scoped effect, mirroring the `registry`
  // one. A no-op when the transport hasn't changed.
  function syncTransport() {
    if (disposed) return;
    const current = options.transport;
    if (current === subscribedTransport) return;
    subscribedTransport = current;
    resetConversationStateForContextSwap();
  }

  // Cycle-2 second final finding 1: re-reads the `surfaces` getter (and, when
  // unset, the registry) and, on a narrowing change, invalidates outstanding
  // previews for any surface that fell out of scope — mirrors
  // `invalidateAllPreviewedActions`'s rationale for a registry swap, but
  // scoped per-identity since an override change doesn't necessarily change
  // the trust boundary for surfaces that remain mounted. Call from a
  // `surfaces`-scoped effect (see AssistantDock.svelte), never from the mount
  // effect (F1 requires that one to run exactly once).
  function syncSurfaces() {
    if (disposed) return;
    const previous = surfaces;
    syncSurfacesFromRegistry();
    for (const identity of previous) {
      if (!isSurfaceMounted(identity)) {
        invalidatePreviewedActionsFor(identity);
      }
    }
  }

  // Initial sync + subscription. The registry subscription is unconditional
  // (cycle-2 second final finding 1) so it's already live for a later
  // override→registry (undefined) transition.
  syncSurfacesFromRegistry();
  subscribedRegistry = options.registry;
  unsubscribeRegistry = subscribeToRegistry(subscribedRegistry);
  // Copilot PR #2919 jAwsd: records the transport instance seen at
  // construction so `syncTransport()` only resets conversation state on an
  // ACTUAL later swap, not on this initial bind.
  subscribedTransport = options.transport;

  function markStalePendingSends() {
    const cutoff = now() - staleAfterMs;
    pendingSends = pendingSends.map((p) =>
      p.status === 'processing' && p.sentAt < cutoff
        ? { ...p, status: 'stale' as const }
        : p,
    );
  }

  async function refreshWorkflowRun(threadId: string, epoch = contextEpoch) {
    if (!options.transport.workflowRun) return;
    const fresh = await options.transport.workflowRun(threadId);
    if (!disposed && epoch === contextEpoch && activeThreadId === threadId)
      workflowRun = normalizeAssistantWorkflowRun(fresh);
  }

  async function resumeWorkflowRun() {
    const id = workflowRun?.runId;
    const threadId = activeThreadId;
    const epoch = contextEpoch;
    if (
      !id ||
      !threadId ||
      workflowRun?.status !== 'stopped' ||
      !options.transport.resumeWorkflowRun
    )
      return;
    try {
      const fresh = await options.transport.resumeWorkflowRun(id);
      if (!disposed && epoch === contextEpoch && activeThreadId === threadId)
        workflowRun = normalizeAssistantWorkflowRun(fresh);
    } catch (cause) {
      if (!disposed && epoch === contextEpoch)
        error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  async function pollTick() {
    if (disposed || !isVisible() || !activeThreadId) return;
    markStalePendingSends();
    const threadId = activeThreadId;
    // Cycle-4 final finding 1: `activeThreadId !== threadId` below already
    // catches a swap incidentally (the reset nulls activeThreadId), but a
    // host reopening a same-named thread in the new context could coincide;
    // the explicit epoch check makes this the same discipline as every
    // other async writer rather than relying on that coincidence.
    const epoch = contextEpoch;
    // Cycle-2 second final finding 2: `setInterval(() => void pollTick(), …)`
    // means an unhandled rejection here previously fired once per poll
    // interval, indefinitely, with the dock rendering a normal-looking, just
    // stale conversation. Catch and record on `error` instead.
    let fresh: AssistantMessage[];
    try {
      fresh = await options.transport.loadMessages(threadId);
      await refreshWorkflowRun(threadId, epoch);
    } catch (err) {
      // F3 (#2904 review): dispose() can run while this await is in flight.
      if (disposed || epoch !== contextEpoch) return;
      if (!pollErrorActive) {
        pollErrorActive = true;
        error = err instanceof Error ? err.message : String(err);
      }
      return;
    }
    // F3 (#2904 review): dispose() can run while this await is in flight —
    // bail before touching state or re-arming the interval. Cycle-3 first
    // final finding 2: an explicit stopPolling() call is the same race —
    // resetPollInterval() below would otherwise re-arm a timer the host just
    // asked to stop.
    if (disposed || pollingStopped || epoch !== contextEpoch) return;
    if (activeThreadId !== threadId) return; // thread switched mid-flight
    if (pollErrorActive) {
      pollErrorActive = false;
      error = null;
    }
    messages = fresh;
    const hasProcessing =
      pendingSends.some((p) => p.status === 'processing') ||
      !!(
        workflowRun &&
        ['running', 'checking', 'waiting-approval'].includes(workflowRun.status)
      );
    resetPollInterval(hasProcessing);
    // A pending send is resolved once its message appears in the thread
    // followed by an assistant/tool reply (#2904 review finding A):
    //  - scoped to `p.threadId === threadId` — `messages` only ever holds
    //    the CURRENTLY POLLED thread, but `pendingSends` can carry entries
    //    for other threads the user has since switched away from; matching
    //    across all of them let another thread's unrelated reply resolve
    //    this one.
    //  - id-first: if the transport echoed `clientRequestId` on the
    //    persisted message (assistant-transport.ts), match by that —
    //    unambiguous even when the same text is sent twice in one thread.
    //  - content fallback uses the LAST occurrence (not the first), so an
    //    earlier already-answered repeat of the same text (e.g. "yes") can
    //    never be mistaken for this send's own reply.
    pendingSends = pendingSends.filter((p) => {
      // An unresolved transport call owns its completion. Historical text
      // matches cannot acknowledge it, even when the person repeats a turn.
      if (p.status === 'sending' || p.threadId !== threadId) return true;
      const byId = p.clientRequestId
        ? messages.findIndex(
            (m) => m.role === 'user' && m.clientRequestId === p.clientRequestId,
          )
        : -1;
      const userIndex =
        byId >= 0
          ? byId
          : messages.findLastIndex(
              (m) => m.role === 'user' && m.content === p.content,
            );
      if (userIndex < 0) return true;
      const resolved = messages
        .slice(userIndex + 1)
        .some((m) => m.role === 'assistant' || m.role === 'tool');
      // F5 (#2904 review): this is the terminal resolution for an
      // `inProgress` send that doSend() deliberately left the draft id
      // cached for — clear it now so a later resend of the same draft
      // mints a fresh id instead of reusing a long-resolved one.
      if (resolved) {
        draftIds.delete(draftKey(p.threadId, p.content, p.attachments));
        if (runCore?.id === p.clientRequestId && !turnActive) {
          finishRun('done');
        }
      }
      return !resolved;
    });
  }

  function resetPollInterval(active: boolean) {
    if (pollTimer) clearInterval(pollTimer);
    // Cycle-3 first final finding 2: bail on `pollingStopped` exactly as on
    // `disposed` — this is the same guard `pollTick`'s post-await call site
    // above relies on, kept here too so any other caller of
    // `resetPollInterval` gets the same protection.
    if (disposed || pollingStopped) {
      pollTimer = null;
      return;
    }
    pollTimer = setInterval(
      () => void pollTick(),
      active ? activePollIntervalMs : idlePollIntervalMs,
    );
  }

  function startPolling() {
    if (disposed || pollTimer) return;
    pollingStopped = false;
    resetPollInterval(pendingSends.some((p) => p.status === 'processing'));
  }

  // Cycle-3 first final finding 2: sets `pollingStopped` (cleared by
  // `startPolling()`) so an in-flight `pollTick()` await that resolves AFTER
  // this call cannot undo it by re-arming a new timer via
  // `resetPollInterval()` — the same in-flight-await race `dispose()`
  // already closed via `disposed`.
  function stopPolling() {
    pollingStopped = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  // Finding 4 (#2904 review, fresh cycle): loadThreads/loadModels are fired
  // as `void controller.loadThreads()` from AssistantDock's mount effect —
  // an unhandled rejection there previously escaped silently (an empty,
  // explanation-free thread list, no error surfaced anywhere). Both now
  // catch and record the failure on `error` rather than throwing; the
  // effect's own call sites additionally forward to `setError` so the
  // dock's rendered message stays in sync even if a future caller catches
  // and reports the rejection itself (see AssistantDock.svelte).
  async function loadThreads() {
    // Cycle-4 final finding 1: captured before the await so a swap that
    // happens WHILE listThreads() is in flight (resetConversationState...()
    // bumps this) is detected after — an old context's thread list must
    // never win the race and overwrite the new context's freshly-reset
    // (empty, then reloading) `threads`.
    const epoch = contextEpoch;
    threadsLoading = true;
    try {
      const fresh = await options.transport.listThreads();
      // Cycle-3 first final sweep: dispose() can run while this await is in
      // flight — bail before writing state on a torn-down controller, same
      // "still current" discipline pollTick/openThread apply.
      if (disposed || epoch !== contextEpoch) return;
      threads = fresh;
      threadsLoading = false;
      error = null;
    } catch (err) {
      if (disposed || epoch !== contextEpoch) return;
      threadsLoading = false;
      error = err instanceof Error ? err.message : String(err);
    }
  }

  async function loadModels() {
    if (!options.transport.listModels) {
      models = [];
      return;
    }
    // Cycle-4 final finding 1: same epoch discipline as loadThreads().
    const epoch = contextEpoch;
    let fresh: ModelOption[];
    try {
      fresh = await options.transport.listModels();
    } catch (err) {
      // Cycle-3 first final sweep: same disposed re-check as loadThreads.
      if (disposed || epoch !== contextEpoch) return;
      error = err instanceof Error ? err.message : String(err);
      return;
    }
    if (disposed || epoch !== contextEpoch) return;
    models = fresh;
    if (models.length > 0 && !selectedModel) {
      selectedModel = models[0].id;
    }
  }

  function setSelectedModel(modelId: string | undefined) {
    selectedModel = modelId;
  }

  // Cycle-2 second final finding 2: previously set `activeThreadId` BEFORE
  // the await, so a rejecting `loadMessages` left the previous thread's
  // messages rendered under the NEW thread id (composer enabled, sends
  // routed to the new thread) while also escaping as an unhandled promise
  // rejection from every un-awaited call site (AssistantThreadList's
  // fire-and-forget `onclick`). Now: `activeThreadId` only advances on
  // success, and any failure is caught and recorded on `error` rather than
  // thrown.
  async function openThread(threadId: string) {
    // Cycle-3 first final sweep: without this, two overlapping openThread()
    // calls (e.g. a fast double-click on two different threads) race —
    // whichever loadMessages() resolves LAST wins regardless of which was
    // started last, so an older, slower request can stomp the newer one's
    // activeThreadId/messages after the user has already moved on. Only the
    // most recently STARTED call may write.
    const requestId = ++openThreadRequestId;
    // Cycle-4 final finding 1: a context swap also bumps openThreadRequestId
    // (resetConversationStateForContextSwap()), so this call is technically
    // already covered — the explicit epoch check is added for symmetry with
    // every other async writer and to stay correct even if that coupling
    // ever changes.
    const epoch = contextEpoch;
    try {
      const fresh = await options.transport.loadMessages(threadId);
      if (
        disposed ||
        requestId !== openThreadRequestId ||
        epoch !== contextEpoch
      )
        return;
      // Together: the composer opens with the thread, and a message sent while
      // the run below is still loading must not be overwritten by history.
      activeThreadId = threadId;
      messages = fresh;
      workflowRun = undefined;
      await refreshWorkflowRun(threadId, epoch);
      if (
        disposed ||
        requestId !== openThreadRequestId ||
        epoch !== contextEpoch
      )
        return;
      error = null;
    } catch (err) {
      if (
        disposed ||
        requestId !== openThreadRequestId ||
        epoch !== contextEpoch
      )
        return;
      error = err instanceof Error ? err.message : String(err);
    }
  }

  // Cycle-2 second final finding 2: records a failure on `error` (mirroring
  // loadThreads/loadModels) in addition to rethrowing — createThread's
  // return value is load-bearing for its callers (AssistantDock.svelte
  // chains `openThread(thread.id)` on it), so it keeps throwing; the
  // rethrow is what AssistantDock's `handleCreateThread` catches to stop the
  // un-awaited onclick from producing an unhandled rejection.
  async function createThread(
    title: string,
    createOptions?: AssistantCreateThreadOptions,
  ) {
    const create = options.transport.createThread;
    if (!create) {
      throw new Error('AssistantDock: thread creation is not supported');
    }
    // Cycle-4 final finding 1: a swap during this await must not let the
    // created thread land in the (now-reset, differently-contexted) threads
    // array — the return value stays load-bearing regardless (see below).
    const epoch = contextEpoch;
    try {
      const thread =
        createOptions !== undefined
          ? await create.call(options.transport, title, createOptions)
          : await create.call(options.transport, title);
      // Cycle-3 first final sweep: dispose() can run while this await is in
      // flight. The return value stays load-bearing for the caller (see the
      // comment above) even on a disposed controller, so this only skips
      // the STATE writes, not the return.
      if (!disposed && epoch === contextEpoch) {
        threads = [...threads, thread];
        error = null;
      }
      return thread;
    } catch (err) {
      if (!disposed && epoch === contextEpoch) {
        error = err instanceof Error ? err.message : String(err);
      }
      throw err;
    }
  }

  async function doSend(
    threadId: string,
    content: string,
    clientRequestId: string,
    attachments?: AssistantAttachmentRef[],
  ) {
    const existingIndex = pendingSends.findIndex(
      (p) => p.clientRequestId === clientRequestId,
    );
    const pending: AssistantPendingSend = {
      clientRequestId,
      threadId,
      content,
      status: 'sending',
      sentAt: now(),
      attachments,
    };
    pendingSends =
      existingIndex >= 0
        ? pendingSends.map((p, i) => (i === existingIndex ? pending : p))
        : [...pendingSends, pending];
    // Cycle-4 final finding 1: a context swap during sendMessage() must not
    // let this write land in the (reset) pendingSends/messages of the NEW
    // context — resurrecting an entry for a thread that no longer even
    // belongs to the current transport.
    const epoch = contextEpoch;

    const turn = beginTurn();
    startRun(clientRequestId, content);
    try {
      options.onTurnStart?.();
    } catch {
      // A host callback never breaks the dock.
    }
    try {
      const result = await options.transport.sendMessage({
        threadId,
        content,
        attachments,
        clientRequestId,
        model: selectedModel,
        ...turnInputs(threadId, turn, epoch),
      });
      // Cycle-3 first final sweep: dispose() can run while sendMessage() is
      // in flight — bail before any of the writes below run on a torn-down
      // controller. draftIds is a plain (non-reactive) Map so clearing it is
      // harmless either way, but it's skipped too for a clean, single bail
      // point.
      if (disposed || epoch !== contextEpoch) {
        endTurn(turn, 'discarded');
        return;
      }
      if (result.inProgress) {
        endTurn(turn, 'discarded');
        // F5 (#2904 review): do NOT clear the draft id here — the turn is
        // still unresolved. Clearing it now would let a same-draft resend
        // during this window mint a fresh clientRequestId, defeating the
        // transport's dedup (mirrors PortalChatTool.svelte:304-322, which
        // only clears on terminal resolution). The id is cleared below, on
        // the poll-driven terminal transitions, and on error.
        pendingSends = pendingSends.map((p) =>
          p.clientRequestId === clientRequestId
            ? { ...p, status: 'processing' as const }
            : p,
        );
        startPolling();
        return;
      }
      draftIds.delete(draftKey(threadId, content, attachments));
      mergeResultMessages(threadId, result);
      // #2908: a turn suspended on browser tools continues here — run (or
      // ask about) each call, then resume the turn with the results.
      let current = result;
      while (current.clientToolCalls && !turn.signal.aborted) {
        const suspension = current.clientToolCalls;
        if (!(await pauseGate(turn))) break;
        const results = await runClientToolCalls(suspension.calls, turn);
        if (turn.signal.aborted || disposed || epoch !== contextEpoch) break;
        // A call may have changed the page: let it finish and register its
        // tools, so the resumed step is offered the page as it is now.
        await settlePage(turn);
        if (turn.signal.aborted || disposed || epoch !== contextEpoch) break;
        if (!(await pauseGate(turn))) break;
        if (!options.transport.resumeTurn) {
          throw new Error(
            'AssistantDock: the transport returned browser tool calls but has no resumeTurn',
          );
        }
        current = await options.transport.resumeTurn({
          threadId,
          clientRequestId,
          continuationId: suspension.continuationId,
          results,
          model: selectedModel,
          ...turnInputs(threadId, turn, epoch),
        });
        if (disposed || epoch !== contextEpoch) break;
        mergeResultMessages(threadId, current);
      }
      pendingSends = pendingSends.filter(
        (p) => p.clientRequestId !== clientRequestId,
      );
      endTurn(turn, turn.signal.aborted ? 'cancelled' : 'done');
      if (
        !turn.signal.aborted &&
        !disposed &&
        epoch === contextEpoch &&
        activeThreadId === threadId &&
        current.assistantMessage
      ) {
        try {
          options.onReply?.(current.assistantMessage);
        } catch {
          // A host callback never breaks the dock.
        }
      }
    } catch (error) {
      draftIds.delete(draftKey(threadId, content, attachments));
      if (turn.signal.aborted) {
        // The user stopped it: not a failure to retry.
        endTurn(turn, 'cancelled');
        if (!disposed && epoch === contextEpoch) {
          pendingSends = pendingSends.filter(
            (p) => p.clientRequestId !== clientRequestId,
          );
        }
        return;
      }
      endTurn(turn, 'error', error);
      // Cycle-3 first final sweep: same disposed re-check as the success
      // branch above; the throw below still needs to happen regardless (the
      // pending send's own 'failed' status is best-effort UI polish, not
      // load-bearing for the caller's control flow). Cycle-4 final finding 1:
      // same epoch re-check.
      if (!disposed && epoch === contextEpoch) {
        const stockHttpStatus = stockHttpFailureStatus(error);
        pendingSends = pendingSends.map((p) =>
          p.clientRequestId === clientRequestId
            ? {
                ...p,
                status: 'failed' as const,
                error: error instanceof Error ? error.message : String(error),
                ...(stockHttpStatus !== undefined ? { stockHttpStatus } : {}),
                ...(error instanceof AssistantTurnStreamError
                  ? { streamError: error }
                  : {}),
              }
            : p,
        );
      }
      throw error;
    }
  }

  function beginTurn(): AbortController {
    turnAbort?.abort();
    const controller = new AbortController();
    turnAbort = controller;
    turnActive = true;
    turnStatus = { state: 'working', label: 'Sending…', cancellable: true };
    changesThisTurn = 0;
    steps = [];
    streamingText = '';
    toolRequests = [];
    choices.supersedeWaiting();
    return controller;
  }

  function endTurn(
    turn: AbortController,
    outcome: 'done' | 'cancelled' | 'error' | 'discarded',
    cause?: unknown,
  ) {
    if (turnAbort !== turn) return;
    turnAbort = null;
    turnActive = false;
    turnStatus = null;
    streamingText = '';
    for (const [id, resolve] of decisionWaiters) {
      decisionWaiters.delete(id);
      resolve(false);
    }
    releasePauseWaiter(false);
    if (outcome !== 'discarded') finishRun(outcome, cause);
    if (outcome === 'discarded') return;
    lastStatus =
      outcome === 'done'
        ? { state: 'done', label: 'Done', changes: changesThisTurn }
        : outcome === 'cancelled'
          ? { state: 'idle', label: 'Stopped' }
          : {
              state: 'error',
              label: cause instanceof Error ? cause.message : String(cause),
            };
  }

  function cancel(includeDurable = true) {
    if (includeDurable && workflowRun && options.transport.stopWorkflowRun) {
      const epoch = contextEpoch;
      const threadId = activeThreadId;
      void options.transport
        .stopWorkflowRun(workflowRun.runId)
        .then((fresh) => {
          if (
            !disposed &&
            epoch === contextEpoch &&
            activeThreadId === threadId
          )
            workflowRun = normalizeAssistantWorkflowRun(fresh);
        })
        .catch((cause) => {
          if (!disposed && epoch === contextEpoch)
            error = cause instanceof Error ? cause.message : String(cause);
        });
    }
    const turn = turnAbort;
    if (!turn) return;
    if (runCore && !runCore.stoppedReason) {
      runCore = { ...runCore, stoppedReason: 'user' };
    }
    turn.abort();
    releasePauseWaiter(false);
    for (const [id, resolve] of decisionWaiters) {
      decisionWaiters.delete(id);
      resolve(false);
    }
  }

  function mergeResultMessages(
    threadId: string,
    result: AssistantSendMessageResult,
  ) {
    if (activeThreadId !== threadId) return;
    const toAppend = [
      result.userMessage,
      ...(result.messages ?? []),
      result.assistantMessage,
    ].filter((m): m is AssistantMessage => Boolean(m));
    if (toAppend.length === 0) return;
    const byId = new Map(messages.map((m) => [m.id, m]));
    for (const m of toAppend) byId.set(m.id, m);
    messages = Array.from(byId.values());
  }

  function handleTurnEvent(
    threadId: string,
    turn: AbortController,
    epoch: number,
    event: AssistantTransportEvent,
  ) {
    if (disposed || epoch !== contextEpoch || turnAbort !== turn) return;
    switch (event.type) {
      case 'status':
        if (event.status.state === 'working') {
          turnStatus = { ...event.status, cancellable: true };
          if (runCore && event.status.label) {
            runCore = { ...runCore, step: event.status.label };
          }
        }
        return;
      case 'token':
        streamingText = (streamingText + event.text).slice(-20_000);
        return;
      case 'step':
        steps = [...steps, event.step].slice(-30);
        if (runCore && event.step.kind === 'tool_call') {
          runCore = {
            ...runCore,
            step: event.step.label,
            stepCount: runCore.stepCount + 1,
          };
        }
        return;
      case 'message':
        if (activeThreadId === threadId) {
          const byId = new Map(messages.map((m) => [m.id, m]));
          byId.set(event.message.id, event.message);
          messages = Array.from(byId.values());
        }
        if (event.message.role === 'assistant') streamingText = '';
        return;
      case 'done':
        if (event.runId && activeThreadId)
          void refreshWorkflowRun(activeThreadId).catch((cause) => {
            error = cause instanceof Error ? cause.message : String(cause);
          });
        streamingText = '';
        {
          // A capped turn is continuable even when it then ended `empty`
          // or `timeout` (#4379): its `capReason` keeps the cap cause.
          // `repeated_calls` (#4391) is recorded but never continuable
          // (see `computeWaiting`).
          const cap =
            event.stoppedReason === 'max_steps' ||
            event.stoppedReason === 'budget' ||
            event.stoppedReason === 'repeated_calls'
              ? event.stoppedReason
              : event.capReason;
          if (runCore && cap) {
            runCore = { ...runCore, stoppedReason: cap };
          }
        }
        return;
      default:
        return;
    }
  }

  /** The dock's own proposal tool, offered when an action surface is mounted. */
  function proposeActionTool(): AssistantClientTool | null {
    if (!options.actionClient) return null;
    const mounted = options.registry
      .list()
      .filter((d) => isSurfaceMounted(d.identity) && d.actions.length > 0);
    if (mounted.length === 0) return null;
    const lines = mounted.map(
      (d) =>
        `${d.identity.surfaceId}: ${d.label} — ${d.actions
          .map((a) => `${a.id} (${a.label})`)
          .join(', ')}`,
    );
    return {
      name: ASSISTANT_PROPOSE_ACTION_TOOL,
      description: [
        'Propose an action on something shown on this page. Nothing changes until the user confirms it in the chat.',
        'Available:',
        ...lines,
      ]
        .join('\n')
        .slice(0, 1_000),
      inputSchema: {
        type: 'object',
        required: ['surfaceId', 'actionId'],
        additionalProperties: false,
        properties: {
          surfaceId: {
            type: 'string',
            enum: [...new Set(mounted.map((d) => d.identity.surfaceId))],
          },
          subjectId: { type: 'string' },
          actionId: { type: 'string' },
          rowIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'The rows to act on; omit for the rows on screen.',
          },
          payload: { type: 'object' },
        },
      },
      effect: 'read',
    };
  }

  async function settlePage(turn: AbortController): Promise<void> {
    const timeoutMs = options.settleTimeoutMs ?? 5_000;
    const started = now();
    if (options.settle) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.resolve(options.settle()),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } catch {
        // A host settle hook never breaks the turn.
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    if (turn.signal.aborted) return;
    await whenSurfaceNavigationSettled(options.registry, {
      timeoutMs: Math.max(0, timeoutMs - (now() - started)),
      alsoWatch: [options.pageTools],
      signal: turn.signal,
    });
  }

  function pageToolsAllowed(): AssistantClientTool[] {
    // The dock's own model never drives its own conversations.
    const all = (options.pageTools?.list() ?? []).filter(
      (tool) => !tool.name.startsWith(ASSISTANT_CONVERSATION_TOOL_PREFIX),
    );
    const filter = options.clientToolFilter;
    if (!filter) return all;
    return all.filter((tool) => {
      try {
        return filter(tool);
      } catch {
        return false;
      }
    });
  }

  function availableClientTools(): AssistantClientTool[] {
    const fromPage = pageToolsAllowed();
    const propose = proposeActionTool();
    return [...fromPage, ...(propose ? [propose] : []), ...choices.tools()];
  }

  function turnInputs(threadId: string, turn: AbortController, epoch: number) {
    const tools = availableClientTools();
    return {
      ...(tools.length > 0 ? { clientTools: declareClientTools(tools) } : {}),
      onEvent: (event: AssistantTransportEvent) =>
        handleTurnEvent(threadId, turn, epoch, event),
      signal: turn.signal,
    };
  }

  function updateToolRequest(id: string, patch: Partial<AssistantToolRequest>) {
    toolRequests = toolRequests.map((r) =>
      r.id === id ? { ...r, ...patch } : r,
    );
  }

  function waitForDecision(
    id: string,
    turn: AbortController,
  ): Promise<boolean> {
    if (turn.signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      decisionWaiters.set(id, resolve);
    });
  }

  function decide(id: string, approved: boolean) {
    const resolve = decisionWaiters.get(id);
    if (!resolve) return;
    decisionWaiters.delete(id);
    resolve(approved);
  }

  async function proposeFromCall(
    call: AssistantClientToolCall,
  ): Promise<AssistantClientToolResult> {
    const args = call.args ?? {};
    const surfaceId = typeof args.surfaceId === 'string' ? args.surfaceId : '';
    const actionId = typeof args.actionId === 'string' ? args.actionId : '';
    const subjectId =
      typeof args.subjectId === 'string' ? args.subjectId : undefined;
    const descriptor = options.registry
      .list()
      .find(
        (d) =>
          d.identity.surfaceId === surfaceId &&
          isSurfaceMounted(d.identity) &&
          (subjectId === undefined || d.identity.subject?.id === subjectId),
      );
    if (!descriptor) {
      return { id: call.id, ok: false, error: 'not_on_this_page' };
    }
    if (!descriptor.actions.some((a) => a.id === actionId)) {
      return { id: call.id, ok: false, error: 'unknown_action' };
    }
    const rowIds = Array.isArray(args.rowIds)
      ? args.rowIds.filter(
          (id): id is string | number =>
            typeof id === 'string' || typeof id === 'number',
        )
      : [];
    const payload =
      args.payload &&
      typeof args.payload === 'object' &&
      !Array.isArray(args.payload)
        ? (args.payload as DataSurfaceActionRequest['payload'])
        : undefined;
    const request: DataSurfaceActionRequest = {
      version: 1,
      requestId: `assistant-${call.id}`,
      identity: descriptor.identity,
      actionId,
      phase: 'preview',
      selection:
        rowIds.length > 0
          ? { scope: 'explicit-ids', rowIds }
          : { scope: 'current-page' },
      ...(payload !== undefined ? { payload } : {}),
    };
    await previewAction(request);
    const state = actions.get(request.requestId);
    if (state?.status === 'previewed') {
      return {
        id: call.id,
        ok: true,
        result: JSON.stringify({
          proposed: true,
          waitingForUser: true,
          preview: state.previewResult?.details ?? null,
        }),
      };
    }
    return {
      id: call.id,
      ok: false,
      error: state?.error ?? state?.previewResult?.reason ?? 'not_proposed',
    };
  }

  async function runClientToolCalls(
    calls: AssistantClientToolCall[],
    turn: AbortController,
  ): Promise<AssistantClientToolResult[]> {
    const results: AssistantClientToolResult[] = [];
    for (const call of calls) {
      if (turn.signal.aborted) {
        results.push({ id: call.id, ok: false, error: 'cancelled' });
        continue;
      }
      if (call.name === ASSISTANT_PROPOSE_ACTION_TOOL && proposeActionTool()) {
        results.push(await proposeFromCall(call));
        continue;
      }
      if (choices.isChoiceTool(call.name)) {
        results.push(await choices.offerFromCall(call, turn.signal));
        continue;
      }
      // The effect is read from the page's own registry, never from the
      // server's echo of what the page declared.
      const tool = pageToolsAllowed().find((t) => t.name === call.name);
      if (!tool || !options.pageTools) {
        results.push({ id: call.id, ok: false, error: 'not_available' });
        continue;
      }
      const policy = resolveClientToolPolicy(tool, options.clientToolPolicy);
      if (policy === 'confirm') {
        toolRequests = [
          ...toolRequests,
          {
            id: call.id,
            name: tool.name,
            description: tool.description,
            args: call.args ?? {},
            effect: tool.effect,
            status: 'waiting',
          },
        ];
        const approved = await waitForDecision(call.id, turn);
        if (!approved) {
          updateToolRequest(call.id, { status: 'declined' });
          results.push({
            id: call.id,
            ok: false,
            error: turn.signal.aborted ? 'cancelled' : 'declined',
          });
          continue;
        }
        updateToolRequest(call.id, { status: 'running' });
      }
      try {
        const output = await options.pageTools.execute(
          tool.name,
          call.args ?? {},
          { signal: turn.signal },
        );
        if (policy === 'confirm') {
          updateToolRequest(call.id, { status: 'done' });
          if (tool.effect !== 'read') changesThisTurn += 1;
        }
        results.push({ id: call.id, ok: true, result: output });
        recordPageTool(tool, policy);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (policy === 'confirm') {
          updateToolRequest(call.id, { status: 'failed', error: message });
        }
        results.push({ id: call.id, ok: false, error: message });
      }
    }
    return results;
  }

  function computeStatus(): AssistantDockStatus {
    if (workflowRun && workflowRun.status !== 'done')
      return createWorkflowStatus(workflowRun);
    if (turnActive && runCore?.state === 'paused') {
      return { state: 'working', label: 'Paused', cancellable: true };
    }
    if (turnActive) {
      if (toolRequests.some((r) => r.status === 'waiting')) {
        return {
          state: 'working',
          label: 'Waiting for your OK…',
          cancellable: true,
        };
      }
      return {
        ...(turnStatus ?? { state: 'working', label: 'Working on it…' }),
        state: 'working',
        cancellable: true,
      };
    }
    const actionStates = [...actions.values()];
    if (actionStates.some((a) => a.status === 'applying')) {
      return { state: 'working', label: 'Making the change…' };
    }
    if (actionStates.some((a) => a.status === 'previewing')) {
      return { state: 'working', label: 'Getting a change ready…' };
    }
    if (choices.sets.some((set) => set.status === 'applying')) {
      return { state: 'working', label: 'Making the change…' };
    }
    // Options still being made, none ready yet: say so, not "pick one".
    const making = choices.pendingMessage;
    if (making) {
      return { state: 'working', label: making };
    }
    if (choices.waitingCount > 0) {
      return { state: 'done', label: 'Pick one of the options' };
    }
    if (pendingSends.some((p) => p.status === 'processing')) {
      return { state: 'working', label: 'Working on it…' };
    }
    return lastStatus;
  }

  const stopRunEffect = options.onRun
    ? $effect.root(() => {
        $effect(() => {
          const next = computeRun();
          untrack(() => {
            try {
              options.onRun?.(next);
            } catch {
              // A host callback never breaks the dock.
            }
          });
        });
      })
    : null;

  const stopStatusEffect = options.onStatus
    ? $effect.root(() => {
        $effect(() => {
          const next = computeStatus();
          untrack(() => {
            try {
              options.onStatus?.(next);
            } catch {
              // A host callback never breaks the dock.
            }
          });
        });
      })
    : null;

  async function answerQuestion(
    messageId: string,
    question: AssistantQuestion,
    values: AssistantQuestionAnswer,
  ) {
    if (!activeThreadId) {
      throw new Error(
        'AssistantDock: answerQuestion() called with no active thread',
      );
    }
    const key = `${messageId}:${question.id}`;
    const chosen = validateAssistantQuestionAnswer(question, values);
    if (!chosen || answeredQuestions[key]) return;
    const threadId = activeThreadId;
    const epoch = contextEpoch;
    answeredQuestions = { ...answeredQuestions, [key]: chosen };
    const answer = options.transport.answerQuestion;
    if (!answer) {
      await send(describeAssistantQuestionAnswer(question, chosen));
      return;
    }
    try {
      const result = await answer.call(options.transport, {
        threadId,
        messageId,
        questionId: question.id,
        values: chosen,
        clientRequestId:
          options.createClientRequestId?.() ?? defaultClientRequestId(threadId),
      });
      if (!disposed && epoch === contextEpoch) {
        mergeResultMessages(threadId, result);
        error = null;
      }
    } catch (err) {
      if (!disposed && epoch === contextEpoch) {
        // The person may answer again after a failure.
        const { [key]: _failed, ...rest } = answeredQuestions;
        answeredQuestions = rest;
        error = err instanceof Error ? err.message : String(err);
      }
      throw err;
    }
  }

  async function send(content: string, attachments?: AssistantAttachmentRef[]) {
    if (!activeThreadId) {
      throw new Error('AssistantDock: send() called with no active thread');
    }
    const threadId = activeThreadId;
    const key = draftKey(threadId, content, attachments);
    let clientRequestId = draftIds.get(key);
    if (!clientRequestId) {
      clientRequestId =
        options.createClientRequestId?.() ?? defaultClientRequestId(threadId);
      draftIds.set(key, clientRequestId);
    }
    // #2991: the draft this send was taken from, so a successful send clears
    // it for a headless caller too. Text changed while the send was in
    // flight is newer than what was sent and is kept.
    // Same epoch discipline as every other post-await write: a send that
    // completes after a context swap must not empty the kept draft.
    const draftAtSend = draft;
    const epoch = contextEpoch;
    await doSend(threadId, content, clientRequestId, attachments);
    if (
      !disposed &&
      epoch === contextEpoch &&
      draft === draftAtSend &&
      draft.trim() === content.trim()
    ) {
      draft = '';
    }
  }

  // Cycle-2 second final finding 2: AssistantDock.svelte's Retry buttons call
  // this from an un-awaited `onclick`, so a rejection here was previously
  // unhandled. `doSend` already writes the pending send's `'failed'` status
  // before rethrowing — that terminal UI state is preserved — but the reject
  // must be caught here too so it never escapes as an unhandled promise
  // rejection; also record it on `error` so a retry failure gets the same
  // dock-level banner as a first-attempt send failure.
  async function retry(clientRequestId: string) {
    const pending = pendingSends.find(
      (p) => p.clientRequestId === clientRequestId,
    );
    if (!pending) return;
    // Cycle-4 final finding 1: same epoch discipline as doSend() itself.
    const epoch = contextEpoch;
    error = null;
    try {
      await doSend(
        pending.threadId,
        pending.content,
        clientRequestId,
        pending.attachments,
      );
      // Cycle-3 first final sweep: dispose() can run while doSend() is in
      // flight — bail before writing `error` on a torn-down controller.
      if (disposed || epoch !== contextEpoch) return;
      error = null;
    } catch (err) {
      if (disposed || epoch !== contextEpoch) return;
      setError(err instanceof Error ? err : String(err));
    }
  }

  function actionKey(request: DataSurfaceActionRequest): string {
    return request.requestId;
  }

  function defaultIdempotencyKey(): string {
    return (
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`
    );
  }

  async function previewAction(request: DataSurfaceActionRequest) {
    // The idempotency key is minted HERE, once per proposed action, and
    // stored on the action state — never regenerated on a later apply/retry.
    // Binding decision #2904 (build phase 2): a fresh key per Confirm click
    // would defeat apply dedup when a retried click follows a timeout where
    // the server had actually already applied the first attempt.
    // #2990: a new proposal must never replace an entry whose apply is in
    // flight or whose outcome is unknown. That entry holds the only
    // idempotency key that makes a retry a replay; a fresh key would let
    // the same action apply twice.
    const existing = actions.get(actionKey(request));
    if (
      existing &&
      (existing.status === 'applying' || existing.outcomeUnknown === true)
    ) {
      error =
        `AssistantDock: previewAction refused — action "${actionKey(request)}" ` +
        'has an apply in flight or an unknown outcome; retry it with ' +
        'applyAction instead.';
      return;
    }
    const idempotencyKey =
      options.createIdempotencyKey?.() ?? defaultIdempotencyKey();
    if (!isSurfaceMounted(request.identity)) {
      // Fail closed (binding decision #2904, item 5): a request targeting an
      // unmounted surface is rejected client-side before preview.
      actions.set(actionKey(request), {
        request,
        status: 'failed',
        error: `AssistantDock: surface "${surfaceKey(request.identity)}" is not mounted`,
        idempotencyKey,
      });
      return;
    }
    // Finding 2 (#2904 review, fresh cycle): normalizeDataSurfaceActionRequest
    // can throw (e.g. a malformed proposal) and actionClient.preview is
    // documented as "an authenticated HTTP call to a server route" — i.e. it
    // rejects on any network error/5xx. Neither was previously caught, so a
    // throw/reject here left the entry stuck at 'previewing' (ToolCallDisplay
    // kept rendering live Confirm/Reject with no error) AND escaped as an
    // unhandled promise rejection. Every path below must reach a terminal
    // status.
    let normalized: DataSurfaceActionRequest;
    try {
      if (!options.actionClient) {
        throw new Error(
          'AssistantDock: previewAction requires an actionClient',
        );
      }
      normalized = normalizeDataSurfaceActionRequest({
        ...request,
        phase: 'preview',
      });
    } catch (error) {
      // Synchronous failure (missing actionClient, or normalize rejecting a
      // malformed proposal) — NOTHING has awaited yet, so there is no race
      // window an invalidation could have landed in. Write unconditionally,
      // same as before cycle-3 first final finding 1.
      actions.set(actionKey(request), {
        request,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
        idempotencyKey,
      });
      return;
    }
    actions.set(actionKey(normalized), {
      request: normalized,
      status: 'previewing',
      idempotencyKey,
    });
    // Cycle-4 final finding 1: a context swap during actionClient.preview()
    // must not let this write land in the (cleared) actions map of the new
    // context. Largely redundant with the idempotencyKey re-check below
    // (the swap already clears `actions`, so `current` would be undefined
    // unless a same-id preview happened to be re-started with a colliding
    // key), but captured for the same explicit discipline every other async
    // writer now uses.
    const epoch = contextEpoch;
    // Finding 2 (#2904 review, fresh cycle): actionClient.preview is
    // documented as "an authenticated HTTP call to a server route" — i.e. it
    // rejects on any network error/5xx. Every path below must reach a
    // terminal status.
    let result: DataSurfaceActionResult;
    try {
      result = await options.actionClient.preview(normalized);
    } catch (error) {
      // Cycle-3 first final finding 1: re-read the CURRENT entry, not the
      // pre-await snapshot — an invalidation (registry 'unregistered', a
      // narrowing `syncSurfaces()`, a registry swap via `syncRegistry()`) or
      // an explicit `rejectAction()` can land while this preview was in
      // flight and already moved the entry to a terminal 'failed' state (or
      // deleted it). Writing back unconditionally here would resurrect a
      // fail-closed preview as confirmable, or restore an entry the user
      // explicitly rejected — the exact class of bug the identical guard on
      // applyAction's post-await write (below) already closed. Only write
      // when the entry still exists, is still 'previewing', and carries the
      // SAME idempotencyKey (a fresh previewAction() call racing this one
      // for the same request id would mint a new key, meaning this result
      // belongs to a superseded attempt).
      const current = actions.get(actionKey(normalized));
      if (
        current &&
        current.status === 'previewing' &&
        current.idempotencyKey === idempotencyKey &&
        epoch === contextEpoch
      ) {
        actions.set(actionKey(normalized), {
          request: normalized,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
          idempotencyKey,
        });
      }
      return;
    }
    // Cycle-3 first final finding 1: same re-check as the catch branch above.
    const current = actions.get(actionKey(normalized));
    if (
      current &&
      epoch === contextEpoch &&
      current.status === 'previewing' &&
      current.idempotencyKey === idempotencyKey
    ) {
      actions.set(actionKey(normalized), {
        request: normalized,
        status: result.ok ? 'previewed' : 'failed',
        previewResult: result,
        error: result.ok ? undefined : result.reason,
        idempotencyKey,
      });
    }
  }

  async function applyAction(requestId: string) {
    const state = actions.get(requestId);
    if (!state) return;
    // Finding 3 (#2904 review, fresh cycle): refuse a second concurrent
    // apply for the same request — Confirm/Reject were previously still
    // live (and clickable) while an apply was already in flight. Silent
    // no-op (not an error): a duplicate click while genuinely busy, not a
    // caller mistake.
    if (state.status === 'applying') return;
    // Cycle-4 final finding 2: Copilot PR #2919 jAwwg's original fix derived
    // retry eligibility from `status === 'failed' && request.phase ===
    // 'apply'` and, on refusal, WROTE `status: 'failed'` over the current
    // entry — including an already-`'applied'` one. That downgrade itself
    // satisfied the retry condition, so a SECOND `applyAction` call on an
    // applied action would proceed and replay it against the server, and the
    // controller reported `'failed'` for an action whose `applyResult` was
    // `ok: true`. The refusal is now entirely NON-MUTATING for a terminal or
    // not-yet-previewed state — the entry (status, applyResult, everything)
    // is left exactly as it was — and retry eligibility comes from the
    // explicit `retryable` marker (see `AssistantActionState.retryable`),
    // set ONLY when a genuine apply attempt itself failed.
    const isApplyPhaseRetry =
      state.status === 'failed' && state.retryable === true;
    if (state.status !== 'previewed' && !isApplyPhaseRetry) {
      error =
        `AssistantDock: applyAction refused — action "${requestId}" is ` +
        `"${state.status}"${
          state.status === 'failed'
            ? ' and not retryable (preview-phase failure)'
            : ''
        }, not a confirmed preview or a retryable apply failure.`;
      return;
    }
    // Cycle-4 final finding 1: a context swap during this call's own work
    // must not let a stale write land in the new context.
    const epoch = contextEpoch;
    // F2 (#2904 review): re-check mount status at apply time, not only at
    // preview time — a route change between preview and Confirm can unmount
    // the surface, and previewAction's gate alone cannot catch that.
    if (!isSurfaceMounted(state.request.identity)) {
      actions.set(requestId, {
        ...state,
        status: 'failed',
        // Cycle-4 final finding 2: a genuine apply-time failure (the user
        // had a valid preview and clicked Confirm) — retryable after the
        // surface remounts.
        retryable: true,
        error: `AssistantDock: surface "${surfaceKey(state.request.identity)}" is not mounted`,
      });
      return;
    }
    // Finding 2 (#2904 review, fresh cycle): same rationale as previewAction
    // above — normalize can throw and actionClient.apply can reject; neither
    // was caught, leaving the entry stuck at 'applying' (Confirm/Reject
    // still rendered, no error shown) and an unhandled promise rejection.
    try {
      if (!options.actionClient) {
        throw new Error('AssistantDock: applyAction requires an actionClient');
      }
      // idempotencyKey is distinct from send's clientRequestId (binding
      // decision #2904) and is carried on the wire request
      // (`DataSurfaceActionWireRequest.idempotencyKey`,
      // `packages/types/src/data-surface.ts:274`) by the host's actionClient
      // implementation; the client-facing `DataSurfaceActionRequest` itself
      // has no idempotency field, only `confirmationToken` from the preview.
      // Reuses `state.idempotencyKey`, minted once in `previewAction` — a
      // retried apply (e.g. after a client-side timeout) replays against the
      // same key instead of re-executing.
      const applyRequest = normalizeDataSurfaceActionRequest({
        ...state.request,
        phase: 'apply',
        // Only set when defined: an explicit `confirmationToken: undefined`
        // key fails normalizeDataSurfaceActionRequest's JSON-safety check for
        // an action whose preview didn't require confirmation.
        ...(state.previewResult?.confirmationToken
          ? { confirmationToken: state.previewResult.confirmationToken }
          : {}),
      });
      actions.set(requestId, {
        ...state,
        request: applyRequest,
        status: 'applying',
      });
      const result = await options.actionClient.apply(
        applyRequest,
        state.idempotencyKey,
      );
      // Finding 3 (#2904 review, fresh cycle): re-read the CURRENT entry,
      // not the pre-await `state` snapshot — a Reject click during this
      // await deletes the entry (rejectAction), and writing back the stale
      // snapshot here would resurrect it as 'applied' even though the user
      // explicitly rejected it, silently overriding that decision (and
      // clobbering any other concurrent transition for this request id).
      // If the entry is gone or no longer 'applying', drop the write.
      // Cycle-4 final finding 1: also drop it on a context swap.
      const current = actions.get(requestId);
      if (current && current.status === 'applying' && epoch === contextEpoch) {
        actions.set(requestId, {
          ...current,
          request: applyRequest,
          status: result.ok ? 'applied' : 'failed',
          applyResult: result,
          error: result.ok ? undefined : result.reason,
          // Cycle-4 final finding 2: this WAS a genuine apply attempt —
          // retryable only when it failed, cleared on success.
          retryable: !result.ok,
          // #2990: a decision (applied or refused) clears an earlier
          // unknown outcome; "no decision" keeps the key held.
          outcomeUnknown: !result.ok && isUnknownOutcomeReason(result.reason),
        });
        if (result.ok) {
          notifyActionApplied(applyRequest, result);
          notifyActionSettled(applyRequest, { status: 'applied', result });
        } else if (isUnknownOutcomeReason(result.reason)) {
          notifyActionSettled(applyRequest, { status: 'unknown', result });
        } else {
          notifyActionSettled(applyRequest, {
            status: 'rejected',
            by: 'server',
            result,
          });
        }
      } else if (!current && result.ok && epoch === contextEpoch) {
        // The user rejected while this apply was in flight, and the server
        // mutation landed anyway — the rejection cannot undo a real server
        // effect. Surface that as a system message in the thread rather
        // than silently dropping it, so the user isn't left unaware their
        // rejected action still happened. Cycle-4 second final finding 2:
        // `actions.clear()` on a context swap ALSO produces `!current` —
        // without the epoch check, a swap mid-apply would append this
        // system message (naming the OLD context's actionId) into the NEW
        // context's `messages`, stamped with the new `activeThreadId`. Every
        // other post-await write in this function already carries this
        // check (see the sibling branch above and the catch block below);
        // this was the one that didn't.
        if (activeThreadId) {
          messages = [
            ...messages,
            {
              id: `applied-after-reject-${requestId}`,
              threadId: activeThreadId,
              content: `The action "${applyRequest.actionId}" you rejected was already applied by the server before the rejection took effect.`,
              role: 'system',
              createdAt: new Date(now()),
            },
          ];
        }
        notifyActionApplied(applyRequest, result);
        notifyActionSettled(applyRequest, { status: 'applied', result });
      }
    } catch (caughtError) {
      const current = actions.get(requestId);
      // Cycle-4 final finding 1: also drop this write on a context swap.
      if (current && current.status === 'applying' && epoch === contextEpoch) {
        const message =
          caughtError instanceof Error
            ? caughtError.message
            : String(caughtError);
        actions.set(requestId, {
          ...current,
          status: 'failed',
          error: message,
          // Cycle-4 final finding 2: a genuine apply attempt failed —
          // retryable.
          retryable: true,
          // #2990: a rejected apply reached no known decision (transport
          // failure, 5xx, timeout, or a client bug); the mutation may have
          // committed, so the key stays held for a same-key retry.
          outcomeUnknown: true,
        });
        notifyActionSettled(current.request, {
          status: 'unknown',
          error: message,
        });
      }
    }
  }

  function notifyActionApplied(
    request: DataSurfaceActionRequest,
    result: DataSurfaceActionResult,
  ) {
    try {
      options.onActionApplied?.(request, result);
    } catch {
      // A host callback failure must never corrupt action state.
    }
  }

  function notifyActionSettled(
    request: DataSurfaceActionRequest,
    outcome: AssistantActionOutcome,
  ) {
    if (outcome.status === 'applied') {
      if (turnActive) changesThisTurn += 1;
      else lastStatus = { state: 'done', label: 'Done', changes: 1 };
    }
    try {
      options.onActionSettled?.(request, outcome);
    } catch {
      // A host callback failure must never corrupt action state.
    }
  }

  function rejectAction(requestId: string) {
    const state = actions.get(requestId);
    if (!state) return;
    // #2990: never drop a key whose apply may have landed.
    if (state.status === 'applying' || state.outcomeUnknown === true) {
      error =
        `AssistantDock: rejectAction refused — action "${requestId}" ` +
        (state.status === 'applying'
          ? 'is still applying.'
          : 'has an unknown outcome; retry it to learn whether it applied.');
      return;
    }
    actions.delete(requestId);
    notifyActionSettled(state.request, { status: 'rejected', by: 'user' });
  }

  function dispose() {
    // Idempotent (#2904 review F1/F3): safe to call more than once — a
    // second dispose() (or one racing an in-flight pollTick) must not
    // re-arm the timer or double-unsubscribe.
    if (disposed) return;
    disposed = true;
    cancel(false);
    stopStatusEffect?.();
    stopRunEffect?.();
    stopPolling();
    unsubscribeRegistry?.();
    unsubscribeRegistry = null;
    // An uncommitted preview never outlives the conversation.
    choices.clear();
  }

  const controller: AssistantDockController = {
    get workflowRun() {
      return workflowRun;
    },
    resumeWorkflowRun,
    get threads() {
      return threads;
    },
    get threadsLoading() {
      return threadsLoading;
    },
    get activeThreadId() {
      return activeThreadId;
    },
    get messages() {
      return messages;
    },
    get pendingSends() {
      return pendingSends;
    },
    get surfaces() {
      return surfaces;
    },
    get actions() {
      return actions;
    },
    get models() {
      return models;
    },
    get selectedModel() {
      return selectedModel;
    },
    get error() {
      return error && typeof error === 'object' ? error.message : error;
    },
    get streamError() {
      return error instanceof AssistantTurnStreamError ? error : undefined;
    },
    get draft() {
      return draft;
    },
    get status() {
      return computeStatus();
    },
    get steps() {
      return steps;
    },
    get streamingText() {
      return streamingText;
    },
    get toolRequests() {
      return toolRequests;
    },
    get run() {
      return computeRun();
    },
    pauseRun,
    continueRun,
    acknowledgeRun,
    dismissRun,
    holdForUser,
    get choices() {
      return choices.sets;
    },
    chooseOption: (setId: string, optionId: string) =>
      choices.choose(setId, optionId),
    previewOption: (setId: string, optionId: string) =>
      choices.preview(setId, optionId),
    commitOption: (setId: string) => choices.commit(setId),
    cancelChoices: (setId: string) => choices.cancel(setId),
    dismissChoices: (setId: string) => choices.dismiss(setId),
    approveToolRequest: (id: string) => decide(id, true),
    declineToolRequest: (id: string) => decide(id, false),
    cancel,
    setDraft,
    setError,
    loadThreads,
    loadModels,
    setSelectedModel,
    openThread,
    createThread,
    send,
    retry,
    get answeredQuestions() {
      return answeredQuestions;
    },
    answerQuestion,
    previewAction,
    applyAction,
    rejectAction,
    startPolling,
    stopPolling,
    syncRegistry,
    syncSurfaces,
    syncTransport,
    dispose,
  };
  return {
    controller,
    setUploadError(cause: unknown) {
      const message = cause instanceof Error ? cause.message : String(cause);
      error = { message, feedback: stockHttpFailureFeedback(cause) ?? message };
    },
    get uploadError() {
      return error &&
        typeof error === 'object' &&
        !(error instanceof AssistantTurnStreamError)
        ? error.feedback
        : undefined;
    },
  };
}
