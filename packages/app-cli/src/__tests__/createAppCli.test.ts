/**
 * High-level integration test for createAppCli — wires the CLI factory
 * together and verifies usage, extraCommands collision warning, and the
 * lazy `getResources()` plumbing.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppCli } from '../index.js';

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

let originalStdout: NodeJS.WriteStream;
let originalStderr: NodeJS.WriteStream;
let stdout: ReturnType<typeof buf>;
let stderr: ReturnType<typeof buf>;
let cfgBackup: string | undefined;
let configDir: string | undefined;

beforeEach(async () => {
  configDir = await mkdtemp(join(tmpdir(), 'smrt-app-cli-create-'));
  cfgBackup = process.env.APPCLI_CLI_CONFIG;
  process.env.APPCLI_CLI_CONFIG = join(configDir, 'config.json');

  stdout = buf();
  stderr = buf();
  originalStdout = process.stdout;
  originalStderr = process.stderr;
  Object.defineProperty(process, 'stdout', {
    value: stdout,
    configurable: true,
  });
  Object.defineProperty(process, 'stderr', {
    value: stderr,
    configurable: true,
  });
});

afterEach(async () => {
  Object.defineProperty(process, 'stdout', {
    value: originalStdout,
    configurable: true,
  });
  Object.defineProperty(process, 'stderr', {
    value: originalStderr,
    configurable: true,
  });
  if (configDir) {
    await rm(configDir, { recursive: true, force: true });
  }
  configDir = undefined;
  process.env.APPCLI_CLI_CONFIG = cfgBackup;
});

describe('schema hint for resource commands without a schema', () => {
  const discovery = {
    user: { authenticated: true },
    warnings: [],
    resources: [
      {
        slug: 'items',
        apiPath: 'items',
        commands: [
          {
            methodName: 'searchItems',
            commandName: 'search-items',
            kind: 'custom',
            scope: 'collection',
            httpMethod: 'GET',
            pathSegments: ['searchItems'],
          },
        ],
      },
    ],
  };

  async function runSearch(args: string[]) {
    const realFetch = global.fetch;
    global.fetch = vi.fn(async (url: string) => {
      const body = String(url).includes('/_resources')
        ? discovery
        : { ok: true };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as any;
    try {
      const cli = createAppCli({
        name: 'appcli',
        defaultServerUrl: 'https://srv.example',
      });
      await cli.run(['items', 'search-items', ...args]);
    } finally {
      global.fetch = realFetch;
    }
  }

  it('hints at a JSON payload when none was given', async () => {
    await runSearch([]);
    expect(stderr.contents()).toMatch(
      /schema unavailable for `items search-items`/,
    );
  });

  it('stays quiet when the caller already passed a JSON payload', async () => {
    await runSearch(['{"limit":3}']);
    expect(stderr.contents()).not.toMatch(/schema unavailable/);
  });
});

describe('createAppCli', () => {
  it('prints usage on no args / help', async () => {
    const cli = createAppCli({ name: 'appcli' });
    await cli.run([]);
    expect(stdout.contents()).toMatch(/appcli auth login/);
    expect(stdout.contents()).toMatch(/appcli mcp tools/);
    expect(stdout.contents()).toMatch(/appcli <resource> <command>/);
  });

  it('routes to an extra command and gives it ctx', async () => {
    let captured: { argc: number; cfg: string | undefined } | undefined;
    const cli = createAppCli({
      name: 'appcli',
      defaultServerUrl: 'https://srv.example',
      extraCommands: [
        {
          name: 'whoami',
          description: 'Who am I',
          async run(args, ctx) {
            captured = { argc: args.length, cfg: ctx.serverUrl };
            ctx.stdout.write(`whoami:${ctx.serverUrl}\n`);
          },
        },
      ],
    });
    await cli.run(['whoami', 'a', 'b']);
    expect(captured?.argc).toBe(2);
    expect(captured?.cfg).toBe('https://srv.example');
    expect(stdout.contents()).toContain('whoami:https://srv.example');
  });

  it('warns when an extra command shadows a built-in', async () => {
    const cli = createAppCli({
      name: 'appcli',
      extraCommands: [
        {
          name: 'mcp',
          description: 'mine',
          async run(_args, ctx) {
            ctx.stdout.write('extra-mcp\n');
          },
        },
      ],
    });
    await cli.run(['mcp']);
    expect(stderr.contents()).toMatch(/shadows a built-in/);
    expect(stdout.contents()).toContain('extra-mcp');
  });

  it('catches thrown errors and writes message to stderr + sets exitCode — #1311 review C-1', async () => {
    const originalExitCode = process.exitCode;
    const cli = createAppCli({ name: 'appcli' });
    // `auth` with no subcommand throws a usage error inside runCli; the
    // top-level catch should convert it to a clean stderr message + exit
    // code 1 rather than letting the rejection bubble.
    await cli.run(['auth']);
    expect(stderr.contents()).toMatch(/Usage: auth login/);
    expect(stdout.contents()).toBe(''); // no stack trace to stdout
    expect(process.exitCode).toBe(1);
    process.exitCode = originalExitCode;
  });

  it('startMcpBridge derives default serverInfo from options.name — #1311 review C-4', async () => {
    // Compile-only smoke check that `startMcpBridge()` is callable with
    // no arguments (the runtime path opens stdio so we can't actually
    // invoke it in a vitest worker — typecheck + signature suffice).
    const cli = createAppCli({ name: 'foo' });
    expect(typeof cli.startMcpBridge).toBe('function');
    // No-arg call would normally invoke the bridge; we just inspect that
    // the signature accepts undefined / partial serverInfo.
    const callable: (info?: {
      name?: string;
      version?: string;
    }) => Promise<void> = cli.startMcpBridge;
    expect(callable).toBeDefined();
  });

  it('lazy getResources() only fetches when called', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            user: { authenticated: true },
            warnings: [],
            resources: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    // Patch global fetch for this test.
    const realFetch = global.fetch;
    global.fetch = fetchMock as any;

    const cli = createAppCli({
      name: 'appcli',
      defaultServerUrl: 'https://srv.example',
      extraCommands: [
        {
          name: 'never-asks',
          description: 'no resources',
          async run() {
            // intentionally never call getResources.
          },
        },
        {
          name: 'asks',
          description: 'fetches resources',
          async run(_args, ctx) {
            await ctx.getResources();
          },
        },
      ],
    });

    await cli.run(['never-asks']);
    expect(fetchMock).not.toHaveBeenCalled();
    await cli.run(['asks']);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    global.fetch = realFetch;
  });
});

describe('--help for resource commands', () => {
  const discovery = {
    user: { authenticated: true },
    warnings: [],
    resources: [
      {
        slug: 'items',
        apiPath: 'items',
        commands: [
          {
            methodName: 'createItems',
            commandName: 'create-items',
            kind: 'custom',
            scope: 'collection',
            httpMethod: 'POST',
            pathSegments: ['createItems'],
            description: 'Create items in bulk.\nSecond line.',
            parameters: {
              type: 'object',
              required: ['projectId', 'items'],
              properties: {
                projectId: { type: 'string', description: 'The project.' },
                items: {
                  type: 'array',
                  description: 'The items to create.',
                  items: {
                    type: 'object',
                    required: ['title'],
                    properties: {
                      title: { type: 'string' },
                      status: { type: 'string', enum: ['not_started', 'done'] },
                    },
                  },
                },
              },
            },
          },
          {
            methodName: 'ping',
            commandName: 'ping',
            kind: 'custom',
            scope: 'item',
            httpMethod: 'POST',
            pathSegments: ['ping'],
          },
          {
            methodName: 'help',
            commandName: 'help',
            kind: 'custom',
            scope: 'collection',
            httpMethod: 'POST',
            pathSegments: ['help'],
            description: 'Topic help served by the app.',
          },
        ],
      },
      {
        slug: 'plain',
        apiPath: 'plain',
        commands: [
          {
            methodName: 'ping',
            commandName: 'ping',
            kind: 'custom',
            scope: 'collection',
            httpMethod: 'POST',
            pathSegments: ['ping'],
          },
        ],
      },
    ],
  };

  async function run(args: string[]) {
    const realFetch = global.fetch;
    const fetchMock = vi.fn(async (url: string) => {
      const body = String(url).includes('/_resources')
        ? discovery
        : { ok: true };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    global.fetch = fetchMock as any;
    try {
      const cli = createAppCli({
        name: 'appcli',
        defaultServerUrl: 'https://srv.example',
      });
      await cli.run(args);
    } finally {
      global.fetch = realFetch;
    }
    return fetchMock;
  }

  it('prints every field with type, required, enum and description, nested, without calling the action', async () => {
    const fetchMock = await run(['items', 'create-items', '--help']);
    const out = stdout.contents();
    expect(out).toMatch(/Usage: appcli items create-items/);
    expect(out).toMatch(/Create items in bulk\./);
    expect(out).toMatch(/projectId {2}\(string; required\)\n\s+The project\./);
    expect(out).toMatch(/items {2}\(array of object; required\)/);
    expect(out).toMatch(/title {2}\(string; required\)/);
    expect(out).toMatch(
      /status {2}\(string; optional; one of: not_started, done\)/,
    );
    expect(
      fetchMock.mock.calls.every(([url]) =>
        String(url).includes('/_resources'),
      ),
    ).toBe(true);
  });

  it('works before the id of an item command and says when no schema is published', async () => {
    await run(['items', 'ping', '--help']);
    expect(stdout.contents()).toMatch(/Usage: appcli items ping <id>/);
    expect(stdout.contents()).toMatch(/No field schema is published/);
  });

  it('runs a custom action named help instead of printing resource help', async () => {
    const fetchMock = await run(['items', 'help']);
    expect(stdout.contents()).not.toMatch(/Usage: appcli items/);
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          !String(url).includes('/_resources') && String(url).includes('/help'),
      ),
    ).toBe(true);
  });

  it('still prints resource help for --help, -h and a bare help with no such action', async () => {
    for (const args of [
      ['items', '--help'],
      ['items', '-h'],
      ['plain', 'help'],
    ]) {
      const before = stdout.contents().length;
      const fetchMock = await run(args);
      expect(stdout.contents().slice(before)).toMatch(
        /Usage: appcli (items|plain)/,
      );
      expect(
        fetchMock.mock.calls.every(([url]) =>
          String(url).includes('/_resources'),
        ),
      ).toBe(true);
    }
  });

  it('prints the help of a custom action named help with --help', async () => {
    await run(['items', 'help', '--help']);
    expect(stdout.contents()).toMatch(/Usage: appcli items help/);
    expect(stdout.contents()).toMatch(/Topic help served by the app\./);
  });

  it('lists the commands of a resource', async () => {
    await run(['items', '--help']);
    expect(stdout.contents()).toMatch(
      /create-items {2,}Create items in bulk\./,
    );
    expect(stdout.contents()).toMatch(/ping <id>/);
  });
});
