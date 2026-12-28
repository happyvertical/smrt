import { createControlInteractionRegistry } from '@happyvertical/smrt-ui/forms';
import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../hooks/useAppState.svelte.js', () => ({
  useAppState: () => ({ state: { mode: 'default' }, setMode: vi.fn() }),
}));
vi.mock('../../../hooks/useSTT.svelte.js', () => ({
  useSTT: () => ({
    isListening: false,
    lastResult: '',
    isReady: false,
    adapterType: null,
    initialize: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

import Fixture from './form-with-radio-group.fixture.svelte';

type RegisteredTool = {
  inputSchema: { properties?: Record<string, unknown> };
  execute: (args: Record<string, unknown>) => Promise<string>;
};

const identity = { formId: 'question', controlId: 'option' };

async function mount(props: Record<string, unknown> = {}) {
  const registered: RegisteredTool[] = [];
  document.modelContext = {
    async registerTool(tool) {
      registered.push(tool as RegisteredTool);
    },
  };
  const registry = createControlInteractionRegistry({
    isLocalGesture: () => true,
  });
  render(Fixture, { props: { interactionRegistry: registry, ...props } });
  await tick();
  await vi.waitFor(() => expect(registered.length).toBeGreaterThan(0));
  return { registry, tool: () => registered.at(-1) as RegisteredTool };
}

afterEach(() => {
  delete document.modelContext;
});

describe('rich Form: RadioGroup proposals', () => {
  it.each([
    { selected: 'queue', required: false },
    { selected: '', required: false },
    { selected: 'queue', required: true },
    { selected: '', required: true },
  ])('applies a proposed option ($selected, required $required)', async (props) => {
    const { registry, tool } = await mount(props);
    await tool().execute({ option: 'cron' });
    expect(registry.get(identity)?.state.staged).toMatchObject({
      value: 'cron',
    });
    expect(registry.get(identity)?.state.staged?.valid).not.toBe(false);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Apply / }),
    );
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Use cron' })).toBeChecked(),
    );
    expect(screen.queryByText('This proposal is not valid.')).toBeNull();
  });

  it('keeps every option when they all change while mounting', async () => {
    const { registry, tool } = await mount({
      relabel: (label: string) => `${label} (new)`,
    });
    expect(registry.get(identity)?.metadata.options).toEqual([
      { value: 'queue', label: 'Use the queue (new)', disabled: false },
      { value: 'cron', label: 'Use cron (new)', disabled: false },
    ]);
    await tool().execute({ option: 'queue' });
    expect(registry.get(identity)?.state.staged?.valid).toBe(true);
  });

  it('applies an option staged together with text', async () => {
    const { tool } = await mount();
    await tool().execute({ option: 'cron', details: 'Nightly is enough.' });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply valid changes' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Use cron' })).toBeChecked(),
    );
    expect(screen.getByRole('textbox')).toHaveValue('Nightly is enough.');
  });
});
