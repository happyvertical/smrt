// One subprocess-owned turn. Hosts own authenticated persistence, guidance,
// tool policy and approval authority; this engine never decides an approval.
import { randomUUID } from 'node:crypto';
import type { AIToolCall } from '@happyvertical/ai';
import type { ReasoningEffort } from '@happyvertical/smrt-core';
import { validateModelId } from '../engine-tiers.js';
import {
  type EngineExecution,
  type ModelFallbackStore,
  runWithModelFallback,
} from '../model-fallback.js';
import { redactInferenceSecret } from '../settings/keys.js';
import type { AgentCredentials } from './credentials.js';
import type { AgentCliLocation } from './detect.js';
import { runProcess } from './runner.js';
import { buildAgentRun } from './session.js';
import type { AgentEvent } from './stream.js';
import { AGENT_TOOL_INFO, type AgentTool } from './tools.js';
import {
  AgentWorktreeError,
  type AgentWorktreeMode,
  type AgentWorktreeSession,
  validateWorktree,
  worktreeSession,
} from './worktree.js';

export type AgentTurnStop =
  | 'complete'
  | 'timeout'
  | 'aborted'
  | 'waiting'
  | 'error';
export type AgentTurnEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: string }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      details?: Record<string, unknown>;
    }
  | {
      type: 'approval_required';
      id: string;
      name: string;
      approvalId: string;
      summary: string;
      preview: unknown;
    }
  | {
      type: 'approval_decided';
      id: string;
      approvalId: string;
      status: 'approved' | 'denied' | 'failed' | 'timeout';
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; stop: AgentTurnStop };

export interface AgentTurnLimits {
  /** The whole turn, CLI start to exit. */
  turnTimeoutMs: number;
  toolResultChars: number;
}

export const DEFAULT_AGENT_LIMITS: AgentTurnLimits = {
  turnTimeoutMs: 10 * 60_000,
  toolResultChars: 12_000,
};

/** Process and token dependencies supplied by the authenticated host. */
export interface AgentEngineDeps {
  locate(tool: AgentTool): Promise<AgentCliLocation | null>;
  credentials: AgentCredentials;
  /** Private app-owned directory, outside a source/project tree. */
  stateDir(): Promise<string>;
  /** Base environment for the child (allow-listed again inside). */
  baseEnv?: Readonly<Record<string, string | undefined>>;
  limits?: Partial<AgentTurnLimits>;
}

