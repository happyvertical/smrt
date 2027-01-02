import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { type AcpWorkerHost, createAcpWorker } from './acp-worker.js';
import type { WorkerInput } from './contracts.js';
import {
  type RemoteSandboxBackend,
  type RemoteSandboxProfile,
  remoteScopeId,
} from './remote-sandbox.js';
import {
  ActiveSessionRouter,
  type SessionBinding,
  type SessionEvent,
} from './session-wire.js';

const fixture = fileURLToPath(
  new URL('./test-fixtures/acp-stdio.mjs', import.meta.url),
);
const profile = {
  id: 'fixture-acp',
  imageRef: 'approved/acp',
  executable: process.execPath,
  argv: [fixture],
  workspaceMode: 'read-write',
  timeoutMs: 10_000,
  maxOutputBytes: 128 * 1024,
} satisfies RemoteSandboxProfile;

type FinishPhase = 'closeInput' | 'wait';

function testHost(
  options: {
    loadSessionId?: string;
    maxOutputBytes?: number;
    args?: string[];
    beforeFinish?: (phase: FinishPhase) => Promise<void>;
    onPermissionRequest?: AcpWorkerHost['onPermissionRequest'];
    onUsage?: AcpWorkerHost['onUsage'];
    onSessionOpened?: AcpWorkerHost['onSessionOpened'];
  } = {},
) {
  const events: SessionEvent[] = [];
  const input: WorkerInput = {
    job: {
      scope: {
        actorId: 'owner',
        tenantId: 'tenant',
        projectId: 'project',
        taskId: 'task',
        claimId: 'claim',
        contextId: 'context',
        jobId: 'job',
      },
      kind: 'coding',
      workspace: { id: 'workspace', kind: 'worktree', inputs: [] },
      instruction: 'initial',
    },
    sessionId: 'run-session',
    attemptId: 'attempt',
    instruction: 'initial',
    feedback: [],
    artifacts: [],
    signal: AbortSignal.timeout(10_000),
    deadline: Date.now() + 10_000,
  };
  let authorized = true;
  let allocationRunning = true;
  let processExited = false;
  let kill: (() => Promise<void>) | undefined;
  const backend: RemoteSandboxBackend = {
    start: vi.fn(async (request) => ({
      id: 'allocation',
      scopeId: request.scopeId,
    })),
    status: vi.fn(async () =>
      allocationRunning ? ('running' as const) : ('stopped' as const),
    ),
    exec: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    openProcess: vi.fn(async (_, command) => {
      const child = spawn(
        command.executable,
        [...(command.argv ?? []), ...(options.args ?? [])],
        { shell: false, env: {} },
      );
      const started = Date.now();
      const exited = new Promise<{ exitCode: number; durationMs: number }>(
        (resolve, reject) => {
          child.once('error', reject);
          child.once('close', (exitCode) => {
            processExited = true;
            resolve({
              exitCode: exitCode ?? 1,
              durationMs: Date.now() - started,
            });
          });
        },
      );
      kill = async () => {
        child.kill();
        await exited;
      };
      let inputClosed = false;
      return {
        stdout: child.stdout,
        stderr: child.stderr,
        writeInput: (bytes) =>
          new Promise<void>((resolve, reject) =>
            child.stdin.write(bytes, (err) => (err ? reject(err) : resolve())),
          ),
        closeInput: async () => {
          await options.beforeFinish?.('closeInput');
          child.stdin.end();
          inputClosed = true;
        },
        wait: async () => {
          if (inputClosed) await options.beforeFinish?.('wait');
          return exited;
        },
        cancel: async () => {
          allocationRunning = false;
          await kill?.();
        },
      };
    }),
    stop: vi.fn(async () => {
      allocationRunning = false;
      await kill?.();
    }),
  };
  const host: AcpWorkerHost = {
    backend,
    router: new ActiveSessionRouter(),
    authorize: vi.fn(
      async (candidate) =>
        authorized && remoteScopeId(candidate) === remoteScopeId(input),
    ),
    prepare: vi.fn(async (candidate) => ({
      scopeId: remoteScopeId(candidate),
      workspaceRef: 'ref-workspace',
      imageRef: profile.imageRef,
    })),
    resolveSession: vi.fn(async () => ({
      cwd: '/workspace',
      ...(options.loadSessionId
        ? { loadSessionId: options.loadSessionId }
        : {}),
    })),
    send: vi.fn(async (event) => {
      events.push(event);
    }),
    collect: vi.fn(async () => {
      expect(allocationRunning).toBe(true);
      expect(processExited).toBe(true);
      return [{ kind: 'diff', ref: 'checked-diff' }];
    }),
    ...(options.onPermissionRequest
      ? { onPermissionRequest: options.onPermissionRequest }
      : {}),
    ...(options.onUsage ? { onUsage: options.onUsage } : {}),
    ...(options.onSessionOpened
      ? { onSessionOpened: options.onSessionOpened }
      : {}),
  };
  const run = createAcpWorker(
    {
      ...profile,
      maxOutputBytes: options.maxOutputBytes ?? profile.maxOutputBytes,
    },
    host,
  ).run(input);
  function waitEvent(kind: SessionEvent['kind'], turnId?: string) {
    return vi.waitFor(() => {
      const event = events.find(
        (event) => event.kind === kind && (!turnId || event.turnId === turnId),
      );
      if (!event) throw new Error('Expected session event');
      return event;
    });
  }
  function command(
    opened: SessionEvent,
    sequence: number,
    kind: string,
    turnId: string,
    text?: string,
  ) {
    const {
      sequence: _sequence,
      kind: _kind,
      turnId: _turnId,
      ...binding
    } = opened as SessionBinding & {
      sequence: number;
      kind: string;
      turnId: string;
    };
    return {
      ...binding,
      sequence,
      kind,
      turnId,
      ...(text !== undefined ? { text } : {}),
    };
  }
  return {
    input,
    events,
    host,
    run,
    waitEvent,
    command,
    revoke() {
      authorized = false;
    },
  };
}

