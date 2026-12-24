import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExternalCodingAgentRuns } from '@happyvertical/smrt-agents/server';
import { ensureSystemTables, getAiRun } from '@happyvertical/smrt-core';
import type { AgentTurnOptions } from '@happyvertical/smrt-inference/server';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ArtifactReference,
  type AttemptReport,
  createCliWorker,
  createConfiguredWorker,
  FixedWorkerForeman,
  HarnessOrchestrator,
  HarnessRegistry,
  type HarnessRunAuthority,
  HeadlessForeman,
  type Job,
  type JobAuthority,
  type JobNotice,
  type JobScope,
  type OrchestratorOptions,
  type RemoteSandboxBackend,
  remoteScopeId,
  type WorkerInput,
} from './index.js';

const render = { kind: 'preview', ref: 'asset:preview' };
const evidence = { kind: 'check', ref: 'asset:evidence' };
const published = { kind: 'delivery', ref: 'asset:published' };

describe.each(['sqlite', 'duckdb'] as const)('harness on %s', (engine) => {
  let db: DatabaseInterface;
  let principalDb: DatabaseInterface;
  let directory: string;
  let scope: JobScope;
  let job: Job;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'smrt-harness-'));
    db = await getDatabase({ type: engine, url: join(directory, 'runs.db') });
    await ensureSystemTables(db, engine);
    // The owning run store supports DuckDB. Chat's principal resolver uses
    // the users schema (including cascading FKs), hosted in SQLite here.
    principalDb =
      engine === 'sqlite'
        ? db
        : await getDatabase({
            type: 'sqlite',
            url: join(directory, 'principals.db'),
          });
    if (principalDb !== db) await ensureSystemTables(principalDb, 'sqlite');
    scope = {
      tenantId: randomUUID(),
      actorId: randomUUID(),
      projectId: randomUUID(),
      taskId: randomUUID(),
      claimId: randomUUID(),
      contextId: randomUUID(),
      jobId: randomUUID(),
    };
    job = {
      scope,
      kind: 'render',
      workspace: { id: 'preview-workspace', kind: 'files', inputs: [] },
      instruction: 'Render the scene',
    };
  });

  afterEach(async () => {
    if (principalDb !== db) await principalDb.close?.();
    await db.close?.();
    await rm(directory, { recursive: true, force: true });
  });

  function fixture() {
    const reports = new Map<string, AttemptReport>();
    const notices: JobNotice[] = [];
    const registry = new HarnessRegistry();
    const worker = vi.fn(async (_input: WorkerInput) => ({
      status: 'completed' as const,
      artifacts: [render],
    }));
    const checker = vi.fn(async () => ({ passed: true, evidence: [evidence] }));
    const publisher = vi.fn(async () => ({
      status: 'published' as const,
      artifacts: [published],
    }));
    registry.workspaces.register({ id: 'files', validate: () => true });
    registry.workers.register({ id: 'renderer', run: worker });
    registry.checkers.register({ id: 'visual-checker', check: checker });
    registry.publishers.register({ id: 'asset-publisher', publish: publisher });
    registry.kinds.register({
      id: 'render',
      workspaceKind: 'files',
      workers: ['renderer'],
      checker: 'visual-checker',
      publisher: 'asset-publisher',
      limits: {
        maxSteps: 4,
        maxRetries: 1,
        timeoutMs: 10_000,
        foremanToolSteps: 2,
      },
    });
    const ai = {
      chat: vi.fn(async () => ({
        content: JSON.stringify({
          worker: 'renderer',
          instruction: 'Apply render settings',
        }),
        finishReason: 'stop',
      })),
    };
    const foreman = new HeadlessForeman({ ai, db: principalDb });
    const authorize = vi.fn<OrchestratorOptions['authorize']>(
      async (): Promise<JobAuthority> => ({
        scope,
        principal: {
          runAsUserId: scope.actorId,
          tenantId: scope.tenantId,
          allowedTools: [],
        },
      }),
    );
    const options: OrchestratorOptions = {
      registry,
      foreman,
      authorize,
      runs: {
        db,
        supervisorId: 'host',
        usageTracking: true,
        authorize: () => true,
      },
      artifacts: {
        async saveReport(_context, report) {
          const ref = `report:${randomUUID()}`;
          reports.set(ref, structuredClone(report));
          return { kind: 'report', ref };
        },
        async authorize(_context, artifact) {
          return artifact.ref.startsWith('asset:') || reports.has(artifact.ref);
        },
      },
      transport: {
        async send(notice) {
          notices.push(notice);
        },
      },
    };
    const orchestrator = new HarnessOrchestrator(options);
    const reader = new ExternalCodingAgentRuns({
      db,
      tenantId: scope.tenantId,
      actorId: 'host',
      usageTracking: true,
      authorize: () => true,
    });
    return {
      registry,
      worker,
      checker,
      publisher,
      ai,
      authorize,
      orchestrator,
      reports,
      notices,
      reader,
      options,
    };
  }

  function hostFixture() {
    const f = fixture();
    f.registry.kinds.get('render').limits.maxRetries = 0;
    const sessionId = randomUUID();
    const attemptId = randomUUID();
    const authority = {
      open: vi.fn<HarnessRunAuthority['open']>(async () => sessionId),
      start: vi.fn<HarnessRunAuthority['start']>(async (_session, runner) => ({
        attemptId,
        revision: runner === 'host' ? 8 : 7,
      })),
      report: vi.fn<HarnessRunAuthority['report']>(async () => {}),
      close: vi.fn<HarnessRunAuthority['close']>(async () => {}),
    };
    const create = vi.fn((_job: Job) => authority);
    const orchestrator = new HarnessOrchestrator({
      ...f.options,
      foreman: new FixedWorkerForeman('renderer'),
      runs: { mode: 'host', supervisorId: 'host', create },
    });
    return { ...f, orchestrator, authority, create, sessionId, attemptId };
  }

  it('uses the admitted host session and one canonical attempt for worker and terminal reports without a model call', async () => {
    const f = hostFixture();
    await expect(f.orchestrator.run(job)).resolves.toEqual({
      sessionId: f.sessionId,
      status: 'published',
      artifacts: [published],
    });
    const context = expect.objectContaining({
      job,
      sessionId: f.sessionId,
      attemptId: f.attemptId,
    });
    expect(f.create).toHaveBeenCalledWith(job);
    expect(f.authority.start.mock.calls).toEqual([
      [f.sessionId, 'renderer'],
      [f.sessionId, 'host'],
    ]);
    expect(f.worker).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        job,
        sessionId: f.sessionId,
        attemptId: f.attemptId,
        instruction: job.instruction,
      }),
    );
    expect(f.checker).toHaveBeenCalledExactlyOnceWith(context, [render]);
    expect(f.publisher).toHaveBeenCalledExactlyOnceWith(context, [render]);
    expect(f.authority.report).toHaveBeenNthCalledWith(
      1,
      context,
      expect.objectContaining({ worker: 'renderer', status: 'completed' }),
      expect.objectContaining({ kind: 'report' }),
      7,
    );
    expect(f.authority.report).toHaveBeenNthCalledWith(
      2,
      context,
      expect.objectContaining({ worker: 'host', status: 'completed' }),
      expect.objectContaining({ kind: 'report' }),
      8,
    );
    expect(f.authority.close).toHaveBeenCalledExactlyOnceWith(f.sessionId);
    expect(
      f.notices.map((notice) => [
        notice.kind,
        notice.sessionId,
        notice.attemptId,
      ]),
    ).toEqual([
      ['started', f.sessionId, undefined],
      ['attempt', f.sessionId, f.attemptId],
      ['finished', f.sessionId, f.attemptId],
    ]);
    expect(f.ai.chat).not.toHaveBeenCalled();
    await expect(getAiRun(db, f.sessionId)).resolves.toBeNull();
    await expect(getAiRun(db, f.attemptId)).resolves.toBeNull();
  });

  it('rejects host retries before opening an authoritative run', async () => {
    const f = hostFixture();
    f.registry.kinds.get('render').limits.maxRetries = 1;
    await expect(f.orchestrator.run(job)).rejects.toThrow(
      'requires one worker attempt',
    );
    expect(f.create).not.toHaveBeenCalled();
    expect(f.worker).not.toHaveBeenCalled();
  });

  it.each([
    ['cancel-timeout', 'worker-failed'],
    ['free provider text', 'adapter-failed'],
  ])('records a worker failure detail only from the fixed list (%s)', async (detail, reason) => {
    const f = hostFixture();
    f.worker.mockResolvedValueOnce({
      status: 'failed',
      feedback: [],
      detail,
    } as never);
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    const report = [...f.reports.values()].find(
      (entry) => (entry as { worker: string }).worker === 'renderer',
    );
    expect(report).toMatchObject({ reason });
    expect((report as { detail?: string }).detail).toBe(
      reason === 'worker-failed' ? detail : undefined,
    );
  });

  it('keeps artifact authorization ahead of fixed-worker dispatch', async () => {
    const f = hostFixture();
    job.workspace.inputs = [{ kind: 'preview', ref: 'foreign:input' }];
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).not.toHaveBeenCalled();
    expect(f.publisher).not.toHaveBeenCalled();
    expect(f.authority.start.mock.calls).toEqual([[f.sessionId, 'host']]);
  });

  it('does not dispatch an unregistered fixed worker or fall back to a model', async () => {
    const f = hostFixture();
    const orchestrator = new HarnessOrchestrator({
      ...f.options,
      foreman: new FixedWorkerForeman('missing-worker'),
      runs: { mode: 'host', supervisorId: 'host', create: f.create },
    });
    await expect(orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).not.toHaveBeenCalled();
    expect(f.ai.chat).not.toHaveBeenCalled();
    expect(f.authority.start.mock.calls).toEqual([[f.sessionId, 'host']]);
  });

  it('propagates a lost terminal report after one publication without closing or retrying', async () => {
    const f = hostFixture();
    f.authority.report.mockResolvedValueOnce(undefined);
    f.authority.report.mockRejectedValueOnce(new Error('terminal report lost'));
    await expect(f.orchestrator.run(job)).rejects.toThrow(
      'terminal report lost',
    );
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.publisher).toHaveBeenCalledOnce();
    expect(f.authority.close).not.toHaveBeenCalled();
    expect(f.notices.map((notice) => notice.kind)).toEqual([
      'started',
      'attempt',
    ]);
    await expect(f.orchestrator.run(job)).rejects.toThrow('already started');
  });

  it.each([
    'open',
    'start',
    'report',
    'close',
  ] as const)('propagates uncertain host %s without replacing the run or repeating work', async (operation) => {
    const f = hostFixture();
    f.authority[operation].mockRejectedValueOnce(new Error('lost response'));
    await expect(f.orchestrator.run(job)).rejects.toThrow('lost response');
    await expect(f.orchestrator.run(job)).rejects.toThrow('already started');
    expect(f.authority[operation]).toHaveBeenCalledOnce();
    expect(f.worker).toHaveBeenCalledTimes(
      ['report', 'close'].includes(operation) ? 1 : 0,
    );
    expect(f.publisher).toHaveBeenCalledTimes(operation === 'close' ? 1 : 0);
    expect(f.notices.some((notice) => notice.kind === 'finished')).toBe(false);
  });

  it.each([
    'foreign attempt',
    'stale revision',
  ] as const)('refuses publication if the host terminal reports a %s', async (fault) => {
    const f = hostFixture();
    f.authority.start.mockResolvedValueOnce({
      attemptId: f.attemptId,
      revision: 7,
    });
    f.authority.start.mockResolvedValueOnce({
      attemptId: fault === 'foreign attempt' ? randomUUID() : f.attemptId,
      revision: fault === 'stale revision' ? 7 : 8,
    });
    await expect(f.orchestrator.run(job)).rejects.toThrow(
      'advance the canonical attempt',
    );
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.publisher).not.toHaveBeenCalled();
    expect(f.authority.report).toHaveBeenCalledOnce();
    expect(f.authority.close).not.toHaveBeenCalled();
  });

  it.each([
    'dispatch',
    'publish',
  ] as const)('keeps the live %s gate in host mode', async (denied) => {
    const f = hostFixture();
    f.authorize.mockImplementation(async (_job, phase) =>
      phase === denied
        ? null
        : {
            scope,
            principal: { runAsUserId: scope.actorId, tenantId: scope.tenantId },
          },
    );
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).toHaveBeenCalledTimes(denied === 'dispatch' ? 0 : 1);
    expect(f.publisher).not.toHaveBeenCalled();
    expect(f.authority.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ attemptId: f.attemptId }),
      expect.objectContaining({ worker: 'host', status: 'failed' }),
      expect.anything(),
      8,
    );
  });

  it('does not retry a failed check and records a terminal reconciliation when publication is uncertain', async () => {
    const f = hostFixture();
    f.checker.mockResolvedValueOnce({ passed: false, evidence: [evidence] });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.publisher).not.toHaveBeenCalled();
    const next = hostFixture();
    next.publisher.mockRejectedValueOnce(new Error('lost response'));
    await expect(next.orchestrator.run(job)).resolves.toMatchObject({
      status: 'reconciliation-required',
    });
    expect(next.authority.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ attemptId: next.attemptId }),
      expect.objectContaining({
        worker: 'host',
        status: 'reconciliation-required',
        reason: 'publish-unknown',
      }),
      expect.anything(),
      8,
    );
    await expect(next.orchestrator.run(job)).rejects.toThrow('already started');
    expect(next.publisher).toHaveBeenCalledOnce();
  });

  it('executes a non-code job with the real headless turn and reads persisted session, worker and publisher attempts', async () => {
    const f = fixture();
    const result = await f.orchestrator.run(job);
    expect(result).toMatchObject({
      status: 'published',
      artifacts: [published],
    });
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.checker).toHaveBeenCalledOnce();
    expect(f.publisher).toHaveBeenCalledOnce();
    expect(f.ai.chat).toHaveBeenCalledOnce();
    await expect(f.reader.getSession(result.sessionId)).resolves.toMatchObject({
      status: 'done',
    });
    const outcomes = await f.reader.readOutcomes(result.sessionId);
    expect(outcomes.map((o) => o.outcome)).toEqual(['completed', 'completed']);
    expect(
      outcomes.map((o) => f.reports.get(o.payloadRef ?? '')),
    ).toMatchObject([
      { worker: 'renderer', artifacts: [render], evidence: [evidence] },
      { worker: 'host', artifacts: [published] },
    ]);
    for (const outcome of outcomes) {
      await expect(
        getAiRun(db, outcome.attemptId, { tenantId: scope.tenantId }),
      ).resolves.toMatchObject({
        parentRunId: result.sessionId,
        status: 'done',
      });
    }
    expect(f.notices.map((n) => n.kind)).toEqual([
      'started',
      'attempt',
      'finished',
    ]);
    expect(f.notices.map((n) => n.sequence)).toEqual([1, 2, 3]);
  });

  it('registers the remote CLI, checks inspected artifacts and records uncertain publication', async () => {
    const f = fixture();
    const backend = {
      start: vi.fn<RemoteSandboxBackend['start']>(async (request) => ({
        id: 'alloc',
        scopeId: request.scopeId,
      })),
      status: vi.fn<RemoteSandboxBackend['status']>(async () => 'running'),
      exec: vi.fn<RemoteSandboxBackend['exec']>(async () => ({
        exitCode: 0,
        durationMs: 10,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
      })),
      stop: vi.fn<RemoteSandboxBackend['stop']>(async () => {}),
      openProcess: vi.fn<RemoteSandboxBackend['openProcess']>(),
      readFile: vi.fn<RemoteSandboxBackend['readFile']>(),
      writeFile: vi.fn<RemoteSandboxBackend['writeFile']>(),
    };
    const log = { kind: 'logs', ref: 'asset:logs' };
    const collect = vi.fn(async () => [render]);
    const worker = createConfiguredWorker(
      {
        id: 'configured-remote',
        imageRef: 'approved-cli',
        executable: 'cli',
        argv: [],
        promptMode: 'stdin',
        workspaceMode: 'read-write',
        timeoutMs: 5000,
        maxOutputBytes: 1024,
      },
      {
        backend,
        authorize: async (input) =>
          input.job.scope.claimId === scope.claimId &&
          input.job.scope.actorId === scope.actorId,
        prepare: async (input, profile) => ({
          scopeId: remoteScopeId(input),
          imageRef: profile.imageRef,
          workspaceRef: 'workspace-ref',
        }),
        collect,
        recordResult: async () => log,
      },
    );
    f.registry.workers.register(worker);
    const kind = f.registry.kinds.get('render');
    kind.workers = [worker.id];
    f.ai.chat.mockResolvedValue({
      content: JSON.stringify({
        worker: worker.id,
        instruction: 'Render remotely',
      }),
      finishReason: 'stop',
    });
    f.publisher.mockRejectedValueOnce(new Error('lost publication response'));
    const result = await f.orchestrator.run(job);
    expect(result.status).toBe('reconciliation-required');
    expect(backend.exec).toHaveBeenCalledOnce();
    expect(collect).toHaveBeenCalledBefore(backend.stop);
    expect(backend.stop).toHaveBeenCalledBefore(f.checker);
    expect(f.checker).toHaveBeenCalledWith(expect.anything(), [render, log]);
    expect(f.publisher).toHaveBeenCalledOnce();
    const outcomes = await f.reader.readOutcomes(result.sessionId);
    expect(
      outcomes.map((outcome) => f.reports.get(outcome.payloadRef ?? '')),
    ).toMatchObject([
      { worker: worker.id, status: 'completed', artifacts: [render, log] },
      {
        worker: 'host',
        status: 'reconciliation-required',
        reason: 'publish-unknown',
      },
    ]);
    await expect(f.orchestrator.run(job)).rejects.toThrow('already started');
    expect(backend.exec).toHaveBeenCalledOnce();
  });

  it('returns failed checks to the worker and stops at the configured retry bound', async () => {
    const f = fixture();
    f.checker.mockResolvedValue({ passed: false, evidence: [evidence] });
    const result = await f.orchestrator.run(job);
    expect(result.status).toBe('failed');
    expect(f.worker).toHaveBeenCalledTimes(2);
    expect(f.worker.mock.calls[1][0].feedback).toEqual([evidence]);
    expect(f.publisher).not.toHaveBeenCalled();
    const outcomes = await f.reader.readOutcomes(result.sessionId);
    expect(outcomes.map((o) => o.outcome)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
    expect(f.reports.get(outcomes[0].payloadRef ?? '')).toMatchObject({
      reason: 'check-failed',
    });
  });

  it('stops expired work before checking or publishing', async () => {
    const f = fixture();
    const kind = f.registry.kinds.get('render');
    kind.limits.timeoutMs = 2_000;
    f.worker.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) =>
        input.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      return { status: 'completed', artifacts: [render] };
    });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.checker).not.toHaveBeenCalled();
    expect(f.publisher).not.toHaveBeenCalled();
  });

  it('fails closed when the authoritative run store denies session creation', async () => {
    const f = fixture();
    f.options.runs.authorize = () => false;
    await expect(f.orchestrator.run(job)).rejects.toThrow('unavailable');
    expect(f.notices).toEqual([]);
    expect(f.worker).not.toHaveBeenCalled();
  });

  it('repairs a failed check within the limit before publishing', async () => {
    const f = fixture();
    f.checker.mockResolvedValueOnce({ passed: false, evidence: [evidence] });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'published',
    });
    expect(f.worker).toHaveBeenCalledTimes(2);
    expect(f.publisher).toHaveBeenCalledOnce();
  });

  it.each([
    'actorId',
    'tenantId',
    'contextId',
    'jobId',
    'claimId',
  ] as const)('rejects a foreign %s on admission', async (field) => {
    const f = fixture();
    f.authorize.mockResolvedValue({
      scope: { ...scope, [field]: randomUUID() },
      principal: { runAsUserId: scope.actorId, tenantId: scope.tenantId },
    });
    await expect(f.orchestrator.run(job)).rejects.toThrow('authority denied');
    expect(f.notices).toEqual([]);
    expect(f.worker).not.toHaveBeenCalled();
    expect(f.publisher).not.toHaveBeenCalled();
  });

  it('checks principal actor, tenant and revoked claim before dispatch and publication', async () => {
    const f = fixture();
    f.authorize.mockResolvedValueOnce({
      scope,
      principal: { runAsUserId: randomUUID(), tenantId: scope.tenantId },
    });
    await expect(f.orchestrator.run(job)).rejects.toThrow('authority denied');
    f.authorize.mockResolvedValueOnce({
      scope,
      principal: { runAsUserId: scope.actorId, tenantId: randomUUID() },
    });
    await expect(f.orchestrator.run(job)).rejects.toThrow('authority denied');
    f.authorize.mockImplementation(async (_job, phase) =>
      phase === 'dispatch'
        ? null
        : {
            scope,
            principal: { runAsUserId: scope.actorId, tenantId: scope.tenantId },
          },
    );
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).not.toHaveBeenCalled();
    f.authorize.mockImplementation(async (_job, phase) =>
      phase === 'publish'
        ? null
        : {
            scope,
            principal: { runAsUserId: scope.actorId, tenantId: scope.tenantId },
          },
    );
    job = { ...job, scope: { ...job.scope, jobId: randomUUID() } };
    scope = job.scope;
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).toHaveBeenCalledOnce();
    expect(f.publisher).not.toHaveBeenCalled();
  });

  it('does not expose a foreign workspace input to the model or worker', async () => {
    const f = fixture();
    job.workspace = {
      ...job.workspace,
      inputs: [{ kind: 'preview', ref: 'foreign:input' }],
    };
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.ai.chat).not.toHaveBeenCalled();
    expect(f.worker).not.toHaveBeenCalled();
  });

  it('rejects malformed and foreign artifact refs without checking or publishing', async () => {
    const f = fixture();
    f.worker.mockResolvedValueOnce({
      status: 'completed',
      artifacts: [{ ...render, body: 'inlined' } as ArtifactReference],
    });
    f.worker.mockResolvedValueOnce({
      status: 'completed',
      artifacts: [{ kind: 'preview', ref: 'foreign:preview' }],
    });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.checker).not.toHaveBeenCalled();
    expect(f.publisher).not.toHaveBeenCalled();
  });

  it('validates routed message context and attempt, and delivers accepted references to the next plan', async () => {
    const f = fixture();
    const contextRef = { kind: 'context', ref: 'asset:context' };
    f.checker.mockResolvedValueOnce({ passed: false, evidence: [evidence] });
    f.worker.mockImplementationOnce(async (input) => {
      const message = {
        kind: 'context',
        scope,
        sessionId: input.sessionId,
        attemptId: input.attemptId,
        sequence: 1,
        artifact: contextRef,
      };
      await expect(
        f.orchestrator.receive({ ...message, sessionId: randomUUID() }, scope),
      ).rejects.toThrow();
      await expect(
        f.orchestrator.receive({ ...message, attemptId: randomUUID() }, scope),
      ).rejects.toThrow();
      await expect(
        f.orchestrator.receive({ ...message, sequence: 2 }, scope),
      ).rejects.toThrow();
      await expect(
        f.orchestrator.receive(
          { ...message, artifact: { ...contextRef, contents: 'inline' } },
          scope,
        ),
      ).rejects.toThrow();
      await expect(
        f.orchestrator.receive(message, { ...scope, contextId: randomUUID() }),
      ).rejects.toThrow();
      await f.orchestrator.receive(message, scope);
      await expect(f.orchestrator.receive(message, scope)).rejects.toThrow();
      await expect(f.orchestrator.run(job)).rejects.toThrow('already active');
      return { status: 'completed', artifacts: [render] };
    });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'published',
    });
    const calls = f.ai.chat.mock.calls as unknown[][];
    expect(JSON.stringify(calls[1])).toContain(contextRef.ref);
    await expect(f.orchestrator.receive({}, scope)).rejects.toThrow();
  });

  it('records uncertain publication and refuses another run of the same job', async () => {
    const f = fixture();
    f.publisher.mockRejectedValue(new Error('lost response'));
    const result = await f.orchestrator.run(job);
    expect(result.status).toBe('reconciliation-required');
    const outcomes = await f.reader.readOutcomes(result.sessionId);
    expect(outcomes.at(-1)?.outcome).toBe('failed');
    expect(f.reports.get(outcomes.at(-1)?.payloadRef ?? '')).toMatchObject({
      status: 'reconciliation-required',
    });
    await expect(f.orchestrator.run(job)).rejects.toThrow('already started');
    scope = { ...scope, claimId: randomUUID() };
    await expect(f.orchestrator.run({ ...job, scope })).rejects.toThrow(
      'already started',
    );
    expect(f.publisher).toHaveBeenCalledOnce();
  });

  it('fails malformed model decisions and disallows edit tools', async () => {
    const f = fixture();
    f.ai.chat.mockResolvedValue({
      content: '{"worker":"unknown","instruction":"edit"}',
      finishReason: 'stop',
    });
    await expect(f.orchestrator.run(job)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(f.worker).not.toHaveBeenCalled();
    expect(
      () =>
        new HeadlessForeman({
          db,
          ai: f.ai,
          readOnlyTools: [
            {
              slug: 'edit',
              aiTool: { type: 'function', function: { name: 'edit' } },
              operation: { collection: 'files', action: 'update' },
              execute: async () => null,
            },
          ],
        }),
    ).toThrow('read-only');
  });
});

