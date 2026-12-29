import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mountMcpRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import type {
  LocalInferenceAvailability,
  LocalTextRequest,
} from '@happyvertical/smrt-desktop/local-inference';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { POST } from '../../routes/api/shell/help/ask/+server.ts';
import { GET as listTargets } from '../../routes/api/shell/help/targets/+server.ts';
import { openCloudShell } from './cloud-test-support.ts';
import { configureShell, getShellDb } from './host.ts';
import { ownerSession, shellInferenceController } from './inference.ts';
import {
  installLocalHelpProvider,
  installLocalHelpProviders,
} from './local-help-provider.ts';
import { createShellMcpServer } from './mcp-server.ts';
import { type Principal, runAs } from './owner.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const question = 'How do I import a workbook?';
const quote = 'From the sidebar, select Import workbook. Choose an Excel file.';
const target = {
  id: 'offline-fixture',
  label: 'Offline fixture',
  kind: 'system',
} as const;
const ready = { target, readiness: { state: 'ready' } } as const;
const complete =
  vi.fn<(input: LocalTextRequest) => Promise<{ text: string }>>();
const status = vi.fn<() => Promise<LocalInferenceAvailability>>();
let h: ShellHarness;
let directory: string;
let uninstall: () => void;

beforeAll(async () => {
  h = await openShell();
  directory = mkdtempSync(join(tmpdir(), 'shell-local-help-'));
  writeFileSync(
    join(directory, '01-imports.md'),
    `# Imports\n\n## Import a workbook\n\n${quote}\n`,
  );
});

beforeEach(() => {
  vi.stubEnv('SMRT_APP_SHELL_MANUAL_DIR', directory);
  status.mockReset().mockResolvedValue(ready);
  complete.mockReset().mockResolvedValue({ text: '[1]' });
  uninstall = installLocalHelpProvider({ target, status, complete });
});

afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await h.close();
  rmSync(directory, { recursive: true, force: true });
});

