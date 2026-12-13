/**
 * Tests for `runAuthLogin` — focusing on the polling resilience added in
 * round 3. The device-code flow polls `/api/cli/auth/token` until the
 * user approves or the request expires; transient network errors must
 * not abort the whole login window. (#1311 review #2.)
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runAuthLogin,
  runAuthSessions,
  runAuthStatus,
} from '../commands/auth.js';
import {
  type CliConfigContext,
  getStoredToken,
  requestJson,
  saveAuth,
} from '../config.js';

function buf() {
  const chunks: Buffer[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
  }) as Writable & { contents: () => string };
  stream.contents = () => Buffer.concat(chunks).toString('utf8');
  return stream;
}

let context: CliConfigContext;
let cfgBackup: string | undefined;
let configDir: string | undefined;

beforeEach(async () => {
  configDir = await mkdtemp(join(tmpdir(), 'smrt-app-cli-authtest-'));
  cfgBackup = process.env.AUTHTEST_CLI_CONFIG;
  process.env.AUTHTEST_CLI_CONFIG = join(configDir, 'config.json');
  context = {
    envPrefix: 'AUTHTEST',
    appSlug: 'authtest',
    defaultServerUrl: 'https://example.test',
  };
});

afterEach(async () => {
  if (configDir) {
    await rm(configDir, { recursive: true, force: true });
  }
  configDir = undefined;
  process.env.AUTHTEST_CLI_CONFIG = cfgBackup;
});

describe('runAuthLogin polling resilience — #1311 review #2', () => {
  function mockFetch(responses: Array<{ status: number; body: unknown }>) {
    let i = 0;
    return vi.fn(async (url: string, _init?: RequestInit) => {
      const isStart = url.endsWith('/api/cli/auth/start');
      const isToken = url.endsWith('/api/cli/auth/token');
      if (isStart) {
        return new Response(
          JSON.stringify({
            deviceCode: 'dc_1',
            expiresAt: new Date(Date.now() + 10_000).toISOString(),
            interval: 1,
            userCode: 'WG-XYZ',
            verificationUrl: 'https://example.test/cli',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (isToken) {
        const next = responses[Math.min(i, responses.length - 1)];
        i += 1;
        return new Response(JSON.stringify(next.body), {
          status: next.status,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
  }

  it('continues polling after a transient 503 and succeeds when server recovers', async () => {
    const stdout = buf();
    const stderr = buf();

    // Patch global fetch — auth.ts goes through requestJson which uses
    // global fetch by default.
    const realFetch = global.fetch;
    global.fetch = mockFetch([
      { status: 503, body: { error: 'temporarily unavailable' } },
      { status: 200, body: { status: 'pending', interval: 1 } },
      {
        status: 200,
        body: {
          status: 'approved',
          accessToken: 'tok_abc',
          tokenType: 'Bearer',
        },
      },
    ]) as any;

    try {
      await runAuthLogin(
        {
          context,
          stdout: stdout as any,
          stderr: stderr as any,
          noOpenDefault: true,
          sleepMs: () => Promise.resolve(),
        },
        [],
      );
    } finally {
      global.fetch = realFetch;
    }

    expect(stdout.contents()).toMatch(/Authenticated to /);
    // Warning surfaces the server-supplied error text; status-based
    // transient detection works off the `.status` property attached by
    // requestJson, not the message string.
    expect(stderr.contents()).toMatch(/auth poll:.*temporarily unavailable/);
  });

  it('continues polling after a fetch-level transient (network error)', async () => {
    const stdout = buf();
    const stderr = buf();

    const realFetch = global.fetch;
    let callCount = 0;
    global.fetch = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith('/api/cli/auth/start')) {
        return new Response(
          JSON.stringify({
            deviceCode: 'dc_1',
            expiresAt: new Date(Date.now() + 10_000).toISOString(),
            interval: 1,
            userCode: 'WG-XYZ',
            verificationUrl: 'https://example.test/cli',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      callCount += 1;
      if (callCount === 1) {
        throw new TypeError('fetch failed');
      }
      return new Response(
        JSON.stringify({
          status: 'approved',
          accessToken: 'tok_xyz',
          tokenType: 'Bearer',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as any;

    try {
      await runAuthLogin(
        {
          context,
          stdout: stdout as any,
          stderr: stderr as any,
          noOpenDefault: true,
          sleepMs: () => Promise.resolve(),
        },
        [],
      );
    } finally {
      global.fetch = realFetch;
    }

    expect(stdout.contents()).toMatch(/Authenticated to /);
    expect(stderr.contents()).toMatch(/auth poll:.*fetch failed/);
  });

  it('still throws on non-transient 400 errors (malformed request)', async () => {
    const realFetch = global.fetch;
    global.fetch = mockFetch([
      { status: 400, body: { error: 'invalid device code' } },
    ]) as any;

    try {
      await expect(
        runAuthLogin(
          {
            context,
            stdout: buf() as any,
            stderr: buf() as any,
            noOpenDefault: true,
            sleepMs: () => Promise.resolve(),
          },
          [],
        ),
      ).rejects.toThrow();
    } finally {
      global.fetch = realFetch;
    }
  });
});

describe('runAuthStatus with an agent credential', () => {
  const env = ['AUTHTEST_TOKEN', 'AUTHTEST_SERVER_URL'] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of env) saved[key] = process.env[key];
    process.env.AUTHTEST_TOKEN = 'hvwk_agent';
    process.env.AUTHTEST_SERVER_URL = 'https://example.test';
  });
  afterEach(() => {
    for (const key of env) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  function statusFetch(agentStatus: number) {
    return vi.fn(async (url: string) => {
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if (url.endsWith('/api/cli/auth/session')) {
        return json(403, {
          message:
            'Agent credentials authenticate tracker and MCP requests only.',
        });
      }
      if (url.endsWith('/api/tracker/agent-credentials/self')) {
        return agentStatus === 200
          ? json(200, {
              credential: {
                agentSlug: 'magoo',
                capabilities: ['tracker.work-item.read'],
                expiresAt: '2027-01-01T00:00:00.000Z',
              },
            })
          : json(agentStatus, { message: 'nope' });
      }
      throw new Error(`unexpected url ${url}`);
    });
  }

  async function status(agentStatusPath: string | undefined) {
    const stdout = buf();
    await runAuthStatus({
      context,
      stdout: stdout as any,
      stderr: buf() as any,
      ...(agentStatusPath ? { agentStatusPath } : {}),
    });
    return JSON.parse(stdout.contents());
  }

  it('reports the agent credential through the configured introspection path', async () => {
    const realFetch = global.fetch;
    global.fetch = statusFetch(200) as any;
    try {
      const out = await status('/api/tracker/agent-credentials/self');
      expect(out).toMatchObject({
        authenticated: true,
        kind: 'agent-credential',
        serverUrl: 'https://example.test',
        credential: {
          agentSlug: 'magoo',
          capabilities: ['tracker.work-item.read'],
          expiresAt: '2027-01-01T00:00:00.000Z',
        },
      });
    } finally {
      global.fetch = realFetch;
    }
  });

  it('keeps the session error when no path is configured or the path rejects the token', async () => {
    const realFetch = global.fetch;
    try {
      global.fetch = statusFetch(200) as any;
      expect(await status(undefined)).toMatchObject({
        authenticated: false,
        error: expect.stringMatching(/Agent credentials authenticate/),
      });
      global.fetch = statusFetch(401) as any;
      expect(await status('/api/tracker/agent-credentials/self')).toMatchObject(
        { authenticated: false },
      );
    } finally {
      global.fetch = realFetch;
    }
  });
});

describe('auth sessions (#6027)', () => {
  const handle = `sh_${'a'.repeat(32)}`;
  afterEach(() => vi.unstubAllGlobals());

  async function signedIn(body: unknown) {
    await saveAuth(
      context,
      'https://example.test',
      'fixture-token',
      'https://example.test',
    );
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const run = (args: string[], out = buf()) =>
    runAuthSessions({ context, stdout: out as never }, args).then(() =>
      out.contents(),
    );

  it('lists with the stored bearer', async () => {
    const fetchMock = await signedIn({ sessions: [{ handle }] });
    expect(await run([])).toContain(handle);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.test/api/cli/auth/sessions');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer fixture-token',
    );
  });

  it('revokes by handle and keeps the token unless it was this one', async () => {
    const fetchMock = await signedIn({ revoked: true, current: false });
    await run(['revoke', handle]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://example.test/api/cli/auth/sessions/${handle}`,
    );
    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE');
    expect(await getStoredToken(context)).toBe('fixture-token');
    await signedIn({ revoked: true, current: true });
    await run(['revoke', handle]);
    expect(await getStoredToken(context)).toBeFalsy();
  });

  it.each([
    [['revoke']],
    [['revoke', '0f8fad5b-d9cb-469f-a165-70867728950e']],
    [['revoke', handle, 'extra']],
    [['list', 'extra']],
    [['delete', handle]],
  ])('refuses %j without a request', async (args) => {
    const fetchMock = await signedIn({});
    await expect(run(args)).rejects.toThrow('Usage');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('runAuthLogin start request — CSRF guard', () => {
  it('posts auth start with a JSON content type and body, and surfaces a plain-text 403 body', async () => {
    const realFetch = global.fetch;
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      const headers = new Headers(init?.headers);
      if (headers.get('content-type') !== 'application/json' || !init?.body) {
        return new Response('Cross-site POST form submissions are forbidden', {
          status: 403,
        });
      }
      return new Response(
        JSON.stringify({
          deviceCode: 'dc_1',
          expiresAt: new Date(Date.now() - 1000).toISOString(),
          interval: 1,
          userCode: 'WG-XYZ',
          verificationUrl: 'https://example.test/cli',
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }) as any;
    try {
      await runAuthLogin(
        {
          context,
          stdout: buf() as any,
          stderr: buf() as any,
          noOpenDefault: true,
          sleepMs: () => Promise.resolve(),
        },
        [],
      ).catch(() => undefined);
    } finally {
      global.fetch = realFetch;
    }
    const start = seen.find((c) => c.url.endsWith('/api/cli/auth/start'));
    expect(new Headers(start?.init?.headers).get('content-type')).toBe(
      'application/json',
    );
    expect(start?.init?.method).toBe('POST');
    expect(start?.init?.body).toBe('{}');
  });

  it('puts a plain-text error body in the HTTP error message', async () => {
    const realFetch = global.fetch;
    global.fetch = vi.fn(
      async () =>
        new Response('Cross-site POST form submissions are forbidden', {
          status: 403,
        }),
    ) as any;
    try {
      await expect(
        requestJson(context, '/x', { method: 'POST' }, { auth: false }),
      ).rejects.toThrow(
        /HTTP 403: Cross-site POST form submissions are forbidden/,
      );
    } finally {
      global.fetch = realFetch;
    }
  });

  it('keeps the plain-text body even when statusText is set', async () => {
    const realFetch = global.fetch;
    global.fetch = vi.fn(
      async () =>
        new Response('Cross-site POST form submissions are forbidden', {
          status: 403,
          statusText: 'Forbidden',
        }),
    ) as any;
    try {
      await expect(
        requestJson(context, '/x', { method: 'POST' }, { auth: false }),
      ).rejects.toThrow(
        /HTTP 403: Cross-site POST form submissions are forbidden/,
      );
    } finally {
      global.fetch = realFetch;
    }
  });
});
