import { runtimeReportProposalFromMessage } from '@happyvertical/smrt-reports/svelte';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, assert, expect, it, vi } from 'vitest';
import {
  type ChatModel,
  createBrowserAssistantTransport,
} from '../src/lib/assistant/transport.ts';
import { getModelByQualifiedName } from '../src/lib/catalog/index.ts';
import { createMemoryDataSource } from '../src/lib/data/source.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { recipes } from '../src/lib/recipes/index.ts';
import { recipeState } from '../src/lib/recipes/state.svelte.ts';
import { plannerReportsFor } from '../src/lib/reports/planner.ts';
import { RUNTIME_REPORT_MODEL } from '../src/lib/reports/sources.ts';
import type { PlannerReports } from '../src/lib/reports/store.ts';
import Fixture from './r18-assistant.fixture.svelte';

const fake = vi.hoisted(() => ({ state: { session: null as unknown } }));
vi.mock('../src/lib/ai/instance.ts', () => ({
  aiState: {
    get session() {
      return fake.state.session;
    },
    voice: { status: 'off' },
    inference: { mode: 'host', host: { endpoint: '/unused' } },
    cancelSpeech: vi.fn(),
  },
}));

let view: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (view) await unmount(view);
  document.body.replaceChildren();
  recipeState.clear();
});

async function open(...replies: object[]) {
  recipeState.add('commerce.invoicing', 'reports.runtime');
  const data = createMemoryDataSource({ empty: [RUNTIME_REPORT_MODEL] });
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const options = {
    status: 'ready',
    mode: 'host',
    prefs: { modelId: null },
    offers: { offers: {} },
    reports: null as PlannerReports | null,
  };
  const message = vi.fn<ChatModel['message']>(async () =>
    JSON.stringify(replies.shift()),
  );
  const transport = createBrowserAssistantTransport({
    model: () => ({ message }),
    store: recipeState,
    recipes,
    reports: () => options.reports,
  });
  fake.state.session = Object.assign(options, { transport });
  const target = document.createElement('div');
  document.body.append(target);
  view = mount(Fixture, { target, props: { store, data } });
  await vi.waitFor(() =>
    expect(target.querySelector('textarea')).not.toBeNull(),
  );
  return { target, store, transport, data, message };
}

async function say(target: HTMLElement, text: string) {
  let input: HTMLTextAreaElement | null = null;
  await vi.waitFor(() => {
    input = target.querySelector('textarea');
    assert(input && !input.disabled);
  });
  assert(input);
  (input as HTMLTextAreaElement).value = text;
  (input as HTMLTextAreaElement).dispatchEvent(
    new Event('input', { bubbles: true }),
  );
  await tick();
  const form = (input as HTMLTextAreaElement).closest('form');
  if (form)
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  else
    (input as HTMLTextAreaElement).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    );
}

it('presents a real invoice measure form and preview with reactive Spanish captions', async () => {
  const { target, store, transport } = await open({
    reply: '',
    report: {
      source: 'invoices',
      measures: [{ fn: 'sum', field: 'not a field' }],
      filters: [{ field: 'totalAmount', op: 'gt', value: 500 }],
      title: 'Raw {label}',
    },
  });
  await say(target, 'Show a total');
  await vi.waitFor(() =>
    expect(target.querySelector('fieldset')?.textContent).toContain(
      'Total amount',
    ),
  );
  const fields = () => target.querySelector('fieldset');
  const originalOptions = Array.from(
    fields()?.querySelectorAll('option,input[type="radio"]') ?? [],
    (option) => option.getAttribute('value'),
  );
  expect(fields()?.querySelector('legend')?.textContent).toContain('Invoices');
  store.snapshot = resolvePlannerSnapshot('es');
  await tick();
  expect(fields()?.querySelector('legend')?.textContent).toContain('Facturas');
  const sourceKey = 'commerce.recipes.invoices';
  const beforeOverride = JSON.stringify(transport.conversation());
  store.snapshot = resolvePlannerSnapshot('es', { [sourceKey]: sourceKey });
  await tick();
  expect(fields()?.querySelector('legend')?.textContent).toContain(sourceKey);
  expect(JSON.stringify(transport.conversation())).toBe(beforeOverride);
  store.snapshot = resolvePlannerSnapshot('es');
  await tick();
  expect(fields()?.querySelector('legend')?.textContent).toContain('Facturas');
  expect(fields()?.textContent).toContain('Importe total');
  expect(
    Array.from(
      fields()?.querySelectorAll('option,input[type="radio"]') ?? [],
      (option) => option.getAttribute('value'),
    ),
  ).toEqual(originalOptions);
  const button = Array.from(target.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === 'Continuar',
  );
  assert(button);
  button.click();
  await vi.waitFor(() =>
    expect(target.textContent).toContain('Importe total supera 500'),
  );
  expect(target.textContent).toContain('Raw {label}');
  expect(JSON.stringify(transport.conversation())).toContain(
    'Total amount over 500.00',
  );
});

