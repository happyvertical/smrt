// One assistant turn: the bounded tool-calling loop.
//
//   owner text -> model -> tool calls -> (policy) -> results -> model -> ...
//
// Rules, each tested:
//  - The model is offered exactly `toolsFor(principal)` minus a short deny
//    list (`approval_decide`: the assistant must never decide its own
//    approvals). A call to anything not offered is refused before dispatch,
//    and `callTool` authorizes again (the one policy, shared with /mcp).
//  - Calls run one at a time, in order. A risky call becomes an Approval and
//    the turn is HELD (`holdForUser`) until the owner decides; the model sees
//    only the outcome. Nothing here can set the engine's `approved` flag.
//  - Bounded: max steps, max tokens, per-call and per-turn timeouts, a cap on
//    calls per step and on result size. Client disconnect aborts everything.
import type { AIMessage, AITool, AIToolCall } from '@happyvertical/ai';
import { AssistantTurnRun } from '@happyvertical/smrt-chat';
import {
  AiRunTrackingDisabledError,
  toProviderToolSchema,
} from '@happyvertical/smrt-core';
import type { TurnEvent, TurnStop } from '../../assistant/events.ts';
import { isModelReviewTool } from '../../assistant/model-review.ts';
import {
  reportPresentation,
  toolSummary,
} from '../../assistant/tool-summary.ts';
import type { AssistantThread } from '../../objects/AssistantThread.ts';
import { GET_APPEARANCE_TOOL, SET_APPEARANCE_TOOL } from '../appearance.ts';
import { approvalStatuses, getApprovalView } from '../approvals.ts';
import type { CatalogResponse, CatalogTool } from '../catalog.ts';
import { getShellDb } from '../host.ts';
import { PolicyError, type Principal } from '../owner.ts';
import { ownerText } from '../owner-text.ts';
import { callTool, toolsFor } from '../policy.ts';
import { type CallScope, LIVE_SCOPE, type Target } from '../target.ts';
import { describeModelError } from './diagnostics.ts';
import {
  ASSISTANT_TURN_DEFINITION_KEY,
  BLANK_SETUP_CONTEXT,
  composeSystemPrompt,
  packagedGuidance,
  resolveAssistantPrompt,
  turnInput,
} from './guidance.ts';
import { type HoldOutcome, holdForUser } from './hold.ts';
import {
  type AssistantModel,
  isTrackedAssistantModel,
  ModelFailure,
  type ModelToolCall,
} from './model.ts';
import { assistantMode, type ModeContext, STRUCTURAL_TOOLS } from './scope.ts';
import {
  appendMessage,
  historyFor,
  isFirstSetupTurn,
  threadApprovalIds,
} from './threads.ts';

export interface TurnLimits {
  /** Model rounds per turn. */
  maxSteps: number;
  /** Output tokens asked of each model call. */
  maxTokensPerCall: number;
  /** Tokens the whole turn may use (as the provider reports them). */
  maxTotalTokens: number;
  /** Calls honored from one model reply; the rest are refused. */
  maxToolCallsPerStep: number;
  /** One model call. */
  modelTimeoutMs: number;
  /** Model and tool time of the whole turn (waiting for the owner excluded). */
  turnTimeoutMs: number;
  /** How long a turn waits on one approval. */
  holdTimeoutMs: number;
  /** A tool result is cut to this many characters before the model sees it. */
  toolResultChars: number;
}

export const DEFAULT_LIMITS: TurnLimits = {
  maxSteps: 8,
  maxTokensPerCall: 2048,
  maxTotalTokens: 60_000,
  maxToolCallsPerStep: 4,
  modelTimeoutMs: 60_000,
  turnTimeoutMs: 180_000,
  holdTimeoutMs: 15 * 60_000,
  toolResultChars: 12_000,
};

