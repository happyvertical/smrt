import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCollect } from './runner.js';
import { buildAgentRun, TOKEN_ENV } from './session.js';
import type { AgentTool } from './tools.js';
import {
  type AgentTurnEvent,
  type AgentTurnMessage,
  runAgentTurn,
} from './turn.js';
import { type AgentWorktreeMode, worktreeSession } from './worktree.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function setup(tool: AgentTool) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'coding-worker-')));
  roots.push(root);
  const path = join(root, 'repo');
  const profilePath = join(root, 'profile');
  const stateDir = join(root, 'state');
  for (const dir of [path, profilePath, stateDir])
    mkdirSync(dir, { mode: 0o700 });
  mkdirSync(join(path, '.git'));
  const worktree: AgentWorktreeMode = {
    path,
    confinement: {
      taskId: 'task',
      runId: 'run',
      principalId: 'owner',
      profilePath,
    },
  };
  const secret = join(root, 'forge-secret');
  writeFileSync(secret, 'forge-fixture');
  symlinkSync(secret, join(path, 'external'));
  const executable = join(root, 'probe');
  writeFileSync(
    executable,
    `#!/bin/sh
set -eu
test "$HOME" = "${profilePath}"
test -z "\${GH_TOKEN:-}"
test -z "\${OPENAI_API_KEY:-}"
test -z "\${WORK_TOKEN:-}"
test -z "\${SSH_AUTH_SOCK:-}"
test -n "$${TOKEN_ENV}"
/bin/sh -c 'echo persisted > result'
if /bin/sh -c 'echo denied > ../escaped'; then exit 10; fi
if /bin/sh -c 'echo denied > external'; then exit 11; fi
if /bin/cat ../forge-secret; then exit 12; fi
if /usr/bin/security default-keychain >/dev/null 2>&1; then exit 13; fi
if /usr/bin/defaults read NSGlobalDomain >/dev/null 2>&1; then exit 14; fi
echo success
`,
    { mode: 0o700 },
  );
  chmodSync(executable, 0o700);
  const input = {
    tool,
    location: { path: executable, extraPath: [] },
    worktree,
    stateDir,
    mcpUrl: 'http://127.0.0.1:5000/mcp',
    token: 'smrt_mcp_fake_credential_123456789',
    systemPrompt: 'Use tools.',
    prompt: 'code',
    baseEnv: {
      HOME: root,
      PATH: '/usr/bin:/bin',
      GH_TOKEN: 'forge',
      OPENAI_API_KEY: 'provider',
      WORK_TOKEN: 'work',
      SSH_AUTH_SOCK: join(root, 'socket'),
    },
  };
  return { root, path, profilePath, secret, stateDir, input, worktree };
}

