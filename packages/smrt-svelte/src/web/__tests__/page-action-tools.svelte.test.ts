// @vitest-environment jsdom
/** Registration, the shared confirm and unmounting of page tools (#6587). */
import { render, screen } from '@testing-library/svelte';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { PageActionKit, PageActionTool } from '../page-action-tool.js';
import type { WebMcpToolSpec } from '../webmcp.svelte.js';
import PageActionToolsFixture from './page-action-tools.fixture.svelte';

const tool = (over: Partial<PageActionTool> = {}): PageActionTool => ({
  name: 'archive_project',
  description: 'Archive this project.',
  action: '?/archive',
  confirm: { action: 'Archive project', label: 'Archive' },
  plan: () => ({ target: 'Spring newsletter', fields: { version: 1 } }),
  ...over,
});

let data = { loaded: true };
const kit: PageActionKit = {
  deserialize: (text) => JSON.parse(text),
  applyAction: async () => {},
  invalidateAll: async () => {
    data = { ...data };
  },
  goto: async () => {},
  pageData: () => data,
};

function installModelContext() {
  const live = new Map<string, WebMcpToolSpec>();
  const registerTool = vi.fn(
    async (spec: WebMcpToolSpec, options?: { signal?: AbortSignal }) => {
      live.set(spec.name, spec);
      options?.signal?.addEventListener('abort', () => live.delete(spec.name));
    },
  );
  document.modelContext = { registerTool };
  return { live, registerTool };
}

// Loaded on first use; a busy machine can take longer than a test waits.
beforeAll(() => import('@happyvertical/smrt-web'), 60_000);
beforeEach(() => {
  history.replaceState(null, '', '/projects/p1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{"type":"success","status":200}')),
  );
});
afterEach(() => {
  document.modelContext = undefined;
  vi.unstubAllGlobals();
});

