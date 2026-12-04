import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { createBrowserAssistantTransport } from '../src/lib/assistant/transport.ts';
import { createMemoryDataSource } from '../src/lib/data/source.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { recipes } from '../src/lib/recipes/index.ts';
import { recipeState } from '../src/lib/recipes/state.svelte.ts';
import type { PlannerReports } from '../src/lib/reports/store.ts';
import Fixture from './r18-assistant.fixture.svelte';

const fake = vi.hoisted(() => ({ state: { session: null as unknown } }));
vi.mock('../src/lib/ai/instance.ts', () => ({
  aiState: {
    get session() {
      return fake.state.session;
    },
    voice: { status: 'off' },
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
  const data = createMemoryDataSource();
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const options = {
    status: 'ready',
    mode: 'host',
    prefs: { modelId: null },
    offers: { offers: {} },
    reports: null as PlannerReports | null,
  };
  const transport = createBrowserAssistantTransport({
    model: () => ({ message: async () => JSON.stringify(replies.shift()) }),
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
  return { target, store, transport };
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
