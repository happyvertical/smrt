import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  type Component,
  type ComponentProps,
  mount,
  tick,
  unmount,
} from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Harness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from '../../i18n/catalog.js';
import {
  summarize,
  type TemplateEntry,
  type TemplateSummary,
} from '../templates/catalog.js';
import { SHIPPED_TEMPLATES } from '../templates/shipped.js';
import TemplatePicker from './TemplatePicker.svelte';

let target: HTMLElement;
let instance: ReturnType<typeof mount>;

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map(({ key, template }) => [key, template]),
  );

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
});

async function render(templates: TemplateSummary[]) {
  target = document.createElement('div');
  document.body.append(target);
  const onadd = vi.fn();
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  const viewProps = {
    templates,
    selected: null,
    onadd,
  } satisfies ComponentProps<typeof TemplatePicker>;
  instance = mount(Harness, {
    target,
    props: {
      store,
      // The shared harness forwards this checked prop object to the picker.
      component: TemplatePicker as unknown as Component<
        Record<string, unknown>
      >,
      viewProps,
    },
  });
  await tick();
  return { onadd, store };
}

const button = (label: string) => {
  const element = [...target.querySelectorAll('button')].find((button) =>
    button.textContent?.includes(label),
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
};

const model = (label: string) =>
  [...target.querySelectorAll('li')].find(
    (element) => element.querySelector('strong')?.textContent === label,
  );

const shipped = () =>
  SHIPPED_TEMPLATES.map((entry) => summarize(entry, 'shipped'));

it('shows the shipped invoice relationship with display labels and translates the sentence', async () => {
  const { onadd, store } = await render(shipped());
  button('Customers and invoices (USD)').click();
  await tick();

  const invoices = model('Invoices');
  expect(invoices?.textContent).toContain('Invoice number');
  expect(invoices?.textContent).toContain('Customer links to Customers.');
  expect(model('Invoice lines')?.textContent).toContain(
    'Invoice links to Invoices.',
  );
  expect(model('Customers')?.textContent).not.toContain('links to');
  expect(onadd).not.toHaveBeenCalled();

  const add = button('Add to my app');
  add.focus();
  expect(document.activeElement).toBe(add);

  store.snapshot = { locale: 'es', messages: messages('es') };
  await tick();
  expect(invoices?.textContent).toContain('Customer enlaza con Customers.');
  expect(document.activeElement).toBe(add);
  button('Añadir a mi app').click();
  expect(onadd).toHaveBeenCalledExactlyOnceWith('customers-invoices');
});

it('still shows the shipped Contacts fields without implying relationships', async () => {
  await render(shipped());
  button('Contacts').click();
  await tick();

  expect(model('Contacts')?.textContent).toContain(
    'Name, Email, Phone, Organization, Notes',
  );
  expect(target.textContent).not.toContain('links to');
  expect(button('Add to my app').disabled).toBe(false);
});

it('uses the table display fallback and omits hidden or unresolved references', async () => {
  const entry: TemplateEntry = {
    id: 'work-orders',
    name: 'Work orders',
    description: 'Track work orders.',
    icon: 'list',
    template: {
      format: 1,
      definition: {
        format: 1,
        name: 'Work orders',
        recipes: [],
        models: {
          SupplyDepot: { fields: {} },
          WorkOrder: {
            fields: {
              depot: { label: 'Depot', type: 'reference', ref: 'SupplyDepot' },
              unused: { label: 'Unused', type: 'reference', ref: 'Outpost' },
              unassigned: { label: 'Unassigned', type: 'reference' },
              internal: {
                label: 'Internal',
                type: 'reference',
                ref: 'SupplyDepot',
                hidden: true,
              },
            },
          },
        },
      },
    },
  };

  // Installed invalid entries are rejected. Exercise the defensive projection
  // separately to ensure unresolved metadata never implies a relationship.
  await render([summarize(entry, 'product')]);
  button('Work orders').click();
  await tick();

  expect(model('Supply Depot')).toBeDefined();
  expect(model('Work Order')?.textContent).toContain(
    'Depot links to Supply Depot.',
  );
  expect(model('Work Order')?.textContent).toContain('Unused, Unassigned');
  expect(target.textContent).not.toMatch(
    /Outpost|Internal|Unused links|Unassigned links/,
  );
});