describe('PageActionTools', () => {
  it('registers each tool as a write, and a destructive one as such', async () => {
    const { live } = installModelContext();
    render(PageActionToolsFixture, {
      tools: [
        tool(),
        tool({
          name: 'delete_project',
          confirm: { action: 'Delete', label: 'Delete', destructive: true },
        }),
      ],
      kit,
    });
    await vi.waitFor(() => expect(live.size).toBe(2));
    expect(live.get('archive_project')?.description).toBe(
      'Archive this project. The person confirms on the page first.',
    );
    expect(live.get('archive_project')?.annotations?.readOnlyHint).toBe(false);
    expect(live.get('delete_project')?.annotations?.destructiveHint).toBe(true);
  });

  it('posts once the host has asked, and returns a status only', async () => {
    const { live } = installModelContext();
    const ask = vi.fn(async () => true);
    render(PageActionToolsFixture, { tools: [tool()], kit, ask });
    await vi.waitFor(() => expect(live.size).toBe(1));
    await expect(live.get('archive_project')?.execute({})).resolves.toBe(
      '{"status":"done"}',
    );
    expect(ask).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    // The host's own gate asked; no second dialog is mounted.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves no abort listener behind, however a call ends', async () => {
    const listening = new Map<unknown, EventTarget>();
    const { addEventListener, removeEventListener } = AbortSignal.prototype;
    const add = vi
      .spyOn(AbortSignal.prototype, 'addEventListener')
      .mockImplementation(function (this: AbortSignal, ...args: unknown[]) {
        listening.set(args[1], this);
        addEventListener.apply(this, args as never);
      });
    const drop = vi
      .spyOn(AbortSignal.prototype, 'removeEventListener')
      .mockImplementation(function (this: AbortSignal, ...args: unknown[]) {
        listening.delete(args[1]);
        removeEventListener.apply(this, args as never);
      });
    try {
      const { live } = installModelContext();
      const ask = vi.fn(async () => true);
      render(PageActionToolsFixture, { tools: [tool()], kit, ask });
      await vi.waitFor(() => expect(live.size).toBe(1));
      const before = listening.size;
      const { signal } = new AbortController();
      const run = () =>
        live
          .get('archive_project')
          ?.execute({}, { signal } as never)
          .then(
            () => 'done',
            ({ code }) => code,
          );
      expect(await run()).toBe('done');
      ask.mockResolvedValue(false);
      expect(await run()).toBe('cancelled_by_person');
      ask.mockRejectedValue(new Error('no gate'));
      await run();
      expect(add).toHaveBeenCalled();
      expect(listening.size).toBe(before);
    } finally {
      add.mockRestore();
      drop.mockRestore();
    }
  });

  it('does not act on a script click, and asks one thing at a time', async () => {
    const { live } = installModelContext();
    const { unmount } = render(PageActionToolsFixture, {
      tools: [tool(), tool({ name: 'publish_project' })],
      kit,
    });
    await vi.waitFor(() => expect(live.size).toBe(2));
    const first = live.get('archive_project')?.execute({});
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Spring newsletter');
    screen.getByRole('button', { name: 'Archive' }).click();
    await expect(
      live.get('publish_project')?.execute({}),
    ).rejects.toMatchObject({ code: 'cancelled_by_person' });
    expect(fetch).not.toHaveBeenCalled();

    unmount();
    await expect(first).rejects.toMatchObject({ code: 'cancelled_by_person' });
    expect(fetch).not.toHaveBeenCalled();
    expect(live.size).toBe(0);
  });

  it('refuses when the page went away while the host was asking', async () => {
    const { live } = installModelContext();
    let allow: (allowed: boolean) => void = () => {};
    const ask = () =>
      new Promise<boolean>((resolve) => {
        allow = resolve;
      });
    const { unmount } = render(PageActionToolsFixture, {
      tools: [tool()],
      kit,
      ask,
    });
    await vi.waitFor(() => expect(live.size).toBe(1));
    const call = live.get('archive_project')?.execute({});
    unmount();
    allow(true);
    await expect(call).rejects.toMatchObject({ code: 'conflict' });
    expect(fetch).not.toHaveBeenCalled();
  });

  describe('while a confirm is open', () => {
    /** Opens the confirm, lets `end` happen, and expects a refusal. */
    async function endsWith(
      effects: readonly string[] | undefined,
      end: (rerender: (props: object) => Promise<void>) => Promise<void>,
    ) {
      const { live } = installModelContext();
      const { rerender } = render(PageActionToolsFixture, {
        tools: [tool()],
        kit,
        effects: effects as never,
      });
      await vi.waitFor(() => expect(live.size).toBe(1));
      const call = live.get('archive_project')?.execute({}) as Promise<string>;
      const outcome = expect(call).rejects.toMatchObject({
        code: 'cancelled_by_person',
      });
      await screen.findByRole('dialog');
      await end(rerender);
      await outcome;
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      return live;
    }

    it('refuses when the Provider policy drops the tool', async () => {
      const live = await endsWith(['read', 'write'], (rerender) =>
        rerender({ effects: ['read'] }),
      );
      expect(live.size).toBe(0);
    });

    it('refuses when the tool leaves the page, also if it comes back', async () => {
      const live = await endsWith(undefined, async (rerender) => {
        await rerender({ tools: [] });
        await rerender({ tools: [tool()] });
      });
      await vi.waitFor(() => expect(live.size).toBe(1));
    });

    it('refuses when the tool is registered anew under its name', async () => {
      await endsWith(undefined, (rerender) =>
        rerender({ tools: [tool({ description: 'Archive it for good.' })] }),
      );
    });

    it("posts nothing for a host's own gate that allows afterwards", async () => {
      const { live } = installModelContext();
      let allow: (allowed: boolean) => void = () => {};
      const ask = () =>
        new Promise<boolean>((resolve) => {
          allow = resolve;
        });
      const { rerender } = render(PageActionToolsFixture, {
        tools: [tool()],
        kit,
        ask,
      });
      await vi.waitFor(() => expect(live.size).toBe(1));
      const call = live.get('archive_project')?.execute({});
      await rerender({ tools: [] });
      await rerender({ tools: [tool()] });
      allow(true);
      await expect(call).rejects.toMatchObject({ code: 'conflict' });
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it('keeps its registration on a data refresh and drops a tool that left', async () => {
    const { live, registerTool } = installModelContext();
    const { rerender } = render(PageActionToolsFixture, {
      tools: [tool()],
      kit,
    });
    await vi.waitFor(() => expect(live.size).toBe(1));
    await rerender({ tools: [tool()], kit });
    expect(registerTool).toHaveBeenCalledTimes(1);
    await rerender({ tools: [], kit });
    await vi.waitFor(() => expect(live.size).toBe(0));
  });

  it('survives two tools with one name, and offers the first', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { live } = installModelContext();
    render(PageActionToolsFixture, { tools: [tool(), tool()], kit });
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(live.size).toBe(1);
    warn.mockRestore();
  });
});
