<script lang="ts">
/**
 * AssistantDock - shell-mounted, route-aware assistant surface (#2904).
 *
 * Consumers mount this inside a host shell's own focus-tool primitive, e.g.
 * smrt-svelte's `ShellDockTool` (see docs/assistant-dock.md "Shell mounting
 * recipe"). This component does not import smrt-svelte — it only needs a
 * `DataSurfaceRegistry` instance (already owned by the host shell) and an
 * `AssistantTransport`.
 */
import {
  ASSISTANT_REQUEST_EVENT,
  type AssistantRequestDetail,
  MessageBubble,
} from '@happyvertical/smrt-ui/chat';
import type {
  DataSurfaceActionRequest,
  DataSurfaceActionResult,
  DataSurfaceIdentity,
  DataSurfaceRegistry,
} from '@happyvertical/smrt-ui/data-surface';
import type {
  DictationSourceProvider,
  DictationTranscribe,
  HandsFreeCaptureFactory,
  HandsFreeVadOptions,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type Component, type Snippet, tick, untrack } from 'svelte';
import type { AssistantStatus } from '../../../assistant-turn-events.js';
import type { ChatUnavailableStatus } from '../../../client.js';
import { isAssistantContentKey } from '../../../interface-messages.js';
import { describeAssistantTool } from '../../../tool-summary.js';
import { feedbackText, ownedFeedbackText } from '../../feedback.js';
import { M } from '../../i18n.js';
import { formatAttachmentSize } from '../../localization.js';
import { L } from '../../strings.js';
import ToolCallDisplay from '../agent/ToolCallDisplay.svelte';
import AiUnavailableNotice from '../shared/AiUnavailableNotice.svelte';
import ModelPicker from '../shared/ModelPicker.svelte';
import AssistantApprovalCard from './AssistantApprovalCard.svelte';
import AssistantChoiceCards from './AssistantChoiceCards.svelte';
import AssistantComposer from './AssistantComposer.svelte';
import AssistantQuestionForm from './AssistantQuestionForm.svelte';
import AssistantThreadList from './AssistantThreadList.svelte';
import { toolCallStatusForAction } from './action-status.js';
import type { AssistantChoiceSourceRegistry } from './assistant-choices.svelte.js';
import {
  assistantMarkdownText,
  renderAssistantMarkdown,
} from './assistant-markdown.js';
import {
  type AssistantQuestion,
  type AssistantQuestionAnswer,
  assistantQuestionFromMessage,
} from './assistant-question.js';
import { formatAssistantDockStatus } from './assistant-status.js';
import type {
  AssistantAttachmentRef,
  AssistantCreateThreadOptions,
  AssistantMessage,
  AssistantTransport,
} from './assistant-transport.js';
import { safeAttachmentHref } from './attachment-href.js';
import {
  type AssistantClientTool,
  type AssistantClientToolPolicy,
  type AssistantClientToolSource,
  defaultClientToolPolicy,
} from './client-tools.js';
import {
  type AssistantActionClient,
  type AssistantActionOutcome,
  type AssistantDockController,
  type AssistantRun,
  createAssistantDockControllerView,
} from './create-assistant-dock-controller.svelte.js';
import { followLatest } from './follow-latest.js';

// AssistantMessage.role is 'user' | 'assistant' | 'system' | 'tool'.
// MessageBubble's canonical styling axes are `variant` ('default' | 'agent' |
// 'system') + `own` — used directly (rather than its legacy `role` prop,
// whose narrower type isn't exported from `@happyvertical/smrt-ui/chat`) so
// messages render with the package's own bubble styling instead of raw
// "role: content" text (#2904 review fix). Tool output renders with the
// agent's tone.
function bubbleVariant(
  role: AssistantMessage['role'],
): 'default' | 'agent' | 'system' {
  if (role === 'system') return 'system';
  if (role === 'user') return 'default';
  return 'agent';
}

