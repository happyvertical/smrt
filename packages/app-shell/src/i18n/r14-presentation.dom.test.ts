import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import AssistantPanel from '../lib/assistant/AssistantPanel.svelte';
import LimitNotices from '../lib/components/LimitNotices.svelte';
import Home from '../routes/+page.svelte';
import Changes from '../routes/changes/+page.svelte';
import ImportPage from '../routes/import/+page.svelte';
import ReportPage from '../routes/reports/[name]/+page.svelte';
import { card, changes } from '../test/changes-fixtures.ts';
import { description } from '../test/draft-fixtures.ts';
import Harness from './__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from './catalog.js';

let target: HTMLElement;
let instance: ReturnType<typeof mount>;
const messageSet = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
const clean = (value: string | null | undefined) =>
  value?.replace(/\s+/g, ' ').trim();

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
  const store = createI18nContext({ locale: 'en', messages: messageSet('en') });
  instance = mount(Harness, {
    target,
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  await tick();
  return async (locale = 'es', overrides = {}) => {
    store.snapshot = {
      locale,
      messages: { ...messageSet(locale), ...overrides },
    };
    await tick();
  };
}

it.each([
  1, 12500,
])('renders one complete home approval message for %i', async (count) => {
  const setLocale = await render(Home, {
    data: {
      counts: {},
      session: { authenticated: true, user: { id: 'owner', name: 'Ada' } },
      description: { ...description(), pendingApprovals: count },
    },
  });
  const link = target.querySelector('a[href="/approvals"]');
  expect(clean(link?.textContent)).toBe(
    count === 1 ? '1 change waits for you' : '12,500 changes wait for you',
  );
  await setLocale();
  expect(clean(link?.textContent)).toBe(
    count === 1
      ? 'Tienes 1 cambio pendiente'
      : 'Tienes 12.500 cambios pendientes',
  );
});

it('gives the generated app one identity and keeps daily work in task order', async () => {
  const app = description();
  await render(Home, {
    data: {
      counts: {},
      session: { authenticated: true },
      description: {
        ...app,
        name: 'Tricia',
        models: {
          ...app.models,
          Product: { ...app.models.Order, label: 'Products' },
          Archive: { ...app.models.Order, label: 'Archived orders' },
          Raw: { ...app.models.Order, label: 'Workbook rows' },
        },
        experience: {
          title: 'Farm Stand',
          description: ' Farm stand. ',
          tasks: [
            {
              id: 'new',
              label: 'Record a sale',
              kind: 'create',
              model: 'Order',
            },
            {
              id: 'browse',
              label: 'Find a customer',
              kind: 'browse',
              model: 'Customer',
            },
          ],
          navigation: [
            { model: 'Archive', visible: false },
            { model: 'Raw', visible: false, internal: true },
          ],
        },
      },
    },
  });
  expect([...target.querySelectorAll('h1')].map((h) => h.textContent)).toEqual([
    'Farm Stand',
  ]);
  expect(target.querySelector('header p')).toBeNull();
  const links = [...target.querySelectorAll('a')];
  expect(
    links.map((a) => [clean(a.textContent), a.getAttribute('href')]),
  ).toEqual([
    ['Record a sale', '/m/Order/new'],
    ['Find a customer', '/m/Customer'],
    ['Orders', '/m/Order'],
    ['Products', '/m/Product'],
    ['Archived orders', '/m/Archive'],
  ]);
  expect(target.querySelector('details')?.open).toBe(false);
});

it('uses the app name for a generic saved Home title and keeps staff read-only', async () => {
  const app = description('live');
  await render(Home, {
    data: {
      counts: {},
      session: { authenticated: true },
      description: {
        ...app,
        name: 'Farm Stand',
        staff: true,
        experience: {
          title: 'Home',
          description: 'Find retail customers and orders.',
          tasks: [
            {
              id: 'new',
              label: 'Add a customer',
              kind: 'create',
              model: 'Customer',
            },
          ],
          navigation: [],
        },
      },
    },
  });
  expect(target.querySelector('h1')?.textContent).toBe('Farm Stand');
  expect(clean(target.querySelector('header p')?.textContent)).toBe(
    'Find retail customers and orders.',
  );
  expect(target.querySelector('a[href="/m/Customer/new"]')).toBeNull();
  expect(target.querySelector('a[href="/m/Customer"]')?.textContent).toBe(
    'Customers',
  );
});

it('keeps the fixed local setup link inside the translatable sentence', async () => {
  const setLocale = await render(Home, {
    data: { session: { authenticated: false }, counts: {} },
  });
  let link = target.querySelector('a[href="/setup"]');
  expect(clean(link?.parentElement?.textContent)).toBe(
    'Open this app from your desktop app to sign in. On a first run, set up the owner from this computer.',
  );
  await setLocale();
  link = target.querySelector('a[href="/setup"]');
  expect(clean(link?.parentElement?.textContent)).toBe(
    'Abre esta app desde la aplicación de escritorio para iniciar sesión. La primera vez, desde este ordenador, configura al propietario.',
  );
  await setLocale('es', {
    'app_shell.home.local_setup': '{setupLink} <b>literal</b>',
  });
  expect(clean(link?.parentElement?.textContent)).toBe(
    'configura al propietario <b>literal</b>',
  );
  expect(link?.parentElement?.querySelector('b')).toBeNull();
});

const rate =
  'Requests to your app are over the rate limit, so some were refused. They can try again shortly.';
it('renders tagged owner quota and rate notices and keeps identical untagged text', async () => {
  const common = { count: 1, lastAt: '2026-11-10T00:00:00Z' };
  const setLocale = await render(LimitNotices, {
    notices: [
      {
        ...common,
        kind: 'route',
        message: rate,
        detail: { reason: 'guest_rate' },
      },
      {
        ...common,
        kind: 'period',
        cap: 'maxRequests',
        message: 'original plan diagnostic',
        detail: {
          reason: 'plan_requests',
          used: 12501,
          limit: 12500,
          resetsAt: '2026-12-01T00:00:00.000Z',
        },
      },
      {
        ...common,
        kind: 'period',
        cap: 'rolling',
        message: 'original plan diagnostic',
        detail: { reason: 'plan_requests', used: 3, limit: 2, resetsAt: null },
      },
      { ...common, kind: 'cap', message: rate },
    ],
  });
  expect(target.querySelector('[data-kind="route"]')?.textContent).toContain(
    rate,
  );
  await setLocale();
  expect(
    target.querySelector('[role="status"][aria-live="polite"]')?.textContent,
  ).toContain('Las solicitudes a tu aplicación superaron el límite');
  expect(target.querySelector('[data-kind="cap"]')?.textContent).toContain(
    rate,
  );
  const date = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date('2026-12-01T00:00:00.000Z'));
  expect(target.textContent).toContain(
    `12.501 de las 12.500 solicitudes que permite el plan en este período. El contador se restablece el ${date}.`,
  );
  expect(target.textContent).toContain(
    '3 de las 2 solicitudes que permite el plan en cualquier período de 30 días.',
  );
});

