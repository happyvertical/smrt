// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_OPERATIONS, SupportCenter } from '../index.js';

type Tool = {
  name: string;
  execute(args: Record<string, unknown>): Promise<string>;
};
const registry = new Map<string, Tool>();

beforeEach(() => {
  registry.clear();
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: async (tool: Tool, options?: { signal?: AbortSignal }) => {
        registry.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () =>
          registry.delete(tool.name),
        );
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
});

const fakeApi = (enabled: boolean) => ({
  status: vi.fn(async () => ({ enabled })),
  submit: vi.fn(async () => ({}) as never),
  list: vi.fn(async () => ({ submissions: [] }) as never),
  get: vi.fn(async () => ({}) as never),
  reply: vi.fn(async () => ({ ok: true }) as never),
});

describe('SupportCenter', () => {
  it('draws nothing and offers no tools when support is not configured', async () => {
    const api = fakeApi(false);
    const view = render(SupportCenter, { api });
    await vi.waitFor(() => expect(api.status).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.container.textContent?.trim()).toBe('');
    expect(registry.size).toBe(0);
    expect(api.list).not.toHaveBeenCalled();
  });

  it('offers every operation as a tool and asks before a write', async () => {
    const api = fakeApi(true);
    render(SupportCenter, { api });
    await vi.waitFor(() =>
      expect([...registry.keys()].sort()).toEqual(
        SUPPORT_OPERATIONS.map((entry) => entry.tool).sort(),
      ),
    );
    await registry.get('support_requests_list')?.execute({});
    const writing = registry
      .get('support_requests_reply')
      ?.execute({ submissionId: 'a', body: 'hello' });
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await writing;
    expect(api.reply).toHaveBeenCalledWith('a', 'hello', undefined);

    const refused = registry
      .get('support_requests_report')
      ?.execute({ description: 'A report the person declines' });
    const rejected = expect(refused).rejects.toMatchObject({
      code: 'forbidden',
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Do not allow' }),
    );
    await rejected;
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('omits voice-note and transcribe controls when using its default createSupportApi client', async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/status')) {
          return new Response(JSON.stringify({ enabled: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (
          url.endsWith('/requests') &&
          (!init?.method || init.method === 'GET')
        ) {
          return new Response(JSON.stringify({ submissions: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.endsWith('/requests') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          expect(body.voiceNote).toBeUndefined();
          return new Response(
            JSON.stringify({
              submissionId: body.submissionId,
              caseNumber: 'CASE-1',
              status: 'received',
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ error: 'not_found' }), {
          status: 404,
        });
      },
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(SupportCenter, { basePath: '/api/support' });
      const textarea = await screen.findByLabelText(/what happened/i);
      expect(screen.queryByText(/voice/i)).toBeNull();
      expect(screen.queryByRole('button', { name: /transcribe/i })).toBeNull();
      await userEvent.type(textarea, 'Something broke in support center');
      await userEvent.click(
        screen.getByRole('button', { name: /send report/i }),
      );
      await screen.findByText(/CASE-1/);
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith('/transcribe')),
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