export interface Props {
  /** Explicit send choices for a fresh conversation. Nothing runs until clicked. */
  suggestions?: readonly { label: string; prompt: string }[];
  /** Thread/message I/O backend; see `./assistant-transport.js`. */
  transport: AssistantTransport;
  /** The host shell's `DataSurfaceRegistry` instance — the dock discovers
   * currently-mounted surfaces from this and fails closed when none are
   * registered. */
  registry: DataSurfaceRegistry;
  /** Where the assistant obtains its working context. `data-surfaces` keeps
   * the route-surface guidance; `server` is for transports whose authenticated
   * backend supplies context and tools without browser data surfaces. */
  contextMode?: 'data-surfaces' | 'server';
  /** Client-side seam to a server-hosted `DataSurfaceActionAdapter`; required
   * to preview/apply proposed actions, optional for plain chat. */
  actionClient?: AssistantActionClient;
  /** Explicit surface narrowing filter (#2904 review finding 1; narrowed
   * against the live registry per Copilot PR #2919 jAwr0): when set, the
   * dock scopes discovery AND the preview/apply mount gate to the
   * INTERSECTION of this list and `registry.list()` — an identity present
   * here but not genuinely registered is never mounted. `registry` is still
   * required (both for that intersection and for `syncRegistry`'s swap
   * handling). Documented in `docs/assistant-dock.md` "Tenant scoping";
   * previously only reachable by constructing `createAssistantDockController`
   * directly, which this component itself does not expose. */
  surfaces?: DataSurfaceIdentity[];
  /** Whether the dock is currently visible; polling pauses while false, and
   * dictation is cancelled when it is hidden. */
  visible?: boolean;
  /** The page shown beside the dock. Dictation is cancelled when it changes. */
  currentHref?: string;
  /**
   * `controls` keeps live status and required decisions while omitting the
   * transcript, thread list and composer for a host-owned conversation view.
   */
  presentation?: 'full' | 'controls';
  /** How the dock presents conversations. `multiple` (default) shows the
   * conversation list and lets the person start new ones. `single` is for
   * hosts where the person never needs to know about separate conversations:
   * no list, no toggle, no choose/empty screens. On mount the dock reuses the
   * transport's most recent thread, or creates one silently when there is
   * none, and opens straight into the composer (focused while `visible`). A
   * failure shows inline with a retry; a small icon-only "Clear
   * conversation" action starts fresh when the transport can create
   * threads. */
  conversations?: 'multiple' | 'single';
  /**
   * Go straight to the message box: once shown, the dock opens the most recent
   * conversation, or starts one when there is none. The conversation list
   * stays. Default `false`; `single` always does this.
   */
  openLatest?: boolean;
  /** Whether the dock shows its "Conversations" toggle and thread list
   * (#3405). Default `true`. With `false` the dock is a single running
   * conversation: the message thread and the composer fill the full width, in
   * wide and narrow containers alike. Nothing else changes — the dock does
   * not open or create a conversation for you, so a host that hides the list
   * opens one itself through `oncontroller`: load threads, then call
   * `openThread(id)`. For a new conversation, await `createThread(title)` and then
   * `openThread(thread.id)` with its result; creation alone does not activate
   * the conversation. Until a conversation is active the
   * composer stays disabled and the empty state offers "Create
   * conversation" (when the transport supports `createThread`); it never
   * points at the omitted list. */
  threadList?: boolean;
  /** Renders a message's own `toolCallData` (#2988), inside that message's
   * bubble below its text. Called only for messages whose `toolCallData` is
   * set. Without it the dock renders no tool-call region at all: the payload
   * is host-defined, so the dock never stringifies it or injects it as HTML.
   * Render it with ordinary Svelte markup in the host's own snippet. */
  toolCall?: Snippet<[AssistantMessage]>;
  /** Trusted host selection of a component for a tool result. Unknown results
   * retain their ordinary message text and optional toolCall snippet. This
   * seam only renders: it grants no tool execution or confirmation authority. */
  toolResultComponent?: (
    message: AssistantMessage,
  ) => Component<{ message: AssistantMessage }> | undefined;
  /** Trusted host presentation; tool execution data stays out of visible fallback text. */
  toolPresentation?: 'generic';
  /** How an assistant message's text renders (#4505). `'text'` (default)
   * shows it verbatim, as before. `'markdown'` renders paragraphs, headings
   * (`#`–`###`), lists, fenced and inline code, bold/italic and http(s) links
   * through the package's escaping renderer (`renderAssistantMarkdown`): all
   * input HTML is escaped, so model text can never inject markup. Applies to
   * stored assistant messages and the streaming reply; user, system and tool
   * messages stay plain text. */
  messageFormat?: 'text' | 'markdown';
  /** Host renderer for an assistant message's text (#4505), used instead of
   * `messageFormat` inside the message bubble. `streaming` is `true` for the
   * in-progress reply, whose `message` is a stand-in with the text so far
   * (`id` `'assistant-dock-streaming'`). Attachments, question forms and the
   * `toolCall` region still render around it. */
  renderMessage?: Snippet<[{ message: AssistantMessage; streaming: boolean }]>;
  /** Hands the host this dock's own controller once, on mount (#2989), so it
   * can propose an action with `controller.previewAction(request)`. The
   * proposal renders with Confirm/Reject like any other; everything else
   * (apply, the idempotency key, mount checks) stays with the dock. */
  oncontroller?: (controller: AssistantDockController) => void;
  /** Called after the server accepts an apply (#2989). See
   * `AssistantDockControllerOptions.onActionApplied`. */
  onactionapplied?: (
    request: DataSurfaceActionRequest,
    result: DataSurfaceActionResult,
  ) => void;
  /** Called each time a proposed action reaches an outcome (#2991): applied,
   * rejected (by the server or the user), or unknown. See
   * `AssistantDockControllerOptions.onActionSettled`. */
  onactionsettled?: (
    request: DataSurfaceActionRequest,
    outcome: AssistantActionOutcome,
  ) => void;
  /** Initial composer draft (#2991), for example a prompt computed for the
   * item being edited. Read once, on mount; the user edits and sends it.
   * It is never sent on their behalf. To replace it later, call
   * `controller.setDraft(text)` from `oncontroller`. */
  initialDraft?: string;
  /** Placeholder for the composer's empty textarea (#2991). Defaults to the
   * composer's own placeholder. */
  composerPlaceholder?: string;
  /** Disables text submission while a host-owned input has a pending turn. */
  composerDisabled?: boolean;
  /** The page's browser tools (#2908) — typically
   * `installWebMcpPageToolRegistry()` from
   * `@happyvertical/smrt-web/webmcp-page-tools`. Offered to the model each
   * turn; see `./client-tools.ts` for when a call waits for the user. */
  pageTools?: AssistantClientToolSource;
  /** Narrows when a browser tool call waits for the user (#2908).
   * Destructive calls always wait. */
  clientToolPolicy?: (tool: AssistantClientTool) => AssistantClientToolPolicy;
  /** Called whenever the assistant's generic status changes (#2908), for a
   * host's own "working" line. Also readable as `controller.status`. */
  onstatus?: (status: AssistantStatus) => void;
  /** Waits for the page to settle after a step's browser tools ran, before
   * the turn resumes. See `AssistantDockControllerOptions.settle`. */
  settle?: () => Promise<void> | void;
  /** Narrows the page tools the dock declares and runs (e.g. a person's
   * setting). See `AssistantDockControllerOptions.clientToolFilter`. */
  clientToolFilter?: (tool: AssistantClientTool) => boolean;
  /** How long a paused run may wait before it stops. Default 15 min. */
  maxPauseMs?: number;
  /** Called whenever the supervised run changes (#assistant-watch). Also
   * readable as `controller.run`. */
  onrun?: (run: AssistantRun | null) => void;
  /** Reports whether a person must make an explicit decision. */
  onattentionchange?: (required: boolean) => void;
  /** Page features that can offer a few options for the person to pick
   * (see `./assistant-choices.svelte.ts`). The options show as cards here;
   * the person's click applies one. */
  choiceSources?: AssistantChoiceSourceRegistry;
  /** Speak instead of typing in the composer (a speech source, e.g.
   * smrt-svelte's `createSttDictationSource()`); see `AssistantComposer`. */
  dictation?: DictationSourceProvider | null;
  /** The person started dictating; see `AssistantComposer`. */
  ondictationstart?: () => void;
  /** A message sent (or retried) here started a turn. */
  onturnstart?: () => void;
  /** The words of each reply to a message sent here, once it is complete, so a
   * host can read it aloud. Markup and code blocks are left out. Never called
   * for earlier messages, or for a stopped or failed reply. */
  onreply?: (text: string) => void;
  /** Writes a recorded message down when the browser cannot recognise
   * speech (Firefox, Brave), e.g. smrt-ui's `createHttpTranscriber()`;
   * see `AssistantComposer`. */
  transcribe?: DictationTranscribe | null;
  /** `'hands-free'` keeps the microphone on and writes each sentence down
   * when the speaker pauses; see `AssistantComposer`. */
  dictationMode?: 'push' | 'hands-free';
  /** The hands-free microphone (`createHandsFreeCapture` from
   * `@happyvertical/smrt-ui/forms/hands-free`); see `AssistantComposer`. */
  handsFreeCapture?: HandsFreeCaptureFactory | null;
  /** Pause length and sensitivity for hands-free; see `AssistantComposer`. */
  handsFreeVad?: HandsFreeVadOptions;
  /** Hands-free: send once the speaker stops talking; see `AssistantComposer`. */
  sendOnPause?: boolean;
  /** Quiet time before `sendOnPause` sends, in ms (default 1200). */
  sendOnPauseMs?: number;
  /** The reply is being read aloud: hands-free listening pauses meanwhile;
   * see `AssistantComposer`. */
  speaking?: boolean;
  /** Host route of its AI settings page (#4757). When a send is refused
   * because AI is off or not set up (`ai_unavailable`), the dock shows
   * "AI is off" with a link here instead of an error. */
  aiSettingsHref?: string;
  /** Request opening a specific thread id (e.g. clicked from sidebar navigation). */
  requestedThreadId?: string | null;
  /** Fired after a thread is selected or opened inside the dock. */
  onthreadopen?: (threadId: string) => void;
  /** Optional metadata/context applied when creating a new thread from the dock. */
  createThreadOptions?:
    | AssistantCreateThreadOptions
    | (() => AssistantCreateThreadOptions | undefined);
  /** Default title used when creating a new thread from the dock. */
  defaultThreadTitle?: string;
}

const {
  transport,
  registry,
  suggestions = [],
  contextMode = 'data-surfaces',
  actionClient,
  surfaces,
  visible = true,
  currentHref,
  presentation = 'full',
  conversations = 'multiple',
  threadList = true,
  toolCall,
  toolResultComponent,
  toolPresentation,
  messageFormat = 'text',
  renderMessage,
  oncontroller,
  onactionapplied,
  onactionsettled,
  initialDraft,
  composerPlaceholder,
  composerDisabled = false,
  pageTools,
  clientToolPolicy,
  onstatus,
  settle,
  clientToolFilter,
  maxPauseMs,
  onrun,
  onattentionchange,
  choiceSources,
  dictation,
  ondictationstart,
  onturnstart,
  onreply,
  transcribe,
  dictationMode,
  handsFreeCapture,
  handsFreeVad,
  sendOnPause = false,
  sendOnPauseMs,
  speaking = false,
  aiSettingsHref,
  requestedThreadId = null,
  openLatest = false,
  onthreadopen,
  createThreadOptions,
  defaultThreadTitle,
}: Props = $props();
const i18n = useI18n();
const { t } = i18n;
function toolMessageContent(message: AssistantMessage): string {
  if (toolPresentation !== 'generic' || message.role !== 'tool')
    return message.content;
  const data =
    message.toolCallData && typeof message.toolCallData === 'object'
      ? (message.toolCallData as Record<string, unknown>)
      : {};
  if (
    typeof data.label === 'string' &&
    [
      'Checked the app structure',
      'Checked app history',
      'Checked pending approvals',
      'Checked records',
      'Completed this action',
      'Could not complete this action',
    ].includes(data.label)
  )
    return feedbackText(data.label, t);
  const name = typeof data.name === 'string' ? data.name : '';
  const ok = !['error', 'refused', 'rejected', 'denied'].includes(
    String(data.status),
  );
  return feedbackText(
    describeAssistantTool(
      name,
      undefined,
      { ok, observation: undefined },
      { recordLabels: 'generic' },
    ),
    t,
  );
}

