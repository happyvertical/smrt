import {
  type AssistantThreadContextScope,
  isAssistantContentKey,
  sanitizeAssistantThreadContextScope,
} from '../../../interface-messages.js';
/**
 * AssistantDock transport contract (#2904).
 *
 * `AssistantTransport` is intentionally narrower than a full `ChatClientBackend`
 * (`../../../client.js`): it covers only what a route-mounted assistant surface
 * needs — list/create threads, load a thread's messages, send a message, and
 * stage an attachment. `SmrtChatBackend.send` (`../../../client.js`) still owns
 * the actual model-turn streaming/consumption contract; a `sendMessage` here is
 * expected to internally drive that turn (consuming only `onDone`, per the
 * binding decision that streaming UI is out of scope, tracked as #2908) and
 * return once a reply exists or the request is still processing.
 *
 * Two implementations ship in this file:
 *  - `createInMemoryAssistantTransport` — deterministic, no network, for tests
 *    and the package dev workbench/demos.
 *  - `createSmrtAssistantTransport` — reads go through a host-supplied,
 *    MEMBER-scoped `readEndpoint` (Copilot PR #2919 jAwqo/jAwrQ/jAwvV: NEVER
 *    the generated `ChatThread`/`ChatMessage` list REST routes directly —
 *    those enforce only authentication + tenant scope, not the per-room
 *    membership check that lives in `ChatService.listRoomThreads`, and
 *    `threadId` isn't even a filter the generated list handler understands).
 *    `createThread`/`sendMessage`/`uploadAttachment` have no generated REST
 *    counterpart to call either way (no `create`/`post` route is exposed on
 *    `ChatThread`/`ChatMessage`, `api: { include: ['list', 'get'] }` —
 *    `../../../models/ChatThread.ts:16`, `../../../models/ChatMessage.ts:26`)
 *    and must be wired to an application's own `ChatService`-backed
 *    `writeEndpoint`. Both gaps are documented in `docs/assistant-dock.md`
 *    rather than silently faked. See the "smrt-generated-REST-backed
 *    transport" section below for the full read wire contract.
 */

import {
  type AssistantApprovalView,
  type AssistantClientToolCall,
  type AssistantClientToolDeclaration,
  type AssistantClientToolResult,
  type AssistantTurnEvent,
  readAssistantTurnStream,
} from '../../../assistant-turn-events.js';
/**
 * AssistantDock uses its own light thread/message shapes rather than the
 * room-based `ChatThreadData`/`ChatMessageData` (`../types.js`): those UI
 * types require room-scoped fields (e.g. `ChatThreadData.rootMessage`,
 * `ChatMessageData.senderName`/`reactions`) that don't apply to a
 * tenant-scoped, route-agnostic assistant thread. Field names below
 * intentionally line up with `ChatThreadData`/`ChatMessageData` so a future
 * adapter between the two is a narrow mapping, not a rewrite.
 */
import type { AssistantAnswerQuestionInput } from './assistant-question.js';

export type { AssistantThreadContextScope };

/** Optional metadata when creating a contextual assistant thread. */
export interface AssistantCreateThreadOptions {
  contextScope?: AssistantThreadContextScope | null;
  sessionKey?: string;
}

export interface AssistantThreadSummary {
  id: string;
  title: string;
  isResolved: boolean;
  messageCount: number;
  lastMessageAt?: string | Date | null;
  status?: string;
  contextScope?: AssistantThreadContextScope | null;
  isCurrentContext?: boolean;
}

export interface AssistantMessage {
  /** Optional explicit package fallback presentation, never inferred from content. */
  contentKey?: string;
  id: string;
  threadId: string;
  content: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  createdAt: string | Date;
  attachments?: AssistantAttachmentRef[];
  toolCallData?: unknown;
  /** The send transport's `clientRequestId` that produced this message, when
   * the transport echoes it back on the persisted row (#2904 review finding
   * A). Lets the controller resolve a pending send by id instead of by
   * `(threadId, content)` equality, which is ambiguous when a thread repeats
   * the same text (e.g. "yes") across turns. Optional: a transport that
   * doesn't persist/return this falls back to content matching. */
  clientRequestId?: string;
}

