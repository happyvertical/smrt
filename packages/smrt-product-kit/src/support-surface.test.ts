import {
  createOperationWebMcpTools,
  type OperationContext,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
import { describe, expect, it, vi } from 'vitest';
import { createInMemorySupportClient } from './support/testing.js';
import {
  createSupportSurface,
  SUPPORT_OPERATIONS,
  type SupportSurfaceOptions,
  supportCookbookLinks,
} from './support-surface.js';
import { createSupportApi } from './svelte/api.js';

const person = (id: string, tenantId = 'tenant-a'): OperationContext => ({
  tenantId,
  actor: { type: 'user', id },
});
const ada = person('ada');
const bo = person('bo');
const SECRET = 'zz-SENTINEL-secret-0123456789-0123456789';

function host(options: Partial<SupportSurfaceOptions> = {}) {
  const memory = createInMemorySupportClient();
  const surface = createSupportSurface({
    client: memory.client,
    permit: () => true,
    identify: (context) => ({
      externalUserId: `${context.tenantId}:${context.actor.id}`,
    }),
    ...options,
  });
  return { memory, surface };
}

/** The kit's browser client wired to the surface's REST routes. */
function browser(
  surface: ReturnType<typeof host>['surface'],
  context: OperationContext | null,
) {
  return createSupportApi({
    basePath: '/api/support',
    allowGuest: false,
    fetch: async (input, init) => {
      const url = new URL(String(input), 'https://app.example');
      return surface.rest(new Request(url, init), {
        path: url.pathname.slice('/api/support'.length),
        context,
      });
    },
  });
}

const mcp = (
  surface: ReturnType<typeof host>['surface'],
  context: OperationContext,
) => {
  const tools = surface.mcpTools({ context: () => context });
  return async (name: string, args: Record<string, unknown> = {}) => {
    const tool = tools.find((entry) => entry.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.handler({
      arguments: args,
      principal: { tenantId: context.tenantId },
    });
  };
};

const command = async (
  surface: ReturnType<typeof host>['surface'],
  context: OperationContext,
  argv: string[],
) => {
  const { operation, input } = await parseOperationCommand(
    SUPPORT_OPERATIONS,
    argv,
  );
  return surface.invoke(operation.name, context, input);
};

const webmcp = (
  surface: ReturnType<typeof host>['surface'],
  context: OperationContext,
  confirm = () => true,
) => {
  const api = browser(surface, context);
  const tools = createOperationWebMcpTools(SUPPORT_OPERATIONS, {
    confirm,
    call: async (name, input) => {
      if (name === 'status') return { ...(await api.status()) };
      if (name === 'list') return { ...(await api.list(input)) };
      if (name === 'get')
        return { ...(await api.get(String(input.submissionId))) };
      if (name === 'report') return { ...(await api.submit(input as never)) };
      return {
        ...(await api.reply(String(input.submissionId), String(input.body))),
      };
    },
  });
  return async (name: string, args: Record<string, unknown> = {}) =>
    JSON.parse(
      await tools.find((entry) => entry.name === name)!.execute(args),
    ) as Record<string, any>;
};

describe('support surface', () => {
  it('offers every operation on REST, MCP, CLI and WebMCP', async () => {
    const { surface } = host();
    const api = browser(surface, ada);
    const tool = mcp(surface, ada);
    const page = webmcp(surface, ada);

    await api.submit({
      submissionId: 'rest-1',
      category: 'bug',
      description: 'Saving a draft fails every time',
      clientInfo: { version: '1.0.0', platform: 'web' },
      diagnostics: { viewport: '800x600', anything: { nested: true } },
      screenshot: {
        mimeType: 'image/png',
        base64: Buffer.from('png').toString('base64'),
      },
    });
    await tool('support_requests_report', {
      submissionId: 'mcp-1',
      description: 'Exports never finish for me',
    });
    await command(surface, ada, [
      'report',
      '--submission-id',
      'cli-1',
      '--description',
      'The calendar shows the wrong week',
    ]);
    await page('support_requests_report', {
      submissionId: 'web-1',
      description: 'Search finds nothing at all',
    });

    const ids = ['cli-1', 'mcp-1', 'rest-1', 'web-1'];
    const listed = (result: any) =>
      result.submissions.map((entry: any) => entry.submissionId).sort();
    expect(listed(await api.list())).toEqual(ids);
    expect(listed(await tool('support_requests_list'))).toEqual(ids);
    expect(listed(await command(surface, ada, ['list']))).toEqual(ids);
    expect(listed(await page('support_requests_list'))).toEqual(ids);

    await api.reply('rest-1', 'One more detail');
    await tool('support_requests_reply', {
      submissionId: 'rest-1',
      body: 'And another',
    });
    await command(surface, ada, [
      'reply',
      '--submission-id',
      'rest-1',
      '--body',
      'A third',
    ]);
    await page('support_requests_reply', {
      submissionId: 'rest-1',
      body: 'A fourth',
    });
    for (const view of [
      await api.get('rest-1'),
      await tool('support_requests_get', { submissionId: 'rest-1' }),
      await command(surface, ada, ['get', '--submission-id', 'rest-1']),
      await page('support_requests_get', { submissionId: 'rest-1' }),
    ])
      expect(JSON.stringify(view)).toContain('A fourth');

    for (const status of [
      await api.status(),
      await tool('support_status'),
      await command(surface, ada, ['status']),
      await page('support_status'),
    ])
      expect(status).toEqual({ enabled: true });
  });

  it('shows a person only their own requests, per tenant, everywhere', async () => {
    const { surface } = host();
    await browser(surface, ada).submit({
      submissionId: 'ada-1',
      category: 'bug',
      description: 'A report only its author may read',
    });
    for (const other of [bo, person('ada', 'tenant-b')]) {
      const api = browser(surface, other);
      const tool = mcp(surface, other);
      const page = webmcp(surface, other);
      expect((await api.list()).submissions).toEqual([]);
      for (const attempt of [
        () => api.get('ada-1'),
        () => api.reply('ada-1', 'intruding'),
        () => tool('support_requests_get', { submissionId: 'ada-1' }),
        () =>
          tool('support_requests_reply', {
            submissionId: 'ada-1',
            body: 'intruding',
          }),
        () => command(surface, other, ['get', '--submission-id', 'ada-1']),
        () => page('support_requests_get', { submissionId: 'ada-1' }),
      ])
        await expect(attempt()).rejects.toMatchObject({
          message: expect.not.stringContaining('only its author'),
        });
    }
    expect(
      JSON.stringify(await browser(surface, ada).get('ada-1')),
    ).not.toContain('intruding');
  });

  it('takes identity from the host only', async () => {
    const { surface } = host();
    for (const forged of [
      { externalUserId: 'tenant-a:bo' },
      { externalUser: { id: 'tenant-a:bo' } },
      { userId: 'bo' },
    ]) {
      await expect(
        mcp(surface, ada)('support_requests_report', {
          description: 'Pretending to be someone else',
          ...forged,
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      const response = await surface.rest(
        new Request('https://app.example/requests', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ description: 'Pretending again', ...forged }),
        }),
        { path: '/requests', context: ada },
      );
      expect(response.status).toBe(400);
    }
    expect((await browser(surface, bo).list()).submissions).toEqual([]);
  });

  it('refuses anonymous, unpermitted, non-person and unidentified callers', async () => {
    const { surface } = host();
    await expect(browser(surface, null).list()).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    const guest = await surface.rest(
      new Request('https://app.example/requests', {
        headers: { 'x-support-guest-token': 'anything' },
      }),
      { path: '/requests', context: null },
    );
    expect(guest.status).toBe(401);

    const readOnly = host({
      permit: ({ operation }) => operation.permission === 'support.read',
    }).surface;
    await expect(
      mcp(readOnly, ada)('support_requests_report', {
        description: 'Not allowed to send this',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host({ permit: undefined }).surface.invoke('list', ada),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      surface.invoke('list', {
        tenantId: 'tenant-a',
        actor: { type: 'agent', id: 'robot' },
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host({ identify: () => null }).surface.invoke('list', ada),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const crossed = surface.mcpTools({ context: () => ada })[1];
    await expect(
      crossed.handler({
        arguments: {},
        principal: { tenantId: 'tenant-b' },
      }),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('serves no other route and only JSON writes', async () => {
    const { surface } = host();
    for (const [method, path] of [
      ['POST', '/guest-session'],
      ['POST', '/claim'],
      ['GET', '/admin/cases'],
      ['POST', '/transcribe'],
      ['DELETE', '/requests/x'],
    ]) {
      const response = await surface.rest(
        new Request(`https://app.example${path}`, { method }),
        { path, context: ada },
      );
      expect(response.status).toBe(404);
    }
    const form = await surface.rest(
      new Request('https://app.example/requests', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{"description":"cross-site"}',
      }),
      { path: '/requests', context: ada },
    );
    expect(form.status).toBe(400);
  });

  it('limits how fast one person writes, on every surface together', async () => {
    const { surface } = host({ now: () => 1_000 });
    const send = () =>
      mcp(surface, ada)('support_requests_report', {
        description: 'The same complaint again and again',
      });
    let refused: unknown;
    for (let index = 0; index < 100 && !refused; index++)
      await send().catch((error) => {
        refused = error;
      });
    expect(refused).toBeDefined();
    const response = await surface.rest(
      new Request('https://app.example/requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description: 'Over REST as well' }),
      }),
      { path: '/requests', context: ada },
    );
    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('rate_limited');
    expect(response.headers.get('retry-after')).toBeTruthy();
  });

  it('never returns or records the secret, and keeps screenshots out of audit', async () => {
    const seen: unknown[] = [];
    const upstream = vi.fn(async () =>
      Response.json({ error: `bad signature ${SECRET}` }, { status: 500 }),
    );
    const surface = createSupportSurface({
      config: {
        baseUrl: 'https://work.example',
        productKey: 'product',
        secret: SECRET,
      },
      fetch: upstream as unknown as typeof fetch,
      permit: () => true,
      identify: () => ({ externalUserId: 'ada' }),
      around: (call, run) => {
        seen.push(call);
        return run();
      },
    });
    const outputs: unknown[] = [
      surface.operations,
      await surface.invoke('status', ada),
    ];
    for (const attempt of [
      () => surface.invoke('list', ada),
      () => mcp(surface, ada)('support_requests_get', { submissionId: 'x' }),
      () =>
        surface.invoke('report', ada, {
          description: 'Something went wrong here',
          screenshot: { mimeType: 'image/png', base64: 'UElDVFVSRQ==' },
        }),
    ])
      outputs.push(
        await attempt().catch((error) => [error.message, String(error.cause)]),
      );
    outputs.push(
      await (
        await surface.rest(new Request('https://app.example/requests'), {
          path: '/requests',
          context: ada,
        })
      ).text(),
    );
    expect(upstream).toHaveBeenCalled();
    expect(JSON.stringify([outputs, seen])).not.toContain('SENTINEL');
    expect(JSON.stringify(seen)).not.toContain('UElDVFVSRQ');
  });

  it('omits report details from audit while delivering them to support', async () => {
    const auditedInputs: Record<string, unknown>[] = [];
    const { memory, surface } = host({
      around: (call, run) => {
        auditedInputs.push(call.input);
        return run();
      },
    });
    const submit = vi.spyOn(memory.client, 'submit');
    const upload = vi.spyOn(memory.client, 'uploadAttachment');
    const report = {
      description: 'The record export is incomplete',
      screenshot: { mimeType: 'image/png', base64: 'UElDVFVSRQ==' },
      diagnostics: { context: { route: '/records/previous' } },
      logExcerpt: 'The worker reached the export step',
    };

    await surface.invoke('report', ada, report);
    expect(auditedInputs).toEqual([
      {
        description: report.description,
        screenshot: '[omitted]',
        diagnostics: '[omitted]',
        logExcerpt: '[omitted]',
      },
    ]);
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attachmentIds: [expect.any(String)],
        description: report.description,
        product: {
          diagnostics: report.diagnostics,
          logExcerpt: report.logExcerpt,
        },
      }),
    );
    expect(upload).toHaveBeenCalledExactlyOnceWith(
      new TextEncoder().encode('PICTURE'),
      expect.objectContaining({ contentType: report.screenshot.mimeType }),
    );

    await surface.invoke('report', ada, { description: report.description });
    expect(auditedInputs[1]).toEqual({ description: report.description });

    const unwrapped = host();
    const unwrappedSubmit = vi.spyOn(unwrapped.memory.client, 'submit');
    await unwrapped.surface.invoke('report', ada, report);
    expect(unwrappedSubmit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        product: {
          diagnostics: report.diagnostics,
          logExcerpt: report.logExcerpt,
        },
      }),
    );
  });

  it('is absent when support is not configured', async () => {
    const surface = createSupportSurface({
      env: {},
      permit: () => true,
      identify: () => ({ externalUserId: 'ada' }),
    });
    expect(surface.enabled).toBe(false);
    expect(surface.mcpTools({ context: () => ada })).toEqual([]);
    expect(surface.toolScopes()).toEqual({});
    expect(await surface.invoke('status', ada)).toEqual({ enabled: false });
    await expect(surface.invoke('list', ada)).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(browser(surface, ada).list()).rejects.toMatchObject({
      status: 503,
      code: 'support_unavailable',
    });
    expect(supportCookbookLinks(surface.enabled)).toEqual([]);
    expect(supportCookbookLinks(true)).toEqual([
      { id: 'support-help', label: 'Help', href: '/help' },
    ]);
  });

  it('omits voice-note and transcribe capabilities when voiceNotes is false', async () => {
    const { surface } = host();
    const api = createSupportApi({
      basePath: '/api/support',
      allowGuest: false,
      voiceNotes: false,
      fetch: async (input, init) => {
        const url = new URL(String(input), 'https://app.example');
        return surface.rest(new Request(url, init), {
          path: url.pathname.slice('/api/support'.length),
          context: ada,
        });
      },
    });
    expect(api.supportsVoiceReports).toBeUndefined();
    expect(api.transcribe).toBeUndefined();
    expect(api.replyWithVoice).toBeUndefined();
    const submitted = await api.submit({
      submissionId: 'text-only-1',
      category: 'bug',
      description: 'Text report against createSupportSurface',
    });
    expect(submitted.submissionId).toBe('text-only-1');
  });
});
