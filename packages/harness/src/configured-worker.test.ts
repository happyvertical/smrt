import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ConfiguredWorkerHost,
  type ConfiguredWorkerProfile,
  createConfiguredWorker,
  createConfiguredWorkers,
} from './configured-worker.js';
import type { WorkerInput } from './contracts.js';
import {
  type RemoteSandboxBackend,
  type RemoteSandboxHandle,
  remoteScopeId,
  validateRemoteSandboxProfile,
} from './remote-sandbox.js';

const fixture = fileURLToPath(
  new URL('./test-fixtures/configured-cli.mjs', import.meta.url),
);
const codex = {
  id: 'codex-remote',
  imageRef: 'approved/codex',
  executable: process.execPath,
  argv: [fixture, 'exec', '--json', '--model', 'gpt-5.4', '-'],
  workspaceMode: 'read-write',
  promptMode: 'stdin',
  credentialRef: 'login/codex',
  timeoutMs: 30_000,
  maxOutputBytes: 1024 * 128,
  cwd: '.',
} satisfies ConfiguredWorkerProfile;
const claude = {
  ...codex,
  id: 'claude-remote',
  imageRef: 'approved/claude',
  credentialRef: 'login/claude',
  argv: [fixture, '--print', '--model', 'sonnet', '--'],
  promptMode: 'argument',
} satisfies ConfiguredWorkerProfile;

const prompt = '--option\n$(touch injected) ; `touch also-injected` Ä "quotes"';
function input(signal = new AbortController().signal): WorkerInput {
  return {
    job: {
      scope: {
        actorId: 'actor',
        tenantId: 'tenant',
        projectId: 'project',
        taskId: 'task',
        claimId: 'claim',
        contextId: 'context',
        jobId: 'job',
      },
      kind: 'coding',
      workspace: {
        id: 'workspace',
        kind: 'worktree',
        inputs: [{ kind: 'input', ref: 'input-1' }],
      },
      instruction: 'task',
    },
    sessionId: 'session',
    attemptId: 'attempt',
    instruction: prompt,
    artifacts: [],
    feedback: [],
    signal,
    deadline: Date.now() + 60_000,
  };
}

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function controlledHost(context: WorkerInput) {
  const workspace = await mkdtemp(join(tmpdir(), 'configured-worker-'));
  dirs.push(workspace);
  let handle: RemoteSandboxHandle | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  let childExited: Promise<unknown> | undefined;
  let logs: unknown;
  let inspected: unknown;
  const authority = vi.fn(
    async (candidate: WorkerInput, profile: ConfiguredWorkerProfile) =>
      remoteScopeId(candidate) === remoteScopeId(context) &&
      ['approved/codex', 'approved/claude'].includes(profile.imageRef) &&
      profile.credentialRef === `login/${profile.imageRef.split('/')[1]}` &&
      profile.workspaceMode === 'read-write',
  );
  function scoped(candidate: RemoteSandboxHandle) {
    if (
      !handle ||
      candidate.id !== handle.id ||
      candidate.scopeId !== handle.scopeId
    )
      throw new Error('Foreign allocation');
  }
  const backend = {
    start: vi.fn<RemoteSandboxBackend['start']>(async (request) => {
      expect(request).toMatchObject({
        scopeId: remoteScopeId(context),
        idempotencyKey: remoteScopeId(context),
        workspaceRef: 'workspace-ref',
      });
      handle = { id: 'alloc', scopeId: request.scopeId };
      return handle;
    }),
    status: vi.fn<RemoteSandboxBackend['status']>(async (candidate) => {
      scoped(candidate);
      return 'running';
    }),
    exec: vi.fn<RemoteSandboxBackend['exec']>(async (candidate, command) => {
      scoped(candidate);
      const start = Date.now();
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child = spawn(command.executable, [...(command.argv ?? [])], {
        cwd: workspace,
        shell: false,
        env: {},
      });
      child.stdout.on('data', (chunk) => stdout.push(chunk));
      child.stderr.on('data', (chunk) => stderr.push(chunk));
      childExited = new Promise((resolve, reject) => {
        child?.once('error', reject);
        child?.once('close', resolve);
      });
      child.stdin.end(command.stdin);
      const exitCode = await childExited;
      return {
        exitCode: typeof exitCode === 'number' ? exitCode : 1,
        durationMs: Date.now() - start,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      };
    }),
    stop: vi.fn<RemoteSandboxBackend['stop']>(async (candidate) => {
      scoped(candidate);
      child?.kill();
      await childExited;
      handle = undefined;
    }),
    openProcess: vi.fn<RemoteSandboxBackend['openProcess']>(),
    readFile: vi.fn<RemoteSandboxBackend['readFile']>(),
    writeFile: vi.fn<RemoteSandboxBackend['writeFile']>(),
  };
  const host = {
    backend,
    authorize: authority,
    prepare: vi.fn<ConfiguredWorkerHost['prepare']>(
      async (candidate, profile) => ({
        scopeId: remoteScopeId(candidate),
        workspaceRef: 'workspace-ref',
        imageRef: profile.imageRef,
        credentialRef: profile.credentialRef,
      }),
    ),
    recordResult: vi.fn<ConfiguredWorkerHost['recordResult']>(
      async (_, __, result) => {
        logs = {
          status: result.exitCode,
          durationMs: result.durationMs,
          stdout: Buffer.from(result.stdout).toString('utf8'),
        };
        return { kind: 'logs', ref: 'log-1' };
      },
    ),
    collect: vi.fn<ConfiguredWorkerHost['collect']>(
      async (_, __, candidate) => {
        scoped(candidate);
        inspected = JSON.parse(
          await readFile(join(workspace, 'result.json'), 'utf8'),
        );
        return [{ kind: 'diff', ref: 'checked-1' }];
      },
    ),
  } satisfies ConfiguredWorkerHost;
  return { host, workspace, result: () => inspected, logs: () => logs };
}