export interface AssistantAttachmentRef {
  id: string;
  name: string;
  contentType?: string;
  size?: number;
  url?: string;
}

/** A selectable model for the assistant and model picker. */
export interface ModelOption {
  id: string;
  label: string;
}

/** One streamed turn event, with persisted messages already mapped to the
 * dock's {@link AssistantMessage} shape by the transport (#2908). */
export type AssistantTransportEvent = AssistantTurnEvent<AssistantMessage>;

/** Streaming inputs shared by a send and a resumed turn (#2908). A transport
 * that does not stream ignores all three and resolves as before. */
export interface AssistantTurnStreamInput {
  /** The page's browser tools to offer the model this turn. The server
   * validates and allow-lists them; it never runs them. */
  clientTools?: AssistantClientToolDeclaration[];
  /** Live turn events (status, steps, token preview, persisted messages). */
  onEvent?: (event: AssistantTransportEvent) => void;
  /** Aborts the turn (the dock's Stop). */
  signal?: AbortSignal;
}

export interface AssistantSendMessageInput extends AssistantTurnStreamInput {
  threadId: string;
  content: string;
  attachments?: AssistantAttachmentRef[];
  /** Client-generated idempotency key for the send transport, distinct from
   * any data-surface action `idempotencyKey` (binding decision, #2904). */
  clientRequestId: string;
  /** The model selected via ModelPicker, when the transport supports one. */
  model?: string;
}

/** Resume a turn the server suspended on browser tool calls (#2908). */
export interface AssistantResumeTurnInput extends AssistantTurnStreamInput {
  threadId: string;
  /** The send this turn belongs to. */
  clientRequestId: string;
  /** From the suspension (`clientToolCalls.continuationId`). */
  continuationId: string;
  /** One result per suspended call. */
  results: AssistantClientToolResult[];
  model?: string;
}

export interface AssistantSendMessageResult {
  runId?: string;
  /** True when the assistant turn has not resolved yet and the caller should
   * poll `loadMessages` for the reply (mirrors anytown's `payload.inProgress`,
   * `PortalChatTool.svelte:391`). */
  inProgress: boolean;
  userMessage?: AssistantMessage;
  assistantMessage?: AssistantMessage;
  /** Every message the turn persisted (tool results, the reply), in order,
   * for a streaming transport. */
  messages?: AssistantMessage[];
  /** Set when the turn is waiting on browser tools (#2908). The dock runs
   * them and calls `resumeTurn`. */
  clientToolCalls?: {
    continuationId: string;
    calls: AssistantClientToolCall[];
  };
}

export type AssistantPresentationVariables = Record<
  string,
  string | number | boolean | null
>;

/** Durable workflow run progress, supplied by an authenticated host. */
export interface AssistantWorkflowRun {
  runId: string;
  /** The step the run is on (one-based) and the host's plain name for it. */
  step: {
    index: number;
    count: number;
    name: string;
    /** Explicit code-authored presentation; an absent or unknown key preserves name. */
    nameKey?: string;
    nameVariables?: AssistantPresentationVariables;
  };
  status:
    | 'running'
    | 'checking'
    | 'waiting-approval'
    | 'stopped'
    | 'failed'
    | 'done';
  note?: string;
  /** Explicit code-authored presentation; never inferred from note equality. */
  noteKey?: string;
  noteVariables?: AssistantPresentationVariables;
}