function post(
  input: unknown,
  principal: Principal | null = h.owner,
  options: { origin?: string; signal?: AbortSignal } = {},
) {
  const url = new URL('http://127.0.0.1/api/shell/help/ask');
  return POST({
    url,
    request: new Request(url, {
      method: 'POST',
      headers: {
        origin: options.origin ?? url.origin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(input),
      signal: options.signal,
    }),
    locals: principal
      ? { user: { id: principal.id }, tenantId: principal.tenantId }
      : {},
  } as never);
}

const qwenTarget = {
  id: 'qwen4-35b-a3b-ud-q4-k-m',
  label: 'Qwen 4',
  kind: 'managed',
} as const;

function installTwoTargets(blockQwen = false) {
  uninstall();
  const managedStatus = vi
    .fn<() => Promise<LocalInferenceAvailability>>()
    .mockResolvedValue({ target: qwenTarget, readiness: { state: 'ready' } });
  const managedComplete = vi
    .fn<(input: LocalTextRequest) => Promise<{ text: string }>>()
    .mockResolvedValue({ text: '[1]' });
  uninstall = installLocalHelpProviders(
    [
      { target, status, complete },
      { target: qwenTarget, status: managedStatus, complete: managedComplete },
    ],
    blockQwen
      ? { blockedTargets: { [qwenTarget.id]: 'qualification-required' } }
      : {},
  );
  return { managedStatus, managedComplete };
}

function getTargets(principal: Principal | null = h.owner) {
  const url = new URL('http://127.0.0.1/api/shell/help/targets');
  return listTargets({
    url,
    request: new Request(url),
    locals: principal
      ? { user: { id: principal.id }, tenantId: principal.tenantId }
      : {},
  } as never);
}

it('routes both named Help calls exclusively to the selected ready managed provider', async () => {
  const { managedStatus, managedComplete } = installTwoTargets();
  const input = { question, targetId: qwenTarget.id };
  expect(await (await post(input)).json()).toMatchObject({
    status: 'answer',
    excerpts: [{ quote }],
  });
  expect(managedStatus).toHaveBeenCalledOnce();
  expect(managedComplete).toHaveBeenCalledOnce();
  expect(managedComplete.mock.calls[0][0].prompt).not.toContain(qwenTarget.id);
  expect(status).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();

  const mcp = createShellMcpServer(undefined, { localHelp: true });
  expect(
    (
      await mcp.callTool({
        name: 'ask_help',
        arguments: input,
        principal: mcpPrincipal(h.owner),
      })
    ).structuredContent,
  ).toMatchObject({ status: 'answer', excerpts: [{ quote }] });
  expect(managedComplete).toHaveBeenCalledTimes(2);
  expect(complete).not.toHaveBeenCalled();

  managedStatus.mockResolvedValueOnce({
    target: qwenTarget,
    readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
  });
  expect(await (await post(input)).json()).toEqual({
    status: 'unavailable',
    action: 'browse-help',
  });
  expect(managedComplete).toHaveBeenCalledTimes(2);
  expect(complete).not.toHaveBeenCalled();

  expect(await (await post({ question })).json()).toMatchObject({
    status: 'answer',
  });
  expect(complete).toHaveBeenCalledOnce();
  expect(managedComplete).toHaveBeenCalledTimes(2);
});

it('reads the reinstalled profile model and requires explicit selection of a ready alternative', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'configured-test-key');
  const egress = vi.fn(() => Promise.reject(new Error('network forbidden')));
  vi.stubGlobal('fetch', egress);
  await expect((await post({ question })).json()).resolves.toMatchObject({
    status: 'answer',
  });
  expect(complete).toHaveBeenCalledOnce();

  const edited = {
    id: 'qwen3.5-4b-q4-k-m',
    label: 'Qwen3.5',
    kind: 'managed',
  } as const;
  const localStatus = vi
    .fn<() => Promise<LocalInferenceAvailability>>()
    .mockResolvedValue({ target: edited, readiness: { state: 'ready' } });
  const localComplete = vi
    .fn<(input: LocalTextRequest) => Promise<{ text: string }>>()
    .mockResolvedValue({ text: '[1]' });
  const provider = {
    target: edited,
    status: localStatus,
    complete: localComplete,
  };

  uninstall();
  uninstall = installLocalHelpProvider(provider);
  expect(await (await getTargets()).json()).toMatchObject({
    defaultTargetId: edited.id,
  });
  expect(await (await post({ question })).json()).toMatchObject({
    status: 'answer',
  });
  expect(localComplete).toHaveBeenCalledOnce();
  expect(complete).toHaveBeenCalledOnce();

  localStatus.mockResolvedValue({
    target: edited,
    readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
  });
  expect(await (await post({ question })).json()).toMatchObject({
    status: 'unavailable',
  });
  uninstall();
  uninstall = installLocalHelpProviders([
    provider,
    { target, status, complete },
  ]);
  expect(await (await post({ question })).json()).toMatchObject({
    status: 'unavailable',
  });
  expect(
    await (await post({ question, targetId: target.id })).json(),
  ).toMatchObject({ status: 'answer' });
  expect(localComplete).toHaveBeenCalledOnce();
  expect(complete).toHaveBeenCalledTimes(2);
  expect(egress).not.toHaveBeenCalled();
});