describe.each([
  'claude-code',
  'codex',
] as const)('%s worker adapter', (tool) => {
  it('forwards trusted workspace binding and only collects output on completion', async () => {
    const scope: JobScope = {
      actorId: 'actor',
      tenantId: 'tenant',
      projectId: 'project',
      taskId: 'task',
      claimId: 'claim',
      contextId: 'context',
      jobId: 'job',
    };
    const workspace = {
      kind: 'worktree',
      id: 'worktree-1',
      repository: 'repo',
      baseSha: 'abc123',
      inputs: [],
    };
    const input: WorkerInput = {
      job: { scope, kind: 'coding', instruction: 'Implement', workspace },
      sessionId: 'session',
      attemptId: 'attempt',
      signal: new AbortController().signal,
      deadline: Date.now() + 5_000,
      instruction: 'Implement step',
      feedback: [],
      artifacts: [],
    };
    const worktree = {
      path: '/worktree',
      confinement: {
        taskId: 'task',
        runId: 'session',
        principalId: 'actor',
        profilePath: '/profile',
      },
    };
    const prepare = vi.fn(async () => ({
      worktree,
      mcpUrl: 'http://127.0.0.1:1234/mcp',
      host: {} as AgentTurnOptions['host'],
      deps: {} as AgentTurnOptions['deps'],
      emit: () => {},
      model: `${tool}-configured-model`,
      fallback: undefined as AgentTurnOptions['fallback'],
    }));
    const collect = vi.fn(async () => [render]);
    const run = vi
      .fn<typeof import('@happyvertical/smrt-inference/server').runAgentTurn>()
      .mockResolvedValue('complete');
    const worker = createCliWorker(tool, { prepare, collect }, run);
    await expect(worker.run(input)).resolves.toEqual({
      status: 'completed',
      artifacts: [render],
    });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        tool,
        text: expect.stringContaining('Implement step'),
        model: `${tool}-configured-model`,
        fallback: undefined,
        worktree,
      }),
    );
    expect(collect).toHaveBeenCalledOnce();
    const fallback = {
      ownerId: 'owner',
      connectionKey: 'connection',
      nextModel: 'configured-fallback',
      store: { read: async () => undefined, write: async () => {} },
    };
    const original = await prepare();
    prepare.mockResolvedValueOnce({
      ...original,
      model: 'changed-model',
      fallback,
    });
    run.mockResolvedValueOnce('error');
    await expect(worker.run(input)).resolves.toEqual({
      status: 'failed',
      feedback: [],
    });
    expect(collect).toHaveBeenCalledOnce();
    expect(run).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: 'changed-model', fallback }),
    );
    await expect(
      worker.run({ ...input, sessionId: 'foreign' }),
    ).rejects.toThrow('binding mismatch');
    expect(run).toHaveBeenCalledTimes(2);
  });
});