/** Copy only bounded public workflow presentation hints, retaining canonical data. */
export function normalizeAssistantWorkflowRun(
  value: unknown,
): AssistantWorkflowRun | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const row = value as Record<string, unknown>;
  const step = row.step;
  if (!step || typeof step !== 'object' || Array.isArray(step))
    return undefined;
  const part = step as Record<string, unknown>;
  const statuses = [
    'running',
    'checking',
    'waiting-approval',
    'stopped',
    'failed',
    'done',
  ] as const;
  if (
    typeof row.runId !== 'string' ||
    !row.runId ||
    !statuses.includes(row.status as AssistantWorkflowRun['status']) ||
    typeof part.name !== 'string' ||
    !Number.isSafeInteger(part.index) ||
    Number(part.index) < 1 ||
    !Number.isSafeInteger(part.count) ||
    Number(part.count) < 1
  )
    return undefined;
  const key = (input: unknown) =>
    typeof input === 'string' && input.length > 0 && input.length <= 200
      ? input
      : undefined;
  const variables = (
    input: unknown,
  ): AssistantPresentationVariables | undefined => {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return undefined;
    return Object.fromEntries(
      Object.entries(input)
        .slice(0, 64)
        .filter(
          ([name, item]) =>
            name.length <= 100 &&
            (item === null ||
              typeof item === 'boolean' ||
              (typeof item === 'string' && item.length <= 2000) ||
              (typeof item === 'number' && Number.isFinite(item))),
        ),
    );
  };
  return {
    runId: row.runId,
    status: row.status as AssistantWorkflowRun['status'],
    step: {
      index: Number(part.index),
      count: Number(part.count),
      name: part.name,
      ...(key(part.nameKey)
        ? {
            nameKey: key(part.nameKey),
            nameVariables: variables(part.nameVariables),
          }
        : {}),
    },
    ...(typeof row.note === 'string' ? { note: row.note } : {}),
    ...(key(row.noteKey)
      ? {
          noteKey: key(row.noteKey),
          noteVariables: variables(row.noteVariables),
        }
      : {}),
  };
}

export interface AssistantTransport {
  workflowRun?(threadId: string): Promise<AssistantWorkflowRun | undefined>;
  stopWorkflowRun?(runId: string): Promise<AssistantWorkflowRun | undefined>;
  resumeWorkflowRun?(runId: string): Promise<AssistantWorkflowRun | undefined>;
  listApprovals?(threadId?: string): Promise<AssistantApprovalView[]>;
  decideApproval?(
    id: string,
    approve: boolean,
    /** The revision the owner was shown (`AssistantApprovalView.revision`). */
    expectedRevision?: string,
  ): Promise<AssistantApprovalView>;
  listThreads(): Promise<AssistantThreadSummary[]>;
  /** Creates another conversation when the backend supports multiple threads.
   * Omit this method for a fixed, single-session assistant. */
  createThread?(
    title: string,
    options?: AssistantCreateThreadOptions,
  ): Promise<AssistantThreadSummary>;
  loadMessages(threadId: string): Promise<AssistantMessage[]>;
  sendMessage(
    input: AssistantSendMessageInput,
  ): Promise<AssistantSendMessageResult>;
  /** Uploads a file for staging in the composer. Omit when unsupported. */
  uploadAttachment?(file: File): Promise<AssistantAttachmentRef>;
  /** When present, `AssistantDock` renders `ModelPicker` in the composer
   * header and threads the selected id through `sendMessage`'s `model`. A
   * transport that has no model choice (e.g. a single fixed backend model)
   * simply omits this method. */
  listModels?(): Promise<ModelOption[]>;
  /** Resume a turn suspended on browser tool calls (#2908). Required for a
   * transport that ever returns `clientToolCalls`. */
  resumeTurn?(
    input: AssistantResumeTurnInput,
  ): Promise<AssistantSendMessageResult>;
  /** Answer a structured question an assistant message carried
   * (`./assistant-question.ts`) with the values from its form. The transport
   * continues the turn in code, typically with no model round-trip. Omitted,
   * `AssistantDock` sends the answer as an ordinary message instead. */
  answerQuestion?(
    input: AssistantAnswerQuestionInput,
  ): Promise<AssistantSendMessageResult>;
}

/** A transport that exposes every optional conversation capability. */
export type FullAssistantTransport = AssistantTransport &
  Required<Pick<AssistantTransport, 'createThread' | 'uploadAttachment'>>;

// ---------------------------------------------------------------------------
// In-memory transport (tests, demos)
// ---------------------------------------------------------------------------