it('lists static, owner-only choices and refuses blocked or unknown choices without fallback', async () => {
  const { managedStatus, managedComplete } = installTwoTargets(true);
  const catalog = {
    defaultTargetId: target.id,
    targets: [
      { ...target, state: 'check-on-ask' },
      { ...qwenTarget, state: 'unavailable', action: 'qualification-required' },
    ],
  };
  expect((await getTargets(null)).status).toBe(401);
  expect((await getTargets(h.member)).status).toBe(403);
  expect(await (await getTargets()).json()).toEqual(catalog);
  const mcp = createShellMcpServer(undefined, { localHelp: true });
  const principal = mcpPrincipal(h.owner);
  expect(
    (await mcp.listTools({ principal })).some(
      ({ name }) => name === 'local_help_targets',
    ),
  ).toBe(true);
  expect(
    (await createShellMcpServer().listTools({ principal })).some(
      ({ name }) => name === 'local_help_targets',
    ),
  ).toBe(false);
  expect(
    (await mcp.callTool({ name: 'local_help_targets', principal }))
      .structuredContent,
  ).toEqual(catalog);
  await expect(
    mcp.callTool({
      name: 'local_help_targets',
      principal: mcpPrincipal(h.member),
    }),
  ).rejects.toMatchObject({ status: 403 });

  const input = { question, targetId: qwenTarget.id };
  const unavailable = {
    status: 'unavailable',
    action: 'qualification-required',
  };
  expect(await (await post(input)).json()).toEqual(unavailable);
  expect(
    (await mcp.callTool({ name: 'ask_help', arguments: input, principal }))
      .structuredContent,
  ).toEqual(unavailable);
  expect(
    (await post({ question, targetId: 'unregistered-model' })).status,
  ).toBe(400);
  expect((await post({ question, targetId: '../' })).status).toBe(400);
  expect((await post({ question, targetId: 'q'.repeat(65) })).status).toBe(400);
  expect(managedStatus).not.toHaveBeenCalled();
  expect(managedComplete).not.toHaveBeenCalled();
  expect(status).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

async function databaseWrites() {
  return (await h.db.query('SELECT total_changes() AS count')).rows[0]?.count;
}

it('uses only the installed provider and links an exact excerpt to a real Help section', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'configured-test-key');
  expect(
    await runAs(h.owner, async () => {
      await getShellDb();
      return shellInferenceController().saveTier(ownerSession(h.owner), {
        tier: 'good',
        scope: 'app',
        target: { provider: 'openai', model: 'gpt-4o-mini' },
      });
    }),
  ).toMatchObject({ ok: true });
  const before = await databaseWrites();
  const egress = vi.fn(() => Promise.reject(new Error('network forbidden')));
  vi.stubGlobal('fetch', egress);
  const dataRoot = vi.fn(() =>
    Promise.reject(new Error('user app access forbidden')),
  );
  configureShell({ db: async () => h.db, dataRoot });
  try {
    const response = await post({ question });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'answer',
      excerpts: [
        {
          chapterTitle: 'Imports',
          heading: 'Import a workbook',
          url: '/help/imports#import-a-workbook',
          quote,
        },
      ],
    });
    expect(status).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledOnce();
    const [request] = complete.mock.calls[0];
    expect(Object.keys(request).sort()).toEqual([
      'maxOutputTokens',
      'prompt',
      'signal',
      'system',
    ]);
    expect(request.maxOutputTokens).toBe(32);
    expect(JSON.parse(request.prompt)).toEqual({
      question,
      passages: [
        {
          passage: 1,
          chapterTitle: 'Imports',
          heading: 'Import a workbook',
          text: quote,
        },
      ],
    });
    expect(request.system).toMatch(/reference data/);
    expect(dataRoot).not.toHaveBeenCalled();
    expect(egress).not.toHaveBeenCalled();

    uninstall();
    expect(await (await post({ question })).json()).toEqual({
      status: 'unavailable',
      action: 'browse-help',
    });
    expect(egress).not.toHaveBeenCalled();
    expect(await databaseWrites()).toBe(before);
  } finally {
    configureShell({ db: async () => h.db, dataRoot: async () => h.dir });
  }
});

it('keeps the full UTF-8 prompt in the provider budget and returns long bounded passages', async () => {
  const manualDir = mkdtempSync(join(directory, 'long-'));
  vi.stubEnv('SMRT_APP_SHELL_MANUAL_DIR', manualDir);
  const text = '漢'.repeat(600);
  for (let i = 1; i <= 5; i++) {
    writeFileSync(
      join(manualDir, `workbook-${i}.md`),
      `# Imports ${i}\n\n## Import workbook ${'字'.repeat(700)}\n\n${text}.\n`,
    );
  }
  complete.mockResolvedValueOnce({ text: '[1,2]' });
  const response = await post({ question: 'import workbook '.repeat(30) });
  const result = await response.json();
  expect(result.status).toBe('answer');
  expect(result.excerpts).toHaveLength(2);
  expect(result.excerpts[0].quote.length).toBeGreaterThan(320);
  expect(text.startsWith(result.excerpts[0].quote)).toBe(true);
  const [request] = complete.mock.calls[0];
  expect(
    Buffer.byteLength(request.system + request.prompt),
  ).toBeLessThanOrEqual(8192);
  expect(JSON.parse(request.prompt).passages).toHaveLength(3);
});

