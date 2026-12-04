import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { createControlInteractionRegistry } from '../../components/forms/control-interaction.js';
import { assembleApplicationCatalog, messageCatalog } from '../catalog.js';
import { I18nStore } from '../context.svelte.js';
import Harness from './ReviewRepairHarness.svelte';

afterEach(cleanup);
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
it('preserves canonical English accessible role names separately from visible localized nouns en/es/en', async () => {
  const view = render(Harness, { mode: 'chat', snapshot: snapshot('en') });
  await screen.findByRole('group', { name: 'Ada (agent)' });
  await screen.findByRole('group', { name: 'Assistant (agent)' });
  await view.rerender({ snapshot: snapshot('es') });
  await screen.findByRole('group', { name: 'Ada (agente)' });
  await screen.findByRole('group', { name: 'Asistente (agente)' });
  await view.rerender({ snapshot: snapshot('en') });
  await screen.findByRole('group', { name: 'Ada (agent)' });
  expect(screen.getByText('Caller body')).toBeTruthy();
});
it('keeps caller noun case literal in the New action rather than weakening its exact accessible-name contract', async () => {
  const view = render(Harness, { mode: 'relation', snapshot: snapshot('en') });
  await userEvent.type(screen.getByRole('combobox'), 'new');
  await screen.findByRole('button', { name: 'New Customer XML' });
  await view.rerender({ snapshot: snapshot('es') });
  await screen.findByRole('button', { name: 'Nuevo: Customer XML' });
  await view.rerender({ snapshot: snapshot('en') });
  await screen.findByRole('button', { name: 'New Customer XML' });
});
it('renders all valid membership statuses and historical suspended without changing raw status en/es/en', async () => {
  const view = render(Harness, {
    mode: 'membership',
    snapshot: snapshot('en'),
  });
  for (const [status, en, es] of [
    ['active', 'Active', 'Activo'],
    ['inactive', 'Inactive', 'Inactivo'],
    ['pending', 'Pending', 'Pendiente'],
    ['suspended', 'Suspended', 'Suspendido'],
  ]) {
    await view.rerender({ status, snapshot: snapshot('en') });
    await screen.findByText(en);
    await view.rerender({ snapshot: snapshot('es') });
    await screen.findByText(es);
    await view.rerender({ snapshot: snapshot('en') });
    await screen.findByText(en);
  }
  await view.rerender({ status: 'foreign-status', snapshot: snapshot('es') });
  await screen.findByText('Estado desconocido');
});
it('honors provenance label presence including empty and escaped literals without changing the staged payload', async () => {
  const registry = createControlInteractionRegistry();
  let value = 'Ada';
  const identity = { formId: 'profile', controlId: 'name' };
  registry.register({
    identity,
    metadata: { kind: 'text', label: 'Caller name' },
    getValue: () => value,
    setValue: (next) => {
      value = String(next);
    },
  });
  const view = render(Harness, {
    mode: 'staged',
    registry,
    snapshot: snapshot('en'),
  });
  await registry.execute(
    { action: 'stage', identity, value: 'Grace' },
    { source: 'agent', actorId: '<b>Ada</b>' },
  );
  await waitFor(() =>
    expect(view.container.textContent).toContain('Proposed by <b>Ada</b>'),
  );
  const staged = JSON.stringify(registry.list('profile')[0].state.staged);
  await view.rerender({ snapshot: snapshot('es') });
  await waitFor(() =>
    expect(view.container.textContent).toContain('Propuesto por <b>Ada</b>'),
  );
  await view.rerender({ labels: { proposedBy: '<img> Author', stagedAt: '' } });
  await waitFor(() =>
    expect(view.container.textContent).toContain('<img> Author <b>Ada</b>'),
  );
  expect(view.container.querySelector('img')).toBeNull();
  expect(view.container.querySelector('b')).toBeNull();
  expect(view.container.textContent).not.toContain('Propuesto por');
  await view.rerender({ labels: { proposedBy: '', stagedAt: 'WHEN' } });
  expect(view.container.textContent).toContain('WHEN');
  expect(view.container.textContent).not.toContain('<img> Author');
  expect(JSON.stringify(registry.list('profile')[0].state.staged)).toBe(staged);
});