/** Keep a possible credential match across assistant transcript entries. */
function worktreeTextRedactor(token: string) {
  if (token.length < 4) return (text: string) => redactInferenceSecret(text);
  // Codex can insert paragraph breaks between whole message items.
  const parts = Array.from(token, (character) =>
    character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  const complete = new RegExp(parts.join('\\s*'), 'gu');
  const optional = (tail: string, character: string) =>
    `(?:\\s*${character}${tail})?`;
  const partial = new RegExp(
    `${parts[0]}${parts.slice(1, -1).reduceRight(optional, '')}\\s*$`,
    'u',
  );
  const length = (value: string) => Array.from(value.replace(/\s/g, '')).length;
  let matched = 0;

  return (text: string, toolBoundary = false): string => {
    let start = 0;
    if (matched && text) {
      const continuation = new RegExp(
        `^${parts.slice(matched).reduceRight(optional, '')}`,
        'u',
      );
      const consumed = continuation.exec(text)?.[0] ?? '';
      start = consumed.length;
      matched += length(consumed);
      if (matched === parts.length || /\S/.test(text.slice(start))) matched = 0;

      // A fresh full match may overlap the consumed continuation.
      for (const match of text.matchAll(complete)) {
        if (match.index >= start) break;
        start = Math.max(start, match.index + match[0].length);
      }
    }

    const safe = redactInferenceSecret(
      text.slice(start).replace(complete, '[redacted]'),
      token,
    );
    if (!toolBoundary) return safe;

    // Publish the tool call promptly. Mask a possible prefix before writing
    // its assistant entry and consume any continuation in later entries.
    const prefix = partial.exec(safe);
    if (!prefix) return safe;
    matched = length(prefix[0]);
    return `${safe.slice(0, prefix.index)}[redacted]`;
  };
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)} [cut]` : text;
}

/** Persistence, guidance and approvals belong to the authenticated host. */
export interface AgentTurnHost {
  appendMessage(message: AgentTurnMessage): Promise<unknown>;
  lastSession(): Promise<string | null>;
  guidance(): Promise<{ systemPrompt: string; prompt: string }>;
  allowTool(name: string): boolean;
  approvals: {
    subscribe(
      listener: (event: {
        id: string;
        status: 'pending' | 'approved' | 'denied' | 'failed' | 'timeout';
      }) => void,
    ): () => void;
    get(id: string): Promise<{
      id: string;
      status: string;
      summary: string;
      preview: unknown;
    } | null>;
  };
  describeResult(input: {
    name: string;
    text: string;
    ok: boolean;
    approvalId?: string;
  }): Promise<{ summary: string; details?: Record<string, unknown> }>;
  /** What the turn ran with and used; never stored on a message. */
  recordExecution?(execution: EngineExecution): Promise<void>;
  completionNote?(): Promise<string | null>;
}

export interface AgentTurnMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: AIToolCall[];
  toolCallId?: string;
  meta?:
    | {
        id: string;
        name: string;
        ok: boolean;
        summary: string;
        approvalId?: string;
      }
    | {
        cliSession: {
          tool: string;
          id: string;
          worktree?: AgentWorktreeSession;
        };
      };
}

export interface AgentTurnOptions {
  /** Trusted host-allotted coding worktree, mutually exclusive with unrestricted mode. */
  worktree?: AgentWorktreeMode;
  /** Trusted host setting, never engine input; default protected. */
  protection?: boolean;
  text: string;
  /** The model the engine's tier binding chose (#5005). */
  model?: string;
  /** The effort the caller, prompt or tier binding asks for; omitted: the CLI's. */
  effort?: ReasoningEffort;
  /** This turn's limits, from its budget; `deps.limits` still wins. */
  limits?: Partial<Pick<AgentTurnLimits, 'turnTimeoutMs' | 'toolResultChars'>>;
  outputSchema?: Record<string, unknown>;
  /** Needs `model`: one step down the tier binding order on a plan refusal. */
  fallback?: {
    ownerId: string;
    connectionKey: string;
    nextModel: string;
    store: ModelFallbackStore;
  };
  tool: AgentTool;
  mcpUrl: string;
  signal: AbortSignal;
  emit(event: AgentTurnEvent): void;
  deps: AgentEngineDeps;
  host: AgentTurnHost;
}

/** The stable `code` of a LocalRuntimeError-shaped failure; never a message. */
function tokenFailureCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z_]{1,48}$/.test(code)
    ? code
    : undefined;
}

/** What the owner sees; a missing permission says what to do about it. */
export function tokenFailureMessage(code: string | undefined): string {
  if (code === 'invalid_scope')
    return 'The assistant could not start: the owner is missing the assistant permission. Restart the app so it can grant it, then try again.';
  if (code === 'owner_unavailable')
    return 'The assistant could not start: finish owner setup first.';
  return 'The assistant could not start. Try again.';
}

const reportedFailures = new WeakMap<object, string>();
function blockedToolName(name: string): string {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(name) ? name : 'unknown';
}
const diagnosticCodes = new Set([
  'agent_worktree_unavailable',
  'agent_cli_missing',
  'agent_cli_signed_out',
  'agent_cli_startup',
  'agent_cli_token',
  'agent_cli_failed',
  'agent_mcp_unavailable',
  'agent_tool_blocked',
  'agent_tool_confined',
  'agent_tool_native',
  'timeout',
  'invalid_scope',
  'owner_unavailable',
  'runtime_unavailable',
  'cli_invocation',
  'working_directory',
  'tool_host_policy',
  'INVALID_RESPONSE',
  'AUTH_ERROR',
  'RATE_LIMIT',
  'NETWORK_ERROR',
  'TIMEOUT',
  'chatgpt_signed_out',
  'chatgpt_unavailable',
  'chatgpt_usage_limit',
  'chatgpt_session_revoked',
  'chatgpt_workspace',
  'chatgpt_unsupported',
]);

/** Log only diagnostic structure, never a message, child output, arguments or credentials. */
export function reportAgentFailure(
  tool: AgentTool | 'chatgpt',
  phase:
    | 'binding'
    | 'process'
    | 'guard'
    | 'credential'
    | 'preflight'
    | 'driver',
  error?: unknown,
  code?: string,
  blocked?: {
    name: string;
    kind:
      | 'builtin'
      | 'unoffered_mcp'
      | 'unknown_item'
      | 'confined_builtin'
      | 'native_builtin';
  },
): string {
  if (error && typeof error === 'object') {
    const existing = reportedFailures.get(error);
    if (existing) return existing;
  }
  const reference = randomUUID();
  const cause =
    error instanceof TypeError
      ? 'TypeError'
      : error instanceof RangeError
        ? 'RangeError'
        : error instanceof Error
          ? 'Error'
          : 'unavailable';
  // Exclude the first line (the error message). Keep code locations only, no paths.
  const sites =
    error instanceof Error
      ? (error.stack ?? '')
          .slice(0, 4096)
          .split('\n')
          .slice(1)
          .flatMap((line) => {
            const match = line.match(
              /(?:\(|\s)([^()\s]+\.[cm]?[jt]s):(\d+):(\d+)\)?$/,
            );
            if (!match) return [];
            const subsystem =
              /\/packages\/(core|chat|inference|app-runtime|users)\//.exec(
                match[1],
              )?.[1] ?? 'host';
            // Fixed subsystem labels and numeric coordinates only: even a forged
            // stack cannot smuggle a token through a filename or function name.
            return [`${subsystem}:${match[2]}:${match[3]}`];
          })
          .slice(0, 6)
      : [];
  // Inspect bounded own data fields through wrappers; never messages, account,
  // arbitrary metadata or getters. The SDK's request id has an explicit shape.
  let requestId: string | undefined;
  let providerCode: string | undefined;
  let causeValue = error;
  try {
    for (
      let depth = 0;
      depth < 4 && causeValue && typeof causeValue === 'object';
      depth++
    ) {
      const descriptors = Object.getOwnPropertyDescriptors(causeValue);
      const candidate = descriptors.requestId?.value;
      if (
        typeof candidate === 'string' &&
        /^(?:req_[a-zA-Z0-9_-]{1,100}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$/.test(
          candidate,
        )
      )
        requestId = candidate;
      const candidateCode = descriptors.code?.value;
      if (
        typeof candidateCode === 'string' &&
        diagnosticCodes.has(candidateCode)
      )
        providerCode = candidateCode;
      causeValue = descriptors.cause?.value;
    }
  } catch {
    /* Opaque proxy wrappers must not replace the engine failure. */
  }
  // Codes come from this module's fixed vocabulary, never arbitrary SDK fields.
  try {
    // biome-ignore lint/suspicious/noConsole: secret-free server diagnostic, correlated to the safe wire message
    console.error('[smrt-inference] local engine failure', {
      reference,
      tool,
      phase,
      cause,
      code:
        providerCode ??
        (code && diagnosticCodes.has(code) ? code : 'unexpected_failure'),
      ...(requestId ? { requestId } : {}),
      sites,
      ...(blocked
        ? {
            blockedTool: blockedToolName(blocked.name),
            blockedKind: blocked.kind,
          }
        : {}),
    });
  } catch {
    /* A failed log sink must not change cleanup or refusal. */
  }
  if (error && typeof error === 'object')
    reportedFailures.set(error, reference);
  return reference;
}

/** Run a turn and log unexpected host/process failures before preserving their cleanup contract. */
export async function runAgentTurn(
  options: AgentTurnOptions,
): Promise<AgentTurnStop> {
  try {
    return await runAgentTurnImpl(options);
  } catch (error) {
    reportAgentFailure(options.tool, 'process', error);
    throw error;
  }
}

/** Run one subprocess turn; host callback failures propagate after cleanup. */
async function runAgentTurnImpl(
  options: AgentTurnOptions,
): Promise<AgentTurnStop> {
  const { host, tool, deps } = options;
  if (options.model !== undefined) validateModelId(options.model);
  if (options.fallback?.nextModel !== undefined)
    validateModelId(options.fallback.nextModel);
  const emit: AgentTurnOptions['emit'] = (event) => {
    if (event.type === 'error' && !event.message.includes(' Reference: ')) {
      const reference = reportAgentFailure(
        tool,
        'process',
        undefined,
        event.code,
      );
      options.emit({
        ...event,
        message: `${event.message} Reference: ${reference}`,
      });
    } else options.emit(event);
  };
  const startedAt = Date.now();
  let toolCalls = 0;
  let reportedModel: string | undefined;
  let reportedTokens: number | undefined;
  // The input/output split, kept only while every report carried it.
  let reportedSplit: { input: number; output: number } | null | undefined;
  const limits = {
    ...DEFAULT_AGENT_LIMITS,
    ...options.limits,
    ...deps.limits,
  };
  const label = AGENT_TOOL_INFO[tool].label;
  const fail = (
    code: string,
    message: string,
    stop: AgentTurnStop = 'error',
    cause?: unknown,
  ) => {
    const causeCode = tokenFailureCode(cause);
    const reference = reportAgentFailure(
      tool,
      code === 'agent_cli_token' ? 'credential' : 'process',
      cause,
      causeCode ?? code,
    );
    // Retain the shell's safe diagnostic contract without copying arbitrary
    // Error.name or SDK codes into logs. The correlated record above is primary.
    if (
      code === 'agent_cli_token' &&
      cause instanceof Error &&
      cause.name === 'LocalRuntimeError' &&
      causeCode &&
      diagnosticCodes.has(causeCode)
    ) {
      // biome-ignore lint/suspicious/noConsole: fixed legacy tag and allow-listed code only
      console.error('assistant token failed:', 'LocalRuntimeError', causeCode);
    }
    emit({
      type: 'error',
      code,
      message: `${message} Reference: ${reference}`,
    });
    emit({ type: 'done', stop });
    return stop;
  };

  await host.appendMessage({ role: 'user', content: options.text });

  const location = await deps.locate(tool);
  if (!location)
    return fail(
      'agent_cli_missing',
      `${label} is not installed on this computer.`,
    );

  let resumeId = await host.lastSession();
  const worktree = options.worktree;
  const buffered = options.protection === false || !!worktree;
  const worktreeStateDir = worktree ? await deps.stateDir() : undefined;
  if (options.worktree !== undefined) {
    try {
      if (!worktree || !worktreeStateDir || options.protection === false)
        throw new AgentWorktreeError();
      validateWorktree(worktree, tool, resumeId, worktreeStateDir);
    } catch {
      return fail(
        'agent_worktree_unavailable',
        'Coding worktree confinement is unavailable or invalid.',
      );
    }
  }

  if (worktree && options.signal.aborted) {
    emit({ type: 'done', stop: 'aborted' });
    return 'aborted';
  }
  let token: string;
  try {
    token = await deps.credentials.mint({ timeoutMs: limits.turnTimeoutMs });
  } catch (error) {
    const code = tokenFailureCode(error);
    return fail('agent_cli_token', tokenFailureMessage(code), 'error', error);
  }

  let unsubscribe: (() => void) | undefined;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  try {
    const redactWorktreeText = worktree ? worktreeTextRedactor(token) : null;
    // The host supplies only approval events for this authenticated turn.
    const raised: { approvalId: string; attached: boolean }[] = [];
    const toolIdOf = new Map<string, string>();
    unsubscribe = host.approvals.subscribe((e) => {
      if (e.status === 'pending') {
        raised.push({ approvalId: e.id, attached: false });
        return;
      }
      const known = raised.find((r) => r.approvalId === e.id);
      const toolId = known ? toolIdOf.get(e.id) : undefined;
      if (known && toolId)
        emit({
          type: 'approval_decided',
          id: toolId,
          approvalId: e.id,
          status: e.status,
        });
    });

    let pendingText = '';
    let streamedAny = false;
    let sawTool = false;
    let stop = 'complete' as AgentTurnStop;
    let sessionId: string | null = null;
    let expectedSessionId: string | null = null;
    let finished: Extract<AgentEvent, { type: 'done' }> | null = null;
    const names = new Map<string, string>();
    let queue: Promise<void> = Promise.resolve();
    let hostFailure: { error: unknown } | undefined;
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) controller.abort();

    const blockTool = (
      name: string,
      kind: 'builtin' | 'unoffered_mcp' | 'unknown_item',
    ) => {
      stop = 'error';
      controller.abort();
      const safeName = blockedToolName(
        worktree ? redactInferenceSecret(name, token) : name,
      );
      const reference = reportAgentFailure(
        tool,
        'guard',
        undefined,
        'agent_tool_blocked',
        {
          name: safeName,
          kind,
        },
      );
      emit({
        type: 'error',
        code: 'agent_tool_blocked',
        message: `${label} tried to use a blocked tool (${kind}: ${safeName}). I stopped it. Reference: ${reference}`,
      });
    };

    const handle = async (event: AgentEvent): Promise<void> => {
      if (stop === 'error' && controller.signal.aborted) return;
      switch (event.type) {
        case 'session':
          if (worktree) {
            try {
              worktreeSession(worktree, tool, event.id);
              if (
                (expectedSessionId && expectedSessionId !== event.id) ||
                (sessionId && sessionId !== event.id)
              )
                throw new AgentWorktreeError();
            } catch {
              blockTool('invalid_session', 'unknown_item');
              return;
            }
          }
          sessionId = event.id;
          return;
        case 'result_channel':
          try {
            // biome-ignore lint/suspicious/noConsole: fixed name-only protocol diagnostic, never result data
            console.info('[smrt-inference] local engine result channel', {
              reference: randomUUID(),
              tool,
              name: 'StructuredOutput',
            });
          } catch {
            /* A failed log sink must not change the result channel. */
          }
          return;
        case 'text':
          streamedAny = true;
          pendingText += event.delta;
          if (!buffered) emit({ type: 'text', delta: event.delta });
          return;
        case 'message': {
          const delta = `${pendingText ? '\n\n' : ''}${event.text}`;
          streamedAny = true;
          pendingText += delta;
          if (!buffered) emit({ type: 'text', delta });
          return;
        }
        case 'forbidden':
          if (options.protection === false && event.kind === 'native_builtin') {
            toolCalls++;
            sawTool = true;
            reportAgentFailure(tool, 'guard', undefined, 'agent_tool_native', {
              name: event.what,
              kind: event.kind,
            });
            return;
          }
          if (
            (tool === 'codex' || worktree) &&
            event.kind === 'confined_builtin'
          ) {
            toolCalls++;
            if (worktree) sawTool = true;
            // The secured spec owns the OS boundary. Record only the fixed
            // tool name, never commands, patches, paths or child output.
            reportAgentFailure(
              tool,
              'guard',
              undefined,
              'agent_tool_confined',
              {
                name: event.what,
                kind: event.kind,
              },
            );
            return;
          }
          // A tool outside the shell's own appeared in the stream: stop at once.
          blockTool(
            event.what,
            event.kind === 'confined_builtin' || event.kind === 'native_builtin'
              ? 'builtin'
              : (event.kind ?? 'builtin'),
          );
          return;
        case 'tool_use': {
          toolCalls++;
          if (
            worktree &&
            (event.id.includes(token) || event.name.includes(token))
          ) {
            blockTool('unknown', 'unoffered_mcp');
            return;
          }
          if (!host.allowTool(event.name)) {
            blockTool(event.name, 'unoffered_mcp');
            return;
          }
          sawTool = true;
          names.set(event.id, event.name);
          const call: AIToolCall = {
            id: event.id,
            type: 'function',
            function: { name: event.name, arguments: event.args },
          };
          if (buffered) {
            pendingText = redactWorktreeText
              ? redactWorktreeText(pendingText, true)
              : redactInferenceSecret(pendingText, token);
            if (pendingText) emit({ type: 'text', delta: pendingText });
            call.function.arguments = redactInferenceSecret(
              call.function.arguments,
              token,
            );
          }
          await host.appendMessage({
            role: 'assistant',
            content: pendingText,
            toolCalls: [call],
          });
          pendingText = '';
          emit({
            type: 'tool_call',
            id: event.id,
            name: event.name,
            args: cut(redactInferenceSecret(event.args, token), 400),
          });
          return;
        }
        case 'tool_result': {
          const name = names.get(event.id) ?? '';
          if (worktree && !name) return;
          const text = cut(
            redactInferenceSecret(event.text, token),
            limits.toolResultChars,
          );
          const fresh = raised.find((r) => !r.attached);
          let approvalId: string | undefined;
          if (fresh) {
            fresh.attached = true;
            toolIdOf.set(fresh.approvalId, event.id);
            const view = await host.approvals.get(fresh.approvalId);
            // An independent owner can decide before this fast response is
            // parsed. It is still a held call, never an unapproved tool result.
            if (
              view &&
              ['pending', 'approved', 'denied', 'failed', 'timeout'].includes(
                view.status,
              )
            ) {
              approvalId = fresh.approvalId;
              emit({
                type: 'approval_required',
                id: event.id,
                name,
                approvalId: view.id,
                summary: view.summary,
                preview: view.preview,
              });
            }
          }
          const { summary, details } = await host.describeResult({
            name,
            text: worktree ? text : event.text,
            ok: event.ok,
            approvalId,
          });
          emit({
            type: 'tool_result',
            id: event.id,
            name,
            ok: event.ok,
            summary,
            ...(details ? { details } : {}),
          });
          await host.appendMessage({
            role: 'tool',
            content: text,
            toolCallId: event.id,
            meta: {
              id: event.id,
              name,
              ok: event.ok,
              summary,
              ...details,
              ...(approvalId ? { approvalId } : {}),
            },
          });
          return;
        }
        case 'execution_model':
          reportedModel = worktree
            ? redactInferenceSecret(event.model, token)
            : event.model;
          return;
        case 'done':
          if (event.tokens !== undefined) {
            reportedTokens = (reportedTokens ?? 0) + event.tokens;
            reportedSplit =
              reportedSplit !== null &&
              event.inputTokens !== undefined &&
              event.outputTokens !== undefined
                ? {
                    input: (reportedSplit?.input ?? 0) + event.inputTokens,
                    output: (reportedSplit?.output ?? 0) + event.outputTokens,
                  }
                : null;
          }
          finished = event;
          if (!event.ok && event.error === 'tool_host_policy') {
            emit({
              type: 'error',
              code: 'tool_host_policy',
              message: `${label} cannot use the app's tools with the required security settings. Choose a compatible engine in AI settings.`,
            });
            stop = 'error';
            controller.abort();
          }
          return;
      }
    };

    const checkHostFailure = () => {
      if (hostFailure) throw hostFailure.error;
    };
    let activeModel = options.model;
    let fallback: EngineExecution['fallback'];
    const attempt = async (resume: string | null) => {
      const guidance = await host.guidance();
      if (worktree && controller.signal.aborted)
        return {
          exitCode: null,
          termination: null,
          timedOut: false,
          aborted: true,
          stderrTail: '',
        };
      const spec = buildAgentRun({
        tool,
        protection: options.protection,
        ...(activeModel ? { model: activeModel } : {}),
        ...(options.effort ? { effort: options.effort } : {}),
        outputSchema: options.outputSchema,
        location,
        stateDir: worktreeStateDir ?? (await deps.stateDir()),
        ...(worktree
          ? {
              worktree: {
                ...worktree,
                confinement: {
                  ...worktree.confinement,
                  resume: resume ? worktree.confinement.resume : null,
                },
              },
            }
          : {}),
        mcpUrl: options.mcpUrl,
        token,
        systemPrompt: guidance.systemPrompt,
        prompt: guidance.prompt,
        resumeId: resume,
        ...(deps.baseEnv ? { baseEnv: deps.baseEnv } : {}),
      });
      expectedSessionId = spec.sessionId;
      sessionId = worktree ? null : spec.sessionId;
      try {
        return await runProcess({
          command: spec.command,
          args: spec.args,
          cwd: spec.cwd,
          env: spec.env,
          stdin: spec.stdin,
          signal: controller.signal,
          timeoutMs: Math.max(
            1,
            limits.turnTimeoutMs - (Date.now() - startedAt),
          ),
          onStdoutLine: (line) => {
            const events = spec.parse(line);
            // One at a time, in order, even though lines arrive synchronously.
            queue = queue
              .then(async () => {
                if (hostFailure) return;
                for (const e of events) await handle(e);
              })
              .catch((error: unknown) => {
                hostFailure = { error };
                controller.abort();
              });
          },
        });
      } finally {
        spec.cleanup();
      }
    };

    let result: Awaited<ReturnType<typeof attempt>>;
    const requestedModel = options.model;
    if (options.fallback && requestedModel) {
      const outcome = await runWithModelFallback({
        ...options.fallback,
        engine: tool,
        model: requestedModel,
        execute: async (model, activity) => {
          activeModel = model;
          finished = null;
          reportedModel = undefined;
          const result = await attempt(resumeId);
          await queue;
          checkHostFailure();
          if (streamedAny) activity.markOutput();
          if (toolCalls > 0 || controller.signal.aborted)
            activity.markToolExecution();
          if (
            (finished as { error?: string } | null)?.error ===
            'plan_model_refused'
          )
            throw Object.assign(new Error('Plan model refused'), {
              code: 'plan_model_refused',
            });
          return result;
        },
        isPlanModelRefusal: (error) =>
          (error as { code?: string })?.code === 'plan_model_refused',
        notify: (message) => emit({ type: 'text', delta: `${message}\n\n` }),
      });
      result = outcome.result;
      fallback = outcome.fallback;
    } else result = await attempt(resumeId);
    await queue;
    checkHostFailure();
    // The tool forgot an old session (its own housekeeping): start a new one.
    if (
      resumeId &&
      !controller.signal.aborted &&
      !streamedAny &&
      !sawTool &&
      (result.exitCode !== 0 ||
        (finished as { ok: boolean } | null)?.ok === false)
    ) {
      resumeId = null;
      finished = null;
      result = await attempt(null);
      await queue;
      checkHostFailure();
    }
    const done = finished as Extract<AgentEvent, { type: 'done' }> | null;
    if (!streamedAny && done?.ok && done.text) {
      pendingText += done.text;
      if (!buffered) emit({ type: 'text', delta: done.text });
    }
    if (
      stop === 'error' &&
      controller.signal.aborted &&
      !options.signal.aborted
    ) {
      // forbidden: already reported
    } else if (options.signal.aborted || result.aborted) {
      stop = 'aborted';
    } else if (result.timedOut) {
      emit({
        type: 'error',
        code: 'timeout',
        message: 'The assistant took too long.',
      });
      stop = 'timeout';
    } else if (result.spawnError) {
      emit({
        type: 'error',
        code: 'agent_cli_failed',
        message: `${label} could not be started.`,
      });
      stop = 'error';
    } else if (done ? !done.ok : result.exitCode !== 0) {
      const mcpUnavailable =
        result.stderrTail.includes('MCP startup failed') ||
        done?.error?.includes('MCP startup failed') === true;
      // biome-ignore lint/suspicious/noConsole: exit class only, never output
      console.error(
        'assistant cli turn failed:',
        tool,
        result.exitCode ?? result.termination,
      );
      emit({
        type: 'error',
        code: mcpUnavailable ? 'agent_mcp_unavailable' : 'agent_cli_failed',
        message: mcpUnavailable
          ? `${label} could not connect to the app's tools. Restart the app, then try again.`
          : `${label} could not finish. If you signed out, connect it again.`,
      });
      stop = 'error';
    } else {
      let waiting = false;
      for (const r of raised) {
        if ((await host.approvals.get(r.approvalId))?.status === 'pending')
          waiting = true;
      }
      stop = waiting ? 'waiting' : 'complete';
    }
    // A structural change made while a draft was open: say which copy it was.
    const note = await host.completionNote?.();
    if (note) {
      pendingText += `${pendingText ? '\n\n' : ''}${note}`;
      if (!buffered) emit({ type: 'text', delta: `\n\n${note}` });
    }
    const execution: EngineExecution = {
      engine: tool,
      ...(reportedModel ? { model: reportedModel } : {}),
      ...(activeModel ? { requestedModel: activeModel } : {}),
      ...(fallback ? { fallback } : {}),
      ...(options.effort ? { effort: options.effort } : {}),
      durationMs: Date.now() - startedAt,
      toolCalls,
      ...(reportedTokens !== undefined ? { tokens: reportedTokens } : {}),
      ...(reportedSplit
        ? {
            inputTokens: reportedSplit.input,
            outputTokens: reportedSplit.output,
          }
        : {}),
    };
    // Native commands can see their process environment. Redact buffered text
    // and finish any match carried across an MCP call before publishing it.
    if (buffered) {
      pendingText = redactWorktreeText
        ? redactWorktreeText(pendingText)
        : redactInferenceSecret(pendingText, token);
      if (pendingText) emit({ type: 'text', delta: pendingText });
    }
    if (pendingText || sessionId)
      await host.appendMessage({
        role: 'assistant',
        content: pendingText,
        ...(sessionId
          ? {
              meta: {
                cliSession: {
                  tool,
                  id: sessionId,
                  ...(worktree
                    ? { worktree: worktreeSession(worktree, tool, sessionId) }
                    : {}),
                },
              },
            }
          : {}),
      });
    await host.recordExecution?.(execution);
    emit({ type: 'done', stop });
    return stop;
  } catch (error) {
    if (worktree && error instanceof AgentWorktreeError)
      return fail(
        'agent_worktree_unavailable',
        'Coding worktree confinement is unavailable or invalid.',
      );
    throw error;
  } finally {
    options.signal.removeEventListener('abort', onAbort);
    try {
      unsubscribe?.();
    } finally {
      await deps.credentials.revoke();
    }
  }
}