export interface InMemoryAssistantTransportOptions {
  /** Simulates a still-processing turn: the Nth send for a given thread
   * returns `inProgress: true` before resolving on a later `loadMessages`. */
  simulateInProgressOnce?: boolean;
  /** Copilot PR #2919 jAwu8: `simulateInProgressOnce` alone previously left a
   * turn `inProgress: true` FOREVER — it was never appended or scheduled to
   * resolve, so this shipped transport could not exercise successful
   * stale-send recovery (retry after the pending send goes 'stale'). When
   * set, the pending turn's assistant reply is appended on the Nth
   * `loadMessages()` call for that thread AFTER the send went in-progress
   * (1 = the very next load). Omitted (the default) preserves the prior
   * "never resolves on its own" behavior, which the existing stale-marking
   * test relies on (polling must NOT resolve it before the staleness
   * timeout fires). */
  resolveInProgressAfterLoads?: number;
  now?: () => number;
  /** Deterministic id generator for tests; defaults to an incrementing counter. */
  createId?: () => string;
  respond?: (
    threadId: string,
    userMessage: AssistantMessage,
    model?: string,
  ) => AssistantMessage | null;
  /** When set, `listModels()` resolves to this list, and `AssistantDock`
   * renders `ModelPicker`. Omit to simulate a transport with no model
   * choice. */
  models?: ModelOption[];
}