it('uses the typed report refusal in the mounted Spanish assistant and retains its canonical diagnostic', async () => {
  const { target, store, transport } = await open({
    reply: '',
    report: {
      source: 'invoices',
      filters: [{ field: 'remindersSent', op: 'contains', value: '500' }],
    },
  });
  store.snapshot = resolvePlannerSnapshot('es');
  await tick();
  await say(target, 'Find totals containing 500');
  await vi.waitFor(() =>
    expect(target.textContent).toContain(
      'No puedo usar esa operación en Facturas.',
    ),
  );
  const message = transport.conversation().at(-1);
  expect(message?.content).toMatch(/contains.*integer|integer.*contains/i);
  expect(target.textContent).not.toContain('integer');
});

it('presents the defaulted report description and retains the confirmable spec', async () => {
  const { target, store, transport, data } = await open(
    {
      reply: '',
      report: {
        source: 'invoices',
        measures: [{ fn: 'sum', field: 'mileage' }],
        filters: [{ field: 'totalAmount', op: 'gt', value: '$500' }],
        title: 'Raw {label}',
      },
    },
    { reply: '', add: [], remove: [] },
  );
  await say(target, 'Total mileage on invoices over 500');
  await vi.waitFor(() =>
    expect(target.querySelector('fieldset')?.textContent).toContain(
      'Total amount',
    ),
  );
  await say(target, 'I am not sure');
  const card = () =>
    target.querySelector('[data-smrt-component="ReportConfirmation"]');
  await vi.waitFor(() =>
    expect(card()?.textContent).toContain('Total amount over 500'),
  );
  const tool = transport
    .conversation()
    .find((message) => runtimeReportProposalFromMessage(message));
  const proposal = tool && runtimeReportProposalFromMessage(tool);
  assert(proposal);
  const reportModel = getModelByQualifiedName(RUNTIME_REPORT_MODEL)?.model;
  assert(reportModel);
  expect(await data.list(reportModel)).toHaveLength(0);
  store.snapshot = resolvePlannerSnapshot('es');
  await vi.waitFor(() =>
    expect(card()?.textContent).toContain('Importe total supera 500'),
  );
  expect(card()?.textContent).toContain('Raw {label}');
  expect(proposal.spec.description).toBe('Total amount over 500.00');
  const confirm = [...(card()?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent?.trim() === store.t('reports.approve'),
  );
  assert(confirm);
  confirm.click();
  await tick();
  expect(await data.list(reportModel)).toHaveLength(0);

  // The card rejects synthetic approval. Check the same proposal at the save boundary.
  await plannerReportsFor(data).save(proposal);
  const saved = await data.list(reportModel);
  expect(saved).toHaveLength(1);
  expect(saved[0]?.specHash).toBe(proposal.specHash);
  const storedSpec = saved[0]?.spec;
  const parsed =
    typeof storedSpec === 'string' ? JSON.parse(storedSpec) : storedSpec;
  expect(parsed).toEqual(proposal.spec);
});

it.each([
  ['en', 'Report on Customers'],
  ['es', 'Informe de Clientes'],
])('submits the same canonical report starter in %s', async (locale, label) => {
  const { target, store, transport, message } = await open({
    reply: 'No action',
    add: [],
    remove: [],
  });
  store.snapshot = resolvePlannerSnapshot(locale);
  const starter = () =>
    [
      ...target.querySelectorAll<HTMLButtonElement>(
        '.smrt-assistant-dock__suggestions button',
      ),
    ].find((button) => button.textContent?.trim() === label);
  await vi.waitFor(() => expect(starter()).toBeDefined());
  expect(message).not.toHaveBeenCalled();
  starter()?.click();
  const canonical =
    'Create a runtime report counting Customers in the sample data.';
  await vi.waitFor(() => expect(message.mock.calls[0]?.[0]).toBe(canonical));
  expect(
    transport.conversation().find(({ role }) => role === 'user')?.content,
  ).toBe(canonical);
});
