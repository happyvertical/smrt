import {
  AGENT_METHODS,
  type AnyMessage,
  CLIENT_METHODS,
  type ClientConnection,
  client,
  type NewSessionResponse,
  ndJsonStream,
  PROTOCOL_VERSION,
  type PromptResponse,
  RequestError,
  type RequestPermissionResponse,
  type SessionNotification,
  type StopReason,
  type Stream,
} from '@agentclientprotocol/sdk';
import type { UsageMetrics } from './contracts.js';
import type { RemoteSandboxProcess } from './remote-sandbox.js';

const maxFrameBytes = 64 * 1024;
/** Agent messages are larger than ours: one tool-call update carries the whole
 * output of a command. The session byte budget still bounds the total. */
const maxAgentFrameBytes = 4 * 1024 * 1024;
const stopReasons: readonly StopReason[] = [
  'end_turn',
  'max_tokens',
  'max_turn_requests',
  'refusal',
  'cancelled',
];

/** The host resolves the absolute directory inside the allocated image. An
 * optional provider session ID is allowed only from its scoped resume record. */
export interface AcpSessionTarget {
  cwd: string;
  loadSessionId?: string;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface AcpPermissionRequest {
  sessionId: string;
  toolCall: unknown;
  options: readonly AcpPermissionOption[];
}

export type AcpPermissionDecision =
  | { outcome: 'selected'; optionId: string }
  | { outcome: 'cancelled' }
  | { outcome: 'deny' };

export interface AcpSessionCapabilities {
  providerSessionId: string;
  loadSession: boolean;
  resumed: boolean;
}

function pickUsageField<T>(
  preferred: T | null | undefined,
  fallback: T | null | undefined,
): T | null {
  return preferred !== null && preferred !== undefined
    ? preferred
    : (fallback ?? null);
}

function mergeUsageMetrics(
  base: UsageMetrics | null | undefined,
  next: UsageMetrics | null | undefined,
): UsageMetrics | undefined {
  if (!base) return next ?? undefined;
  if (!next) return base;
  const costUsd = pickUsageField(next.costUsd, base.costUsd);
  return {
    scope: 'exclusive',
    inputTokens: pickUsageField(next.inputTokens, base.inputTokens),
    outputTokens: pickUsageField(next.outputTokens, base.outputTokens),
    totalTokens: pickUsageField(next.totalTokens, base.totalTokens),
    cacheReadTokens: pickUsageField(next.cacheReadTokens, base.cacheReadTokens),
    cacheWriteTokens: pickUsageField(
      next.cacheWriteTokens,
      base.cacheWriteTokens,
    ),
    reasoningTokens: pickUsageField(next.reasoningTokens, base.reasoningTokens),
    costUsd,
    costKnown:
      typeof costUsd === 'number' && Boolean(next.costKnown || base.costKnown),
    ...((next.model ?? base.model) ? { model: next.model ?? base.model } : {}),
    ...((next.provider ?? base.provider)
      ? { provider: next.provider ?? base.provider }
      : {}),
  };
}

export interface AcpSessionHooks {
  onPermissionRequest?(
    request: AcpPermissionRequest,
  ): Promise<AcpPermissionDecision> | AcpPermissionDecision;
  onUsage?(usage: UsageMetrics): void;
}

function optionalNonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function optionalNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Extract optional token/cost metrics without coercing missing fields to 0.
 * Returns `null` when no valid usage fields are present.
 */
export function extractUsageMetrics(
  raw: unknown,
  context: {
    model?: string;
    provider?: string;
    parentRunId?: string;
    runId?: string;
  } = {},
): UsageMetrics | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const inputTokens =
    optionalNonNegativeInt(obj.inputTokens) ??
    optionalNonNegativeInt(obj.input_tokens);
  const outputTokens =
    optionalNonNegativeInt(obj.outputTokens) ??
    optionalNonNegativeInt(obj.output_tokens);
  const totalTokens =
    optionalNonNegativeInt(obj.totalTokens) ??
    optionalNonNegativeInt(obj.total_tokens);
  const cacheReadTokens =
    optionalNonNegativeInt(obj.cacheReadTokens) ??
    optionalNonNegativeInt(obj.cache_read_tokens);
  const cacheWriteTokens =
    optionalNonNegativeInt(obj.cacheWriteTokens) ??
    optionalNonNegativeInt(obj.cache_write_tokens);
  const reasoningTokens =
    optionalNonNegativeInt(obj.reasoningTokens) ??
    optionalNonNegativeInt(obj.reasoning_tokens);
  const costUsd =
    optionalNonNegativeNumber(obj.costUsd) ??
    optionalNonNegativeNumber(obj.cost_usd);