describe('configured remote CLI worker', () => {
  it.each([
    [codex, 'codex', 'gpt-5.4'],
    [claude, 'claude', 'sonnet'],
  ] as const)('runs direct literal prompt through $id', async (profile, mode, model) => {
    const context = input();
    const { host, result, workspace, logs } = await controlledHost(context);
    expect(await createConfiguredWorker(profile, host).run(context)).toEqual({
      status: 'completed',
      artifacts: [
        { kind: 'diff', ref: 'checked-1' },
        { kind: 'logs', ref: 'log-1' },
      ],
    });
    expect(result()).toMatchObject({
      mode,
      model,
      prompt: expect.stringContaining(prompt),
    });
    expect(logs()).toMatchObject({
      status: 0,
      durationMs: expect.any(Number),
      stdout: 'fixture completed\n',
    });
    await expect(readFile(join(workspace, 'injected'))).rejects.toThrow();
    expect(host.backend.start.mock.calls[0][0].credentialRef).toBe(
      profile.credentialRef,
    );
    expect(host.collect).toHaveBeenCalledBefore(host.backend.stop);
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
  });

  it('loads an operator list with distinct worker IDs and rejects malformed or duplicate profiles', async () => {
    const { host } = await controlledHost(input());
    expect(
      createConfiguredWorkers([codex, claude], host).map((worker) => worker.id),
    ).toEqual([codex.id, claude.id]);
    expect(() => createConfiguredWorkers([codex, codex], host)).toThrow(
      'Duplicate',
    );
    expect(() => createConfiguredWorkers([codex, {}], host)).toThrow();
    expect(() => createConfiguredWorkers([], host)).toThrow();
    expect(host.backend.start).not.toHaveBeenCalled();
  });

  it('uses an edited model profile on registration and does not retry unavailable models', async () => {
    const configured = { ...codex, argv: [...codex.argv] };
    configured.argv[4] = 'gpt-5.5';
    const context = input();
    const { host, result } = await controlledHost(context);
    const worker = createConfiguredWorker(configured, host);
    configured.argv[4] = 'unavailable';
    await worker.run(context);
    expect(result()).toMatchObject({ model: 'gpt-5.5' });
    expect(await createConfiguredWorker(configured, host).run(context)).toEqual(
      { status: 'failed', feedback: [{ kind: 'logs', ref: 'log-1' }] },
    );
    expect(host.backend.exec).toHaveBeenCalledTimes(2);
    expect(host.collect).toHaveBeenCalledTimes(1);
  });

  it.each([
    { unknown: true },
    { credentialRef: 'secret value' },
    { argv: ['bad\0arg'] },
    { executable: 'node;echo' },
    { cwd: '../escape' },
    { workspaceMode: 'mount-host' },
    { timeoutMs: 0 },
    { maxOutputBytes: Infinity },
    { promptMode: 'shell' },
    { promptMode: 'argument' },
    { resultParser: 'missing' },
  ])('rejects invalid registration %o', async (change) => {
    const { host } = await controlledHost(input());
    expect(() =>
      createConfiguredWorker({ ...codex, ...change }, host),
    ).toThrow();
    expect(host.backend.start).not.toHaveBeenCalled();
  });

  it('rejects an over-long executable path before matching it', () => {
    const profile = {
      id: 'worker',
      imageRef: 'image',
      executable: `/${'a'.repeat(300_000)}!`,
      argv: [],
      workspaceMode: 'read-only',
      timeoutMs: 1,
      maxOutputBytes: 1,
    };

    const started = performance.now();
    expect(() => validateRemoteSandboxProfile(profile)).toThrow(
      'Invalid remote sandbox profile',
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);

  it.each([
    'foreign-attempt',
    'foreign-tenant',
    'credential',
    'image',
    'workspace-mode',
  ])('denies %s before preparation', async (failure) => {
    const context = input();
    const { host } = await controlledHost(context);
    const candidate = input();
    const profile = { ...codex };
    if (failure === 'foreign-attempt') candidate.attemptId = 'another';
    if (failure === 'foreign-tenant') candidate.job.scope.tenantId = 'another';
    if (failure === 'credential') profile.credentialRef = 'login/claude';
    if (failure === 'image') profile.imageRef = 'image-unknown';
    if (failure === 'workspace-mode')
      (profile as ConfiguredWorkerProfile).workspaceMode = 'read-only';
    await expect(
      createConfiguredWorker(profile, host).run(candidate),
    ).rejects.toThrow('denied');
    expect(host.prepare).not.toHaveBeenCalled();
    expect(host.backend.start).not.toHaveBeenCalled();
  });

  it('rejects mismatched host binding and foreign allocation without touching it', async () => {
    const context = input();
    const { host } = await controlledHost(context);
    host.prepare.mockResolvedValueOnce({
      scopeId: 'other',
      imageRef: codex.imageRef,
      workspaceRef: 'workspace-ref',
      credentialRef: codex.credentialRef,
    });
    await expect(
      createConfiguredWorker(codex, host).run(context),
    ).rejects.toThrow('binding mismatch');
    expect(host.backend.start).not.toHaveBeenCalled();
    host.backend.start.mockResolvedValueOnce({
      id: 'foreign',
      scopeId: 'other',
    });
    await expect(
      createConfiguredWorker(codex, host).run(context),
    ).rejects.toThrow('handle mismatch');
    expect(host.backend.exec).not.toHaveBeenCalled();
    expect(host.backend.stop).not.toHaveBeenCalled();
  });

  it('rejects stopped status, malformed results and authority revoked mid-attempt', async () => {
    const context = input();
    const { host } = await controlledHost(context);
    const worker = createConfiguredWorker(codex, host);
    host.backend.status.mockResolvedValueOnce('stopped');
    await expect(worker.run(context)).rejects.toThrow('not running');
    host.backend.exec.mockResolvedValueOnce({
      exitCode: 0,
      durationMs: 0,
      stdout: new Uint8Array(codex.maxOutputBytes + 1),
      stderr: new Uint8Array(),
    });
    await expect(worker.run(context)).rejects.toThrow(
      'Invalid remote execution result',
    );
    host.backend.exec.mockImplementationOnce(async () => {
      host.authorize.mockResolvedValue(false);
      return {
        exitCode: 0,
        durationMs: 0,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
      };
    });
    await expect(worker.run(context)).rejects.toThrow('denied');
    expect(host.recordResult).not.toHaveBeenCalled();
    expect(host.collect).not.toHaveBeenCalled();
    expect(host.backend.stop).toHaveBeenCalledTimes(3);
  });

  it('honors parser veto and refuses missing inspected artifacts', async () => {
    const context = input();
    const { host } = await controlledHost(context);
    const parser = vi.fn(() => false);
    expect(
      await createConfiguredWorker(
        { ...codex, resultParser: 'strict' },
        { ...host, resultParsers: new Map([['strict', parser]]) },
      ).run(context),
    ).toMatchObject({ status: 'failed' });
    expect(parser).toHaveBeenCalled();
    expect(host.collect).not.toHaveBeenCalled();
    host.collect.mockResolvedValueOnce([]);
    await expect(
      createConfiguredWorker(codex, host).run(context),
    ).rejects.toThrow('Missing or invalid');
    expect(host.backend.stop).toHaveBeenCalledTimes(2);
  });

  it.each([
    'cancel',
    'timeout',
  ] as const)('stops outstanding execution on %s', async (kind) => {
    const abort = new AbortController();
    const context = input(abort.signal);
    const { host } = await controlledHost(context);
    host.backend.exec.mockImplementationOnce(async () => {
      if (kind === 'cancel') abort.abort();
      return new Promise(() => {});
    });
    await expect(
      createConfiguredWorker(
        { ...codex, timeoutMs: kind === 'timeout' ? 200 : codex.timeoutMs },
        host,
      ).run(context),
    ).rejects.toThrow();
    expect(host.backend.exec).toHaveBeenCalledTimes(1);
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
    expect(host.collect).not.toHaveBeenCalled();
  });

  it('fails closed if execution or teardown is uncertain', async () => {
    const context = input();
    const { host } = await controlledHost(context);
    const worker = createConfiguredWorker(codex, host);
    host.backend.exec.mockRejectedValueOnce(
      new Error('execution disconnected'),
    );
    await expect(worker.run(context)).rejects.toThrow('disconnected');
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
    expect(host.collect).not.toHaveBeenCalled();
    host.backend.stop.mockRejectedValueOnce(new Error('cleanup uncertain'));
    await expect(worker.run(context)).rejects.toThrow('cleanup uncertain');
    expect(host.collect).toHaveBeenCalledTimes(1);
  });

  it('waits for a late start then cleans it up after cancellation', async () => {
    const abort = new AbortController();
    const context = input(abort.signal);
    const { host } = await controlledHost(context);
    const start = host.backend.start.getMockImplementation();
    if (!start) throw new Error('Missing fixture start implementation');
    host.backend.start.mockImplementationOnce(async (request) => {
      abort.abort();
      return start(request);
    });
    await expect(
      createConfiguredWorker(codex, host).run(context),
    ).rejects.toThrow();
    expect(host.backend.stop).toHaveBeenCalledTimes(1);
    expect(host.backend.exec).not.toHaveBeenCalled();
  });
});
