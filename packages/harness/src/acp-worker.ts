import { randomUUID } from 'node:crypto';
import { AcpSession, type AcpSessionTarget } from './acp-session.js';
import type { Worker, WorkerInput, WorkerResult } from './contracts.js';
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
const cancelGraceMs = 5_000;
const eventDeliveryTimeoutMs = 5_000;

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
  const turns = new Set([initialTurn]);
  type Outcome =
    | { kind: 'finish'; turnId: string }
    | { kind: 'failed' | 'disconnected' };
  let resolveOutcome!: (outcome: Outcome) => void;
  const outcome = new Promise<Outcome>((resolve) => {
    resolveOutcome = resolve;
  });
  let turnStarted = Promise.resolve();

  const fail = (kind: 'failed' | 'disconnected') => {
    if (closing) return;
    closing = true;
    unregister();
    session?.close();
    resolveOutcome({ kind });
  };
  const abort = () => fail('failed');
  signal.addEventListener('abort', abort, { once: true });

  // SDK handlers start in message arrival order, but may settle concurrently.
  // Keep transcript order while merging adjacent updates awaiting delivery.
  const emit = (detail: SessionEventDetails): Promise<void> => {
    if (
      detail.kind === 'update' &&
      pendingUpdate?.turnId === detail.turnId &&
      pendingUpdate.text.length + detail.text.length <= 16_384
    ) {
      pendingUpdate.text += detail.text;
      return events;
    }
    pendingUpdate = detail.kind === 'update' ? detail : undefined;
    if (++queued > maxPendingEvents) {
      queued--;
      fail('failed');
      return Promise.resolve();
    }
    events = events
      .then(async () => {
        if (pendingUpdate === detail) pendingUpdate = undefined;
        await authority();
        await whileActive(signal, () =>
          host.send({ ...binding, sequence: ++outbound, ...detail }),
        );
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
      emit({ kind, ...(activeTurn ? { turnId: activeTurn } : {}) }),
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
      const stopReason = await response;
      if (closing) return;
      await authority();
      clearTimeout(cancellation);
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
      if (command.turnId !== activeTurn || cancelRequested)
        throw new Error('No matching active turn');
      inbound++;
      cancelRequested = true;
      cancellation = setTimeout(() => fail('failed'), cancelGraceMs);
      try {
        await turnStarted;
        if (closing || activeTurn !== command.turnId) return;
        await authority();
        if (closing || activeTurn !== command.turnId) return;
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

  try {
    signal.throwIfAborted();
    session = new AcpSession(
      process,
      profile.maxOutputBytes,
      (text) => {
        if (!closing && activeTurn)
          void emit({ kind: 'update', turnId: activeTurn, text });
      },
      () => fail('disconnected'),
    );
    await session.initialize(target);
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
      signal.throwIfAborted();
      if (deliveryFailed) throw new Error('ACP event delivery failed');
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
          sequence: ++outbound,
          kind: 'closed',
          turnId: result.turnId,
        }),
      );
      return { status: 'completed', artifacts };
    }
    await terminal(result.kind);
    return { status: 'failed', feedback: [] };
  } catch {
    await terminal('failed');
    return { status: 'failed', feedback: [] };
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
export function createAcpWorker(config: unknown, host: AcpWorkerHost): Worker {
  const profile = validateRemoteSandboxProfile(config);
  return {
    id: profile.id,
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