// Set when the server answered `ai_unavailable` (#4757); cleared by the next
// successful send. Rendered as a notice with the host's settings link.
let aiUnavailable = $state<ChatUnavailableStatus | null>(null);

function noteUnavailable(error: unknown): boolean {
  const status =
    error && typeof error === 'object'
      ? (error as { unavailable?: ChatUnavailableStatus }).unavailable
      : undefined;
  aiUnavailable = status?.reason ? status : null;
  return aiUnavailable !== null;
}

// Passed to the controller as getters (not direct values) so a later
// reassignment of these bound props (e.g. a host swapping the transport or
// registry instance) is actually observed, rather than only the value
// captured at the first run of this script — this also silences Svelte's
// `state_referenced_locally` warning for props read once outside a closure.
const dockView = createAssistantDockControllerView({
  get transport() {
    return transport;
  },
  get registry() {
    return registry;
  },
  get actionClient() {
    return actionClient;
  },
  get surfaces() {
    return surfaces;
  },
  visible: () => visible,
  onActionApplied: (request, result) => onactionapplied?.(request, result),
  onActionSettled: (request, outcome) => onactionsettled?.(request, outcome),
  // Read once, on mount, like the controller itself.
  initialDraft: untrack(() => initialDraft),
  get pageTools() {
    return pageTools;
  },
  // Read per call so a reassigned prop is observed; the controller still
  // forces `confirm` for a destructive tool whatever this returns.
  clientToolPolicy: (tool) =>
    (clientToolPolicy ?? defaultClientToolPolicy)(tool),
  onStatus: (status) => onstatus?.(status),
  onTurnStart: () => onturnstart?.(),
  onReply: (message) =>
    onreply?.(
      messageFormat === 'markdown'
        ? assistantMarkdownText(message.content)
        : message.content,
    ),
  settle: () => settle?.(),
  // Read per call so a changed setting applies to the next step.
  clientToolFilter: (tool) => clientToolFilter?.(tool) ?? true,
  get maxPauseMs() {
    return maxPauseMs;
  },
  onRun: (run) => onrun?.(run),
  get choiceSources() {
    return choiceSources;
  },
});
const { controller } = dockView;

function formatToolArgs(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return '';
  }
}

// F1 (#2904 review): the whole body runs under `untrack` so the effect takes
// NO dependency on any $state read transitively by loadThreads/loadModels/
// startPolling (e.g. controller.pendingSends inside startPolling). Without
// this, every send() (which reassigns pendingSends before its first await)
// re-ran this effect, and the cleanup below permanently unsubscribed the
// registry listener on the very first message — freezing `surfaces` and
// silently breaking the route-scoping fail-closed guarantee. This effect
// must run exactly once per mount (loadThreads/loadModels fire once), with
// its cleanup firing exactly once, on unmount.
$effect(() => {
  untrack(() => {
    // Finding 4 (#2904 review, fresh cycle): loadThreads/loadModels already
    // catch internally and record the failure on controller.error (see
    // create-assistant-dock-controller.svelte.ts) — void-firing them here
    // was never the source of an unhandled rejection, but nothing rendered
    // the failure before this fix. No .catch() needed here now.
    void controller.loadThreads();
    void controller.loadModels();
    controller.startPolling();
    oncontroller?.(controller);
  });
  return () => controller.dispose();
});

let uploadContextEpoch = $state(0);

$effect(() => {
  void registry;
  untrack(() => {
    uploadContextEpoch++;
    controller.syncRegistry();
  });
});

// Cycle-2 second final finding 1: a SEPARATE effect, scoped to only the
// `surfaces` prop, mirroring the `registry` effect above — reassigning
// `surfaces` (a host recomputing the override per route) is now observed:
// the controller re-reads the getter and invalidates any outstanding preview
// for a surface that fell out of scope. `surfaces` is read directly here (a
// tracked dependency) so this effect reruns on a prop swap; the body stays
// `untrack`-ed so it does not also rerun on unrelated $state changes
// elsewhere (preserving the F1 guarantee that the mount effect runs exactly
// once per mount).
$effect(() => {
  void surfaces;
  untrack(() => controller.syncSurfaces());
});

// Copilot PR #2919 jAwsd: a SEPARATE effect, scoped to only the `transport`
// prop, mirroring the `registry` effect above — a host swapping the
// transport instance (e.g. alongside a registry swap, for a full
// tenant/workspace context change) previously left threads, messages, and
// pending sends from the OLD context in place. `transport` is read directly
// here (a tracked dependency) so this effect reruns on a prop swap; the body
// stays `untrack`-ed so it does not also rerun on unrelated $state changes
// elsewhere (preserving the F1 guarantee that the mount effect runs exactly
// once per mount).
$effect(() => {
  void transport;
  untrack(() => {
    uploadContextEpoch++;
    controller.syncTransport();
  });
});

// Runs AFTER syncRegistry/syncTransport so any simultaneous context swap resets
// conversation state before opening `requestedThreadId`.
let handledRequestedThreadKey: {
  transport: AssistantTransport;
  registry: DataSurfaceRegistry;
  threadId: string;
} | null = null;
let requestedThreadError: string | null = null;
async function openRequestedThread(
  target: string,
  currentTransport: AssistantTransport,
  currentRegistry: DataSurfaceRegistry,
  skipListRefresh = false,
) {
  requestedThreadError = null;
  if (
    !skipListRefresh &&
    !controller.threads.some((candidate) => candidate.id === target)
  ) {
    await controller.loadThreads();
  }
  if (
    transport !== currentTransport ||
    registry !== currentRegistry ||
    requestedThreadId !== target
  ) {
    return;
  }
  if (controller.activeThreadId !== target) composerRef?.cancelDictation();
  await controller.openThread(target);
  if (
    transport === currentTransport &&
    registry === currentRegistry &&
    requestedThreadId === target
  ) {
    if (controller.activeThreadId === target) {
      requestedThreadError = null;
      onthreadopen?.(target);
    } else if (controller.error) {
      requestedThreadError = controller.error;
    }
  }
}

$effect(() => {
  const target = requestedThreadId;
  if (!target) {
    handledRequestedThreadKey = null;
    requestedThreadError = null;
    return;
  }
  const currentTransport = transport;
  const currentRegistry = registry;
  if (
    handledRequestedThreadKey?.transport === currentTransport &&
    handledRequestedThreadKey.registry === currentRegistry &&
    handledRequestedThreadKey.threadId === target
  ) {
    return;
  }
  if (controller.threadsLoading) return;
  handledRequestedThreadKey = {
    transport: currentTransport,
    registry: currentRegistry,
    threadId: target,
  };
  void untrack(() =>
    openRequestedThread(target, currentTransport, currentRegistry),
  );
});

const attentionRequired = $derived(
  controller.run?.waitingFor?.kind === 'choice' ||
    controller.toolRequests.some((request) => request.status === 'waiting') ||
    [...controller.actions.values()].some(
      (action) => action.status === 'previewed' || action.outcomeUnknown,
    ),
);

$effect(() => {
  onattentionchange?.(attentionRequired);
});

// #3000: in a narrow container (below the `@container` breakpoint in the
// styles) the thread list collapses behind a "Conversations" toggle so the
// conversation keeps the full dock width. Wide layouts ignore this state —
// the toggle is hidden there and the list always sits beside the
// conversation. Picking or creating a thread closes the narrow list again.
let threadsOpen = $state(false);
const uid = $props.id();
const threadsId = `assistant-dock-threads-${uid}`;
let threadsEl: HTMLDivElement | undefined = $state();
// The shared Button primitive exposes no element ref, so the toggle is
// found by id when focus has to move back to it.
const threadsToggleId = `${threadsId}-toggle`;