const neutralPlanningFailure = {
  en: 'The AI could not finish planning this import.',
  es: 'La IA no pudo terminar de planificar esta importación.',
  settings: false,
};
it.each([
  { noteReason: 'engine_connection', ...neutralPlanningFailure },
  { noteReason: undefined, ...neutralPlanningFailure },
  {
    noteReason: 'engine_transport',
    en: 'Check your network connection',
    es: 'Comprueba tu conexión a la red',
    settings: false,
  },
  {
    noteReason: 'engine_auth',
    en: 'Check your AI sign-in or API key',
    es: 'Comprueba tu sesión o tu clave de API',
    settings: true,
  },
])('localizes a safe workbook planning failure ($noteReason)', async ({
  noteReason,
  en,
  es,
  settings,
}) => {
  const providerNote = 'Private provider detail from https://fixture.invalid';
  const setLocale = await render(ImportPage, {
    data: {
      current: {
        id: 'i',
        status: 'failed',
        state: 'failed',
        reason: 'engine',
        note: providerNote,
        noteReason,
        engine: 'Codex',
      },
      changes: null,
    },
  });
  expect(target.textContent).toContain(en);
  expect(target.textContent).toContain('Your workbook is saved.');
  expect(target.textContent).not.toContain(providerNote);
  await setLocale();
  expect(target.textContent).toContain(es);
  expect(target.textContent).toContain('Tu libro de trabajo está guardado.');
  expect(target.textContent).not.toContain(providerNote);
  expect(!!target.querySelector('a[href="/settings/assistant"]')).toBe(
    settings,
  );
});

it.each([
  {
    noteReason: 'restart_failed',
    reason: 'engine',
    note: 'The import could not restart. Your workbook is saved. Make sure AI usage tracking is on and your assistant is connected, then try again or discard this import.',
    expected: 'No se pudo reiniciar la importación.',
  },
  {
    noteReason: 'recovery_failed',
    reason: 'app',
    note: 'The saved import could not be recovered. Discard this import and choose the workbook again.',
    expected: 'No se pudo recuperar la importación guardada.',
  },
])('localizes a stock workbook recovery note ($noteReason)', async ({
  noteReason,
  reason,
  note,
  expected,
}) => {
  const setLocale = await render(ImportPage, {
    data: {
      current: {
        id: 'i',
        status: 'failed',
        state: 'failed',
        reason,
        note,
        noteReason,
      },
      changes: null,
    },
  });
  expect(target.textContent).toContain(note);
  await setLocale();
  expect(
    Array.from(target.querySelectorAll('[role="status"]')).some((status) =>
      status.textContent?.includes(expected),
    ),
  ).toBe(true);
});