describe.runIf(process.platform === 'darwin')(
  'OS-confined coding worktree',
  () => {
    it.each([
      'claude-code',
      'codex',
    ] as const)('executes %s inside the persistent workspace and denies outside filesystem access', async (tool) => {
      const { root, path, profilePath, secret, input } = setup(tool);
      const run = buildAgentRun(input);
      try {
        expect(run.command).toBe('/usr/bin/sandbox-exec');
        expect(run.cwd).toBe(path);
        expect(run.env.HOME).toBe(profilePath);
        expect(run.env).not.toHaveProperty('GH_TOKEN');
        expect(run.env).not.toHaveProperty('OPENAI_API_KEY');
        expect(run.env).not.toHaveProperty('WORK_TOKEN');
        expect(run.args.join(' ')).not.toContain(input.token);
        const result = await runCollect({ ...run, timeoutMs: 10_000 });
        expect(result.stdout, result.stderrTail).toBe('success');
        expect(result.exitCode).toBe(0);
        expect(readFileSync(join(path, 'result'), 'utf8')).toBe('persisted\n');
        expect(existsSync(join(root, 'escaped'))).toBe(false);
        expect(readFileSync(secret, 'utf8')).toBe('forge-fixture');
        if (tool === 'codex') {
          expect(run.args).toContain('shell_tool');
          expect(run.args).toContain('--ignore-user-config');
        } else {
          expect(run.args).toContain('Bash,Read,Write,Edit,Glob,Grep');
          expect(run.args).toContain('--strict-mcp-config');
        }
      } finally {
        run.cleanup();
      }
      expect(readFileSync(join(path, 'result'), 'utf8')).toBe('persisted\n');
      expect(existsSync(input.stateDir)).toBe(true);
    });

    it('excludes the Git marker and its contents from the writable checkout policy', async () => {
      const { input, path } = setup('codex');
      const metadata = join(path, '.git', 'fixture');
      writeFileSync(metadata, 'retained\n');
      writeFileSync(
        input.location.path,
        `#!/bin/sh
set -eu
printf 'updated\n' > source.txt
if printf 'changed\n' > .git/fixture; then exit 20; fi
if /bin/mv .git moved-marker; then exit 21; fi
if [ -f .GIT/fixture ] && printf 'changed\n' > .GIT/fixture; then exit 22; fi
echo ok
`,
      );
      const run = buildAgentRun(input);
      try {
        expect(run.args[1]).toContain(
          `(deny file-write* (subpath "${join(path, '.git')}"))`,
        );
        expect(run.args[1]).toContain(
          `(deny file-write-unlink (literal "${path}"))`,
        );
        const result = await runCollect({ ...run, timeoutMs: 10_000 });
        expect(result.exitCode, result.stderrTail).toBe(0);
        expect(readFileSync(join(path, 'source.txt'), 'utf8')).toBe(
          'updated\n',
        );
        expect(readFileSync(metadata, 'utf8')).toBe('retained\n');
        expect(existsSync(join(path, 'moved-marker'))).toBe(false);
      } finally {
        run.cleanup();
      }
    });

    it.each([
      'claude-code',
      'codex',
    ] as const)('binds %s resume to the owner, task, run and workspace', (tool) => {
      const { input, worktree } = setup(tool);
      const id = '61b829f5-94b0-4eb6-a9de-54c57bdf6a8e';
      const session = worktreeSession(worktree, tool, id);
      const resumed = {
        ...input,
        resumeId: id,
        worktree: {
          ...worktree,
          confinement: { ...worktree.confinement, resume: session },
        },
      };
      const run = buildAgentRun(resumed);
      expect(run.args).toContain(id);
      run.cleanup();
      for (const field of [
        'taskId',
        'runId',
        'principalId',
        'path',
        'profilePath',
        'id',
      ] as const) {
        expect(() =>
          buildAgentRun({
            ...resumed,
            worktree: {
              ...resumed.worktree,
              confinement: {
                ...resumed.worktree.confinement,
                resume: { ...session, [field]: 'foreign' },
              },
            },
          }),
        ).toThrow('confinement');
      }
      expect(() => buildAgentRun({ ...input, resumeId: id })).toThrow(
        'confinement',
      );
      expect(() => buildAgentRun({ ...input, protection: false })).toThrow(
        'confinement',
      );
    });

    it.each([
      'claude-code',
      'codex',
    ] as const)('allows %s loopback MCP only, denies other helper sockets', async (tool) => {
      const { input, root } = setup(tool);
      let authorized = 0;
      const mcp = createServer((request, response) => {
        if (request.headers.authorization === `Bearer ${input.token}`)
          authorized++;
        response.end('scoped fixture');
      });
      let helperCalls = 0;
      const helper = createServer((_request, response) => {
        helperCalls++;
        response.end('forbidden');
      });
      const helperSocket = join(root, 'helper.sock');
      const unixHelper = createServer((_request, response) => {
        helperCalls++;
        response.end('forbidden');
      });
      const listen = (
        server: ReturnType<typeof createServer>,
        address: string | number,
      ) =>
        new Promise<void>((resolve) =>
          typeof address === 'string'
            ? server.listen(address, resolve)
            : server.listen(address, '127.0.0.1', resolve),
        );
      await Promise.all([
        listen(mcp, 0),
        listen(helper, 0),
        listen(unixHelper, helperSocket),
      ]);
      const port = (mcp.address() as AddressInfo).port;
      const unrelatedPort = (helper.address() as AddressInfo).port;
      writeFileSync(
        input.location.path,
        `#!/bin/sh
set -eu
/usr/bin/curl --silent --show-error --max-time 3 -H "Authorization: Bearer $${TOKEN_ENV}" http://127.0.0.1:${port}/mcp
if /usr/bin/curl --silent --max-time 1 http://127.0.0.1:${unrelatedPort}/; then exit 20; fi
if /usr/bin/curl --silent --max-time 1 --unix-socket ${helperSocket} http://localhost/; then exit 21; fi
`,
      );
      const run = buildAgentRun({
        ...input,
        mcpUrl: `http://127.0.0.1:${port}/mcp`,
      });
      try {
        const result = await runCollect({ ...run, timeoutMs: 10_000 });
        expect(result.stdout, result.stderrTail).toBe('scoped fixture');
        expect(result.exitCode).toBe(0);
        expect(authorized).toBe(1);
        expect(helperCalls).toBe(0);
      } finally {
        run.cleanup();
        await Promise.all(
          [mcp, helper, unixHelper].map(
            (server) =>
              new Promise<void>((resolve) => server.close(() => resolve())),
          ),
        );
      }
    });

    it('linked worktree reads approved Git metadata without allowing Git writes outside its root', async () => {
      const { root, input, path, worktree } = setup('codex');
      const source = join(root, 'source');
      execFileSync('/usr/bin/git', ['init', '-q', source]);
      execFileSync('/usr/bin/git', [
        '-C',
        source,
        '-c',
        'user.name=fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--allow-empty',
        '-qm',
        'fixture',
      ]);
      rmSync(path, { recursive: true, force: true });
      execFileSync('/usr/bin/git', [
        '-C',
        source,
        'worktree',
        'add',
        '-qb',
        'coding',
        path,
      ]);
      const metadata = join(source, '.git');
      const marker = join(path, '.git');
      const markerContents = readFileSync(marker, 'utf8');
      const git = realpathSync(
        execFileSync('/usr/bin/xcrun', ['--find', 'git'], {
          encoding: 'utf8',
        }).trim(),
      );
      writeFileSync(
        input.location.path,
        `#!/bin/sh
set -eu
GIT_OPTIONAL_LOCKS=0 "${git}" status --porcelain
echo coding > result
if "${git}" add result; then exit 22; fi
if printf 'changed\n' > .git; then exit 23; fi
if /bin/mv .git moved-marker; then exit 24; fi
printf 'replacement\n' > source.txt
if /bin/mv -f source.txt .git; then exit 25; fi
echo ok
`,
      );
      const run = buildAgentRun({
        ...input,
        worktree: {
          ...worktree,
          confinement: {
            ...worktree.confinement,
            readOnlyPaths: [metadata, dirname(dirname(git))],
          },
        },
      });
      try {
        const result = await runCollect({ ...run, timeoutMs: 10_000 });
        expect(result.stdout, result.stderrTail).toBe('ok');
        expect(result.exitCode).toBe(0);
        expect(readFileSync(join(path, 'result'), 'utf8')).toBe('coding\n');
        expect(readFileSync(marker, 'utf8')).toBe(markerContents);
        expect(existsSync(join(path, 'moved-marker'))).toBe(false);
        expect(readFileSync(join(path, 'source.txt'), 'utf8')).toBe(
          'replacement\n',
        );
        expect(
          execFileSync(
            '/usr/bin/git',
            ['-C', path, 'diff', '--cached', '--name-only'],
            { encoding: 'utf8' },
          ),
        ).toBe('');
      } finally {
        run.cleanup();
      }
      // The original checkout's admin directory cannot authorize a copied marker.
      const copy = join(root, 'copy');
      mkdirSync(copy);
      writeFileSync(join(copy, '.git'), markerContents);
      expect(() =>
        buildAgentRun({ ...input, worktree: { ...worktree, path: copy } }),
      ).toThrow('confinement');
      chmodSync(source, 0o700);
      expect(() =>
        buildAgentRun({
          ...input,
          worktree: {
            ...worktree,
            confinement: { ...worktree.confinement, profilePath: source },
          },
        }),
      ).toThrow('confinement');
    });

    it.each([
      'claude-code',
      'codex',
    ] as const)('runs %s through public turn, retries expired sessions and redacts across native actions', async (tool) => {
      const { input, path, worktree, stateDir } = setup(tool);
      const token = input.token;
      const id = '61b829f5-94b0-4eb6-a9de-54c57bdf6a8e';
      const newId = '746c97f5-2a06-4cb2-9ea1-7567bc7c4939';
      const codex = tool === 'codex';
      const first = token.slice(0, 13);
      const last = token.slice(13);
      const event = (value: unknown) =>
        `printf '%s\n' '${JSON.stringify(value)}'`;
      const message = (text: string) =>
        codex
          ? event({
              type: 'item.completed',
              item: { type: 'agent_message', text },
            })
          : event({
              type: 'stream_event',
              event: {
                type: 'content_block_delta',
                delta: { type: 'text_delta', text },
              },
            });
      const native = codex
        ? event({
            type: 'item.completed',
            item: {
              type: 'command_execution',
              command: 'private native output',
            },
          })
        : event({
            type: 'assistant',
            message: {
              content: [
                {
                  type: 'tool_use',
                  id: 'native',
                  name: 'Bash',
                  input: { command: 'private native output' },
                },
              ],
            },
          });
      const done = codex
        ? event({ type: 'turn.completed', usage: {} })
        : event({ type: 'result', subtype: 'success', is_error: false });
      const session = codex
        ? `printf '%s\n' '{"type":"thread.started","thread_id":"'\${session_id}'"}'`
        : `printf '%s\n' '{"type":"system","subtype":"init","session_id":"'\${session_id}'"}'`;
      writeFileSync(
        input.location.path,
        `#!/bin/sh
set -eu
case "$*" in *--resume*|*"exec resume"*) echo old >> attempts; exit 1;; esac
echo new >> attempts
session_id=${newId}
${codex ? '' : 'while [ "$#" -gt 0 ]; do if [ "$1" = "--session-id" ]; then session_id="$2"; break; fi; shift; done'}
${session}
${message(first)}
${native}
${message(last)}
${done}
`,
      );
      const messages: AgentTurnMessage[] = [];
      const events: AgentTurnEvent[] = [];
      let minted = 0;
      let revoked = 0;
      const sessionScope = worktreeSession(worktree, tool, id);
      const opts = {
        tool,
        text: 'edit',
        mcpUrl: input.mcpUrl,
        worktree: {
          ...worktree,
          confinement: { ...worktree.confinement, resume: sessionScope },
        },
        signal: new AbortController().signal,
        emit: (event: AgentTurnEvent) => events.push(event),
        deps: {
          locate: async () => input.location,
          stateDir: async () => stateDir,
          baseEnv: input.baseEnv,
          credentials: {
            mint: async () => {
              minted++;
              return token;
            },
            revoke: async () => {
              revoked++;
            },
          },
        },
        host: {
          appendMessage: async (message: AgentTurnMessage) => {
            messages.push(message);
          },
          lastSession: async () => id,
          guidance: async () => ({ systemPrompt: 'code', prompt: 'edit' }),
          allowTool: () => false,
          approvals: { subscribe: () => () => {}, get: async () => null },
          describeResult: async () => ({ summary: 'fixture' }),
        },
      };
      expect(
        await runAgentTurn({
          ...opts,
          worktree: {
            ...opts.worktree,
            confinement: {
              ...opts.worktree.confinement,
              principalId: 'foreign',
            },
          },
        }),
      ).toBe('error');
      expect(minted).toBe(0);
      expect(await runAgentTurn({ ...opts, signal: AbortSignal.abort() })).toBe(
        'aborted',
      );
      expect(minted).toBe(0);
      expect(existsSync(join(path, 'attempts'))).toBe(false);
      expect(await runAgentTurn(opts)).toBe('complete');
      expect(minted).toBe(1);
      expect(revoked).toBe(1);
      expect(readFileSync(join(path, 'attempts'), 'utf8')).toBe('old\nnew\n');
      const serialized = JSON.stringify({ messages, events });
      expect(serialized).not.toContain(first);
      expect(serialized).not.toContain(last);
      expect(serialized).not.toContain('private native output');
      expect(messages.at(-1)?.meta).toMatchObject({
        cliSession: {
          tool,
          worktree: { ...sessionScope, id: expect.any(String) },
        },
      });
      // A CLI may die after a native effect starts, before item.completed.
      // Never retry an expired resume after that activity.
      const nativeStart = codex
        ? event({
            type: 'item.started',
            item: {
              id: 'native-start',
              type: 'command_execution',
              command: 'private native payload',
            },
          })
        : native;
      writeFileSync(
        input.location.path,
        `#!/bin/sh
echo native >> attempts
${nativeStart}
exit 1
`,
      );
      expect(await runAgentTurn(opts)).toBe('error');
      expect(readFileSync(join(path, 'attempts'), 'utf8')).toBe(
        'old\nnew\nnative\n',
      );
    });

    it('refuses unsafe roots, aliases and existing hardlinks before launch', () => {
      const { path, root, secret, input, worktree } = setup('codex');
      symlinkSync(path, join(root, 'alias'));
      expect(() =>
        buildAgentRun({
          ...input,
          worktree: { ...worktree, path: join(root, 'alias') },
        }),
      ).toThrow('confinement');
      expect(() =>
        buildAgentRun({ ...input, worktree: { ...worktree, path: root } }),
      ).toThrow('confinement');
      linkSync(secret, join(path, 'hardlink'));
      expect(() => buildAgentRun(input)).toThrow('confinement');
    });
  },
);

describe.runIf(process.platform !== 'darwin')('unsupported hosts', () => {
  it('refuses worktree mode without executing native tools', () => {
    const { input } = setup('codex');
    expect(() => buildAgentRun(input)).toThrow('confinement');
  });
});