it('retains public default catalog values, owners and conflicts when its unused initializer is tree-shaken', () => {
  const before = JSON.stringify(messageCatalog);
  const combined = assembleApplicationCatalog([messageCatalog]);
  expect(combined.messages).toEqual(messageCatalog.messages);
  expect(
    combined.messages.some(
      (m) =>
        m.key === 'ui.message_bubble.agent' &&
        m.locale === 'es' &&
        m.template === 'Asistente',
    ),
  ).toBe(true);
  expect(() =>
    assembleApplicationCatalog([
      messageCatalog,
      {
        packageName: 'caller',
        messages: [
          {
            key: 'ui.message_bubble.agent',
            locale: 'es',
            template: 'Conflict',
          },
        ],
      },
    ]),
  ).toThrow('Conflicting message');
  const store = new I18nStore({
    locale: 'es',
    messages: { 'ui.message_bubble.agent': 'Caller assistant' },
  });
  expect(store.t('ui.message_bubble.agent')).toBe('Caller assistant');
  expect(JSON.stringify(messageCatalog)).toBe(before);
});

it('keeps literal staged feedback and empty authored action captions', async () => {
  const user = userEvent.setup();
  const registry = createControlInteractionRegistry({
    isLocalGesture: () => true,
    policy: (command) =>
      command.action === 'apply' && command.identity.controlId === 'blocked'
        ? { allowed: false, reason: 'cannot_apply' }
        : { allowed: true },
  });
  const stage = async (controlId: string, label: string) => {
    const identity = { formId: 'profile', controlId };
    let value = 'Before';
    registry.register({
      identity,
      metadata: { kind: 'text', label },
      getValue: () => value,
      setValue: (next) => {
        value = String(next);
      },
    });
    await registry.execute(
      { action: 'stage', identity, value: 'After' },
      { source: 'agent' },
    );
  };
  const view = render(Harness, {
    mode: 'staged',
    registry,
    snapshot: snapshot('en'),
    labels: {
      edit: '',
      apply: '',
      discard: '',
      appliedStatus: 'Saved {SKU}',
      discardedStatus: 'Dropped {SKU}',
      invalid: 'Invalid {SKU}',
      batchStatus: 'Processed {completed} of {total} ({SKU})',
    },
  });
  await stage('first', 'Order');
  const region = () =>
    within(
      view.container.querySelector(
        'section[data-smrt-component="StagedControlReview"]',
      )!,
    );
  const actions = (label: string) =>
    region().getAllByRole('button', {
      name: new RegExp(`^(?:(?:Apply|Discard) )?${label}$`),
    });
  expect
    .soft(
      region().getByRole('textbox', {
        name: /^(?:Edit proposed value for )?Order$/,
      }),
    )
    .toHaveAccessibleName('Order');
  const [apply, discard] = actions('Order');
  expect.soft(apply).toHaveAccessibleName('Order');
  expect.soft(discard).toHaveAccessibleName('Order');
  expect(apply.textContent?.trim()).toBe('');
  expect(discard.textContent?.trim()).toBe('');
  await user.click(apply);
  const status = () => screen.getByRole('status').textContent;
  expect.soft(status()).toBe('Saved {SKU}');
  await stage('second', 'Invoice');
  const [, discardInvoice] = actions('Invoice');
  await user.click(discardInvoice);
  expect.soft(status()).toBe('Dropped {SKU}');
  await stage('blocked', 'Blocked');
  const [applyBlocked] = actions('Blocked');
  await user.click(applyBlocked);
  expect.soft(status()).toBe('Invalid {SKU}');
  await stage('third', 'Item');
  await user.click(
    screen.getByRole('button', { name: 'Discard valid changes' }),
  );
  expect.soft(status()).toBe('Processed 2 of 2 ({SKU})');
  await view.rerender({ labels: {} });
  await stage('fourth', 'Customer');
  expect(
    region().getByRole('textbox', { name: 'Edit proposed value for Customer' }),
  ).toBeVisible();
  expect(
    region().getByRole('button', { name: 'Apply Customer' }),
  ).toBeVisible();
  expect(
    region().getByRole('button', { name: 'Discard Customer' }),
  ).toBeVisible();
});