export function createInMemoryAssistantTransport(
  options: InMemoryAssistantTransportOptions = {},
): FullAssistantTransport {
  const now = options.now ?? (() => Date.now());
  let counter = 0;
  const createId = options.createId ?? (() => `im-${++counter}`);

  const threads = new Map<string, AssistantThreadSummary>();
  const messages = new Map<string, AssistantMessage[]>();
  const seenClientRequestIds = new Map<string, AssistantSendMessageResult>();
  const pendingOnce = new Set<string>();
  // Copilot PR #2919 jAwu8: tracks an in-progress turn awaiting its
  // simulated resolution, keyed by threadId. `loadsRemaining` counts down on
  // each loadMessages() call for that thread; the assistant reply is
  // appended when it reaches 0.
  const pendingTurns = new Map<
    string,
    {
      userMessage: AssistantMessage;
      model: string | undefined;
      loadsRemaining: number;
    }
  >();

  function requireThread(threadId: string): AssistantThreadSummary {
    const thread = threads.get(threadId);
    if (!thread) {
      throw new Error(`AssistantDock: unknown thread "${threadId}"`);
    }
    return thread;
  }

  return {
    async listThreads() {
      return Array.from(threads.values());
    },

    ...(options.models
      ? { listModels: async () => options.models as ModelOption[] }
      : {}),

    async createThread(
      title: string,
      createOptions?: AssistantCreateThreadOptions,
    ) {
      const id = createId();
      const thread: AssistantThreadSummary = {
        id,
        title,
        isResolved: false,
        messageCount: 0,
        lastMessageAt: new Date(now()),
        ...(createOptions?.contextScope
          ? { contextScope: createOptions.contextScope }
          : {}),
      };
      threads.set(id, thread);
      messages.set(id, []);
      return thread;
    },

    async loadMessages(threadId: string) {
      requireThread(threadId);
      // Copilot PR #2919 jAwu8: resolve a pending simulated in-progress turn
      // (only when `resolveInProgressAfterLoads` opted in — see its doc).
      const pending = pendingTurns.get(threadId);
      if (pending) {
        pending.loadsRemaining -= 1;
        if (pending.loadsRemaining <= 0) {
          pendingTurns.delete(threadId);
          const list = messages.get(threadId) ?? [];
          const assistantMessage: AssistantMessage = options.respond?.(
            threadId,
            pending.userMessage,
            pending.model,
          ) ?? {
            id: createId(),
            threadId,
            content: `echo: ${pending.userMessage.content}`,
            role: 'assistant',
            createdAt: new Date(now()),
          };
          list.push(assistantMessage);
          messages.set(threadId, list);
          const thread = threads.get(threadId);
          if (thread) thread.messageCount = (thread.messageCount ?? 0) + 1;
        }
      }
      return [...(messages.get(threadId) ?? [])];
    },

    async sendMessage(input: AssistantSendMessageInput) {
      const cached = seenClientRequestIds.get(input.clientRequestId);
      if (cached) {
        // Same retry semantics as PortalChatTool.svelte:304-316: a resend with
        // the same clientRequestId must not create a second message.
        return cached;
      }

      const thread = requireThread(input.threadId);
      const list = messages.get(input.threadId) ?? [];
      const userMessage: AssistantMessage = {
        id: createId(),
        threadId: input.threadId,
        content: input.content,
        role: 'user',
        createdAt: new Date(now()),
        attachments: input.attachments,
        // Echoed back so the controller can resolve this exact send by id
        // rather than by (threadId, content) equality (#2904 review F-A).
        clientRequestId: input.clientRequestId,
      };
      list.push(userMessage);
      messages.set(input.threadId, list);
      thread.messageCount = (thread.messageCount ?? 0) + 1;

      if (options.simulateInProgressOnce && !pendingOnce.has(input.threadId)) {
        pendingOnce.add(input.threadId);
        if (options.resolveInProgressAfterLoads !== undefined) {
          pendingTurns.set(input.threadId, {
            userMessage,
            model: input.model,
            loadsRemaining: options.resolveInProgressAfterLoads,
          });
        }
        const result: AssistantSendMessageResult = {
          inProgress: true,
          userMessage,
        };
        seenClientRequestIds.set(input.clientRequestId, result);
        return result;
      }

      const assistantMessage: AssistantMessage = options.respond?.(
        input.threadId,
        userMessage,
        input.model,
      ) ?? {
        id: createId(),
        threadId: input.threadId,
        content: `echo: ${input.content}`,
        role: 'assistant',
        createdAt: new Date(now()),
      };
      list.push(assistantMessage);
      thread.messageCount = (thread.messageCount ?? 0) + 1;

      const result: AssistantSendMessageResult = {
        inProgress: false,
        userMessage,
        assistantMessage,
      };
      seenClientRequestIds.set(input.clientRequestId, result);
      return result;
    },

    async uploadAttachment(file: File) {
      return {
        id: createId(),
        name: file.name,
        contentType: file.type || undefined,
        size: file.size,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// smrt-generated-REST-backed transport
// ---------------------------------------------------------------------------

/**
 * Wire contract for `createSmrtAssistantTransport`'s reads (Copilot PR #2919
 * jAwqo/jAwrQ/jAwvV). `readEndpoint` must be a host-supplied, MEMBER-scoped
 * endpoint — never the generated `ChatThread`/`ChatMessage` REST list routes
 * directly, which enforce only authentication + tenant scope, not the
 * per-room/per-thread membership check that lives in
 * `ChatService.listRoomThreads` (`packages/chat/src/services/ChatService.ts:1042`).
 * Calling the generated list route straight from the browser would let any
 * authenticated tenant member read every thread (and, for messages, every
 * OTHER thread's messages too — `threadId` isn't even a filter the generated
 * handler understands, it only parses `limit`/`offset`). See
 * `docs/assistant-dock.md`'s "Transport" section for the full contract this
 * endpoint must implement.
 *
 * Two calls:
 *  - `GET {readEndpoint}/threads` -> `{ items: <ThreadSummary wire shape>[] }`
 *  - `GET {readEndpoint}/threads/{id}/messages` -> `{ items: <Message wire shape>[] }`
 *
 * Documented wire shape (camelCase JSON, matching `AssistantThreadSummary`/
 * `AssistantMessage` field names directly) — this is what a CONFORMING
 * endpoint should send:
 *   ThreadSummary: `{ id, title, isResolved, messageCount, lastMessageAt? }`
 *   Message: `{ id, threadId, content, role, createdAt,
 *               attachments?: { name, url?, size? }[] }`, in CHRONOLOGICAL
 *            (oldest-first) order.
 *
 * `normalizeAssistantThreadSummary`/`normalizeAssistantMessage` below are
 * DEFENSIVE, not a second contract: a host wrapping the raw generated model
 * JSON (rather than writing a shape-converting endpoint) commonly hands back
 * snake_case (`created_at`, `thread_id`), a `ChatMessage.attachments` value
 * that is still the STORED JSON STRING with `filename` fields rather than a
 * parsed array with `name`, and newest-first pagination order. Both
 * normalizers tolerate that shape too so `loadMessages` still resolves
 * in-progress replies and renders attachments/messages correctly either way.
 */
export interface AssistantThreadSummaryWire {
  id: string;
  title: string;
  isResolved?: boolean;
  messageCount?: number;
  lastMessageAt?: string | Date | null;
  contextScope?: AssistantThreadContextScope | null;
  isCurrentContext?: boolean;
  // Defensive snake_case fallbacks a raw generated-model JSON response uses.
  is_resolved?: boolean;
  message_count?: number;
  last_message_at?: string | Date | null;
  context_scope?: AssistantThreadContextScope | null;
  is_current_context?: boolean;
}

export interface AssistantMessageWire {
  contentKey?: string;
  id: string;
  toolCallData?: unknown;
  threadId?: string;
  content?: string;
  role?: AssistantMessage['role'];
  createdAt?: string | Date;
  attachments?: unknown;
  clientRequestId?: string;
  // Defensive snake_case fallbacks a raw generated-model JSON response uses.
  thread_id?: string;
  created_at?: string | Date;
  client_request_id?: string;
}

/**
 * Normalizes one attachment entry to `AssistantAttachmentRef`'s shape.
 * Accepts the documented `{ name, url?, size? }` shape directly, or a raw
 * generated-model `{ filename, ... }` entry (`filename` -> `name`).
 */
function normalizeAssistantAttachment(
  raw: unknown,
  index: number,
): AssistantAttachmentRef | undefined {
  if (raw == null || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const name =
    typeof obj.name === 'string'
      ? obj.name
      : typeof obj.filename === 'string'
        ? obj.filename
        : undefined;
  if (!name) return undefined;
  return {
    id: typeof obj.id === 'string' ? obj.id : `att-${index}`,
    name,
    url: typeof obj.url === 'string' ? obj.url : undefined,
    size: typeof obj.size === 'number' ? obj.size : undefined,
    contentType:
      typeof obj.contentType === 'string'
        ? obj.contentType
        : typeof obj.content_type === 'string'
          ? (obj.content_type as string)
          : undefined,
  };
}

/**
 * Normalizes a message's `attachments` field, which the documented wire
 * shape sends as an array but `ChatMessage.attachments` (the raw generated
 * model column) stores as a JSON-encoded STRING (Copilot PR #2919 jAwvV).
 */
function normalizeAssistantAttachments(
  raw: unknown,
): AssistantAttachmentRef[] | undefined {
  let value: unknown = raw;
  if (typeof value === 'string') {
    if (value.length === 0) return undefined;
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(value)) return undefined;
  const normalized = value
    .map((entry, index) => normalizeAssistantAttachment(entry, index))
    .filter((ref): ref is AssistantAttachmentRef => ref !== undefined);
  return normalized.length > 0 ? normalized : undefined;
}

/** Normalizes one thread summary row from either the documented camelCase
 * wire shape or a raw generated-model snake_case row. Exported for tests
 * (Copilot PR #2919 jAwvV). */
export function normalizeAssistantThreadSummary(
  raw: AssistantThreadSummaryWire,
): AssistantThreadSummary {
  const contextScope = sanitizeAssistantThreadContextScope(
    raw.contextScope ?? raw.context_scope,
  );
  const isCurrentContext = raw.isCurrentContext ?? raw.is_current_context;
  return {
    id: raw.id,
    title: raw.title,
    isResolved: raw.isResolved ?? raw.is_resolved ?? false,
    messageCount: raw.messageCount ?? raw.message_count ?? 0,
    lastMessageAt: raw.lastMessageAt ?? raw.last_message_at ?? null,
    ...(contextScope ? { contextScope } : {}),
    ...(typeof isCurrentContext === 'boolean' ? { isCurrentContext } : {}),
  };
}

/** Normalizes one message row from either the documented camelCase wire
 * shape or a raw generated-model snake_case row, including its
 * (possibly JSON-string) `attachments` field. Exported for tests (Copilot
 * PR #2919 jAwvV). */
export function normalizeAssistantMessage(
  raw: AssistantMessageWire,
): AssistantMessage {
  return {
    id: raw.id,
    threadId: raw.threadId ?? raw.thread_id ?? '',
    content: raw.content ?? '',
    ...(raw.role === 'assistant' && isAssistantContentKey(raw.contentKey)
      ? { contentKey: raw.contentKey }
      : {}),
    role: raw.role ?? 'assistant',
    createdAt: raw.createdAt ?? raw.created_at ?? new Date(),
    attachments: normalizeAssistantAttachments(raw.attachments),
    clientRequestId: raw.clientRequestId ?? raw.client_request_id,
    ...(raw.toolCallData != null ? { toolCallData: raw.toolCallData } : {}),
  };
}

function messageTimeValue(message: AssistantMessage): number {
  const t = new Date(message.createdAt).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Sorts messages chronologically (oldest first) — the documented wire order
 * this transport requires, but a raw generated-model list response is
 * newest-first (Copilot PR #2919 jAwvV): without this, an in-progress
 * reply's resolution check (which searches for an assistant/tool message
 * AFTER the triggering user message) never finds it. Exported for tests. */
export function sortAssistantMessagesChronologically(
  messages: AssistantMessage[],
): AssistantMessage[] {
  return [...messages].sort(
    (a, b) => messageTimeValue(a) - messageTimeValue(b),
  );
}

export interface SmrtAssistantTransportOptions {
  /** Host-supplied, MEMBER-scoped read endpoint (Copilot PR #2919
   * jAwqo/jAwrQ) — required. `GET {readEndpoint}/threads` and
   * `GET {readEndpoint}/threads/{id}/messages`; see this file's
   * "smrt-generated-REST-backed transport" section header for the full wire
   * contract and why the generated `ChatThread`/`ChatMessage` list routes
   * must never be called directly from here. `ChatService.listRoomThreads`
   * (`packages/chat/src/services/ChatService.ts:1042`) is the server-side
   * building block a host's endpoint implementation should call. */
  readEndpoint: string;
  token: string;
  /** Required for sendMessage, which has no generated REST route
   * (ChatThread/ChatMessage only expose `list`/`get` — see file header). Host
   * apps must supply a `ChatService`-backed endpoint here. Thread creation and
   * attachment upload are optional capabilities; omitting either callback
   * omits its corresponding dock control. */
  writeEndpoint?: {
    createThread?: (
      title: string,
      options?: AssistantCreateThreadOptions,
    ) => Promise<AssistantThreadSummary>;
    sendMessage: (
      input: AssistantSendMessageInput,
    ) => Promise<AssistantSendMessageResult>;
    uploadAttachment?: (file: File) => Promise<AssistantAttachmentRef>;
    /** Resumes a turn suspended on browser tools (#2908); see
     * `AssistantTransport.resumeTurn`. */
    resumeTurn?: (
      input: AssistantResumeTurnInput,
    ) => Promise<AssistantSendMessageResult>;
  };
  /** Static model catalog; when supplied, `listModels()` resolves to it and
   * `AssistantDock` renders `ModelPicker`. The `model` field of a `send` is
   * threaded straight through to `writeEndpoint.sendMessage`'s `input`. */
  models?: ModelOption[];
  fetchImpl?: typeof fetch;
}

async function getJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
): Promise<T> {
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(
      `AssistantDock transport: GET ${url} -> ${response.status}`,
    );
  }
  return response.json() as Promise<T>;
}

/**
 * Reads go through a host-supplied, MEMBER-scoped `readEndpoint` (never the
 * generated `ChatThread`/`ChatMessage` list routes directly — see this
 * section's header comment above `SmrtAssistantTransportOptions`). Writes
 * (`createThread`, `sendMessage`, `uploadAttachment`) use an explicit
 * `writeEndpoint` supplied by the host application, since neither model
 * exposes a generated `create` route (`api: { include: ['list', 'get'] }`,
 * `../../../models/ChatThread.ts:16`, `../../../models/ChatMessage.ts:26`).
 */
export function createSmrtAssistantTransport(
  options: SmrtAssistantTransportOptions,
): AssistantTransport {
  const fetchImpl = options.fetchImpl ?? fetch;

  function requireWrite<
    K extends keyof NonNullable<SmrtAssistantTransportOptions['writeEndpoint']>,
  >(key: K) {
    const endpoint = options.writeEndpoint?.[key];
    if (!endpoint) {
      throw new Error(
        `AssistantDock: createSmrtAssistantTransport has no writeEndpoint.${String(
          key,
        )} configured. ChatThread/ChatMessage do not expose a generated ` +
          `"create" REST route (list/get only); supply a ChatService-backed ` +
          `writeEndpoint to enable sending messages.`,
      );
    }
    return endpoint;
  }

  return {
    async listThreads() {
      const page = await getJson<{ items: AssistantThreadSummaryWire[] }>(
        fetchImpl,
        `${options.readEndpoint}/threads`,
        options.token,
      );
      return (page.items ?? []).map(normalizeAssistantThreadSummary);
    },

    ...(options.models
      ? { listModels: async () => options.models as ModelOption[] }
      : {}),

    ...(options.writeEndpoint?.createThread
      ? { createThread: options.writeEndpoint.createThread }
      : {}),

    async loadMessages(threadId: string) {
      const page = await getJson<{ items: AssistantMessageWire[] }>(
        fetchImpl,
        `${options.readEndpoint}/threads/${encodeURIComponent(threadId)}/messages`,
        options.token,
      );
      const normalized = (page.items ?? []).map(normalizeAssistantMessage);
      return sortAssistantMessagesChronologically(normalized);
    },

    async sendMessage(input: AssistantSendMessageInput) {
      return requireWrite('sendMessage')(input);
    },

    ...(options.writeEndpoint?.uploadAttachment
      ? { uploadAttachment: options.writeEndpoint.uploadAttachment }
      : {}),

    ...(options.writeEndpoint?.resumeTurn
      ? { resumeTurn: options.writeEndpoint.resumeTurn }
      : {}),
  };
}

/**
 * Read a streamed assistant turn response (#2908) into an
 * {@link AssistantSendMessageResult}, forwarding each event (with persisted
 * messages mapped by `mapMessage`) to `onEvent`. For a host transport whose
 * send route answers `text/event-stream` (the server side is
 * `runAssistantTurn` + `createAssistantTurnResponse`). Rejects on an in-band
 * `error` or a cut stream.
 */
export async function readAssistantTurnResult<W = Record<string, unknown>>(
  response: Response,
  options: {
    mapMessage: (wire: W) => AssistantMessage;
    onEvent?: (event: AssistantTransportEvent) => void;
  },
): Promise<AssistantSendMessageResult> {
  const mapped: AssistantMessage[] = [];
  const outcome = await readAssistantTurnStream<W>(response, (event) => {
    if (!options.onEvent) return;
    if (event.type === 'message') {
      options.onEvent({
        type: 'message',
        message: options.mapMessage(event.message),
      });
    } else if (event.type === 'done') {
      options.onEvent({
        type: 'done',
        ...(event.runId ? { runId: event.runId } : {}),
        stoppedReason: event.stoppedReason,
        // Why tools were withdrawn, kept when the turn then ended `empty`
        // or `timeout` (#4379): the dock still offers Continue.
        ...(event.capReason ? { capReason: event.capReason } : {}),
        ...(event.message
          ? { message: options.mapMessage(event.message) }
          : {}),
      });
    } else {
      options.onEvent(event);
    }
  });
  for (const wire of outcome.messages) mapped.push(options.mapMessage(wire));
  const assistantMessage = [...mapped]
    .reverse()
    .find((m) => m.role === 'assistant');
  return {
    inProgress: false,
    ...(outcome.done?.runId ? { runId: outcome.done.runId } : {}),
    messages: mapped,
    ...(assistantMessage ? { assistantMessage } : {}),
    ...(outcome.clientToolCalls
      ? {
          clientToolCalls: {
            continuationId: outcome.clientToolCalls.continuationId,
            calls: outcome.clientToolCalls.calls,
          },
        }
      : {}),
  };
}