// Closing the narrow list hides the element that holds focus (the thread row
// or "New conversation" button just activated). Hand focus back to the
// toggle so keyboard and screen-reader users keep their place. In wide
// layouts the list stays visible, so focus is left alone.
function closeThreads() {
  if (!threadsOpen) return;
  const focusWasInside =
    typeof document !== 'undefined' &&
    !!threadsEl?.contains(document.activeElement);
  threadsOpen = false;
  if (!focusWasInside) return;
  void tick().then(() => {
    if (threadsEl && threadsEl.offsetParent === null) {
      document.getElementById(threadsToggleId)?.focus();
    }
  });
}

async function openThreads() {
  threadsOpen = true;
  await tick();
  threadsEl
    ?.querySelector<HTMLElement>(
      '[data-smrt-component="AssistantThreadList"] li [data-smrt-component="Button"]',
    )
    ?.focus();
}

// Single-conversation mode: open straight into one conversation. Runs once
// per context (transport) after its thread list settles: reuse the most
// recent thread, else create one silently. Any failure is recorded on
// `controller.error`, shown inline in the conversation area with a retry.
let composerRef: { focus(): void; cancelDictation(): void } | undefined =
  $state();
let bootstrapTransport: AssistantTransport | null = null;
const SINGLE_THREAD_TITLE = 'Conversation';

