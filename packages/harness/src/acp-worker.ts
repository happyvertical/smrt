import { randomUUID } from 'node:crypto';
import {
  type AcpPermissionDecision,
  type AcpPermissionRequest,
  AcpSession,
  type AcpSessionCapabilities,
  type AcpSessionTarget,
  AcpTurnError,
} from './acp-session.js';
import type {
  UsageMetrics,
  Worker,
  WorkerFailureDetail,
  WorkerInput,
  WorkerMetadata,
  WorkerResult,
} from './contracts.js';
import {
  assertRemoteAuthority,
  type RemoteSandboxHandle,
  type RemoteSandboxHost,
  type RemoteSandboxProfile,
  validateRemoteSandboxProfile,
  whileActive,
  withRemoteSandbox,
} from './remote-sandbox.js';
import {
  type ActiveSessionRouter,
  type SessionBinding,
  type SessionCommand,
  type SessionEvent,
  type SessionEventDetails,
  sessionBinding,
} from './session-wire.js';
import { artifactReferences, exactKeys } from './validation.js';

export interface AcpWorkerHost extends RemoteSandboxHost {
  /** Shared with the trusted authenticated inbound Work transport. */
  router: ActiveSessionRouter;
  /** Deliver the normalized event to its authoritative scoped Work run. */
  send(event: SessionEvent): Promise<void>;
  /** Resolve session cwd and optional same-attempt resume ID at the host boundary. */
  resolveSession(
    input: WorkerInput,
    profile: RemoteSandboxProfile,
    handle: RemoteSandboxHandle,
  ): Promise<AcpSessionTarget>;
  /** Optional structured permission-card hook; defaults to safe denial on absence/error. */
  onPermissionRequest?(
    request: AcpPermissionRequest & { workerSessionId: string },
    input: WorkerInput,
  ): Promise<AcpPermissionDecision> | AcpPermissionDecision;
  /** Optional exclusive usage attribution hook (parent/child never double-counted). */
  onUsage?(input: WorkerInput, usage: UsageMetrics): Promise<void> | void;
  /** Optional callback receiving negotiated capabilities and providerSessionId for load/reconnect. */
  onSessionOpened?(info: {
    input: WorkerInput;
    binding: SessionBinding;
    capabilities: AcpSessionCapabilities;
  }): Promise<void> | void;
}

function validTarget(target: unknown): target is AcpSessionTarget {
  return (
    !!target &&
    typeof target === 'object' &&
    exactKeys(
      target,
      Object.hasOwn(target, 'loadSessionId')
        ? ['cwd', 'loadSessionId']
        : ['cwd'],
    ) &&
    typeof target.cwd === 'string' &&
    target.cwd.startsWith('/') &&
    target.cwd.length <= 1024 &&
    !target.cwd.includes('\0') &&
    !target.cwd.split('/').some((part) => part === '..' || part === '.') &&
    (!Object.hasOwn(target, 'loadSessionId') ||
      (typeof target.loadSessionId === 'string' &&
        target.loadSessionId.length > 0 &&
        target.loadSessionId.length <= 1024))
  );
}

const maxCommands = 512;
const maxPendingEvents = 32;
const authorityPollMs = 500;
/** Only an agent that never answers a cancelled prompt reaches this. */
const cancelGraceMs = 60_000;
const eventDeliveryTimeoutMs = 5_000;

function addUsageField(
  left: number | null | undefined,
  right: number | null | undefined,
): number | null {
  return typeof left === 'number' && typeof right === 'number'
    ? left + right
    : null;
}

