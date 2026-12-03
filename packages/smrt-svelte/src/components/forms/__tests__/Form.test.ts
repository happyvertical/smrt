/**
 * Golden test for Form (Sweep L4, #1423).
 *
 * Form depends on the Provider-backed `useAppState`/`useSTT` hooks (they throw
 * outside a <Provider>), so we mock them to stub, non-listening defaults — this
 * is the reference pattern for testing hook-dependent components in isolation.
 * The aria-live status region is L1's deliverable (#1420); here we cover the
 * form element, children rendering, the onsubmit contract, and axe.
 */

import { createControlInteractionRegistry } from '@happyvertical/smrt-ui/forms';
import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

const modeChange = vi.hoisted(() => vi.fn());

vi.mock('../../../hooks/useAppState.svelte.js', () => ({
  useAppState: () => ({ state: { mode: 'default' }, setMode: modeChange }),
}));
vi.mock('../../../hooks/useSTT.svelte.js', () => ({
  useSTT: () => ({
    isListening: false,
    lastResult: '',
    isReady: false,
    adapterType: null,
    isInitializing: false,
    downloadProgress: 0,
    initialize: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

import Form from '../Form.svelte';

function submitButton() {
  return createRawSnippet(() => ({
    render: () => `<button type="submit">Submit</button>`,
  }));
}

describe('Form', () => {
  it('renders a <form> with its children', () => {
    const { container } = render(Form, { props: { children: submitButton() } });
    expect(container.querySelector('form')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
  });

  it('calls onsubmit (preventing native submission) when submitted', async () => {
    const onsubmit = vi.fn();
    render(Form, { props: { children: submitButton(), onsubmit } });
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onsubmit).toHaveBeenCalledTimes(1);
  });

  it('exposes a polite aria-live status region for async state (L1)', () => {
    render(Form, { props: { children: submitButton() } });
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('is axe-clean', async () => {
    const { container } = render(Form, { props: { children: submitButton() } });
    await expectNoA11yViolations(container);
  });

  it('uses the shared staged-edit review contract for local human apply', async () => {
    let value = 'Ada';
    const registry = createControlInteractionRegistry({
      isLocalGesture: () => true,
    });
    const identity = { formId: 'profile', controlId: 'display-name' };
    registry.register({
      identity,
      metadata: { kind: 'text', label: 'Display name' },
      getValue: () => value,
      setValue: (next) => {
        value = String(next);
      },
    });
    render(Form, {
      props: {
        children: submitButton(),
        formId: 'profile',
        interactionRegistry: registry,
      },
    });
    await registry.execute(
      { action: 'stage', identity, value: 'Grace' },
      { source: 'agent' },
    );
    expect(value).toBe('Ada');
    expect(
      screen.getByRole('region', { name: 'Review proposed changes' }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Apply Display name' }),
    );
    expect(value).toBe('Grace');
  });
});

import { messageCatalog } from '../../../i18n/catalog.js';
import BrandHarness from './form-branding-harness.svelte';

it('renders the locale-neutral product wordmark through active translation without changing form data or mode actions', async () => {
  for (const locale of ['en', 'es'])
    expect(
      messageCatalog.messages.find(
        (message) =>
          message.key === 'ui.form.smrt_wordmark' && message.locale === locale,
      )?.template,
    ).toBe('s-m-r-t');
  const snapshot = (locale: string, wordmark: string) => ({
    locale,
    messages: { 'ui.form.smrt_wordmark': wordmark },
  });
  const view = render(BrandHarness, { snapshot: snapshot('en', 's-m-r-t') });
  await userEvent.click(
    screen.getByRole('button', { name: 's-m-r-t', exact: true }),
  );
  expect(modeChange).toHaveBeenCalledWith('smrt');
  const input = screen.getByRole('textbox', { name: 'Retained caller value' });
  await userEvent.clear(input);
  await userEvent.type(input, 'Edited caller value');
  // A host override proves this is an active message lookup, not a neutral literal.
  await view.rerender({ snapshot: snapshot('es', 'Marca del anfitrión') });
  expect(
    screen.getByRole('button', { name: 'Marca del anfitrión', exact: true }),
  ).toBeTruthy();
  expect(
    new FormData(view.container.querySelector('form')!).get('retained'),
  ).toBe('Edited caller value');
  await view.rerender({ snapshot: snapshot('es', 's-m-r-t') });
  expect(
    screen.getByRole('button', { name: 's-m-r-t', exact: true }),
  ).toBeTruthy();
  expect(input).toHaveValue('Edited caller value');
});