/** Tools the assistant never gets, even though the owner's `/mcp` has them. */
export const ASSISTANT_DENIED_TOOLS: ReadonlySet<string> = new Set([
  'approval_decide',
  GET_APPEARANCE_TOOL,
  SET_APPEARANCE_TOOL,
  // History is the owner's (changes waiting): undo and clean up are theirs.
  'app_undo',
  'app_undoto',
  'app_cleanup',
]);

const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The tools offered to the model: the owner's allow-list minus the deny list,
 * for the copies `scope` names (see scope.ts).
 */
export async function assistantTools(
  principal: Principal,
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogTool[]> {
  return (await toolsFor(principal, scope)).filter(
    (t) => TOOL_NAME.test(t.name) && !ASSISTANT_DENIED_TOOLS.has(t.name),
  );
}

function toAiTool(tool: CatalogTool): AITool {
  return {
    type: 'function',
    function: {
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      // Providers accept a narrower JSON Schema than MCP: core prepares it.
      parameters: toProviderToolSchema(tool.inputSchema),
    },
  };
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)} [cut]` : text;
}

function textOf(response: CatalogResponse): string {
  const c = response.content;
  if (Array.isArray(c)) {
    const parts = c
      .map((p) =>
        p &&
        typeof p === 'object' &&
        typeof (p as { text?: unknown }).text === 'string'
          ? (p as { text: string }).text
          : JSON.stringify(p),
      )
      .join('\n');
    if (parts) return parts;
  }
  if (typeof c === 'string') return c;
  return JSON.stringify(response.structuredContent ?? c ?? null);
}

interface Pending {
  approvalId: string;
  summary: string;
  preview: unknown;
}

/**
 * The approval this call created, if any. Only the out-of-band marker set by
 * `dispatchTool` counts: a tool result whose text or JSON merely looks like
 * `pending_approval` (stored record text, a method's return value) is data.
 * The card and the hold use the stored Approval, not the model-visible text.
 */
async function pendingOf(response: CatalogResponse): Promise<Pending | null> {
  if (!response.pending) return null;
  const row = await getApprovalView(response.pending.approvalId);
  if (row?.status !== 'pending') return null;
  return { approvalId: row.id, summary: row.summary, preview: row.preview };
}

/** `Name/code` of an error, never its message. */
function classAndCode(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as { code?: unknown }).code;
  return `${error.name}${typeof code === 'string' ? `/${code}` : ''}`;
}

function oneLine(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Keep provider continuation data private to replay and strip extra fields. */
function modelReviewCall(
  call: ModelToolCall,
  raw: AIToolCall | undefined,
): AIToolCall {
  const thinkingBlocks = raw?.thinkingBlocks?.map((block) =>
    block.type === 'thinking'
      ? {
          type: 'thinking' as const,
          thinking: block.thinking,
          signature: block.signature,
        }
      : { type: 'redacted_thinking' as const, data: block.data },
  );
  return {
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: '{}' },
    ...(raw?.thoughtSignature
      ? { thoughtSignature: raw.thoughtSignature }
      : {}),
    ...(thinkingBlocks?.length ? { thinkingBlocks } : {}),
  };
}

export interface RunTurnOptions {
  principal: Principal;
  thread: AssistantThread;
  text: string;
  model: AssistantModel;
  signal: AbortSignal;
  emit(event: TurnEvent): void;
  limits?: Partial<TurnLimits>;
  desktopModelTools?: boolean;
  /** Tests substitute the hold; production waits on the approval bus. */
  hold?: typeof holdForUser;
}

interface CallOutcome {
  /** What the model is told. */
  content: string;
  ok: boolean;
  summary: string;
  approvalId?: string;
  report?: ReturnType<typeof reportPresentation>;
  reportFailure?: CatalogResponse['reportFailure'];
  modelReviewId?: string;
  reviewReplayArgs?: string;
  /** Which copy the call acted on, when a draft is open. */
  copy?: Target;
  /** Stop the turn after this call (an approval left undecided / aborted). */
  stop?: TurnStop;
}

/**
 * The decided approvals of the thread's turns, for the turn run: an approval
 * applied, or approved and failed to apply, was approved; a denied one was
 * refused. Pending and expired ones are not decisions. Their statuses are
 * read in one batched lookup; the turn run records only the decisions it
 * has not recorded yet.
 */
async function threadDecisions(
  threadId: string,
): Promise<Array<{ approvalId: string; status: 'approved' | 'refused' }>> {
  const decided: Array<{ approvalId: string; status: 'approved' | 'refused' }> =
    [];
  const ids = await threadApprovalIds(threadId);
  const statuses = await approvalStatuses(ids);
  for (const approvalId of ids) {
    const status = statuses.get(approvalId);
    if (status === 'approved' || status === 'failed') {
      decided.push({ approvalId, status: 'approved' });
    } else if (status === 'denied') {
      decided.push({ approvalId, status: 'refused' });
    }
  }
  return decided;
}

/** Run one turn to its end. Never throws for model, tool or abort failures. */
export async function runTurn(options: RunTurnOptions): Promise<TurnStop> {
  const { principal, thread, emit, signal } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const hold = options.hold ?? holdForUser;
  async function turnMode() {
    const mode = await assistantMode(principal);
    return options.desktopModelTools
      ? { ...mode, scope: { ...mode.scope, desktopModelTools: true as const } }
      : mode;
  }
  let activeMs = 0;
  let tokens = 0;

  const setup = await isFirstSetupTurn(principal, thread);
  const userMessage = await appendMessage(thread, {
    role: 'user',
    content: options.text,
  });
  const history: AIMessage[] = await historyFor(thread.id as string);

  // The system guidance is the registered prompt, layers and overrides
  // included; a database that cannot resolve it keeps the packaged text. A
  // tracked model makes the turn an AI run on the shell database (#5005): its
  // calls are calls of the run, tool use and approvals are events, and the
  // messages are referenced, never copied.
  let guidance: string | null = null;
  let model: AssistantModel = options.model;
  let run: AssistantTurnRun | null = null;
  try {
    const db = await getShellDb();
    const prompt = await resolveAssistantPrompt({
      db,
      tenantId: principal.tenantId,
    });
    guidance = prompt.text;
    if (isTrackedAssistantModel(options.model)) {
      run = await AssistantTurnRun.open(
        {
          tracked: options.model.tracked,
          prompt,
          definitionKey: ASSISTANT_TURN_DEFINITION_KEY,
          messageRefPrefix: 'assistant-message',
          threadId: String(thread.id),
          // A hold that timed out ends its turn with the approval pending;
          // the decision made later is recorded in the next turn's run.
          // The thread's own messages name its approvals; the approval
          // store is read only while one of them still waits.
          decisions: {
            asked: () => threadApprovalIds(String(thread.id)),
            decided: () => threadDecisions(String(thread.id)),
          },
        },
        { originMessageId: String(userMessage.id) },
      );
      model = options.model.bind(prompt, run.context);
    }
  } catch (error) {
    if (error instanceof AiRunTrackingDisabledError) {
      emit({
        type: 'error',
        code: 'ai_tracking_disabled',
        message:
          'The assistant is unavailable: AI usage tracking is turned off.',
      });
      emit({ type: 'done', stop: 'error' });
      return 'error';
    }
    if (isTrackedAssistantModel(options.model)) throw error;
  }

  // The mode of the last structural change made while a draft was open: the
  // turn ends by telling the person which copy it was.
  let changedIn: ModeContext | null = null;
  const finish = async (stop: TurnStop): Promise<TurnStop> => {
    // A turn that made changes ends in the "N changes waiting" block, drawn
    // from the live changes state (never from what was true when it was sent).
    if (changedIn) {
      changedIn = null;
      emit({ type: 'changes_block' });
      await appendMessage(thread, {
        role: 'assistant',
        content: '',
        meta: { block: 'changes' },
      });
    }
    emit({ type: 'done', stop });
    await run?.finish(
      stop === 'aborted' ? 'cancelled' : stop === 'error' ? 'failed' : 'done',
    );
    return stop;
  };

  const execute = async (
    call: ModelToolCall,
    offered: Map<string, CatalogTool>,
  ): Promise<CallOutcome> => {
    emit({
      type: 'tool_call',
      id: call.id,
      name: call.name,
      args: isModelReviewTool(call.name) ? '{}' : cut(call.arguments, 400),
    });
    await run?.step({
      type: 'tool_call',
      slug: call.name,
      callId: call.id,
      location: 'server',
    });
    let args: Record<string, unknown>;
    try {
      const parsed = call.arguments.trim() ? JSON.parse(call.arguments) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('not an object');
      args = parsed as Record<string, unknown>;
    } catch {
      return refuse('The arguments were not a JSON object. Nothing was run.');
    }
    // Which copies this call acts on, resolved NOW (a draft started earlier in
    // this turn already counts) and passed down explicitly.
    const mode = await turnMode();
    // Offer gate: only what was offered, re-checked against a fresh listing
    // (the catalog changes with the app) and the deny list.
    if (
      !offered.has(call.name) ||
      ASSISTANT_DENIED_TOOLS.has(call.name) ||
      !(await assistantTools(principal, mode.scope)).some(
        (t) => t.name === call.name,
      )
    )
      return refuse(`There is no tool named ${call.name}. Nothing was run.`);
    let response: CatalogResponse;
    const started = Date.now();
    try {
      // Execution gate: callTool authorizes again (owner, catalog).
      response = await callTool(principal, call.name, args, mode.scope);
    } catch (error) {
      activeMs += Date.now() - started;
      if (error instanceof PolicyError) return refuse(error.message);
      const message =
        error instanceof Error
          ? oneLine(ownerText(error.message, 'assistant tool'), 300)
          : 'it failed';
      return {
        ok: false,
        summary: message,
        content: JSON.stringify({ error: message }),
      };
    }
    activeMs += Date.now() - started;
    const pending = await pendingOf(response);
    if (!pending) {
      const text = cut(textOf(response), limits.toolResultChars);
      const ok = response.isError !== true;
      const structural = STRUCTURAL_TOOLS.has(call.name);
      const copy: Target | undefined = undefined;
      if (ok && structural) changedIn = mode;
      // The model is told structure only waits, so it can say so.
      const where =
        ok && structural
          ? '[Recorded as a change waiting; the live app is unchanged. The owner sees Review and Apply under your reply, so do not mention applying or waiting.] '
          : '';
      return {
        ok,
        summary: toolSummary(
          call.name,
          call.name === 'app_runreport' ? response : text,
          ok,
        ),
        report: reportPresentation(call.name, response, ok),
        reportFailure: response.reportFailure,
        modelReviewId: response.modelReviewId,
        // A proposal ID can only be issued after the tool validates the model
        // against the current settings. Preserve that input for this provider
        // turn while the stored record and UI keep the redacted arguments.
        ...(response.modelReviewId && typeof args.model === 'string'
          ? { reviewReplayArgs: JSON.stringify({ model: args.model }) }
          : {}),
        content: `${where}${text}`,
        ...(copy ? { copy } : {}),
      };
    }
    emit({
      type: 'approval_required',
      id: call.id,
      name: call.name,
      approvalId: pending.approvalId,
      summary: pending.summary,
      preview: pending.preview,
    });
    await run?.approvalRequested(
      {
        id: pending.approvalId,
        tool: call.name,
        callId: call.id,
        summary: pending.summary,
      },
      call.id,
    );
    const outcome: HoldOutcome = await hold(pending.approvalId, {
      signal,
      timeoutMs: limits.holdTimeoutMs,
    });
    if (outcome.status === 'approved' || outcome.status === 'denied') {
      await run?.approvalDecided(
        pending.approvalId,
        outcome.status === 'approved' ? 'approved' : 'refused',
      );
    }
    return decided(call, pending, outcome);
  };

  const refuse = (message: string): CallOutcome => ({
    ok: false,
    summary: message,
    content: JSON.stringify({ error: message }),
  });

  const decided = (
    call: ModelToolCall,
    pending: Pending,
    outcome: HoldOutcome,
  ): CallOutcome => {
    const base = { approvalId: pending.approvalId };
    if (outcome.status === 'approved') {
      emit({
        type: 'approval_decided',
        id: call.id,
        approvalId: pending.approvalId,
        status: 'approved',
      });
      const text = cut(
        JSON.stringify({
          status: 'approved',
          note: 'The owner approved this and it was applied.',
          result: outcome.result,
        }),
        limits.toolResultChars,
      );
      return {
        ...base,
        ok: true,
        summary: 'Approved and applied',
        content: text,
      };
    }
    if (outcome.status === 'denied') {
      emit({
        type: 'approval_decided',
        id: call.id,
        approvalId: pending.approvalId,
        status: 'denied',
      });
      return {
        ...base,
        ok: false,
        summary: 'Denied by you',
        content: JSON.stringify({
          status: 'denied',
          note: 'The owner denied this. It was NOT applied. Do not retry it unless they ask again.',
        }),
      };
    }
    if (outcome.status === 'failed') {
      emit({
        type: 'approval_decided',
        id: call.id,
        approvalId: pending.approvalId,
        status: 'failed',
      });
      return {
        ...base,
        ok: false,
        summary: 'Approved, but it failed',
        content: JSON.stringify({
          status: 'failed',
          error: oneLine(outcome.error, 300),
        }),
      };
    }
    if (outcome.status === 'timeout')
      emit({
        type: 'approval_decided',
        id: call.id,
        approvalId: pending.approvalId,
        status: 'timeout',
      });
    return {
      ...base,
      ok: false,
      summary: 'Waiting for your decision',
      stop: outcome.status === 'aborted' ? 'aborted' : 'waiting',
      content: JSON.stringify({
        status: 'waiting',
        approvalId: pending.approvalId,
        note: 'Waiting for the owner to decide. Nothing was applied. The turn ended before an answer.',
      }),
    };
  };

  for (let step = 1; ; step++) {
    if (signal.aborted) return finish('aborted');
    if (step > limits.maxSteps) {
      const note =
        'I stopped here to keep things short. Tell me if you want me to continue.';
      emit({ type: 'text', delta: note });
      await appendMessage(thread, { role: 'assistant', content: note });
      return finish('max_steps');
    }
    if (tokens >= limits.maxTotalTokens) return finish('max_tokens');
    if (activeMs >= limits.turnTimeoutMs) {
      emit({
        type: 'error',
        code: 'timeout',
        message: 'The assistant took too long.',
      });
      return finish('timeout');
    }

    const mode = await turnMode();
    const tools = await assistantTools(principal, mode.scope);
    const offered = new Map(tools.map((t) => [t.name, t]));

    const lastUser = history.findLastIndex(
      (message) => message.role === 'user',
    );
    const input = history.map((message, index) =>
      index === lastUser
        ? {
            ...message,
            content: turnInput(String(message.content ?? ''), mode),
          }
        : message,
    );
    let streamed = false;
    const callSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(
        Math.min(limits.modelTimeoutMs, limits.turnTimeoutMs - activeMs),
      ),
    ]);
    const started = Date.now();
    let reply: Awaited<ReturnType<AssistantModel['complete']>>;
    try {
      reply = await model.complete({
        messages: [
          {
            role: 'system',
            content: [
              composeSystemPrompt(guidance ?? packagedGuidance(), mode),
              ...(setup ? [BLANK_SETUP_CONTEXT] : []),
            ].join('\n\n'),
          },
          ...input,
        ],
        tools: tools.map(toAiTool),
        maxTokens: limits.maxTokensPerCall,
        signal: callSignal,
        onText: (delta) => {
          if (!delta) return;
          streamed = true;
          emit({ type: 'text', delta });
        },
      });
    } catch (error) {
      activeMs += Date.now() - started;
      if (signal.aborted) return finish('aborted');
      if (callSignal.aborted) {
        emit({
          type: 'error',
          code: 'timeout',
          message: 'The assistant took too long.',
        });
        return finish('timeout');
      }
      // biome-ignore lint/suspicious/noConsole: provider message and status, redacted; never the request
      console.error(
        'assistant model call failed:',
        // A named failure (the ChatGPT plan's): class and code only, since a
        // provider message there can carry credentials.
        error instanceof ModelFailure
          ? classAndCode(error.cause)
          : describeModelError(error),
      );
      if (error instanceof ModelFailure) {
        // The engine named the problem in words for the owner.
        emit({
          type: 'error',
          code: error.code,
          message: error.message,
          ...(error.action ? { action: error.action } : {}),
        });
        return finish('error');
      }
      emit({
        type: 'error',
        code: 'model_error',
        message: 'The assistant could not reach its model. Try again.',
      });
      return finish('error');
    }
    activeMs += Date.now() - started;
    tokens += reply.totalTokens ?? 0;
    if (!streamed && reply.text) emit({ type: 'text', delta: reply.text });

    const kept = reply.toolCalls.slice(0, limits.maxToolCallsPerStep);
    const keptCalls = kept.map((call): AIToolCall => {
      const raw = reply.raw?.find((entry) => entry.id === call.id);
      if (isModelReviewTool(call.name)) return modelReviewCall(call, raw);
      return (
        raw ?? {
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        }
      );
    });
    await appendMessage(thread, {
      role: 'assistant',
      content: reply.text,
      ...(keptCalls.length ? { toolCalls: keptCalls } : {}),
    });
    history.push({
      role: 'assistant',
      content: reply.text,
      ...(keptCalls.length ? { tool_calls: keptCalls } : {}),
    });
    if (kept.length === 0) return finish('complete');

    let stop: TurnStop | undefined;
    for (const [index, call] of kept.entries()) {
      let outcome: CallOutcome;
      if (stop) {
        outcome = refuse('Not run: the turn ended first.');
      } else if (signal.aborted) {
        stop = 'aborted';
        outcome = refuse('Not run: the turn was stopped.');
      } else {
        outcome = await execute(call, offered);
        stop = outcome.stop;
      }
      if (outcome.reviewReplayArgs)
        keptCalls[index].function.arguments = outcome.reviewReplayArgs;
      await run?.step({
        type: 'tool_result',
        slug: call.name,
        callId: call.id,
        ok: outcome.ok,
      });
      emit({
        type: 'tool_result',
        id: call.id,
        name: call.name,
        ok: outcome.ok,
        summary: outcome.summary,
        ...(outcome.copy ? { copy: outcome.copy } : {}),
        ...(outcome.reportFailure
          ? { reportFailure: outcome.reportFailure }
          : {}),
        ...(outcome.report ? { report: outcome.report } : {}),
        ...(outcome.modelReviewId
          ? { modelReviewId: outcome.modelReviewId }
          : {}),
      });
      const meta = {
        id: call.id,
        name: call.name,
        ok: outcome.ok,
        summary: outcome.summary,
        ...(outcome.copy ? { copy: outcome.copy } : {}),
        ...(outcome.reportFailure
          ? { reportFailure: outcome.reportFailure }
          : {}),
        ...(outcome.report?.href ? { reportHref: outcome.report.href } : {}),
        ...(outcome.modelReviewId
          ? { modelReviewId: outcome.modelReviewId }
          : {}),
        ...(outcome.approvalId ? { approvalId: outcome.approvalId } : {}),
      };
      await appendMessage(thread, {
        role: 'tool',
        content:
          call.name === 'app_runreport' ? outcome.summary : outcome.content,
        toolCallId: call.id,
        meta,
      });
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: outcome.content,
      });
    }
    if (stop === 'waiting') {
      const note =
        'I am waiting for your decision on the change above. Nothing has been applied yet.';
      emit({ type: 'text', delta: note });
      await appendMessage(thread, { role: 'assistant', content: note });
      return finish('waiting');
    }
    if (stop) return finish(stop);
  }
}
