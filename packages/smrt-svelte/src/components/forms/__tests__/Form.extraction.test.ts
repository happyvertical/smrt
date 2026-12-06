import { render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sttStub = {
  isListening: false,
  isInitializing: false,
  isReady: true,
  adapterType: 'browser-speech' as string | null,
  downloadProgress: 0,
  lastResult: '',
  initialize: vi.fn(async () => {}),
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
};

vi.mock('../../../hooks/useAppState.svelte.js', () => ({
  useAppState: () => ({ state: { mode: 'smrt' }, setMode: vi.fn() }),
}));
vi.mock('../../../hooks/useSTT.svelte.js', () => ({
  useSTT: () => sttStub,
}));

import DictationGuards from './form-dictation-guards.fixture.svelte';
import FormExtractionValues from './form-extraction-values.fixture.svelte';

describe('Form voice extraction', () => {
  beforeEach(() => {
    sttStub.lastResult = '';
    sttStub.start.mockClear();
    sttStub.stop.mockClear();
  });

  it('skips an invalid earlier field and applies a later valid field', async () => {
    const ageChanged = vi.fn();
    const textChanged = vi.fn();
    render(FormExtractionValues, {
      props: { onagechange: ageChanged, ontextchange: textChanged },
    });

    const listen = screen.getByRole('button', { name: 'Speak all fields' });
    await userEvent.click(listen);
    sttStub.lastResult = 'age nonsense full name Ada Lovelace';
    await userEvent.click(listen);

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue(
        'Ada Lovelace',
      ),
    );
    expect(ageChanged).not.toHaveBeenCalled();
    expect(textChanged).toHaveBeenLastCalledWith('Ada Lovelace');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('staged_value_invalid')).not.toBeInTheDocument();
  });

  it('parses a spoken date range and continues to a later field', async () => {
    const datesChanged = vi.fn();
    const textChanged = vi.fn();
    render(FormExtractionValues, {
      props: {
        showDateRange: true,
        ondateschange: datesChanged,
        ontextchange: textChanged,
      },
    });

    const listen = screen.getByRole('button', { name: 'Speak all fields' });
    await userEvent.click(listen);
    sttStub.lastResult =
      'dates from January 15 2026 to January 20 2026 full name Grace Hopper';
    await userEvent.click(listen);

    await waitFor(() =>
      expect(datesChanged).toHaveBeenLastCalledWith({
        startDate: '2026-01-15',
        endDate: '2026-01-20',
      }),
    );
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue(
      'Grace Hopper',
    );
    expect(textChanged).toHaveBeenLastCalledWith('Grace Hopper');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('staged_value_invalid')).not.toBeInTheDocument();
  });
});

async function speak(transcript: string, deferred?: Promise<void>) {
  const listen = screen.getByRole('button', { name: 'Speak all fields' });
  await userEvent.click(listen);
  sttStub.stop.mockImplementationOnce(async () => {
    await deferred;
    sttStub.lastResult = transcript;
  });
  await userEvent.click(listen);
  await waitFor(() => expect(sttStub.stop).toHaveBeenCalled());
}

describe('Form dictation writability', () => {
  it('applies the enabled target from a mixed transcript while guarding readonly and disabled controls', async () => {
    const onchange = vi.fn();
    const onprepare = vi.fn((_, value) => value);
    const onsubmit = vi.fn();
    render(DictationGuards, { props: { onchange, onprepare, onsubmit } });

    await speak(
      'locked dictated review dictated restricted dictated fieldsetword dictated plain welcome',
    );
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Plain' })).toHaveValue(
        'welcome',
      ),
    );
    expect.soft(onchange.mock.calls).toEqual([['plain', 'welcome']]);
    expect.soft(onprepare).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit fixture' }),
    );
    await waitFor(() => expect(onsubmit).toHaveBeenCalled());
    expect.soft(onsubmit).toHaveBeenCalledWith({
      locked: 'Original locked',
      review: 'Original review',
      restricted: 'Original restricted',
      fieldsetword: 'Original fieldset',
      late: 'Original late',
      plain: 'welcome',
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Set restricted programmatically' }),
    );
    expect(onchange).toHaveBeenLastCalledWith(
      'restricted',
      'Explicit programmatic change',
    );
  });

  it.each([
    'Disable late field',
    'Replace late field',
  ])('rejects a changed target before preparing a deferred final transcript (%s)', async (action) => {
    const transcript = Promise.withResolvers<void>();
    const onchange = vi.fn();
    const onprepare = vi.fn((_, value) => value);
    render(DictationGuards, { props: { onchange, onprepare } });

    await speak('late dictated plain welcome', transcript.promise);
    await userEvent.click(screen.getByRole('button', { name: action }));
    transcript.resolve();
    await waitFor(() =>
      expect(onchange).toHaveBeenCalledWith('plain', 'welcome'),
    );
    expect.soft(onprepare).not.toHaveBeenCalled();
    expect.soft(onchange.mock.calls).toEqual([['plain', 'welcome']]);
    expect
      .soft(screen.getByRole('textbox', { name: 'late' }))
      .toHaveValue(
        action === 'Replace late field' ? 'Replacement late' : 'Original late',
      );
  });

  it.each([
    'Disable late field',
    'Make late field readonly',
    'Make late field nonwritable',
    'Replace late field',
    'Unmount late field',
  ])('rechecks a target after asynchronous preparation (%s)', async (action) => {
    const prepared = Promise.withResolvers<string>();
    const onchange = vi.fn();
    const onprepare = vi.fn(() => prepared.promise);
    render(DictationGuards, { props: { onchange, onprepare } });

    await speak('late dictated plain welcome');
    await waitFor(() =>
      expect(onprepare).toHaveBeenCalledWith('late', 'dictated'),
    );
    await userEvent.click(screen.getByRole('button', { name: action }));
    prepared.resolve('prepared result');
    await waitFor(() =>
      expect(onchange).toHaveBeenCalledWith('plain', 'welcome'),
    );
    expect.soft(onchange.mock.calls).toEqual([['plain', 'welcome']]);
    if (action !== 'Unmount late field') {
      expect
        .soft(screen.getByRole('textbox', { name: 'late' }))
        .toHaveValue(
          action === 'Replace late field'
            ? 'Replacement late'
            : 'Original late',
        );
    }
  });

  it('does not write to an unmounted Form after preparation completes', async () => {
    const prepared = Promise.withResolvers<string>();
    const onchange = vi.fn();
    const onprepare = vi.fn(() => prepared.promise);
    const form = render(DictationGuards, { props: { onchange, onprepare } });

    await speak('late dictated plain welcome');
    await waitFor(() =>
      expect(onprepare).toHaveBeenCalledWith('late', 'dictated'),
    );
    form.unmount();
    prepared.resolve('prepared result');
    await prepared.promise;
    await tick();
    expect(onchange).not.toHaveBeenCalled();
  });
});