function accumulateUsage(
  current: UsageMetrics | undefined,
  next: UsageMetrics,
): UsageMetrics {
  if (!current) return { ...next };
  const costUsd = addUsageField(current.costUsd, next.costUsd);
  return {
    inputTokens: addUsageField(current.inputTokens, next.inputTokens),
    outputTokens: addUsageField(current.outputTokens, next.outputTokens),
    totalTokens: addUsageField(current.totalTokens, next.totalTokens),
    cacheReadTokens: addUsageField(
      current.cacheReadTokens,
      next.cacheReadTokens,
    ),
    cacheWriteTokens: addUsageField(
      current.cacheWriteTokens,
      next.cacheWriteTokens,
    ),
    reasoningTokens: addUsageField(
      current.reasoningTokens,
      next.reasoningTokens,
    ),
    costUsd,
    costKnown: current.costKnown && next.costKnown && costUsd !== null,
    ...((next.model ?? current.model)
      ? { model: next.model ?? current.model }
      : {}),
    ...((next.provider ?? current.provider)
      ? { provider: next.provider ?? current.provider }
      : {}),
    scope: 'exclusive',
    ...(next.parentRunId ? { parentRunId: next.parentRunId } : {}),
    ...(next.runId ? { runId: next.runId } : {}),
  };
}

