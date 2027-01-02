import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { AIInterface, AIMessage } from '@happyvertical/ai';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import {
  MembershipCollection,
  PermissionCollection,
  RoleCollection,
  RolePermissionCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFirstPartySystemPrompt,
  collapseCarriageReturns,
  createFirstPartyWorker,
  createUnifiedDiff,
  FIRST_PARTY_SANDBOX_PERMISSIONS,
  FIRST_PARTY_SANDBOX_TOOL_SLUGS,
  type FirstPartyWorkerHost,
  type FirstPartyWorkerProfile,
  formatNumberedLines,
  type RemoteSandboxBackend,
  type RemoteSandboxHandle,
  remoteScopeId,
  truncateToolOutput,
  validateFirstPartyWorkerProfile,
  type WorkerInput,
} from './index.js';

const dirs: string[] = [];
const dbs: DatabaseInterface[] = [];

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.close?.()));
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function setupPrincipalDb() {
  const dir = await mkdtemp(join(tmpdir(), 'smrt-first-party-'));
  dirs.push(dir);
  const db = await getDatabase({
    type: 'sqlite',
    url: join(dir, 'principals.db'),
  });
  dbs.push(db);
  await ensureSystemTables(db, 'sqlite');

  const users = await UserCollection.create({ db });
  const tenants = await TenantCollection.create({ db });
  const roles = await RoleCollection.create({ db });
  const permissions = await PermissionCollection.create({ db });
  const rolePermissions = await RolePermissionCollection.create({ db });
  const memberships = await MembershipCollection.create({ db });

  const user = await users.create({ email: 'worker@example.com' });
  await user.save();
  const tenant = await tenants.create({ name: 'Worker Org' });
  await tenant.save();
  const role = await roles.create({ name: 'Sandbox Worker' });
  await role.save();
  await (
    await memberships.create({
      userId: user.id,
      tenantId: tenant.id,
      roleId: role.id,
    })
  ).save();

  for (const slug of FIRST_PARTY_SANDBOX_PERMISSIONS) {
    const permission = await permissions.create({ slug, name: slug });
    await permission.save();
    await rolePermissions.addPermission(
      role.id as string,
      permission.id as string,
    );
  }

  return {
    dir,
    db,
    userId: user.id as string,
    tenantId: tenant.id as string,
  };
}

function makeInput(
  userId: string,
  tenantId: string,
  overrides: Partial<WorkerInput> = {},
): WorkerInput {
  return {
    job: {
      scope: {
        actorId: userId,
        tenantId,
        projectId: randomUUID(),
        taskId: randomUUID(),
        claimId: randomUUID(),
        contextId: randomUUID(),
        jobId: randomUUID(),
      },
      kind: 'coding',
      workspace: {
        id: 'ws-1',
        kind: 'worktree',
        inputs: [{ kind: 'input', ref: 'asset:spec' }],
      },
      instruction: 'Complete the task',
    },
    sessionId: randomUUID(),
    attemptId: randomUUID(),
    instruction: 'Complete the task',
    artifacts: [],
    feedback: [],
    signal: new AbortController().signal,
    deadline: Date.now() + 30_000,
    ...overrides,
  };
}