function threadRecency(thread: {
  lastMessageAt?: string | Date | null;
  messageCount: number;
}) {
  // A thread nobody has written to yet (just created, e.g. by "Clear
  // conversation") is the newest; an undated thread with messages is oldest.
  if (!thread.lastMessageAt) {
    return thread.messageCount === 0
      ? Number.POSITIVE_INFINITY
      : Number.NEGATIVE_INFINITY;
  }
  const time = new Date(thread.lastMessageAt).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function mostRecentThreadId(): string | undefined {
  let best: { id: string; at: number } | undefined;
  for (const thread of controller.threads) {
    const at = threadRecency(thread);
    // `>=` so that, among equals, the later-listed thread wins (transports
    // list oldest first).
    if (!best || at >= best.at) best = { id: thread.id, at };
  }
  return best?.id;
}

function reconcileSupersededStartupError(
  current: AssistantTransport,
  fresh: boolean,
) {
  if (transport !== current || fresh || !requestedThreadId) return;
  if (requestedThreadError) {
    controller.setError(requestedThreadError);
  } else if (controller.error) {
    controller.setError(null);
  }
}

async function startConversation(fresh = false) {
  if (!fresh && requestedThreadId) return;
  const current = transport;
  bootstrapTransport = current;
  try {
    let threadId = fresh ? undefined : mostRecentThreadId();
    if (!threadId) {
      if (!current.createThread) {
        controller.setError(t(M['chat.assistant_dock.no_conversations']));
        return;
      }
      threadId = (await controller.createThread(SINGLE_THREAD_TITLE)).id;
    }
    if (transport !== current || (!fresh && requestedThreadId)) {
      reconcileSupersededStartupError(current, fresh);
      return;
    }
    await controller.openThread(threadId);
  } catch {
    reconcileSupersededStartupError(current, fresh);
  } finally {
    if (bootstrapTransport === current) bootstrapTransport = null;
  }
}

async function retryConversation() {
  controller.setError(null);
  requestedThreadError = null;
  const target = requestedThreadId;
  const currentTransport = transport;
  const currentRegistry = registry;
  if (target) {
    handledRequestedThreadKey = {
      transport: currentTransport,
      registry: currentRegistry,
      threadId: target,
    };
  }
  // Reload first: a failed list must not be mistaken for "no thread yet".
  await controller.loadThreads();
  if (
    target &&
    transport === currentTransport &&
    registry === currentRegistry &&
    requestedThreadId === target
  ) {
    await openRequestedThread(target, currentTransport, currentRegistry, true);
  }
  // Otherwise, a successful load re-arms the single-mode effect below.
}

$effect(() => {
  if (requestedThreadId) return;
  if (conversations !== 'single' && !(openLatest && visible)) return;
  if (
    controller.threadsLoading ||
    controller.activeThreadId ||
    controller.error
  ) {
    return;
  }
  if (bootstrapTransport === transport) return;
  void untrack(() => startConversation());
});

// Focus the composer once the conversation is open and the dock is shown.
$effect(() => {
  if (conversations !== 'single' || !visible || !controller.activeThreadId) {
    return;
  }
  void tick().then(() => composerRef?.focus());
});

// The page asks the assistant (`requestAssistant` from smrt-ui: a "New
// report" button, an empty state): put the prompt in the composer for the
// person to edit and send, never sending it on their behalf. A shell that
// opens this dock first re-dispatches the request from inside it.
$effect(() => {
  if (typeof document === 'undefined') return;
  const take = (event: Event) => {
    const detail = (event as CustomEvent<AssistantRequestDetail>).detail;
    if (event.defaultPrevented || typeof detail?.prompt !== 'string') return;
    event.preventDefault();
    controller.setDraft(detail.prompt);
    void tick().then(() => composerRef?.focus());
  };
  document.addEventListener(ASSISTANT_REQUEST_EVENT, take);
  return () => document.removeEventListener(ASSISTANT_REQUEST_EVENT, take);
});

async function handleClearConversation() {
  closeThreads();
  composerRef?.cancelDictation();
  controller.setError(null);
  await startConversation(true);
}

function resolvedCreateThreadOptions():
  | AssistantCreateThreadOptions
  | undefined {
  return typeof createThreadOptions === 'function'
    ? createThreadOptions()
    : createThreadOptions;
}

async function handleSelectThread(threadId: string) {
  closeThreads();
  // Now, not once the other conversation has loaded.
  if (controller.activeThreadId !== threadId) composerRef?.cancelDictation();
  // openThread() catches internally and records any failure on
  // controller.error (cycle-2 second final finding 2) — never rejects.
  await controller.openThread(threadId);
  if (controller.activeThreadId === threadId) {
    onthreadopen?.(threadId);
  }
}

async function handleCreateThread() {
  // createThread() can still reject (its return value is the thing callers
  // need); catch here so the un-awaited onclick in AssistantThreadList never
  // produces an unhandled rejection. The failure is already recorded on
  // controller.error by createThread itself (cycle-2 second final finding 2).
  closeThreads();
  composerRef?.cancelDictation();
  try {
    const createOpts = resolvedCreateThreadOptions();
    const rawTitle = (
      defaultThreadTitle ||
      createOpts?.contextScope?.label ||
      ''
    )
      .trim()
      .slice(0, 200)
      .trim();
    const title = rawTitle || t(L['chat.assistantdock.new_conversation']);
    const thread = await controller.createThread(title, createOpts);
    await controller.openThread(thread.id);
    if (controller.activeThreadId === thread.id) {
      onthreadopen?.(thread.id);
    }
  } catch {
    // Already surfaced via controller.error.
  }
}

// A structured question's form (`./assistant-question.ts`): the transport
// continues the turn from the values, or they go out as a message. A failure
// is surfaced on the dock and the form stays answerable.
async function handleAnswerQuestion(
  messageId: string,
  question: AssistantQuestion,
  values: AssistantQuestionAnswer,
) {
  try {
    await controller.answerQuestion(messageId, question, values);
  } catch (error) {
    if (noteUnavailable(error)) controller.setError(null);
    else controller.setError(error instanceof Error ? error : String(error));
    // The form learns it failed, so it stays answerable.
    throw error;
  }
}

async function handleSend(
  content: string,
  attachments: AssistantAttachmentRef[],
) {
  // Finding 4 (#2904 review, fresh cycle): controller.send()/doSend()
  // already marks the pendingSend 'failed' and rethrows on a transport
  // error. The pending send owns the inline error and retry. Keep the
  // controller's error for compatibility; the dock suppresses its duplicate.
  // Rethrow so the composer restores the draft without adding another alert.
  try {
    controller.setError(null);
    await controller.send(content, attachments);
    controller.setError(null);
    aiUnavailable = null;
  } catch (error) {
    if (noteUnavailable(error)) controller.setError(null);
    else controller.setError(error instanceof Error ? error : String(error));
    throw error;
  }
}

async function handleUpload(
  files: FileList,
): Promise<AssistantAttachmentRef[]> {
  // Cycle-2 third final: rethrows on failure (mirrors handleSend's pattern)
  // rather than returning [] — the composer's own catch (added alongside
  // this fix) needs the rejection to show its inline per-attempt error;
  // returning [] here would make a failed upload look like a successful
  // empty batch. This handler ALSO records the failure on controller.error
  // so the dock-level banner matches the send path.
  const uploadTransport = transport;
  const uploadEpoch = uploadContextEpoch;
  const isCurrentUpload = () =>
    transport === uploadTransport && uploadContextEpoch === uploadEpoch;
  try {
    const upload = uploadTransport.uploadAttachment;
    if (!upload) {
      throw new Error('AssistantDock: attachment upload is not supported');
    }
    const uploaded: AssistantAttachmentRef[] = [];
    for (const file of Array.from(files)) {
      uploaded.push(await upload.call(uploadTransport, file));
      if (!isCurrentUpload()) return [];
    }
    controller.setError(null);
    return uploaded;
  } catch (error) {
    if (isCurrentUpload()) {
      dockView.setUploadError(error);
    }
    throw error;
  }
}

async function handleConfirmAction(requestId: string) {
  // No idempotencyKey minted here: `applyAction` reuses the key generated
  // once in `previewAction` and stored on the action state, so a retried
  // Confirm click (e.g. after a client-side timeout on a call the server
  // actually completed) dedups against that same attempt instead of
  // re-executing. See `AssistantActionState.idempotencyKey`.
  await controller.applyAction(requestId);
}
</script>

{#snippet assistantText(message: AssistantMessage, streaming: boolean)}
  {@const displayContent = message.role === 'assistant' && isAssistantContentKey(message.contentKey) ? t(message.contentKey) : message.content}
  {#if renderMessage}
    {@render renderMessage({ message, streaming })}
  {:else if message.role === 'assistant' && isAssistantContentKey(message.contentKey)}
    <p class="smrt-assistant-dock__message-content" data-smrt-part="message">{displayContent}</p>
  {:else if messageFormat === 'markdown'}
    <!-- Only the escaping renderer's output is injected (#4505): it escapes
         all input HTML and emits a fixed tag set with checked http(s) hrefs. -->
    <div class="smrt-assistant-dock__message-content smrt-assistant-dock__markdown" data-smrt-part="message">
      {@html renderAssistantMarkdown(message.content)}
    </div>
  {:else}
    <p class="smrt-assistant-dock__message-content" data-smrt-part="message">{displayContent}</p>
  {/if}
{/snippet}

<div class="smrt-assistant-dock__root" data-smrt-component="AssistantDock">
  <div
    class="smrt-assistant-dock__layout"
    data-smrt-part="group"
    data-threads-open={threadsOpen || undefined}
  >
    {#if presentation === 'full' && conversations !== 'single' && threadList}
      <Button
        type="button"
        variant="ghost"
        id={threadsToggleId}
          aria-expanded={threadsOpen}
        aria-controls={threadsId}
        onclick={() => (threadsOpen = !threadsOpen)}
      >
        {t(M['chat.assistant_dock.conversations_toggle'])}
      </Button>

      <div
        class="smrt-assistant-dock__threads"
        data-smrt-part="nav"
        id={threadsId}
        bind:this={threadsEl}
      >
        <AssistantThreadList
          threads={controller.threads}
          activeThreadId={controller.activeThreadId}
          onselect={handleSelectThread}
          oncreate={transport.createThread ? handleCreateThread : undefined}
        />
      </div>
    {/if}

    <div class="smrt-assistant-dock__main" data-smrt-part="body">
      {#if aiUnavailable}
        <AiUnavailableNotice status={aiUnavailable} settingsHref={aiSettingsHref} />
      {/if}
      {#if controller.error && !controller.pendingSends.some((p) => p.status === 'failed' && p.error === controller.error)}
        {@const uploadError = dockView.uploadError}
        <p class="smrt-assistant-dock__error" role="alert">
          {t(M['chat.assistant_dock.error'], {
            message: uploadError === undefined
              ? feedbackText(controller.streamError ?? controller.error, t)
              : ownedFeedbackText(uploadError, t),
          })}
          {#if conversations === 'single' && !controller.activeThreadId}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onclick={retryConversation}
            >
              {t(M['chat.assistant_dock.retry_conversation'])}
            </Button>
          {/if}
        </p>
      {/if}

      {#if controller.run && (presentation === 'controls' || controller.run.state === 'paused')}
        <div class="smrt-assistant-dock__run" data-smrt-part="summary" role="status" aria-live="polite">
          <span>{controller.run.goal}</span>
          {#if controller.run.state === 'running'}
            <Button type="button" size="sm" variant="ghost" onclick={() => controller.pauseRun()}>
              {t(L['chat.assistantdock.pause'])}
            </Button>
          {:else if controller.run.state === 'paused'}
            <Button type="button" size="sm" onclick={() => controller.continueRun()}>
              {t(L['chat.assistantdock.continue'])}
            </Button>
          {:else if controller.run.state === 'waiting' && controller.run.waitingFor}
            <span>{controller.run.waitingFor.label ?? t(L['chat.feedback.waiting'])}</span>
          {/if}
        </div>
      {/if}

      {#if conversations === 'single' && controller.activeThreadId && transport.createThread && controller.messages.length > 0}
        <div class="smrt-assistant-dock__single-actions" data-smrt-part="actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onclick={handleClearConversation}
            aria-label={t(M['chat.assistant_dock.clear_conversation'])}
            title={t(M['chat.assistant_dock.clear_conversation'])}
          >
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <path
                d="M4 6h12M8 6V4.5h4V6m-6.5 0l.7 9.5h7.6L15 6M8.5 9v4m3-4v4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </Button>
        </div>
      {/if}

      {#if contextMode === 'data-surfaces' && controller.surfaces.length === 0 && !pageTools}
        <p class="smrt-assistant-dock__empty" data-smrt-part="empty">
          {t(M['chat.assistant_dock.no_surfaces'])}
        </p>
      {/if}

      <div class="smrt-assistant-dock__scroll" data-smrt-part="body" use:followLatest={`${controller.activeThreadId}:${controller.pendingSends.length}`}>
        {#if presentation === 'full'}
        {#if conversations === 'single'}
          {#if !controller.activeThreadId && !controller.error}
            <div
              class="smrt-assistant-dock__thread-state smrt-assistant-dock__thread-loading"
            data-smrt-part="status"
              role="status"
              aria-label={t(M['chat.assistant_dock.opening_conversation'])}
            >
              <p>{t(M['chat.assistant_dock.opening_conversation'])}</p>
            </div>
          {/if}
        {:else if !controller.activeThreadId && controller.threadsLoading}
          <div
            class="smrt-assistant-dock__thread-state smrt-assistant-dock__thread-loading"
            data-smrt-part="status"
            role="status"
            aria-label={t(M['chat.assistant_dock.loading_conversations'])}
          >
            <p>{t(M['chat.assistant_dock.loading_conversations'])}</p>
          </div>
        {:else if !controller.activeThreadId && !controller.error}
          <section
            class="smrt-assistant-dock__thread-state"
            data-smrt-part="status"
            aria-labelledby={`${threadsId}-empty-title`}
          >
            {#if threadList && controller.threads.length > 0}
              <h2 id={`${threadsId}-empty-title`}>
                {t(M['chat.assistant_dock.choose_conversation'])}
              </h2>
              <p>{t(M['chat.assistant_dock.choose_conversation_hint'])}</p>
              <div class="smrt-assistant-dock__thread-state-actions" data-smrt-part="actions">
                <Button
                  type="button"
                  aria-controls={threadsId}
                  onclick={openThreads}
                >
                  {t(M['chat.assistant_dock.view_conversations'])}
                </Button>
                {#if transport.createThread}
                  <Button type="button" variant="ghost" onclick={handleCreateThread}>
                    {t(M['chat.assistant_dock.start_new_conversation'])}
                  </Button>
                {/if}
              </div>
            {:else if transport.createThread}
              <h2 id={`${threadsId}-empty-title`}>
                {t(M['chat.assistant_dock.start_conversation'])}
              </h2>
              <p>{t(M['chat.assistant_dock.start_conversation_hint'])}</p>
              <Button type="button" onclick={handleCreateThread}>
                {t(M['chat.assistant_dock.start_new_conversation'])}
              </Button>
            {:else}
              <h2 id={`${threadsId}-empty-title`}>
                {t(M['chat.assistant_dock.no_conversations'])}
              </h2>
              <p>{t(M['chat.assistant_dock.no_conversations_hint'])}</p>
            {/if}
          </section>
        {/if}

        {#if controller.activeThreadId && !controller.threadsLoading && !controller.messages.some((message) => message.role === 'user' || message.role === 'tool') && controller.pendingSends.length === 0 && suggestions.length > 0}
          <div class="smrt-assistant-dock__suggestions" data-smrt-part="actions" role="group" aria-label={t(M['chat.assistant_dock.conversation_starters'])}>
            {#each suggestions as suggestion (suggestion.prompt)}
              <Button variant="secondary" disabled={composerDisabled} onclick={() => { void handleSend(suggestion.prompt, []).catch(() => {}); }}>
                {suggestion.label}
              </Button>
            {/each}
          </div>
        {/if}
        <ul class="smrt-assistant-dock__messages" data-smrt-part="list">
          <!-- The approval card says what it is waiting for, and then the outcome. -->
          {#each controller.messages.filter((m) => m.contentKey !== 'chat.feedback.approval_waiting') as message (message.id)}
            {@const ResultComponent = message.role === 'tool' ? toolResultComponent?.(message) : undefined}
            {@const question = message.role === 'assistant' ? assistantQuestionFromMessage(message) : null}
            <li data-role={message.role} data-smrt-part="row">
              {#if ResultComponent}
                <!-- Structured results are cards spanning the thread, not bubbles. -->
                <div class="smrt-assistant-dock__card" data-smrt-part="item">
                  <ResultComponent {message} />
                </div>
              {:else if message.role === 'tool' && message.toolCallData && typeof message.toolCallData === 'object' && 'approval' in message.toolCallData}
                <AssistantApprovalCard
                  approval={(message.toolCallData as { approval: import('../../../assistant-turn-events.js').AssistantApprovalRequest }).approval}
                  threadId={message.threadId}
                  {toolPresentation}
                  {transport}
                  ondecided={() => controller.openThread(message.threadId)}
                />
              {:else}
                <MessageBubble
                  variant={bubbleVariant(message.role)}
                  own={message.role === 'user'}
                >
                  {#snippet children()}
                    {#if message.role === 'assistant'}
                      {@render assistantText(message, false)}
                    {:else}
                      <p class="smrt-assistant-dock__message-content">{toolMessageContent(message)}</p>
                    {/if}
                  {#if message.attachments && message.attachments.length > 0}
                    <ul
                      class="smrt-assistant-dock__attachments"
                      data-smrt-part="list"
                      aria-label={t(M['chat.assistant_dock.attachments'])}
                    >
                      {#each message.attachments as attachment (attachment.id)}
                        {@const href = safeAttachmentHref(attachment.url)}
                        <li class="smrt-assistant-dock__attachment" data-smrt-part="item">
                          {#if href}
                            <a
                              {href}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="smrt-assistant-dock__attachment-link"
                              data-smrt-part="action"
                            >
                              {attachment.name}
                            </a>
                          {:else}
                            <span class="smrt-assistant-dock__attachment-name" data-smrt-part="title">
                              {attachment.name}
                            </span>
                          {/if}
                          {#if attachment.size !== undefined}
                            <span class="smrt-assistant-dock__attachment-size" data-smrt-part="meta">
                              {formatAttachmentSize(attachment.size, i18n.locale)}
                            </span>
                          {/if}
                        </li>
                      {/each}
                    </ul>
                  {/if}
                  {/snippet}
                </MessageBubble>
              {/if}
              {#if question}
                <div class="smrt-assistant-dock__card" data-smrt-part="item">
                  <AssistantQuestionForm
                    {question}
                    answered={controller.answeredQuestions[`${message.id}:${question.id}`] ?? null}
                    autofocus={message.id === controller.messages.at(-1)?.id}
                    onsubmit={(values) => handleAnswerQuestion(message.id, question, values)}
                  />
                </div>
              {/if}
              {#if toolPresentation !== 'generic' && toolCall && message.toolCallData != null}
                <!-- A host's cards (a report preview, an offer) span the thread
                     under the message's text bubble. -->
                <div class="smrt-assistant-dock__card smrt-assistant-dock__tool-call" data-smrt-part="panel">
                  {@render toolCall(message)}
                </div>
              {/if}
            </li>
          {/each}
        </ul>

        {#if controller.streamingText}
          <div
            class="smrt-assistant-dock__streaming"
            data-smrt-part="status"
            aria-label={t(M['chat.assistant_dock.reply_in_progress'])}
          >
            <MessageBubble variant="agent" own={false}>
              {#snippet children()}
                {@render assistantText(
                  {
                    id: 'assistant-dock-streaming',
                    threadId: controller.activeThreadId ?? '',
                    role: 'assistant',
                    content: controller.streamingText,
                    createdAt: '',
                  },
                  true,
                )}
              {/snippet}
            </MessageBubble>
          </div>
        {/if}

        {/if}

        {#each controller.toolRequests.filter((r) => r.status === 'waiting') as request (request.id)}
          <div class="smrt-assistant-dock__tool-request" data-smrt-part="panel" role="group" aria-label={t(M['chat.assistant_dock.tool_request_title'])}>
            <p class="smrt-assistant-dock__tool-request-title" data-smrt-part="title">
              {t(M['chat.assistant_dock.tool_request_title'])}
            </p>
            <p class="smrt-assistant-dock__tool-request-description">{toolPresentation === 'generic' ? t(M['chat.assistant_dock.review_action']) : request.description || request.name}</p>
            {#if request.effect === 'destructive'}
              <p class="smrt-assistant-dock__tool-request-warning" data-smrt-part="description">
                {t(M['chat.assistant_dock.tool_request_destructive'])}
              </p>
            {/if}
            {#if toolPresentation !== 'generic'}
            <details class="smrt-assistant-dock__tool-request-details">
              <summary>{t(M['chat.assistant_dock.tool_request_details'])}</summary>
              <pre>{formatToolArgs(request.args)}</pre>
            </details>
            {/if}
            <div class="smrt-assistant-dock__tool-request-actions">
              <Button type="button" size="sm" onclick={() => controller.approveToolRequest(request.id)}>
                {t(M['chat.assistant_dock.tool_request_allow'])}
              </Button>
              <Button type="button" size="sm" variant="ghost" onclick={() => controller.declineToolRequest(request.id)}>
                {t(M['chat.assistant_dock.tool_request_decline'])}
              </Button>
            </div>
          </div>
        {/each}

        <AssistantChoiceCards
          choices={controller.choices}
          onchoose={(setId, optionId) => void controller.chooseOption(setId, optionId)}
          ondismiss={(setId) => controller.dismissChoices(setId)}
          onpreview={(setId, optionId) => void controller.previewOption(setId, optionId)}
          oncommit={(setId) => void controller.commitOption(setId)}
          oncancel={(setId) => controller.cancelChoices(setId)}
        />

        {#if controller.actions.size > 0}
          <ul class="smrt-assistant-dock__actions" data-smrt-part="actions">
            {#each [...controller.actions.entries()] as [requestId, action] (requestId)}
              <li>
                <ToolCallDisplay
                  toolCall={{
                    toolName: action.request.actionId,
                    toolCallId: requestId,
                    status: toolCallStatusForAction(action.status),
                    error: action.error,
                  }}
                  actionResult={action.applyResult ??
                    // Finding 3 (#2904 review, fresh cycle): only surface the
                    // preview result — and its live Confirm/Reject — while the
                    // action is actually AWAITING confirmation. Once Confirm
                    // has been clicked ('applying'), the preview's phase:
                    // 'preview' result must stop rendering those buttons; the
                    // toolCall.status 'running' mapping above shows the
                    // existing spinner/"Executing..." state instead.
                    (action.status === 'previewed'
                      ? action.previewResult
                      : undefined)}
                  onconfirmaction={() => handleConfirmAction(requestId)}
                  onrejectaction={() => controller.rejectAction(requestId)}
                />
                {#if action.outcomeUnknown}
                  <!-- #2990: no decision was reached, so the change may have
                       landed. Reject is withdrawn (ToolCallDisplay only
                       offers it for a live preview); the only affordance is a
                       same-key retry. -->
                  <div class="smrt-assistant-dock__action-unknown" data-smrt-part="status" role="status">
                    <p>{t(M['chat.assistant_dock.action_outcome_unknown'])}</p>
                    <Button
                      type="button"
                      size="sm"
                      disabled={action.status === 'applying'}
                      onclick={() => handleConfirmAction(requestId)}
                    >
                      {t(M['chat.assistant_dock.action_check_again'])}
                    </Button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if controller.pendingSends.some((p) => p.status === 'stale')}
          <div class="smrt-assistant-dock__stale" data-smrt-part="status">
            <p>{t(M['chat.assistant_dock.taking_longer'])}</p>
            {#each controller.pendingSends.filter((p) => p.status === 'stale') as pending (pending.clientRequestId)}
              <Button
                type="button"
                size="sm"
                onclick={() => controller.retry(pending.clientRequestId)}
              >
                {t(M['chat.assistant_dock.retry'], { content: pending.content })}
              </Button>
            {/each}
          </div>
        {/if}

        {#if controller.pendingSends.some((p) => p.status === 'failed')}
          <!-- Finding 4 (#2904 review, fresh cycle): a send that failed
               transport-side previously had no visible representation at
               all — only 'stale' rendered above. retry(clientRequestId)
               already exists and reuses the same id, so it's the same
               affordance as the stale case. -->
          <div class="smrt-assistant-dock__failed">
            {#each controller.pendingSends.filter((p) => p.status === 'failed') as pending (pending.clientRequestId)}
              <p role="alert">{pending.streamError ? feedbackText(pending.streamError, t) : pending.stockHttpStatus !== undefined ? t(L['chat.route_feedback.request_failed_status'], { status: pending.stockHttpStatus }) : pending.error ?? t(M['chat.assistant_dock.send_failed'])}</p>
              <Button
                type="button"
                size="sm"
                onclick={() => controller.retry(pending.clientRequestId)}
              >
                {t(M['chat.assistant_dock.retry'], { content: pending.content })}
              </Button>
            {/each}
          </div>
        {/if}
      </div>

      {#if controller.status.state === 'working' || (controller.status.state === 'idle' && controller.status.label)}
        <div class="smrt-assistant-dock__status" role="status" aria-live="polite">
          <span class="smrt-assistant-dock__status-label">{formatAssistantDockStatus(controller.status, t, i18n.locale, i18n.hasMessage)}</span>
          {#if controller.workflowRun?.status === 'stopped'}
            <Button type="button" size="sm" variant="ghost" onclick={() => controller.resumeWorkflowRun()}>{t(M['chat.assistant_dock.resume_workflow'])}</Button>
          {/if}
          {#if controller.status.cancellable}
            <Button type="button" size="sm" variant="ghost" onclick={() => controller.cancel()}>
              {t(M['chat.assistant_dock.stop'])}
            </Button>
          {/if}
        </div>
      {/if}

      {#if presentation === 'full'}
      <div class="smrt-assistant-dock__composer" data-smrt-part="panel">
        {#if controller.models.length > 0}
          <div class="smrt-assistant-dock__composer-header" data-smrt-part="header">
            <ModelPicker
              models={controller.models}
              value={controller.selectedModel ?? controller.models[0].id}
              onchange={(modelId) => controller.setSelectedModel(modelId)}
            />
          </div>
        {/if}
        {#key uploadContextEpoch}
          <AssistantComposer
            bind:this={composerRef}
            bind:value={
              () => controller.draft, (text) => controller.setDraft(text)
            }
            onsend={handleSend}
            showSendError={false}
            onupload={transport.uploadAttachment ? handleUpload : undefined}
            disabled={!controller.activeThreadId || composerDisabled}
            placeholder={composerPlaceholder}
            {dictation}
            dictationScope={JSON.stringify([
              visible,
              controller.activeThreadId,
              currentHref,
            ])}
            {ondictationstart}
            {transcribe}
            {dictationMode}
            {handsFreeCapture}
            {handsFreeVad}
            {sendOnPause}
            {sendOnPauseMs}
            {speaking}
          />
        {/key}
      </div>
      {/if}
    </div>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  /* #3000: the dock sizes itself against its own container (a shell dock
  * edge can be ~250px wide) rather than the viewport. A container cannot
  * query itself, so the flex layout lives on an inner wrapper. */
  .smrt-assistant-dock__root {
    container-type: inline-size;
    height: 100%;
    min-height: 0;
  }
  .smrt-assistant-dock__layout {
    display: flex;
    height: 100%;
    min-height: 0;
  }
  .smrt-assistant-dock__status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.35rem 0.75rem;
  }
  .smrt-assistant-dock__run {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.35rem 0.75rem;
  }
  .smrt-assistant-dock__tool-request {
    margin: 0.5rem 0;
    padding: 0.75rem;
  }
  .smrt-assistant-dock__tool-request p {
    margin: 0 0 0.4rem;
  }
  .smrt-assistant-dock__tool-request-details pre {
    max-height: 10rem;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .smrt-assistant-dock__tool-request-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .smrt-assistant-dock__threads {
    display: flex;
    flex-shrink: 0;
    min-height: 0;
    /* A long thread title must not squeeze the conversation (titles clip). */
    max-width: min(16rem, 40%);
    min-width: 0;
  }
  .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]) {
    display: none;
  }
  @container (max-width: 479px) {
    .smrt-assistant-dock__layout {
      flex-direction: column;
    }
    .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]) {
      display: flex;
      justify-content: flex-start;
      align-items: center;
      gap: var(--smrt-spacing-2);
      flex-shrink: 0;
      width: 100%;
      min-height: 44px;
      padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
      cursor: pointer;
    }
    .smrt-assistant-dock__threads {
      display: none;
    }
    .smrt-assistant-dock__layout[data-threads-open] .smrt-assistant-dock__threads {
      display: flex;
      max-width: none;
      max-height: 40%;
    }
    .smrt-assistant-dock__threads > :global([data-smrt-component="AssistantThreadList"]) {
      flex: 1;
      min-width: 0;
    }
    .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]::before) {
      content: '▸' / '';
    }
    .smrt-assistant-dock__root .smrt-assistant-dock__layout[data-threads-open] > :global([data-smrt-component="Button"]::before) {
      content: '▾' / '';
    }
  }
  .smrt-assistant-dock__main {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .smrt-assistant-dock__empty {
    margin: 0;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__scroll {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3);
    min-height: 0;
  }
  .smrt-assistant-dock__suggestions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__messages {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
  }
  /* Narrow-dock friendly bubbles: the user's message sits right, the
  * assistant's left, each at most ~85% of the thread width in calm tokens. */
  .smrt-assistant-dock__messages > li {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .smrt-assistant-dock__messages > li :global([data-smrt-component="MessageBubble"]),
  .smrt-assistant-dock__streaming :global([data-smrt-component="MessageBubble"]) {
    max-width: 85%;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    overflow-wrap: anywhere;
  }
  .smrt-assistant-dock__messages > li[data-role='user'] :global([data-smrt-component="MessageBubble"]),
  .smrt-assistant-dock__messages > li[data-role='user'] :global(.smrt-message-bubble__own) {
    align-self: flex-end;
  }
  .smrt-assistant-dock__messages > li:not([data-role='user']) :global(.smrt-message-bubble__agent),
  .smrt-assistant-dock__streaming :global(.smrt-message-bubble__agent) {
    align-self: flex-start;
  }
  .smrt-assistant-dock__streaming {
    display: flex;
    flex-direction: column;
  }
  .smrt-assistant-dock__thread-state {
    flex: 1;
    min-height: 10rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-5);
  }
  .smrt-assistant-dock__thread-state h2,
  .smrt-assistant-dock__thread-state p {
    margin: 0;
  }
  .smrt-assistant-dock__thread-state p {
    max-width: 28rem;
  }
  .smrt-assistant-dock__thread-state-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__thread-loading {
    min-height: 4rem;
  }
  /* Structured cards (results, questions, a host's previews) use the full
  * thread width; the components inside draw their own card surface. */
  .smrt-assistant-dock__card {
    align-self: stretch;
    inline-size: 100%;
    min-inline-size: 0;
    margin-top: var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__message-content {
    margin: 0;
    white-space: pre-wrap;
  }
  /* Markdown answers (#4505): block spacing comes from the elements, and the
  rendered HTML is not scoped, so its rules are :global under the wrapper. */
  .smrt-assistant-dock__markdown {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .smrt-assistant-dock__markdown :global(:is(p, ul, ol, pre, h1, h2, h3)) {
    margin: 0 0 var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__markdown :global(:is(p, ul, ol, pre, h1, h2, h3):last-child) {
    margin-bottom: 0;
  }
  .smrt-assistant-dock__markdown :global(:is(ul, ol)) {
    padding-inline-start: 1.25em;
  }
  .smrt-assistant-dock__markdown :global(table) {
    display: block;
    overflow-x: auto;
  }
  .smrt-assistant-dock__markdown :global(:is(th, td)) {
    padding: 0.15em 0.5em;
  }
  .smrt-assistant-dock__markdown :global(pre) {
    overflow-x: auto;
    white-space: pre;
    padding: var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__attachments {
    list-style: none;
    margin: var(--smrt-spacing-2) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
  }
  .smrt-assistant-dock__attachment {
    display: flex;
    align-items: baseline;
    gap: var(--smrt-spacing-1);
  }
  .smrt-assistant-dock__attachment-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-assistant-dock__actions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__action-unknown {
    margin-top: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__action-unknown p {
    margin: 0 0 var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__stale {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__stale p {
    margin: 0 0 var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__failed {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__failed p {
    margin: 0 0 var(--smrt-spacing-2);
  }
  .smrt-assistant-dock__error {
    margin: 0;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-assistant-dock__single-actions {
    display: flex;
    justify-content: flex-end;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2) 0;
  }
  .smrt-assistant-dock__composer-header {
    padding: 0 var(--smrt-spacing-2);
    padding-top: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  /* #3000: the dock sizes itself against its own container (a shell dock
  * edge can be ~250px wide) rather than the viewport. A container cannot
  * query itself, so the flex layout lives on an inner wrapper. */
  .smrt-assistant-dock__root {
    font-family: var(--smrt-font-family, system-ui, sans-serif);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-assistant-dock__status {
    border-top: var(--smrt-hairline);
    font-size: var(--smrt-typography-body-medium-size, 0.85rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-assistant-dock__run {
    border-bottom: var(--smrt-hairline);
    font-size: var(--smrt-typography-body-medium-size, 0.85rem);
  }
  .smrt-assistant-dock__tool-request {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface-container);
  }
  .smrt-assistant-dock__tool-request-title {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-assistant-dock__tool-request-warning {
    color: var(--smrt-color-error);
  }
  .smrt-assistant-dock__tool-request-details pre {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  @container (max-width: 479px) {
    .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]) {
      border: none;
      border-bottom: var(--smrt-hairline);
      background: var(--smrt-color-surface-container-low);
      color: var(--smrt-color-on-surface);
      font: var(--smrt-typography-label-large-font, 500 0.875rem/1.25 sans-serif);
      font-family: inherit;
      border-radius: 0;
      text-align: start;
    }
    .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]::before) {
      color: var(--smrt-color-on-surface-variant);
    }
    .smrt-assistant-dock__root .smrt-assistant-dock__layout > :global([data-smrt-component="Button"]:focus-visible) {
      outline: 2px solid var(--smrt-color-primary);
      outline-offset: -2px;
    }
    .smrt-assistant-dock__layout[data-threads-open] .smrt-assistant-dock__threads {
      border-bottom: var(--smrt-hairline);
    }
    .smrt-assistant-dock__threads > :global([data-smrt-component="AssistantThreadList"]) {
      border-inline-end: none;
    }
  }
  .smrt-assistant-dock__empty {
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-container-low);
    border-bottom: var(--smrt-hairline);
  }
  .smrt-assistant-dock__messages > li :global([data-smrt-component="MessageBubble"]),
  .smrt-assistant-dock__streaming :global([data-smrt-component="MessageBubble"]) {
    border-radius: var(--smrt-radius-large);
  }
  .smrt-assistant-dock__messages > li[data-role='user'] :global([data-smrt-component="MessageBubble"]),
  .smrt-assistant-dock__messages > li[data-role='user'] :global(.smrt-message-bubble__own) {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    border-radius: var(--smrt-radius-large);
  }
  .smrt-assistant-dock__messages > li:not([data-role='user']) :global(.smrt-message-bubble__agent),
  .smrt-assistant-dock__streaming :global(.smrt-message-bubble__agent) {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
    border-inline-start: none;
    border-radius: var(--smrt-radius-large);
  }
  .smrt-assistant-dock__thread-state {
    color: var(--smrt-color-on-surface-variant);
    text-align: center;
  }
  .smrt-assistant-dock__thread-state h2 {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-medium-font, 600 1rem/1.4 sans-serif);
  }
  .smrt-assistant-dock__thread-state p {
    font: var(--smrt-typography-body-medium-font, 0.875rem/1.5 sans-serif);
  }
  .smrt-assistant-dock__markdown :global(:is(h1, h2, h3)) {
    font-size: 1em;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    line-height: inherit;
  }
  .smrt-assistant-dock__markdown :global(h1) {
    font-size: 1.15em;
  }
  .smrt-assistant-dock__markdown :global(code) {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: 0.9em;
  }
  .smrt-assistant-dock__markdown :global(pre) {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-assistant-dock__markdown :global(a) {
    color: inherit;
    text-decoration: underline;
  }
  .smrt-assistant-dock__attachment {
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  .smrt-assistant-dock__attachment-link {
    color: inherit;
    text-decoration: underline;
  }
  .smrt-assistant-dock__attachment-size {
    opacity: 0.75;
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
  }
  .smrt-assistant-dock__action-unknown {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-tertiary-container);
    color: var(--smrt-color-on-tertiary-container);
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  .smrt-assistant-dock__stale {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-tertiary-container);
    color: var(--smrt-color-on-tertiary-container);
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  .smrt-assistant-dock__failed {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  .smrt-assistant-dock__error {
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
    color: var(--smrt-color-on-error-container);
    background: var(--smrt-color-error-container);
    border-bottom: var(--smrt-hairline);
  }
  .smrt-assistant-dock__markdown :global(table) {
    border-collapse: collapse;
  }
  .smrt-assistant-dock__markdown :global(:is(th, td)) {
    border: 1px solid currentColor;
    text-align: start;
  }
}
</style>
