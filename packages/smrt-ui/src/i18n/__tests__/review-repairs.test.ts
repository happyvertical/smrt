import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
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