function makeRealSubprocessSandbox(workspaceDir: string) {
  let activeHandle: RemoteSandboxHandle | undefined;
  let stopped = false;
  const startedRequests: unknown[] = [];

  function assertScoped(handle: RemoteSandboxHandle) {
    if (
      !activeHandle ||
      stopped ||
      handle.id !== activeHandle.id ||
      handle.scopeId !== activeHandle.scopeId
    ) {
      throw new Error('Foreign or stopped sandbox handle');
    }
  }

  function resolveInsideWorkspace(filePath: string): string {
    const target = resolve(workspaceDir, filePath);
    if (target !== workspaceDir && !target.startsWith(`${workspaceDir}/`)) {
      throw new Error('Path escaped workspace');
    }
    return target;
  }

  const backend: RemoteSandboxBackend = {
    start: vi.fn(async (request) => {
      startedRequests.push(request);
      stopped = false;
      activeHandle = { id: `alloc-${randomUUID()}`, scopeId: request.scopeId };
      return activeHandle;
    }),
    status: vi.fn(async (handle) => {
      assertScoped(handle);
      return 'running';
    }),
    exec: vi.fn(async (handle, command) => {
      assertScoped(handle);
      const start = Date.now();
      return await new Promise((resolveExec, rejectExec) => {
        const child = spawn(command.executable, [...(command.argv ?? [])], {
          cwd: command.cwd ? resolveInsideWorkspace(command.cwd) : workspaceDir,
          shell: false,
          env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
        child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
        let timedOut = false;
        const timer = command.timeoutMs
          ? setTimeout(() => {
              timedOut = true;
              child.kill('SIGKILL');
            }, command.timeoutMs)
          : undefined;
        child.stdin.end(command.stdin);
        child.once('error', (err) => {
          if (timer) clearTimeout(timer);
          rejectExec(err);
        });
        child.once('close', (code) => {
          if (timer) clearTimeout(timer);
          if (timedOut) {
            const err = new Error('Command timed out');
            err.name = 'TimeoutError';
            rejectExec(err);
            return;
          }
          resolveExec({
            exitCode: code ?? 1,
            durationMs: Date.now() - start,
            stdout: Buffer.concat(stdoutChunks),
            stderr: Buffer.concat(stderrChunks),
          });
        });
      });
    }),
    openProcess: vi.fn(),
    readFile: vi.fn(async (handle, filePath) => {
      assertScoped(handle);
      return new Uint8Array(await readFile(resolveInsideWorkspace(filePath)));
    }),
    writeFile: vi.fn(async (handle, filePath, bytes) => {
      assertScoped(handle);
      const target = resolveInsideWorkspace(filePath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }),
    stop: vi.fn(async (handle) => {
      if (
        !activeHandle ||
        handle.id !== activeHandle.id ||
        handle.scopeId !== activeHandle.scopeId
      ) {
        throw new Error('Foreign stop handle');
      }
      stopped = true;
    }),
  };

  return { backend, startedRequests, isStopped: () => stopped };
}

function toolCall(
  name: string,
  args: Record<string, unknown>,
  id = randomUUID(),
) {
  return {
    content: '',
    finishReason: 'tool_calls' as const,
    toolCalls: [
      {
        id,
        type: 'function' as const,
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}

describe('Oppi tool-result helpers', () => {
  it('collapses carriage-return progress/spinner noise while preserving newlines', () => {
    expect(collapseCarriageReturns('10%\r50%\r100%\r\nDone\r\n')).toBe(
      '100%\nDone\n',
    );
    expect(
      collapseCarriageReturns('step 1\nspinner |\rspinner /\rOK\r\n'),
    ).toBe('step 1\nOK\n');
    expect(collapseCarriageReturns('trailing\r')).toBe('trailing');
  });

  it('truncates long output preserving ~1/3 head and ~2/3 tail with log path', () => {
    const headErr = 'ERR_FIRST: initial failure\n';
    const tailErr = '\nERR_LAST: final failure';
    const filler = 'x'.repeat(2000);
    const full = `${headErr}${filler}${tailErr}`;
    const result = truncateToolOutput(
      full,
      600,
      '.harness-tool-logs/bash-1.log',
    );
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(600);
    expect(result.text).toContain('ERR_FIRST');
    expect(result.text).toContain('ERR_LAST');
    expect(result.text).toContain('.harness-tool-logs/bash-1.log');
    // Head should be roughly 1/3 and tail roughly 2/3 of kept chars.
    const [headPart, tailPart] = result.text.split(
      /\.harness-tool-logs\/bash-1\.log\] \.\.\.\n/,
    );
    expect(tailPart.length).toBeGreaterThan(headPart.length);
  });

  it('slices numbered lines with offset/limit and startLine/endLine', () => {
    const content = 'alpha\nbeta\ngamma\ndelta\nepsilon\n';
    expect(formatNumberedLines(content, { offset: 2, limit: 2 })).toEqual({
      content: '2| beta\n3| gamma',
      startLine: 2,
      endLine: 3,
      totalLines: 5,
      truncated: true,
    });
    expect(formatNumberedLines(content, { startLine: 4, endLine: 5 })).toEqual({
      content: '4| delta\n5| epsilon',
      startLine: 4,
      endLine: 5,
      totalLines: 5,
      truncated: false,
    });
  });

  it('produces unified diffs for edits', () => {
    const before = 'line1\nline2\noldValue\nline4\nline5';
    const after = 'line1\nline2\nnewValue\nline4\nline5';
    const { diff, linesAdded, linesRemoved } = createUnifiedDiff(
      'src/app.ts',
      before,
      after,
    );
    expect(linesAdded).toBe(1);
    expect(linesRemoved).toBe(1);
    expect(diff).toContain('--- a/src/app.ts');
    expect(diff).toContain('+++ b/src/app.ts');
    expect(diff).toContain('@@ -1,5 +1,5 @@');
    expect(diff).toContain('-oldValue');
    expect(diff).toContain('+newValue');
  });

  it('builds compact system prompt stating question policy explicitly', () => {
    const unattended = buildFirstPartySystemPrompt({
      allowQuestions: false,
      workspaceMode: 'read-write',
    });
    expect(unattended).toContain('FORBIDDEN');
    expect(unattended.length).toBeLessThan(600);

    const interactive = buildFirstPartySystemPrompt({
      allowQuestions: true,
      workspaceMode: 'read-only',
    });
    expect(interactive).toContain('read-only');
    expect(interactive).toContain('ALLOWED');
  });

  it('rejects credentialRef and unsafe maxToolOutputChars above serialized observation cap', () => {
    expect(() =>
      validateFirstPartyWorkerProfile({
        id: 'fp',
        imageRef: 'approved/node',
        workspaceMode: 'read-write',
        timeoutMs: 10_000,
        maxOutputBytes: 65_536,
        credentialRef: 'login/secret',
      }),
    ).toThrow();
    expect(() =>
      validateFirstPartyWorkerProfile({
        id: 'fp',
        imageRef: 'approved/node',
        workspaceMode: 'read-write',
        timeoutMs: 10_000,
        maxOutputBytes: 65_536,
        maxToolOutputChars: 20_000,
      }),
    ).toThrow();
  });
});

describe('createFirstPartyWorker', () => {
  const baseProfile: FirstPartyWorkerProfile = {
    id: 'first-party',
    imageRef: 'approved/first-party',
    workspaceMode: 'read-write',
    timeoutMs: 30_000,
    maxOutputBytes: 256 * 1024,
    maxToolOutputChars: 500,
    commandTimeoutMs: 5_000,
  };

  it('keeps background services alive after foreground command timeout and preserves zero creds in container', async () => {
    const { dir, db, userId, tenantId } = await setupPrincipalDb();
    const workspace = join(dir, 'ws');
    await mkdir(workspace, { recursive: true });
    const { backend, startedRequests, isStopped } =
      makeRealSubprocessSandbox(workspace);

    const portFile = join(workspace, 'server.port');
    let serverPid: number | undefined;
    let step = 0;

    const ai: AIInterface = {
      chat: vi.fn(async (messages: AIMessage[]) => {
        step++;
        if (step === 1) {
          // Spawn a detached background HTTP server that writes its port to server.port.
          const script = `const http = require('node:http'); const fs = require('node:fs'); const s = http.createServer((req, res) => res.end('alive')); s.listen(0, '127.0.0.1', () => { fs.writeFileSync('server.port', JSON.stringify({ port: s.address().port, pid: process.pid })); });`;
          return toolCall('bash', {
            cmd: `${process.execPath} -e ${JSON.stringify(script)} </dev/null >/dev/null 2>&1 & sleep 0.2`,
          });
        }
        if (step === 2) {
          // Foreground timeout must kill ONLY the foreground command, NOT the sandbox or background server.
          return toolCall('bash', {
            command: `${process.execPath} -e "setTimeout(() => {}, 10000)"`,
            timeoutMs: 120,
          });
        }
        if (step === 3) {
          const timeoutToolMsg = JSON.parse(String(messages.at(-1)?.content));
          expect(timeoutToolMsg.timedOut).toBe(true);
          expect(isStopped()).toBe(false);
          // Verify background server is STILL reachable across subsequent bash calls.
          return toolCall('bash', {
            command: `${process.execPath} -e "const fs=require('node:fs'); const http=require('node:http'); const {port,pid}=JSON.parse(fs.readFileSync('server.port','utf8')); http.get('http://127.0.0.1:'+port, res => { let d=''; res.on('data',c=>d+=c); res.on('end',()=>{ console.log('RESP:'+d+':PID:'+pid); }); });"`,
          });
        }
        const replyMsg = JSON.parse(String(messages.at(-1)?.content));
        expect(replyMsg.output).toContain('RESP:alive:PID:');
        const match = /PID:(\d+)/.exec(replyMsg.output);
        if (match) serverPid = Number(match[1]);
        return {
          content:
            'Background service verified alive after foreground timeout.',
          finishReason: 'stop',
        };
      }),
    } as unknown as AIInterface;

    const usages: unknown[] = [];
    const input = makeInput(userId, tenantId);
    const host: FirstPartyWorkerHost = {
      backend,
      authorize: vi.fn(async () => true),
      prepare: vi.fn(async (inp, prof) => ({
        scopeId: remoteScopeId(inp),
        workspaceRef: 'ws-ref-1',
        imageRef: prof.imageRef,
      })),
      resolveTurn: vi.fn(async () => ({
        ai,
        db,
        principal: {
          runAsUserId: userId,
          tenantId,
          allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
        },
      })),
      collect: vi.fn(async () => [
        { kind: 'code_change', ref: 'asset:diff-1' },
      ]),
      onUsage: (_inp, usage) => {
        usages.push(usage);
      },
    };

    try {
      const worker = createFirstPartyWorker(baseProfile, host);
      const result = await worker.run(input);
      expect(result.status).toBe('completed');
      expect(isStopped()).toBe(true);
      expect(startedRequests).toHaveLength(1);
      // Zero model, Work, or forge credentials inside the container start payload!
      expect(
        (startedRequests[0] as Record<string, unknown>).credentialRef,
      ).toBeUndefined();
      expect(await readFile(portFile, 'utf8')).toContain('port');
      // Unknown usage stays null rather than 0.
      expect(usages).toEqual([
        expect.objectContaining({
          totalTokens: null,
          costKnown: false,
          scope: 'exclusive',
        }),
      ]);
    } finally {
      if (serverPid) {
        try {
          process.kill(serverPid, 'SIGKILL');
        } catch {
          // already exited
        }
      }
    }
  });

  it('enforces output truncation with saved log path, numbered read, unified diff edit, alias & invalid-arg recovery, and \\r collapse', async () => {
    const { dir, db, userId, tenantId } = await setupPrincipalDb();
    const workspace = join(dir, 'ws');
    await mkdir(workspace, { recursive: true });
    await writeFile(
      join(workspace, 'target.txt'),
      'line 1\nline 2\nreplace me\nline 4\nline 5\n',
    );
    const { backend } = makeRealSubprocessSandbox(workspace);

    let step = 0;
    let savedLogPath = '';
    const ai: AIInterface = {
      chat: vi.fn(async (messages: AIMessage[]) => {
        step++;
        if (step === 1) {
          // Rule 4: invalid tool call missing required args -> receives actionable invalid_request error.
          return toolCall('read', {});
        }
        if (step === 2) {
          const errObs = JSON.parse(String(messages.at(-1)?.content));
          expect(errObs.kind).toBe('invalid_request');
          expect(errObs.error).toContain('path|file_path');
          // Rule 3 & 4: alias file_path + start_line/end_line
          return toolCall('read', {
            file_path: 'target.txt',
            start_line: 2,
            end_line: 4,
          });
        }
        if (step === 3) {
          const readObs = JSON.parse(String(messages.at(-1)?.content));
          expect(readObs.content).toBe('2| line 2\n3| replace me\n4| line 4');
          // Rule 3 & 4: edit with old_string/new_string aliases -> returns unified diff
          return toolCall('edit', {
            file_path: 'target.txt',
            old_string: 'replace me',
            new_string: 'replaced cleanly',
          });
        }
        if (step === 4) {
          const editObs = JSON.parse(String(messages.at(-1)?.content));
          expect(editObs.diff).toContain('--- a/target.txt');
          expect(editObs.diff).toContain('-replace me');
          expect(editObs.diff).toContain('+replaced cleanly');
          // Rule 2 & 5: noisy \r progress + long output exceeding 500 chars
          const script =
            'process.stdout.write("10%\\r50%\\r100%\\nFIRST_ERROR: bad\\n" + "a".repeat(900) + "\\nLAST_ERROR: still bad\\n");';
          return toolCall('bash', {
            cmd: `${process.execPath} -e ${JSON.stringify(script)}`,
          });
        }
        if (step === 5) {
          const bashObs = JSON.parse(String(messages.at(-1)?.content));
          expect(bashObs.truncated).toBe(true);
          expect(bashObs.output).toContain('100%\nFIRST_ERROR: bad');
          expect(bashObs.output).toContain('LAST_ERROR: still bad');
          expect(bashObs.output).not.toContain('10%\r');
          expect(typeof bashObs.fullOutputPath).toBe('string');
          savedLogPath = bashObs.fullOutputPath;
          // Search/read the saved full output file inside the sandbox.
          return toolCall('read', { path: savedLogPath, offset: 1, limit: 5 });
        }
        const logSlice = JSON.parse(String(messages.at(-1)?.content));
        expect(logSlice.content).toContain('FIRST_ERROR: bad');
        expect(logSlice.content).toContain('LAST_ERROR: still bad');
        return {
          content: 'Verified all tool contracts.',
          finishReason: 'stop',
        };
      }),
    } as unknown as AIInterface;

    const worker = createFirstPartyWorker(baseProfile, {
      backend,
      authorize: async () => true,
      prepare: async (inp, prof) => ({
        scopeId: remoteScopeId(inp),
        workspaceRef: 'ws-ref-2',
        imageRef: prof.imageRef,
      }),
      resolveTurn: async () => ({
        ai,
        db,
        principal: {
          runAsUserId: userId,
          tenantId,
          allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
        },
      }),
      collect: async () => [{ kind: 'code_change', ref: 'asset:diff-2' }],
    });

    const result = await worker.run(makeInput(userId, tenantId));
    expect(result).toMatchObject({
      status: 'completed',
      artifacts: [{ kind: 'code_change', ref: 'asset:diff-2' }],
    });
    expect(savedLogPath).toContain('.harness-tool-logs/');
  });

  it('enforces read-only workspace by withholding write/edit and enforces allowQuestions=false vs true', async () => {
    const { dir, db, userId, tenantId } = await setupPrincipalDb();
    const workspace = join(dir, 'ws');
    await mkdir(workspace, { recursive: true });
    const { backend, isStopped } = makeRealSubprocessSandbox(workspace);

    const offeredTools: string[][] = [];
    const aiReadOnly: AIInterface = {
      chat: vi.fn(async (_messages, options) => {
        offeredTools.push(options?.tools?.map((t) => t.function.name) ?? []);
        // Unattended run returning question-like JSON must NOT block/park as needs-input.
        return {
          content: JSON.stringify({
            kind: 'question',
            id: 'q1',
            prompt: 'Should I proceed?',
          }),
          finishReason: 'stop',
        };
      }),
    } as unknown as AIInterface;

    const roWorker = createFirstPartyWorker(
      { ...baseProfile, workspaceMode: 'read-only', allowQuestions: false },
      {
        backend,
        authorize: async () => true,
        prepare: async (inp, prof) => ({
          scopeId: remoteScopeId(inp),
          workspaceRef: 'ws-ref-ro',
          imageRef: prof.imageRef,
        }),
        resolveTurn: async () => ({
          ai: aiReadOnly,
          db,
          principal: {
            runAsUserId: userId,
            tenantId,
            allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
          },
        }),
        collect: async () => [{ kind: 'findings', ref: 'asset:findings-1' }],
      },
    );

    const roRes = await roWorker.run(makeInput(userId, tenantId));
    expect(roRes.status).toBe('completed');
    expect(roWorker.metadata?.workspaceModes).toEqual(['read-only']);
    expect(offeredTools[0]).toEqual(['bash', 'read']);

    // When allowQuestions: true, emits needs-input, preserves partial writable edits via collect, and stops the sandbox container.
    let collectCalled = 0;
    const interactiveWorker = createFirstPartyWorker(
      { ...baseProfile, allowQuestions: true },
      {
        backend,
        authorize: async () => true,
        prepare: async (inp, prof) => ({
          scopeId: remoteScopeId(inp),
          workspaceRef: 'ws-ref-q',
          imageRef: prof.imageRef,
        }),
        resolveTurn: async () => ({
          ai: aiReadOnly,
          db,
          principal: {
            runAsUserId: userId,
            tenantId,
            allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
          },
        }),
        collect: async () => {
          collectCalled++;
          return [{ kind: 'code_change', ref: 'asset:partial-checkpoint' }];
        },
      },
    );

    const qRes = await interactiveWorker.run(makeInput(userId, tenantId));
    expect(qRes).toMatchObject({
      status: 'needs-input',
      question: { id: 'q1', prompt: 'Should I proceed?' },
      artifacts: [{ kind: 'code_change', ref: 'asset:partial-checkpoint' }],
    });
    expect(collectCalled).toBe(1);
    expect(isStopped()).toBe(true);

    // If partial host.collect fails on needs-input in a writable workspace, reject instead of silently dropping edits.
    const failingCollectWorker = createFirstPartyWorker(
      { ...baseProfile, allowQuestions: true },
      {
        backend,
        authorize: async () => true,
        prepare: async (inp, prof) => ({
          scopeId: remoteScopeId(inp),
          workspaceRef: 'ws-ref-q-fail',
          imageRef: prof.imageRef,
        }),
        resolveTurn: async () => ({
          ai: aiReadOnly,
          db,
          principal: {
            runAsUserId: userId,
            tenantId,
            allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
          },
        }),
        collect: async () => {
          throw new Error('snapshot storage down');
        },
      },
    );
    await expect(
      failingCollectWorker.run(makeInput(userId, tenantId)),
    ).rejects.toThrow('snapshot storage down');
    expect(isStopped()).toBe(true);
  });

  it('preserves $& literal text in edit, rejects null/non-boolean replaceAll, and bounds serialized bash/read/edit outputs', async () => {
    const { dir, db, userId, tenantId } = await setupPrincipalDb();
    const workspace = join(dir, 'ws');
    await mkdir(workspace, { recursive: true });
    await writeFile(
      join(workspace, 'dollar.txt'),
      'keep\nTOKEN\nkeep\nTOKEN\n',
    );
    await writeFile(
      join(workspace, 'slashes.txt'),
      `HEAD\n${'\\'.repeat(10_000)}\nTAIL\n`,
    );
    const { backend } = makeRealSubprocessSandbox(workspace);

    let step = 0;
    const ai: AIInterface = {
      chat: vi.fn(async (messages: AIMessage[]) => {
        step++;
        if (step === 1) {
          // replaceAll: null alongside replace_all: true must be rejected rather than falling through.
          return toolCall('edit', {
            path: 'dollar.txt',
            oldText: 'TOKEN',
            newText: 'literal-$&-here',
            replaceAll: null,
            replace_all: true,
          });
        }
        if (step === 2) {
          const errObs = JSON.parse(String(messages.at(-1)?.content));
          expect(errObs.kind).toBe('invalid_request');
          expect(errObs.error).toContain('replaceAll must be a boolean');
          // Exact single replacement must preserve literal "$&" instead of expanding it to "TOKEN".
          return toolCall('edit', {
            path: 'dollar.txt',
            oldText: 'keep\nTOKEN\nkeep\nTOKEN',
            newText: 'keep\nliteral-$&-and-$1\nkeep\nTOKEN',
          });
        }
        if (step === 3) {
          const editObs = JSON.parse(String(messages.at(-1)?.content));
          expect(editObs.diff).toContain('+literal-$&-and-$1');
          // Reading 10,000 backslashes (20,000 JSON-escaped bytes < 14,000 raw chars) must stay under 15,500 serialized chars.
          return toolCall('read', { path: 'slashes.txt' });
        }
        if (step === 4) {
          const readObs = JSON.parse(String(messages.at(-1)?.content));
          expect(readObs.truncated).toBe(true);
          expect(JSON.stringify(readObs).length).toBeLessThanOrEqual(15_500);
          // Heavy escaping in bash (9,500 newlines < 14,000 raw chars, > 15,500 serialized JSON chars) must trigger log save & fit!
          return toolCall('bash', {
            command: `${process.execPath} -e "process.stdout.write('HEAD_MARK\\n' + '\\n'.repeat(9500) + 'TAIL_MARK')"`,
          });
        }
        const bashObs = JSON.parse(String(messages.at(-1)?.content));
        expect(bashObs.truncated).toBe(true);
        expect(bashObs.fullOutputPath).toContain('.harness-tool-logs/');
        expect(bashObs.output).toContain('HEAD_MARK');
        expect(bashObs.output).toContain('TAIL_MARK');
        expect(JSON.stringify(bashObs).length).toBeLessThanOrEqual(15_500);
        return {
          content: 'Verified literal $& edit and escaped output bound.',
          finishReason: 'stop',
        };
      }),
    } as unknown as AIInterface;

    const worker = createFirstPartyWorker(
      { ...baseProfile, maxToolOutputChars: 14_000 },
      {
        backend,
        authorize: async () => true,
        prepare: async (inp, prof) => ({
          scopeId: remoteScopeId(inp),
          workspaceRef: 'ws-ref-esc',
          imageRef: prof.imageRef,
        }),
        resolveTurn: async () => ({
          ai,
          db,
          principal: {
            runAsUserId: userId,
            tenantId,
            allowedTools: Object.values(FIRST_PARTY_SANDBOX_TOOL_SLUGS),
          },
        }),
        collect: async () => [{ kind: 'code_change', ref: 'asset:diff-esc' }],
      },
    );

    const res = await worker.run(makeInput(userId, tenantId));
    expect(res.status).toBe('completed');
    expect(await readFile(join(workspace, 'dollar.txt'), 'utf8')).toBe(
      'keep\nliteral-$&-and-$1\nkeep\nTOKEN\n',
    );
  });
});
