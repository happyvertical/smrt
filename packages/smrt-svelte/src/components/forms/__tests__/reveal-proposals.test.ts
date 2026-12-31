/** An agent's proposal is brought to the person when it is out of sight (#6588). */
import {
  type ControlInteractionRegistry,
  createControlInteractionRegistry,
} from '@happyvertical/smrt-ui/forms';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../hooks/useAppState.svelte.js', () => ({
  useAppState: () => ({ state: { mode: 'default' }, setMode: vi.fn() }),
}));
vi.mock('../../../hooks/useSTT.svelte.js', () => ({
  useSTT: () => ({ isListening: false, lastResult: '', isReady: false }),
}));

import Fixture from './reveal-proposals.fixture.svelte';

type Tool = { execute: (args: Record<string, unknown>) => Promise<string> };

const scrollIntoView = vi.fn();
let box: Partial<DOMRect>;
let calm = false;

beforeEach(() => {
  scrollIntoView.mockClear();
  calm = false;
  box = { top: 2000, bottom: 2200, width: 300, height: 200 };
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => box as DOMRect,
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: calm && query.includes('reduced-motion'),
  }));
});
afterEach(() => {
  delete document.modelContext;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const isOpen = (id: string) =>
  (screen.getByTestId(id) as HTMLDetailsElement).open;
const status = () =>
  document.querySelector('[data-smrt-part="status"]')?.textContent?.trim();
const quiet = () => new Promise((resolve) => setTimeout(resolve, 120));
const stage = (
  registry: ControlInteractionRegistry,
  controlId: string,
  source: 'agent' | 'user' | 'voice' = 'agent',
) =>
  registry.execute(
    {
      action: 'stage',
      identity: { formId: 'site', controlId },
      value: 'Lacombe',
    },
    { source },
  );

describe.each(['form', 'scope'] as const)('a proposal in a %s', (host) => {
  async function mount(props: { revealProposals?: boolean } = {}) {
    let tool: Tool | undefined;
    document.modelContext = {
      async registerTool(spec) {
        tool = spec as Tool;
      },
    };
    // jsdom clicks are not trusted, so the registry is told this one is local.
    const registry = createControlInteractionRegistry({
      isLocalGesture: () => true,
    });
    const view = render(Fixture, { props: { host, registry, ...props } });
    await vi.waitFor(() => expect(tool).toBeDefined());
    await vi.waitFor(() => expect(registry.list('site')).toHaveLength(2));
    return { ...view, registry, tool: () => tool as Tool };
  }

  it('opens what hides it, scrolls once and announces it, without moving focus', async () => {
    const { tool } = await mount();
    screen.getByLabelText('Elsewhere').focus();
    await tool().execute({ name: 'Lacombe News', town: 'Lacombe' });
    await vi.waitFor(() =>
      expect(status()).toBe('2 proposed changes are waiting for your review.'),
    );
    expect([isOpen('outer'), isOpen('inner'), isOpen('other')]).toEqual([
      true,
      true,
      false,
    ]);
    await quiet();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'start',
      behavior: 'smooth',
    });
    expect(scrollIntoView.mock.contexts[0]).toBe(
      document.querySelector('[data-staged-control-review]'),
    );
    expect(screen.getByLabelText('Elsewhere')).toHaveFocus();
  });

  it('waits for the last field when one takes long to stage', async () => {
    const { registry, tool } = await mount();
    const execute = registry.execute.bind(registry);
    const slowly = async <T>(work: Promise<T>) => {
      const result = await work;
      await quiet();
      return result;
    };
    vi.spyOn(registry, 'execute').mockImplementation((...args) =>
      slowly(execute(...args)),
    );
    registry.executeBatch = async (commands, context) => {
      const results = [];
      for (const command of commands) {
        results.push(await registry.execute(command, context));
      }
      return { ok: true, results };
    };
    await tool().execute({ name: 'Lacombe News', town: 'Lacombe' });
    await quiet();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('shows a proposal another adapter staged, field by field, once', async () => {
    const { registry } = await mount();
    await stage(registry, 'name');
    await stage(registry, 'town');
    await quiet();
    expect(isOpen('inner')).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('does not scroll to a review the person can already see', async () => {
    box = { top: 100, bottom: 300, width: 300, height: 200 };
    const { tool } = await mount();
    await tool().execute({ name: 'Lacombe News' });
    await vi.waitFor(() =>
      expect(status()).toBe('1 proposed change is waiting for your review.'),
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('does not animate for a person who asked for less motion', async () => {
    calm = true;
    const { tool } = await mount();
    await tool().execute({ name: 'Lacombe News' });
    await quiet();
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'start',
      behavior: 'instant',
    });
  });

  it("leaves the person's own staged change alone", async () => {
    const { registry } = await mount();
    await stage(registry, 'name', 'voice');
    await quiet();
    expect(isOpen('inner')).toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('does nothing when the host opted out', async () => {
    const { tool } = await mount({ revealProposals: false });
    await tool().execute({ name: 'Lacombe News' });
    await quiet();
    expect(isOpen('outer')).toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('goes quiet once nothing is waiting, and after unmount', async () => {
    const { registry, tool, unmount } = await mount();
    await tool().execute({ name: 'Lacombe News' });
    await vi.waitFor(() => expect(status()).not.toBe(''));
    await userEvent.click(
      screen.getByRole('button', { name: 'Discard Site name' }),
    );
    await vi.waitFor(() => expect(status()).toBe(''));
    scrollIntoView.mockClear();
    await stage(registry, 'town');
    unmount();
    await quiet();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
