import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, assert, expect, it, vi } from 'vitest';
import AssistantPanel from '../lib/assistant/AssistantPanel.svelte';
import RecordList from '../lib/components/RecordList.svelte';
import RelatedRecords from '../lib/components/RelatedRecords.svelte';
import type { AccessSettingsState } from '../lib/server/access-settings.ts';
import Home from '../routes/+page.svelte';
import Approvals from '../routes/approvals/+page.svelte';
import AccessPage from '../routes/settings/access/+page.svelte';
import { description } from '../test/draft-fixtures.ts';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';

let target: HTMLDivElement;
let instance: ReturnType<typeof mount>;
const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  vi.unstubAllGlobals();
});

async function render(
  component: Component<never>,
  viewProps: Record<string, unknown>,
) {
  target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  instance = mount(Harness, {
    target,
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  await tick();
  return async (locale: string, overrides = {}) => {
    store.snapshot = {
      locale,
      messages: { ...messages(locale), ...overrides },
    };
    await tick();
  };
}
const busy = 'the assistant is already working on a turn';
const busyKey = 'app_shell.assistant_panel.turn_busy';

function stubAssistant(turn: () => Promise<Response> | Response) {
  const request = vi.fn(async (input: string) =>
    String(input).includes('/turn')
      ? turn()
      : Response.json({ configured: true, threads: [], approvals: [] }),
  );
  vi.stubGlobal('fetch', request);
  return request;
}

async function submit(text: string) {
  const field = target.querySelector('textarea');
  const form = target.querySelector('form');
  assert(field && form);
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
}

it.each([
  {
    name: 'owned busy',
    body: { error: busy, uiFeedback: 'turn_busy' },
    en: busy,
    es: 'El asistente ya está procesando una solicitud',
  },
  { name: 'identical raw error', body: { error: busy }, en: busy, es: busy },
  { name: 'raw key', body: { error: busyKey }, en: busyKey, es: busyKey },
  { name: 'empty raw error', body: { error: '' }, en: '', es: '' },
  {
    name: 'missing error',
    body: {},
    en: 'Request failed (409)',
    es: 'La solicitud ha fallado (409)',
  },
])('renders $name across locale changes and unlocks retry', async ({
  body,
  en,
  es,
}) => {
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  const request = stubAssistant(() => pending);
  const setLocale = await render(AssistantPanel, { open: true });
  await submit('Please check');
  const stop = target.querySelector<HTMLButtonElement>(
    'form button[type="button"]',
  );
  expect(stop?.textContent).toContain('Stop');
  await submit('Second submit');
  expect(
    request.mock.calls.filter(([url]) => url.includes('/turn')),
  ).toHaveLength(1);

  respond(Response.json(body, { status: 409 }));
  const alertMessage = () =>
    target.querySelector('[role="alert"] [data-smrt-part="message"]')
      ?.textContent;
  await vi.waitFor(() => expect(alertMessage()).toBe(en));
  await setLocale('es');
  expect(alertMessage()).toBe(es);
  await setLocale('en');
  expect(alertMessage()).toBe(en);
  await submit('Retry after release');
  expect(
    request.mock.calls.filter(([url]) => url.includes('/turn')),
  ).toHaveLength(2);
});

it('localizes guest restrictions by producer code and keeps blocked inputs closed', async () => {
  const base = {
    grantable: false,
    read: false,
    create: false,
    allowedFields: [],
    fields: [],
  };
  const shared =
    'Shares its table with another kind of record, so it cannot be shared publicly.';
  const profile = 'Built-in profile records cannot be shared publicly.';
  const model = { grantable: false, read: false, create: false, update: false };
  const data: AccessSettingsState = {
    guestHosted: true,
    allowedOrigins: [],
    models: [
      {
        ...model,
        model: 'Shared',
        label: 'Shared records',
        guest: { ...base, reason: shared, reasonCode: 'shared_table' },
      },
      {
        ...model,
        model: 'Person',
        label: 'People',
        guest: { ...base, reason: profile, reasonCode: 'profile' },
      },
      {
        ...model,
        model: 'Custom',
        label: 'Custom records',
        guest: { ...base, reason: profile },
      },
      {
        ...model,
        model: 'Order',
        label: 'Orders',
        grantable: true,
        guest: {
          ...base,
          grantable: true,
          create: true,
          fields: [
            {
              name: 'total',
              label: 'Order total',
              required: false,
              eligible: false,
              reason: 'Calculated field (read-only)',
              reasonCode: 'calculated',
            },
          ],
        },
      },
    ],
  };
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const setLocale = await render(AccessPage, { data });
  const panel = target.querySelector('[data-smrt-part="guest-panel"]');
  assert(panel);
  const rows = panel.querySelectorAll('tbody tr');
  expect(rows[0].textContent).toContain(shared);
  expect(rows[1].textContent).toContain(profile);
  expect(rows[3].textContent).toContain('Calculated field (read-only)');
  await setLocale('es');
  expect(rows[0].textContent).toContain(
    'Comparte su tabla con otro tipo de registro',
  );
  expect(rows[1].textContent).toContain('Los registros de perfil integrados');
  expect(rows[2].textContent).toContain(profile);
  expect(rows[3].textContent).toContain(
    'Order total (Campo calculado (solo lectura))',
  );
  expect(rows[0].querySelector('input')).toBeNull();
  expect(rows[1].querySelector('input')).toBeNull();
  const field = rows[3].querySelector<HTMLInputElement>(
    '[data-smrt-part="guest-fields"] input',
  );
  assert(field);
  expect(field.disabled).toBe(true);
  field.click();
  expect(fetcher).not.toHaveBeenCalled();
});

it('localizes the whole repeated-step message and retries the original question', async () => {
  const events = ['first', 'second'].flatMap((id) => [
    { type: 'tool_call', id, name: 'app_runreport', args: '{}' },
    {
      type: 'tool_result',
      id,
      name: 'app_runreport',
      ok: false,
      summary: 'Give each report result a different name.',
    },
  ]);
  let turn = 0;
  const request = stubAssistant(
    () =>
      new Response(
        [...(turn++ === 0 ? events : []), { type: 'done', stop: 'complete' }]
          .map((event) => `event: turn\ndata: ${JSON.stringify(event)}\n\n`)
          .join(''),
      ),
  );
  const setLocale = await render(AssistantPanel, { open: true });
  await submit('Original question');
  const step = () =>
    target.querySelector(
      '.smrt-assistant-panel__steplist li span:nth-child(2)',
    );
  await vi.waitFor(() =>
    expect(step()?.textContent).toBe(
      'Give each report result a different name. (tried 2 times)',
    ),
  );
  await setLocale('es');
  expect(step()?.textContent).toBe(
    'Give each report result a different name. (intentado 2 veces)',
  );
  await setLocale('es', {
    'app_shell.assistant_panel.repeated_step': '{count} × {label}',
  });
  expect(step()?.textContent).toBe(
    '2 × Give each report result a different name.',
  );
  const retry = target.querySelector<HTMLButtonElement>(
    '[role="alert"] button',
  );
  assert(retry);
  retry.click();
  await vi.waitFor(() =>
    expect(
      request.mock.calls.filter(([url]) => url.includes('/turn')),
    ).toHaveLength(2),
  );
  expect(request).toHaveBeenLastCalledWith(
    expect.stringContaining('/turn'),
    expect.objectContaining({
      body: expect.stringContaining('Original question'),
    }),
  );
});

it.each([
  'list',
  'related',
])('localizes the empty %s as a whole template and keeps its link', async (view) => {
  const desc = description();
  desc.models.Order = {
    ...desc.models.Order,
    label: 'My <b>Orders</b>',
    fields: { customer: { type: 'reference', ref: 'Customer' } },
  };
  const list = view === 'list';
  const setLocale = await render(
    list ? RecordList : RelatedRecords,
    list
      ? { model: 'Order', description: desc, rows: [] }
      : {
          model: 'Customer',
          description: desc,
          record: { id: 'c1' },
          related: [],
        },
  );
  const empty = target.querySelector(
    list
      ? '[data-smrt-part="empty"] > [data-smrt-component="EmptyState"]'
      : '[data-smrt-part="empty"]',
  );
  assert(empty);
  const label = empty.querySelector(list ? '[data-smrt-part="title"]' : 'span');
  const link = empty.querySelector('a');
  assert(label && link);
  const href = link.getAttribute('href');
  expect(href).toContain('/new');
  expect(label.textContent).toBe(
    list ? 'No My <b>Orders</b> yet.' : 'No My <b>Orders</b> yet',
  );
  await setLocale('es');
  expect(label.textContent).toBe(
    list ? 'Aún no hay My <b>Orders</b>.' : 'No hay My <b>Orders</b> todavía',
  );
  await setLocale('es', {
    [list ? 'app_shell.record_list.empty' : 'app_shell.related_records.empty']:
      '{label} (vacío)',
  });
  expect(label.textContent).toBe('My <b>Orders</b> (vacío)');
  expect(label.querySelector('b')).toBeNull();
  expect(link.getAttribute('href')).toBe(href);
});

it('keeps the record-list empty state read-only for staff without create access', async () => {
  const desc = { ...description(), staff: true };
  await render(RecordList, { model: 'Order', description: desc, rows: [] });
  const empty = target.querySelector(
    '[data-smrt-part="empty"] > [data-smrt-component="EmptyState"]',
  );
  assert(empty);
  expect(empty.querySelector('p > strong')?.textContent).toBe('No Orders yet.');
  expect(empty.querySelector('a')).toBeNull();
  expect(empty.querySelector('[data-smrt-part="description"]')).toBeNull();
});

it.each([
  { staff: false, message: 'Your app is empty' },
  { staff: true, message: 'Nothing has been shared with you yet.' },
])('keeps the home empty hook with staff=$staff', async ({
  staff,
  message,
}) => {
  await render(Home, {
    data: {
      counts: {},
      session: { authenticated: true, user: { id: 'user', name: 'Ada' } },
      description: { ...description(), models: {}, staff },
    },
  });
  const empty = target.querySelector(
    '[data-smrt-part="empty"] > [data-smrt-component="EmptyState"]',
  );
  assert(empty);
  expect(empty.textContent).toContain(message);
  expect(Boolean(empty.querySelector('a[href="/import"]'))).toBe(!staff);
});

it('keeps the approvals empty hook when nothing needs a decision', async () => {
  await render(Approvals, { data: { approvals: [] } });
  expect(
    target.querySelector(
      '[data-smrt-part="empty"] > [data-smrt-component="EmptyState"]',
    )?.textContent,
  ).toContain('Nothing is waiting for a decision.');
});