it('localizes a held workbook and table counts without replacing workbook labels', async () => {
  const label = 'app_shell.changes.workbook_hold';
  const summary = `${label}: new table with 1 field and 12500 records`;
  const setLocale = await render(Changes, {
    data: {
      changes: changes({
        status: 'held',
        canApply: false,
        held: 'The workbook import is still being checked. Return to Import to finish or discard it.',
        heldReason: 'workbook_import',
        cards: [
          card({
            source: 'import',
            summary,
            workbookTable: { label, fields: 1, rows: 12500 },
          }),
          card({ id: 'raw', source: 'assistant', summary }),
        ],
      }),
    },
  });
  expect(target.textContent).toContain(
    `${label}: new table with 1 field and 12,500 records`,
  );
  await setLocale();
  expect(
    target.querySelector('.smrt-changes__check[role="status"]')?.textContent,
  ).toContain('Aún se está comprobando la importación');
  expect(target.textContent).toContain(
    `${label}: tabla nueva con 1 campo y 12.500 registros`,
  );
  expect(target.textContent).toContain(summary);
  expect(
    Array.from(target.querySelectorAll('[aria-label]')).some((element) =>
      element
        .getAttribute('aria-label')
        ?.includes(`${label}: tabla nueva con 1 campo y 12.500 registros`),
    ),
  ).toBe(true);
});

const timeout =
  'This report took too long. Try a smaller period or fewer groups.';
const overflow =
  'The total of Total API is too large to show exactly. One of the VIP Orders probably has a mistyped VIP Quantity or Price.';
const overflowEn =
  'A report value is too large to show exactly. Check the values used by this report.';
const overflowEs =
  'Un valor del informe es demasiado grande para mostrarlo con exactitud. Comprueba los valores que usa el informe.';
it.each([
  [
    'timeout',
    timeout,
    'El informe tardó demasiado. Prueba con un período más corto o con menos grupos.',
  ],
  [undefined, timeout, timeout],
  ['invalid_result', overflow, overflowEs, overflowEn],
  [undefined, overflow, overflow],
  [
    undefined,
    'app_shell.report.failure.timeout',
    'app_shell.report.failure.timeout',
  ],
])('renders saved report alert with provenance %s and raw fallback', async (problemReason, problem, expected, english = problem) => {
  const setLocale = await render(ReportPage, {
    data: {
      name: 'report',
      report: {
        spec: {
          title: '{title}',
          source: 'Sale',
          filters: [],
          having: [],
          sort: [],
          dimensions: [],
          measures: [{ fn: 'count', as: 'total' }],
        },
      },
      target: 'live',
      problem,
      problemReason,
      result: null,
    },
  });
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    english,
  );
  await setLocale();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    expected,
  );
  expect(target.querySelector('h1')?.textContent).toBe('{title}');
});

const comparison =
  'A filter in that report used a comparison the app cannot do, so nothing was run.';
it.each([
  [
    'filter_comparison',
    comparison,
    comparison,
    'Un filtro de ese informe usaba una comparación que la aplicación no admite.',
  ],
  [undefined, comparison, comparison, comparison],
  ['invalid_result', overflow, overflowEn, overflowEs],
  [undefined, overflow, overflow, overflow],
])('renders the assistant failure chip after switching locale (%s)', async (reportFailure, summary, english, expected) => {
  const events = [
    { type: 'tool_call', id: 'r1', name: 'app_runreport', args: '{}' },
    {
      type: 'tool_result',
      id: 'r1',
      name: 'app_runreport',
      summary,
      ok: false,
      reportFailure,
    },
    { type: 'done', stop: 'complete' },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      String(url).includes('/turn')
        ? new Response(
            events
              .map((event) => `event: turn\ndata: ${JSON.stringify(event)}\n\n`)
              .join(''),
            { headers: { 'content-type': 'text/event-stream' } },
          )
        : Response.json({ configured: true, approvals: [], threads: [] }),
    ),
  );
  const setLocale = await render(AssistantPanel, { open: true });
  const input = target.querySelector('textarea')!;
  input.value = 'Run the report';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      english,
    ),
  );
  await setLocale();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    expected,
  );
});

it.each([
  comparison,
  'app_shell.report.failure.timeout',
  '',
])('localizes the CLI report status and retains opaque detail %j', async (summary) => {
  const events = [
    { type: 'tool_call', id: 'r1', name: 'app_runreport', args: '{}' },
    {
      type: 'tool_result',
      id: 'r1',
      name: 'app_runreport',
      summary,
      ok: false,
      cliReportFailure: true,
    },
    { type: 'done', stop: 'complete' },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      String(url).includes('/turn')
        ? new Response(
            events
              .map((event) => `event: turn\ndata: ${JSON.stringify(event)}\n\n`)
              .join(''),
            { headers: { 'content-type': 'text/event-stream' } },
          )
        : Response.json({ configured: true, approvals: [], threads: [] }),
    ),
  );
  const setLocale = await render(AssistantPanel, { open: true });
  const input = target.querySelector('textarea')!;
  input.value = 'Run the report';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'This report could not run. Try again.',
    ),
  );
  await setLocale();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    'No se ha podido ejecutar este informe. Inténtalo de nuevo.',
  );
  expect(
    target.querySelector('.smrt-assistant-panel__step-detail')?.textContent,
  ).toBe(summary);
});