it('skips the provider when the bundled Help has no strong match', async () => {
  for (const question of [
    'When do I see a lunar eclipse?',
    'How do I import cryptocurrency futures?',
  ]) {
    expect(await (await post({ question })).json()).toEqual({
      status: 'no-coverage',
    });
  }
  expect(status).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

it('refuses cross-origin, signed-out, member and mismatched-tenant calls before provider use', async () => {
  const before = await databaseWrites();
  expect(
    (await post({ question }, h.owner, { origin: 'https://remote.invalid' }))
      .status,
  ).toBe(403);
  expect((await post({ question }, null)).status).toBe(401);
  expect((await post({ question }, h.member)).status).toBe(403);
  expect(
    (await post({ question }, { ...h.owner, tenantId: 'other-tenant' })).status,
  ).toBe(403);
  expect(status).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  expect(await databaseWrites()).toBe(before);
});

it('bounds the allowed request and returns 404 when no manual is installed', async () => {
  expect((await post({ question: 'q'.repeat(513) })).status).toBe(400);
  expect((await post({ question, target: 'cloud' })).status).toBe(400);
  expect((await post({ question: 'q'.repeat(4200) })).status).toBe(413);
  expect((await post({ question: 42 })).status).toBe(400);
  vi.stubEnv('SMRT_APP_SHELL_MANUAL_DIR', '');
  expect((await post({ question })).status).toBe(404);
  expect(status).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

it('returns an actionable unavailable state when the selected provider is not ready', async () => {
  status.mockResolvedValue({ target, readiness: { state: 'not-installed' } });
  expect(await (await post({ question })).json()).toEqual({
    status: 'unavailable',
    action: 'install-model',
  });
  status.mockResolvedValue({
    target,
    readiness: { state: 'unavailable', reason: 'model-not-ready' },
  });
  expect(await (await post({ question })).json()).toEqual({
    status: 'unavailable',
    action: 'wait',
  });
  status.mockResolvedValue({
    target,
    readiness: { state: 'unavailable', reason: 'apple-intelligence-disabled' },
  });
  expect(await (await post({ question })).json()).toEqual({
    status: 'unavailable',
    action: 'enable-apple-intelligence',
  });
  status.mockResolvedValue({
    ...ready,
    target: { ...target, id: 'unexpected-target' },
  });
  expect(await (await post({ question })).json()).toEqual({
    status: 'unavailable',
    action: 'browse-help',
  });
  expect(complete).not.toHaveBeenCalled();
});

it('allows model abstention and rejects invented passages, citations and incomplete replies', async () => {
  for (const text of [
    '["Export a record."]',
    '[9]',
    '[1,1]',
    JSON.stringify([{ passage: 1, url: 'https://remote.invalid/' }]),
    '[1,',
    'x'.repeat(101),
  ]) {
    complete.mockResolvedValueOnce({ text });
    expect(await (await post({ question })).json()).toEqual({
      status: 'incomplete',
    });
  }
  complete.mockResolvedValueOnce({ text: '[]' });
  expect(await (await post({ question })).json()).toEqual({
    status: 'no-coverage',
  });
  complete.mockRejectedValueOnce(new Error('/private/provider-stack'));
  expect(await (await post({ question })).json()).toEqual({ status: 'failed' });
});

it('aborts the provider when the REST request disconnects or reaches its deadline', async () => {
  for (const cause of ['cancelled', 'timeout']) {
    const started = Promise.withResolvers<AbortSignal | undefined>();
    complete.mockImplementationOnce(({ signal }) => {
      started.resolve(signal);
      return new Promise(() => {});
    });
    const controller = new AbortController();
    const timer = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(timer.signal);
    const response = post({ question }, h.owner, { signal: controller.signal });
    const providerSignal = await started.promise;
    (cause === 'cancelled' ? controller : timer).abort();
    expect(providerSignal?.aborted).toBe(true);
    expect(await (await response).json()).toEqual({ status: cause });
    timeout.mockRestore();
  }
});

function mcpPrincipal(principal: Principal) {
  return { ...principal, kind: 'human', scopes: [] };
}

it('uses the explicit MCP operation for parity and keeps it out of the general assistant catalog', async () => {
  const server = createShellMcpServer(undefined, { localHelp: true });
  const owner = mcpPrincipal(h.owner);
  const member = mcpPrincipal(h.member);
  expect(
    (await server.listTools({ principal: owner })).map(({ name }) => name),
  ).toContain('ask_help');
  // A key reaches Help only with the assistant permission.
  const helpFor = async (scope: string) =>
    (
      await server.listTools({
        principal: {
          ...owner,
          scopes: [scope],
          tenantBinding: 'direct',
          identity: { issuer: 'local-token', subject: owner.id as string },
        },
      })
    )
      .map(({ name }) => name)
      .filter((name) => name === 'ask_help' || name === 'local_help_targets');
  expect(await helpFor('accounts.read')).toEqual([]);
  expect(await helpFor('assistant.use')).toEqual([
    'ask_help',
    'local_help_targets',
  ]);
  expect(
    (await server.listTools({ principal: member })).map(({ name }) => name),
  ).not.toContain('ask_help');
  expect(
    (await createShellMcpServer().listTools({ principal: owner })).map(
      ({ name }) => name,
    ),
  ).not.toContain('ask_help');
  await expect(
    server.callTool({ name: 'ask_help', principal: member }),
  ).rejects.toMatchObject({ status: 403 });
  expect(complete).not.toHaveBeenCalled();
  const result = await server.callTool({
    name: 'ask_help',
    principal: owner,
    arguments: { question },
  });
  expect(result.structuredContent).toMatchObject({
    status: 'answer',
    excerpts: [{ quote, url: '/help/imports#import-a-workbook' }],
  });
  expect(complete).toHaveBeenCalledOnce();
});

it('forwards MCP transport disconnect to the provider', async () => {
  const handler = mountMcpRoute(
    createShellMcpServer(undefined, { localHelp: true }),
    {
      checkOrigin: true,
      resolvePrincipal: () => mcpPrincipal(h.owner),
    },
  );
  const started = Promise.withResolvers<AbortSignal | undefined>();
  complete.mockImplementationOnce(({ signal }) => {
    started.resolve(signal);
    return new Promise(() => {});
  });
  const url = new URL('http://127.0.0.1/mcp');
  const controller = new AbortController();
  const request = new Request(url, {
    method: 'POST',
    headers: {
      origin: url.origin,
      'content-type': 'application/json',
      'mcp-method': 'tools/call',
      'mcp-name': 'ask_help',
      'mcp-protocol-version': '2026-07-28',
    },
    signal: controller.signal,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'ask_help',
        arguments: { question },
        _meta: {
          [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
          [CLIENT_INFO_META_KEY]: { name: 'help-test', version: '1' },
          [CLIENT_CAPABILITIES_META_KEY]: {},
        },
      },
    }),
  });
  const response = handler({ url, request, locals: {} });
  const signal = await started.promise;
  controller.abort();
  await vi.waitFor(() => expect(signal?.aborted).toBe(true));
  await response.catch(() => undefined);
});

it('refuses the operation in the cloud even when a local provider is registered', async () => {
  await h.close();
  const cloud = await openCloudShell();
  try {
    expect((await post({ question }, cloud.a)).status).toBe(404);
    expect((await getTargets(cloud.a)).status).toBe(404);
    expect(status).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  } finally {
    await cloud.close();
    h = await openShell();
  }
});