  const hasAny =
    inputTokens !== undefined ||
    outputTokens !== undefined ||
    totalTokens !== undefined ||
    cacheReadTokens !== undefined ||
    cacheWriteTokens !== undefined ||
    reasoningTokens !== undefined ||
    costUsd !== undefined;
  if (!hasAny) return null;

  return {
    inputTokens: inputTokens ?? null,
    outputTokens: outputTokens ?? null,
    totalTokens: totalTokens ?? null,
    cacheReadTokens: cacheReadTokens ?? null,
    cacheWriteTokens: cacheWriteTokens ?? null,
    reasoningTokens: reasoningTokens ?? null,
    costUsd: costUsd ?? null,
    costKnown: costUsd !== undefined,
    ...(typeof obj.model === 'string' && obj.model
      ? { model: obj.model }
      : context.model
        ? { model: context.model }
        : {}),
    ...(typeof obj.provider === 'string' && obj.provider
      ? { provider: obj.provider }
      : context.provider
        ? { provider: context.provider }
        : {}),
    scope: 'exclusive',
    ...(context.parentRunId ? { parentRunId: context.parentRunId } : {}),
    ...(context.runId ? { runId: context.runId } : {}),
  };
}

function byteStream(
  source: AsyncIterable<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  let total = 0;
  return new ReadableStream({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) return controller.close();
      total += next.value.byteLength;
      if (total > maxBytes) throw new Error('ACP output limit exceeded');
      controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/** Guard the SDK connection from unsolicited response IDs and unbounded
 * output via the underlying byte budget. Unknown requests reach the SDK's safe error handler. */
function guardedTransport(stream: Stream): Stream {
  const pending = new Set<string | number | null>();
  const writer = stream.writable.getWriter();
  return {
    writable: new WritableStream<AnyMessage>({
      async write(message) {
        if ('method' in message && 'id' in message) pending.add(message.id);
        await writer.write(message);
      },
      async close() {
        await writer.close();
      },
      async abort(reason) {
        await writer.abort(reason);
      },
    }),
    readable: stream.readable.pipeThrough(
      new TransformStream<AnyMessage, AnyMessage>({
        transform(message, controller) {
          if (message.jsonrpc !== '2.0') throw new Error('Invalid ACP message');
          if ('method' in message) {
            if (typeof message.method !== 'string')
              throw new Error('Invalid ACP method');
            if (
              !('id' in message) &&
              message.method !== CLIENT_METHODS.session_update
            )
              return;
          } else if (!('id' in message) || !pending.delete(message.id)) {
            // The SDK otherwise logs unknown response IDs, which are agent input.
            throw new Error('Unexpected ACP response');
          }
          controller.enqueue(message);
        },
      }),
    ),
  };
}

export class AcpTurnError extends Error {
  constructor() {
    super('ACP prompt turn failed');
  }
}

/** ACP stable v1 ClientApp over a scoped, bidirectional non-TTY process. */
export class AcpSession {
  private readonly connection: ClientConnection;
  private sessionId?: string;
  private loadSessionTargetId?: string;
  private loadingSession = false;
  private capabilities?: AcpSessionCapabilities;
  private pendingTurnUsage?: UsageMetrics;
  private cumulativeSessionCostUsd = 0;
  private hasCumulativeCostBaseline = true;
  private turnStartCostUsd = 0;

  constructor(
    process: RemoteSandboxProcess,
    maxOutputBytes: number,
    onText: (text: string) => void,
    onFailure: () => void,
    private readonly hooks: AcpSessionHooks = {},
  ) {
    const notifications = ({ params }: { params: SessionNotification }) => {
      const update = params.update as unknown as Record<string, unknown>;
      const updateCost =
        update.sessionUpdate === 'usage_update' &&
        update.cost &&
        typeof update.cost === 'object'
          ? (update.cost as { amount?: unknown; currency?: unknown })
          : undefined;
      const usdAmount =
        updateCost &&
        typeof updateCost.amount === 'number' &&
        Number.isFinite(updateCost.amount) &&
        updateCost.amount >= 0 &&
        (updateCost.currency === undefined ||
          String(updateCost.currency).toUpperCase() === 'USD')
          ? updateCost.amount
          : undefined;

      // Capture historical cumulative spend during session/load replay without
      // emitting or importing replay history into the new run attempt.
      if (this.loadingSession) {
        if (
          this.loadSessionTargetId &&
          params.sessionId === this.loadSessionTargetId &&
          usdAmount !== undefined &&
          usdAmount >= this.cumulativeSessionCostUsd
        ) {
          this.cumulativeSessionCostUsd = usdAmount;
          this.hasCumulativeCostBaseline = true;
        }
        return;
      }

      // Initialization and session/load can send unassociated metadata and
      // replay history. Work owns replay; do not import agent-side history.
      if (!this.sessionId) return;
      if (params.sessionId !== this.sessionId) return onFailure();
      if (
        update.sessionUpdate === 'agent_message_chunk' &&
        (update.content as { type?: unknown } | undefined)?.type === 'text'
      ) {
        const text = (update.content as { text: string }).text;
        if (text.length > 16_384) return onFailure();
        onText(text);
      }
      const metaUsage = (update._meta as { usage?: unknown } | undefined)
        ?.usage;
      let costFromUpdate: { costUsd: number } | undefined;
      if (usdAmount !== undefined) {
        if (!this.hasCumulativeCostBaseline) {
          // Establish baseline on first update after load when replay gave none.
          this.cumulativeSessionCostUsd = usdAmount;
          this.turnStartCostUsd = usdAmount;
          this.hasCumulativeCostBaseline = true;
        } else if (usdAmount >= this.cumulativeSessionCostUsd) {
          this.cumulativeSessionCostUsd = usdAmount;
          costFromUpdate = {
            costUsd: Number(
              (this.cumulativeSessionCostUsd - this.turnStartCostUsd).toFixed(
                12,
              ),
            ),
          };
        }
      }
      const usageFromMeta = extractUsageMetrics(
        update.sessionUpdate === 'usage_update'
          ? (update.usage ?? metaUsage ?? update)
          : metaUsage,
      );
      const usageFromCost = costFromUpdate
        ? extractUsageMetrics(costFromUpdate)
        : null;
      const usage = mergeUsageMetrics(usageFromMeta, usageFromCost);
      if (usage) {
        this.pendingTurnUsage = mergeUsageMetrics(this.pendingTurnUsage, usage);
      }
    };
    const app = client()
      .onRequest(
        CLIENT_METHODS.session_request_permission,
        async ({ params }): Promise<RequestPermissionResponse> => {
          const reject =
            params.sessionId === this.sessionId &&
            params.options.find((option) => option.kind === 'reject_once');
          const safeDeny: RequestPermissionResponse = {
            outcome: reject
              ? { outcome: 'selected', optionId: reject.optionId }
              : { outcome: 'cancelled' },
          };
          if (params.sessionId !== this.sessionId) {
            return { outcome: { outcome: 'cancelled' } };
          }
          if (!this.hooks.onPermissionRequest) {
            return safeDeny;
          }
          try {
            const decision = await this.hooks.onPermissionRequest({
              sessionId: params.sessionId,
              toolCall: params.toolCall,
              options: params.options.map((o) => ({
                optionId: o.optionId,
                name: o.name,
                kind: o.kind,
              })),
            });
            if (decision.outcome === 'cancelled') {
              return { outcome: { outcome: 'cancelled' } };
            }
            if (
              decision.outcome === 'selected' &&
              params.options.some((o) => o.optionId === decision.optionId)
            ) {
              return {
                outcome: { outcome: 'selected', optionId: decision.optionId },
              };
            }
            return safeDeny;
          } catch {
            return safeDeny;
          }
        },
      )
      .onRequest('*', () => {
        throw RequestError.methodNotFound('unsupported');
      })
      .onNotification(CLIENT_METHODS.session_update, notifications);
    const output = new WritableStream<Uint8Array>({
      async write(bytes) {
        if (bytes.byteLength > maxFrameBytes)
          throw new Error('ACP input frame limit exceeded');
        await process.writeInput(bytes);
      },
      async close() {
        await process.closeInput();
      },
    });
    this.connection = app.connect(
      guardedTransport(
        ndJsonStream(output, byteStream(process.stdout, maxOutputBytes), {
          maxMessageBytes: Math.min(maxOutputBytes, maxAgentFrameBytes),
        }),
      ),
    );
    // Drain stderr without retaining or forwarding its contents.
    void (async () => {
      for await (const _chunk of process.stderr) {
        /* drain */
      }
    })().catch(onFailure);
    void process.wait().then(onFailure, onFailure);
    void this.connection.closed.then(onFailure, onFailure);
  }

  getCapabilities(): AcpSessionCapabilities | undefined {
    return this.capabilities ? { ...this.capabilities } : undefined;
  }

  async initialize(target: AcpSessionTarget): Promise<AcpSessionCapabilities> {
    const { agent } = this.connection;
    const initialization = await agent.request(AGENT_METHODS.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: 'smrt-harness', version: '1' },
    });
    if (initialization.protocolVersion !== PROTOCOL_VERSION)
      throw new Error('Unsupported ACP version');
    const loadSession = Boolean(initialization.agentCapabilities?.loadSession);
    const session = { cwd: target.cwd, mcpServers: [] };
    if (target.loadSessionId !== undefined) {
      if (!loadSession) throw new Error('ACP session load unsupported');
      this.loadSessionTargetId = target.loadSessionId;
      this.hasCumulativeCostBaseline = false;
      this.loadingSession = true;
      try {
        await agent.request(AGENT_METHODS.session_load, {
          ...session,
          sessionId: target.loadSessionId,
        });
      } finally {
        this.loadingSession = false;
      }
      this.sessionId = target.loadSessionId;
    } else {
      const result = await agent.request<NewSessionResponse>(
        AGENT_METHODS.session_new,
        session,
      );
      if (
        typeof result.sessionId !== 'string' ||
        !result.sessionId ||
        result.sessionId.length > 1024
      ) {
        throw new Error('Invalid ACP session ID');
      }
      this.sessionId = result.sessionId;
    }
    this.capabilities = {
      providerSessionId: this.sessionId,
      loadSession,
      resumed: target.loadSessionId !== undefined,
    };
    return this.getCapabilities() as AcpSessionCapabilities;
  }

  /** Throws `AcpTurnError` when the agent answered, so only the turn is over. */
  async prompt(text: string): Promise<StopReason> {
    if (!this.sessionId) throw new Error('ACP session not initialized');
    this.pendingTurnUsage = undefined;
    this.turnStartCostUsd = this.cumulativeSessionCostUsd;
    let response: PromptResponse;
    try {
      response = await this.connection.agent.request(
        AGENT_METHODS.session_prompt,
        {
          sessionId: this.sessionId,
          prompt: [{ type: 'text', text }],
        },
      );
    } catch (error) {
      if (this.pendingTurnUsage) {
        const flushed = this.pendingTurnUsage;
        this.pendingTurnUsage = undefined;
        this.hooks.onUsage?.(flushed);
      }
      if (error instanceof RequestError && !this.connection.signal.aborted)
        throw new AcpTurnError();
      throw error;
    }
    if (!stopReasons.includes(response?.stopReason)) {
      if (this.pendingTurnUsage) {
        const flushed = this.pendingTurnUsage;
        this.pendingTurnUsage = undefined;
        this.hooks.onUsage?.(flushed);
      }
      throw new AcpTurnError();
    }
    const raw = response as unknown as {
      usage?: unknown;
      _meta?: { usage?: unknown };
    };
    const responseUsage = extractUsageMetrics(raw.usage ?? raw._meta?.usage);
    const turnUsage = mergeUsageMetrics(this.pendingTurnUsage, responseUsage);
    this.pendingTurnUsage = undefined;
    if (turnUsage) {
      this.hooks.onUsage?.(turnUsage);
    }
    return response.stopReason;
  }

  async cancel(): Promise<void> {
    if (!this.sessionId) throw new Error('ACP session not initialized');
    await this.connection.agent.notify(AGENT_METHODS.session_cancel, {
      sessionId: this.sessionId,
    });
  }

  close(): void {
    this.connection.close();
  }
}