async function runSession(
  input: WorkerInput,
  profile: RemoteSandboxProfile,
  host: AcpWorkerHost,
  handle: RemoteSandboxHandle,
  attemptSignal: AbortSignal,
): Promise<WorkerResult> {
  const revocation = new AbortController();
  const signal = AbortSignal.any([attemptSignal, revocation.signal]);
  const authority = () => assertRemoteAuthority(input, profile, host, signal);
  const target = await host.resolveSession(input, profile, handle);
  if (!validTarget(target)) throw new Error('Invalid ACP session binding');
  await authority();
  const process = await host.backend.openProcess(handle, {
    executable: profile.executable,
    argv: profile.argv,
    cwd: profile.cwd,
    timeoutMs: input.deadline - Date.now(),
    maxOutputBytes: profile.maxOutputBytes,
  });
  let session: AcpSession | undefined;
  let unregister = () => {};
  let polling: ReturnType<typeof setInterval> | undefined;
  let cancellation: ReturnType<typeof setTimeout> | undefined;
  let closing = false;
  let activeTurn: string | undefined = randomUUID();
  const initialTurn = activeTurn;
  let cancelRequested = false;
  let inbound = 0;
  let outbound = 0;
  let queued = 0;
  let events = Promise.resolve();
  let pendingUpdate:
    | Extract<SessionEventDetails, { kind: 'update' }>
    | undefined;
  let opened = false;
  let deliveryFailed = false;
  let processStopped = false;
  let pollingAuthority = false;
  const binding = sessionBinding(input, randomUUID());
  let aggregatedUsage: UsageMetrics | undefined;
  let usageDelivery = Promise.resolve();
  let usageFailed = false;
  const turns = new Set([initialTurn]);
  let settledTurn: string | undefined;
  let detail: WorkerFailureDetail | undefined;
  type Outcome =
    | { kind: 'finish'; turnId: string }
    | { kind: 'failed' | 'disconnected' };
  let resolveOutcome!: (outcome: Outcome) => void;
  const outcome = new Promise<Outcome>((resolve) => {
    resolveOutcome = resolve;
  });
  let turnStarted = Promise.resolve();

  const fail = (
    kind: 'failed' | 'disconnected',
    cause?: WorkerFailureDetail,
  ) => {
    if (closing) return;
    closing = true;
    detail = cause;
    unregister();
    session?.close();
    resolveOutcome({ kind });
  };
  const abort = () => fail('failed');
  signal.addEventListener('abort', abort, { once: true });

  // SDK handlers start in message arrival order, but may settle concurrently.
  // Keep transcript order while merging adjacent updates awaiting delivery.
  const emit = (event: SessionEventDetails): Promise<void> => {
    if (
      event.kind === 'update' &&
      pendingUpdate?.turnId === event.turnId &&
      pendingUpdate.text.length + event.text.length <= 16_384
    ) {
      pendingUpdate.text += event.text;
      return events;
    }
    pendingUpdate = event.kind === 'update' ? event : undefined;
    // The terminal event is exempt: it is the one that says why the queue filled.
    const last = event.kind === 'failed' || event.kind === 'disconnected';
    if (++queued > maxPendingEvents && !last) {
      queued--;
      fail('failed', 'event-delivery-failed');
      return Promise.resolve();
    }
    events = events
      .then(async () => {
        if (pendingUpdate === event) pendingUpdate = undefined;
        await authority();
        await whileActive(signal, () =>
          // A rejected event leaves no gap before the one that says why.
          host.send({ ...binding, sequence: outbound + 1, ...event }),
        ).catch((error) => {
          // Also set while finishing, when `fail` no longer acts.
          detail ??= 'event-delivery-failed';
          fail('failed', 'event-delivery-failed');
          throw error;
        });
        outbound++;
      })
      .catch(() => {
        deliveryFailed = true;
        fail('failed');
      })
      .finally(() => {
        queued--;
      });
    return events;
  };

  const stop = async () => {
    if (processStopped) return;
    await process.cancel();
    processStopped = true;
  };

  const terminal = async (kind: 'failed' | 'disconnected') => {
    await stop();
    if (!opened || signal.aborted) return;
    const delivery = AbortSignal.any([
      signal,
      AbortSignal.timeout(eventDeliveryTimeoutMs),
    ]);
    await whileActive(delivery, () =>
      emit({
        kind,
        ...(activeTurn ? { turnId: activeTurn } : {}),
        ...(detail ? { message: detail } : {}),
      }),
    ).catch(() => {});
  };

  const prompt = async (turnId: string, text: string) => {
    let markStarted!: () => void;
    turnStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    try {
      await authority();
      if (closing) return;
      if (!session) throw new Error('ACP session unavailable');
      const response = session.prompt(text);
      markStarted();
      const stopReason = await response.catch((error: unknown) => {
        // A cancelled turn may answer with an error; the session is still good.
        if (cancelRequested && error instanceof AcpTurnError)
          return 'cancelled' as const;
        fail(
          'failed',
          error instanceof AcpTurnError
            ? 'prompt-failed'
            : 'agent-disconnected',
        );
        throw error;
      });
      settledTurn = turnId;
      clearTimeout(cancellation);
      if (closing) return;
      await authority();
      activeTurn = undefined;
      cancelRequested = false;
      if (stopReason === 'cancelled') await emit({ kind: 'cancelled', turnId });
      else await emit({ kind: 'completed', turnId, stopReason });
    } catch {
      fail('failed');
    } finally {
      markStarted();
    }
  };

  const receive = async (command: SessionCommand) => {
    await authority();
    if (closing || command.sequence !== inbound + 1 || inbound >= maxCommands)
      throw new Error('Stale session command');
    if (command.kind === 'cancel') {
      if (!turns.has(command.turnId))
        throw new Error('No matching active turn');
      inbound++;
      const over = () =>
        closing ||
        activeTurn !== command.turnId ||
        settledTurn === command.turnId;
      // The owner cannot see that a turn just ended, and Work ends the attempt
      // on a rejected command, so a late or repeated cancel does nothing.
      if (over() || cancelRequested) return;
      cancelRequested = true;
      cancellation = setTimeout(
        () => fail('failed', 'cancel-timeout'),
        cancelGraceMs,
      );
      try {
        await turnStarted;
        if (over()) return;
        await authority();
        if (over()) return;
        if (!session) throw new Error('ACP session unavailable');
        await session.cancel();
      } catch {
        fail('failed');
      }
      return;
    }
    if (turns.has(command.turnId)) throw new Error('Duplicate session turn');
    inbound++;
    turns.add(command.turnId);
    if (activeTurn) {
      await emit({
        kind: 'busy',
        turnId: command.turnId,
        message: 'A foreground turn is active',
      });
      return;
    }
    if (command.kind === 'finish') {
      closing = true;
      unregister();
      resolveOutcome({ kind: 'finish', turnId: command.turnId });
      return;
    }
    activeTurn = command.turnId;
    void prompt(command.turnId, command.text);
  };

  const failed = (): WorkerResult => ({
    status: 'failed',
    feedback: [],
    // A revoked or expired attempt has its own cause, outside the worker.
    ...(detail && !signal.aborted ? { detail } : {}),
  });

  const onPermissionRequest = host.onPermissionRequest;
  try {
    signal.throwIfAborted();
    session = new AcpSession(
      process,
      profile.maxOutputBytes,
      (text) => {
        if (!closing && activeTurn)
          void emit({ kind: 'update', turnId: activeTurn, text });
      },
      () => fail('disconnected', 'agent-disconnected'),
      {
        ...(onPermissionRequest
          ? {
              onPermissionRequest: (req) =>
                onPermissionRequest(
                  { ...req, workerSessionId: binding.workerSessionId },
                  input,
                ),
            }
          : {}),
        onUsage: (usage) => {
          const attributed: UsageMetrics = {
            ...usage,
            scope: 'exclusive',
            parentRunId: input.sessionId,
            runId: input.attemptId,
          };
          aggregatedUsage = accumulateUsage(aggregatedUsage, attributed);
          if (host.onUsage) {
            usageDelivery = usageDelivery
              .then(() => host.onUsage?.(input, attributed))
              .catch(() => {
                usageFailed = true;
                fail('failed', 'event-delivery-failed');
              });
          }
        },
      },
    );
    const capabilities = await session.initialize(target);
    await authority();
    await host.onSessionOpened?.({ input, binding, capabilities });
    await authority();
    if (closing) throw new Error('ACP disconnected during initialization');
    unregister = host.router.register(input, binding, receive);
    opened = true;
    void emit({ kind: 'opened', turnId: initialTurn });
    void prompt(
      initialTurn,
      `${input.instruction}\n\nScoped input, artifact and check-evidence references:\n${JSON.stringify({ inputs: input.job.workspace.inputs, artifacts: input.artifacts, feedback: input.feedback })}`,
    );
    polling = setInterval(() => {
      if (signal.aborted || pollingAuthority) return;
      pollingAuthority = true;
      void authority()
        .catch((error) => revocation.abort(error))
        .finally(() => {
          pollingAuthority = false;
        });
    }, authorityPollMs);
    const result = await outcome;
    if (result.kind === 'finish') {
      await whileActive(signal, () => events);
      await whileActive(signal, () => usageDelivery);
      signal.throwIfAborted();
      if (deliveryFailed || usageFailed)
        throw new Error('ACP event delivery failed');
      // The Nomad backend cancels by stopping the allocation. Finish via EOF
      // and await clean process exit while the live claim still authorizes it.
      await whileActive(signal, () => process.closeInput());
      signal.throwIfAborted();
      const exit = await whileActive(signal, () => process.wait());
      processStopped = true;
      session.close();
      if (exit.exitCode !== 0)
        throw new Error('ACP process exited unsuccessfully');
      await authority();
      const artifacts = await whileActive(signal, () =>
        host.collect({ ...input, signal }, profile, handle),
      );
      await authority();
      if (!artifactReferences(artifacts) || artifacts.length === 0)
        throw new Error('Invalid ACP artifacts');
      // Delivery of the final event is required before returning to the checker.
      await whileActive(signal, () =>
        host.send({
          ...binding,
          sequence: outbound + 1,
          kind: 'closed',
          turnId: result.turnId,
        }),
      ).catch((error) => {
        detail ??= 'event-delivery-failed';
        throw error;
      });
      outbound++;
      return {
        status: 'completed',
        artifacts,
        ...(aggregatedUsage ? { usage: aggregatedUsage } : {}),
      };
    }
    await terminal(result.kind);
    return failed();
  } catch {
    await terminal('failed');
    return failed();
  } finally {
    closing = true;
    unregister();
    signal.removeEventListener('abort', abort);
    clearInterval(polling);
    clearTimeout(cancellation);
    session?.close();
    revocation.abort();
    await stop();
  }
}

/** Configured ACP worker holds its scoped allocation until owner finalization. */
export function createAcpWorker(
  config: unknown,
  host: AcpWorkerHost,
  metadata?: WorkerMetadata,
): Worker {
  const profile = validateRemoteSandboxProfile(config);
  return {
    id: profile.id,
    metadata: {
      workspaceModes: [profile.workspaceMode],
      ...metadata,
    },
    async run(input) {
      return withRemoteSandbox(
        input,
        profile,
        host,
        (handle, signal, scopedInput) =>
          runSession(scopedInput, profile, host, handle, signal),
      );
    },
  };
}