describe('configured ACP worker', () => {
  it('negotiates v1, denies permissions and unknown calls, holds one real process for follow-ups and explicit finish', async () => {
    const { input, events, host, run, waitEvent, command } = testHost();
    const opened = await waitEvent('opened');
    const initial = await waitEvent('completed', opened.turnId);
    expect(initial).toMatchObject({ stopReason: 'end_turn' });
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.stop).not.toHaveBeenCalled();
    expect(events.find((event) => event.kind === 'update')).toMatchObject({
      text: 'fixture-session turn-1 permission-denied',
    });
    const send = (
      sequence: number,
      kind: string,
      turnId: string,
      text?: string,
    ) =>
      host.router.receive(
        command(opened, sequence, kind, turnId, text),
        input.job.scope,
      );
    await expect(
      host.router.receive(command(opened, 1, 'prompt', 'foreign', 'hold'), {
        ...input.job.scope,
        actorId: 'other',
      }),
    ).rejects.toThrow();
    await expect(
      host.router.receive(
        {
          ...command(opened, 1, 'prompt', 'foreign', 'hold'),
          attemptId: 'other',
        },
        input.job.scope,
      ),
    ).rejects.toThrow();
    await send(1, 'prompt', 'second', 'hold');
    await waitEvent('update', 'second');
    await expect(send(1, 'prompt', 'duplicate', 'hold')).rejects.toThrow(
      'Stale',
    );
    await send(2, 'prompt', 'busy', 'should never run');
    await waitEvent('busy', 'busy');
    await send(3, 'cancel', 'second');
    await waitEvent('cancelled', 'second');
    await expect(send(4, 'prompt', 'second', 'duplicate turn')).rejects.toThrow(
      'Duplicate',
    );
    await send(4, 'prompt', 'third', 'next');
    await waitEvent('completed', 'third');
    expect(
      events.find(
        (event) => event.kind === 'update' && event.turnId === 'third',
      ),
    ).toMatchObject({ text: 'fixture-session turn-3 permission-denied' });
    expect(host.backend.openProcess).toHaveBeenCalledTimes(1);
    await send(5, 'finish', 'finish');
    await expect(run).resolves.toEqual({
      status: 'completed',
      artifacts: [{ kind: 'diff', ref: 'checked-diff' }],
    });
    expect(host.collect).toHaveBeenCalledTimes(1);
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ kind: 'closed', turnId: 'finish' });
    expect(events.map((event) => event.sequence)).toEqual(
      events.map((_, index) => index + 1),
    );
    await expect(send(6, 'prompt', 'late', 'late')).rejects.toThrow(
      'authority',
    );
  });

  it('uses advertised session/load and does not import provider replay', async () => {
    const { events, input, host, run, waitEvent, command } = testHost({
      loadSessionId: 'loaded-session',
    });
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    expect(events.filter((event) => event.kind === 'update')).toEqual([
      expect.objectContaining({
        text: 'loaded-session turn-1 permission-denied',
      }),
    ]);
    await host.router.receive(
      command(opened, 1, 'finish', 'finish'),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });

  it.each([
    { loadSessionId: 'loaded-session', args: ['--no-load'] },
    { args: ['--v2'] },
  ])('fails closed on negotiation mismatch %j', async (options) => {
    const { run, host, events } = testHost(options);
    await expect(run).resolves.toMatchObject({ status: 'failed' });
    expect(events).toEqual([]);
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
  });

  it('delivers a large streaming burst in order without losing chunks', async () => {
    const { input, host, run, waitEvent, command, events } = testHost({
      maxOutputBytes: 4 * 1024 * 1024,
    });
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'prompt', 'streaming', 'stream'),
      input.job.scope,
    );
    await waitEvent('completed', 'streaming');
    const output = events
      .filter(
        (event) => event.kind === 'update' && event.turnId === 'streaming',
      )
      .map((event) => ('text' in event ? event.text : ''))
      .join('');
    expect(output).toBe('x'.repeat(8_300));
    await host.router.receive(
      command(opened, 2, 'finish', 'finish'),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });

  it('interrupts a stalled collector when authority is revoked', async () => {
    const { input, host, run, waitEvent, command, revoke } = testHost();
    let collectingSignal: AbortSignal | undefined;
    vi.mocked(host.collect).mockImplementation(async (candidate) => {
      collectingSignal = candidate.signal;
      return new Promise(() => {});
    });
    const failure = expect(run).rejects.toThrow('authority');
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'finish', 'finish'),
      input.job.scope,
    );
    await vi.waitFor(() => expect(collectingSignal).toBeDefined());
    revoke();
    await failure;
    expect(collectingSignal?.aborted).toBe(true);
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
  });

  it('fails finish when no artifacts were collected', async () => {
    const { input, host, run, waitEvent, command, events } = testHost();
    vi.mocked(host.collect).mockResolvedValue([]);
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'finish', 'finish'),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'failed' });
    expect(events.at(-1)).toMatchObject({ kind: 'failed' });
  });

  it('tears down the worker on disconnect without collecting artifacts or reopening the session', async () => {
    const { input, host, run, waitEvent, command } = testHost();
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'prompt', 'disconnect', 'disconnect'),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'failed' });
    await waitEvent('disconnected', 'disconnect');
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.openProcess).toHaveBeenCalledTimes(1);
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
    await expect(
      host.router.receive(
        command(opened, 2, 'prompt', 'late', 'late'),
        input.job.scope,
      ),
    ).rejects.toThrow('authority');
  });

  async function started(options: Parameters<typeof testHost>[0] = {}) {
    const harness = testHost(options);
    const opened = await harness.waitEvent('opened');
    await harness.waitEvent('completed', opened.turnId);
    let sequence = 0;
    const send = (kind: string, turnId: string, text?: string) =>
      harness.host.router.receive(
        harness.command(opened, ++sequence, kind, turnId, text),
        harness.input.job.scope,
      );
    return { ...harness, send, initialTurn: opened.turnId as string };
  }

  it.each([
    'slow-cancel',
    'error-cancel',
    'bad-stop-cancel',
    'null-cancel',
  ])('ends only the turn, then takes a follow-up and finishes (%s)', async (mode) => {
    const { run, events, send, waitEvent } = await started();
    await send('prompt', 'cancelled-turn', mode);
    await waitEvent('update', 'cancelled-turn');
    await send('cancel', 'cancelled-turn');
    // A repeated cancel while the first is pending must not end the session.
    await send('cancel', 'cancelled-turn');
    await vi.waitFor(
      () =>
        expect(events).toContainEqual(
          expect.objectContaining({
            kind: 'cancelled',
            turnId: 'cancelled-turn',
          }),
        ),
      { timeout: 8_000 },
    );
    await send('prompt', 'follow-up', 'next');
    await waitEvent('completed', 'follow-up');
    await send('finish', 'finish');
    await expect(run).resolves.toEqual({
      status: 'completed',
      artifacts: [{ kind: 'diff', ref: 'checked-diff' }],
    });
  }, 12_000);

  it('still rejects a cancel for a turn it never had', async () => {
    const { send } = await started();
    await expect(send('cancel', 'never-a-turn')).rejects.toThrow('No matching');
  });

  it('keeps sequences usable after a late cancel', async () => {
    const { run, send, waitEvent, initialTurn } = await started();
    await send('cancel', initialTurn);
    await send('prompt', 'follow-up', 'next');
    await waitEvent('completed', 'follow-up');
    await send('finish', 'finish');
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });

  it('survives a tool update far larger than an outbound frame', async () => {
    const { run, send, waitEvent } = await started({
      maxOutputBytes: 1024 * 1024,
    });
    await send('prompt', 'bulk', 'bulk-tool-output');
    await waitEvent('completed', 'bulk');
    await send('finish', 'finish');
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });

  it('names a failed turn that nobody cancelled, without provider text', async () => {
    const { run, events, send } = await started();
    await send('prompt', 'broken', 'prompt-error');
    await expect(run).resolves.toEqual({
      status: 'failed',
      feedback: [],
      detail: 'prompt-failed',
    });
    expect(events.at(-1)).toMatchObject({
      kind: 'failed',
      turnId: 'broken',
      message: 'prompt-failed',
    });
    expect(JSON.stringify(events)).not.toContain('provider text');
  });

  it('gives up with a named reason when a cancel is never answered', async () => {
    const { run, events, send, waitEvent } = await started();
    await send('prompt', 'stuck', 'ignore-cancel');
    await waitEvent('update', 'stuck');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await send('cancel', 'stuck');
      await vi.advanceTimersByTimeAsync(59_000);
      expect(events.some((event) => event.kind === 'failed')).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
    } finally {
      vi.useRealTimers();
    }
    await expect(run).resolves.toEqual({
      status: 'failed',
      feedback: [],
      detail: 'cancel-timeout',
    });
    expect(events.at(-1)).toMatchObject({
      kind: 'failed',
      turnId: 'stuck',
      message: 'cancel-timeout',
    });
  });

  it('names a rejected final event', async () => {
    const { run, events, host, send } = await started();
    vi.mocked(host.send).mockImplementation(async (event) => {
      if (event.kind === 'closed') throw new Error('rejected');
      events.push(event);
    });
    await send('finish', 'finish');
    await expect(run).resolves.toEqual({
      status: 'failed',
      feedback: [],
      detail: 'event-delivery-failed',
    });
    expect(events.at(-1)).toMatchObject({
      kind: 'failed',
      message: 'event-delivery-failed',
    });
    expect(events.map((event) => event.sequence)).toEqual(
      events.map((_, index) => index + 1),
    );
  });

  it('still delivers why after the event queue overflows', async () => {
    const { run, events, host, send } = await started();
    const release = Promise.withResolvers<void>();
    vi.mocked(host.send).mockImplementation(async (event) => {
      await release.promise;
      events.push(event);
    });
    await send('prompt', 'held', 'hold');
    const busy = Array.from({ length: 40 }, (_, index) =>
      send('prompt', `busy-${index}`, 'x').catch(() => {}),
    );
    // Let the overflow happen and the terminal event queue behind the backlog.
    await new Promise((resolve) => setTimeout(resolve, 500));
    release.resolve();
    await Promise.all(busy);
    await expect(run).resolves.toMatchObject({
      detail: 'event-delivery-failed',
    });
    expect(events.at(-1)).toMatchObject({
      kind: 'failed',
      message: 'event-delivery-failed',
    });
  });

  it.each([
    'oversize',
    'foreign-session',
  ])('terminates an invalid ACP stream (%s)', async (text) => {
    const { input, host, run, waitEvent, command, events } = testHost();
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'prompt', 'invalid', text),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'failed' });
    expect(events.at(-1)).toMatchObject({
      kind: 'disconnected',
      turnId: 'invalid',
    });
    expect(
      events.some(
        (event) => event.kind === 'update' && event.turnId === 'invalid',
      ),
    ).toBe(false);
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
  });

  it('revokes an idle session and stops the allocation without owner interaction', async () => {
    const { host, run, waitEvent, revoke } = testHost();
    const failure = expect(run).rejects.toThrow('authority');
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    revoke();
    await failure;
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
  });

  it.each([
    'closeInput',
    'wait',
  ] as const)('stops a revoked session while graceful %s is pending', async (blockedPhase) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { input, events, host, run, waitEvent, command, revoke } = testHost({
      async beforeFinish(phase) {
        if (phase !== blockedPhase) return;
        entered.resolve();
        await release.promise;
      },
    });
    const outcome = run.catch((error: unknown) => error);

    try {
      const opened = await waitEvent('opened');
      await waitEvent('completed', opened.turnId);
      await host.router.receive(
        command(opened, 1, 'finish', 'finish'),
        input.job.scope,
      );
      await entered.promise;
      await expect(
        host.router.receive(
          command(opened, 2, 'prompt', 'late', 'late'),
          input.job.scope,
        ),
      ).rejects.toThrow('authority');
      revoke();

      await vi.waitFor(
        () => expect(host.backend.stop).toHaveBeenCalledTimes(1),
        { timeout: 2_000 },
      );
      await expect(outcome).resolves.toMatchObject({
        message: expect.stringContaining('authority'),
      });
      expect(host.collect).not.toHaveBeenCalled();
      expect(events.some((event) => event.kind === 'closed')).toBe(false);
    } finally {
      release.resolve();
      await outcome;
    }
  });

  it('extracts ACP token/cost usage keeping unknown fields null and attributing exclusive parent/child runs', async () => {
    const usages: unknown[] = [];
    const sessionInfos: unknown[] = [];
    const { input, host, run, waitEvent, command } = testHost({
      onUsage: (_inp, usage) => {
        usages.push(usage);
      },
      onSessionOpened: (info) => {
        sessionInfos.push(info.capabilities);
      },
    });
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'prompt', 'u1', 'usage-partial'),
      input.job.scope,
    );
    await waitEvent('completed', 'u1');
    await host.router.receive(
      command(opened, 2, 'prompt', 'u2', 'usage-full'),
      input.job.scope,
    );
    await waitEvent('completed', 'u2');
    await host.router.receive(
      command(opened, 3, 'prompt', 'u3', 'usage-split'),
      input.job.scope,
    );
    await waitEvent('completed', 'u3');
    await host.router.receive(
      command(opened, 4, 'finish', 'fin'),
      input.job.scope,
    );
    const res = await run;
    expect(res.status).toBe('completed');
    expect(sessionInfos).toEqual([
      {
        providerSessionId: 'fixture-session',
        loadSession: true,
        resumed: false,
      },
    ]);
    // Notification + prompt response for the same turn reconcile into a single onUsage invocation.
    expect(usages).toHaveLength(3);
    // Partial usage leaves totalTokens and costUsd as null (never 0) and costKnown=false.
    expect(usages[0]).toMatchObject({
      inputTokens: 120,
      outputTokens: 45,
      totalTokens: null,
      costUsd: null,
      costKnown: false,
      scope: 'exclusive',
      parentRunId: input.sessionId,
      runId: input.attemptId,
    });
    // Full usage includes totalTokens and costUsd with costKnown=true.
    expect(usages[1]).toMatchObject({
      inputTokens: 200,
      outputTokens: 80,
      totalTokens: 280,
      costUsd: 0.012,
      costKnown: true,
      scope: 'exclusive',
    });
    // Split usage merges notification costUsd (0.004) with prompt response token counts.
    expect(usages[2]).toMatchObject({
      inputTokens: 50,
      outputTokens: 10,
      totalTokens: 60,
      costUsd: 0.004,
      costKnown: true,
      scope: 'exclusive',
    });
    // Attempt total aggregates turns while preserving unknown totalTokens/costUsd as null.
    expect(res).toMatchObject({
      status: 'completed',
      usage: {
        inputTokens: 370,
        outputTokens: 135,
        totalTokens: null,
        costUsd: null,
        costKnown: false,
        scope: 'exclusive',
      },
    });
  });

  it('retains pending usage when a cancelled turn fails with an error', async () => {
    const usages: unknown[] = [];
    const { run, send, waitEvent } = await started({
      onUsage: (_inp, usage) => {
        usages.push(usage);
      },
    });
    await send('prompt', 'c-turn', 'usage-error-cancel');
    await waitEvent('update', 'c-turn');
    await send('cancel', 'c-turn');
    await waitEvent('cancelled', 'c-turn');
    await send('finish', 'fin');
    const res = await run;
    expect(res).toMatchObject({
      status: 'completed',
      usage: {
        inputTokens: 15,
        outputTokens: 5,
        totalTokens: 20,
        costUsd: 0.001,
        costKnown: true,
      },
    });
    expect(usages).toHaveLength(1);
  });

  it('converts cumulative ACP cost.amount into per-turn deltas and excludes resumed session replay cost', async () => {
    const freshUsages: unknown[] = [];
    const fresh = await started({
      onUsage: (_inp, usage) => {
        freshUsages.push(usage);
      },
    });
    await fresh.send('prompt', 'c1', 'usage-cum-1');
    await fresh.waitEvent('completed', 'c1');
    await fresh.send('prompt', 'c2', 'usage-cum-2');
    await fresh.waitEvent('completed', 'c2');
    await fresh.send('finish', 'fin');
    const freshRes = await fresh.run;
    expect(freshUsages[0]).toMatchObject({ costUsd: 0.01, costKnown: true });
    expect(freshUsages[1]).toMatchObject({ costUsd: 0.02, costKnown: true });
    expect(freshRes).toMatchObject({
      status: 'completed',
      usage: {
        inputTokens: 150,
        outputTokens: 50,
        totalTokens: 200,
        costUsd: 0.03,
        costKnown: true,
      },
    });

    const resumedUsages: unknown[] = [];
    const resumed = await started({
      loadSessionId: 'loaded-cost-session',
      onUsage: (_inp, usage) => {
        resumedUsages.push(usage);
      },
    });
    await resumed.send('prompt', 'r1', 'usage-loaded-delta');
    await resumed.waitEvent('completed', 'r1');
    await resumed.send('finish', 'fin-r');
    const resumedRes = await resumed.run;
    expect(resumedUsages).toHaveLength(1);
    expect(resumedUsages[0]).toMatchObject({
      costUsd: 0.015,
      costKnown: true,
      inputTokens: 40,
      outputTokens: 10,
      totalTokens: 50,
    });
    expect(resumedRes).toMatchObject({
      status: 'completed',
      usage: { costUsd: 0.015, costKnown: true },
    });
  });

  it('handles async onUsage rejection without unhandled rejection and fails closed', async () => {
    const { input, host, run, waitEvent, command } = testHost({
      onUsage: async () => {
        throw new Error('usage ledger unavailable');
      },
    });
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);
    await host.router.receive(
      command(opened, 1, 'prompt', 'u1', 'usage-full'),
      input.job.scope,
    );
    await waitEvent('completed', 'u1');
    await host.router
      .receive(command(opened, 2, 'finish', 'fin'), input.job.scope)
      .catch(() => {});
    await expect(run).resolves.toMatchObject({
      status: 'failed',
      detail: 'event-delivery-failed',
    });
  });

  it('routes structured permission cards through onPermissionRequest and fails closed to safe denial on error or unknown option', async () => {
    let callIdx = 0;
    const { input, host, run, waitEvent, command, events } = testHost({
      onPermissionRequest: async (req) => {
        callIdx++;
        if (callIdx === 1) {
          // Initial turn always requires reject_once on the fixture.
          return { outcome: 'deny' };
        }
        if (callIdx === 2) {
          // Host explicitly selects valid allow option.
          expect(req.options.some((o) => o.optionId === 'allow')).toBe(true);
          return { outcome: 'selected', optionId: 'allow' };
        }
        if (callIdx === 3) {
          // Bogus optionId must safely fall back to reject_once.
          return { outcome: 'selected', optionId: 'forged-option' };
        }
        // Thrown hook must safely fall back to reject_once.
        throw new Error('policy service down');
      },
    });
    const opened = await waitEvent('opened');
    await waitEvent('completed', opened.turnId);

    await host.router.receive(
      command(opened, 1, 'prompt', 'p-allow', 'permission-card'),
      input.job.scope,
    );
    await waitEvent('completed', 'p-allow');
    expect(
      events.some(
        (e) =>
          e.kind === 'update' &&
          e.turnId === 'p-allow' &&
          e.text.includes('perm-outcome:allow'),
      ),
    ).toBe(true);

    await host.router.receive(
      command(opened, 2, 'prompt', 'p-bogus', 'permission-card'),
      input.job.scope,
    );
    await waitEvent('completed', 'p-bogus');
    expect(
      events.some(
        (e) =>
          e.kind === 'update' &&
          e.turnId === 'p-bogus' &&
          e.text.includes('perm-outcome:reject'),
      ),
    ).toBe(true);

    await host.router.receive(
      command(opened, 3, 'prompt', 'p-throw', 'permission-card'),
      input.job.scope,
    );
    await waitEvent('completed', 'p-throw');
    expect(
      events.some(
        (e) =>
          e.kind === 'update' &&
          e.turnId === 'p-throw' &&
          e.text.includes('perm-outcome:reject'),
      ),
    ).toBe(true);

    await host.router.receive(
      command(opened, 4, 'finish', 'fin-perm'),
      input.job.scope,
    );
    await expect(run).resolves.toMatchObject({ status: 'completed' });
  });
});
