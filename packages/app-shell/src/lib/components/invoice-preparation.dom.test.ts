import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import { goto } from '$app/navigation';
import type { InvoiceDraftDescription } from '../../engine/transaction-drafts.ts';
import Harness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import InvoicePreparation from './InvoicePreparation.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

const amount = { amountMinor: '2501', scale: 2, currency: 'CAD' };
const sale: TransactionDocument = {
  model: 'Sale',
  id: 'sale-1',
  kind: 'sale',
  title: 'Farm sale',
  header: { counterparty: 'Harbor Café' },
  lines: [
    {
      id: 'line-1',
      subject: 'Apples',
      quantity: 1,
      unit: 'case',
      unitPrice: amount,
      amount,
    },
  ],
  totals: { total: amount },
  printable: true,
  archived: true,
  postingState: 'historical',
  issues: [],
};
const option = {
  model: 'Invoice',
  label: 'Invoices',
  revision: 'a'.repeat(64),
  buyerLabel: 'Harbor Café',
  counterpartyModel: 'Customer',
  customerOptions: [{ id: 'customer-1', label: 'Harbor Café (verified)' }],
  fields: [
    'organization',
    'organizationAddress',
    'counterpartyId',
    'date',
    'dueDate',
    'tax',
    'terms',
  ],
  defaults: {
    organization: 'Juniper Farm',
    organizationAddress: '21 Old Road',
    tax: '1.25',
    terms: 'Pay by transfer',
  },
  dueDays: 14,
  taxRate: 500,
} satisfies { model: string; label: string } & Omit<
  InvoiceDraftDescription,
  'review'
>;
const attemptId = 'a7d138a7-aa48-481e-8a47-eaf3f295583e';
let target: HTMLDivElement;
let instance: ReturnType<typeof mount>;

async function render(invoices: (typeof option)[] = [option]) {
  target = document.createElement('div');
  document.body.append(target);
  instance = mount(Harness, {
    target,
    props: {
      store: createI18nContext({ locale: 'en', messages: {} }),
      component: InvoicePreparation as Component<Record<string, unknown>>,
      viewProps: {
        sale,
        invoices,
        attemptId,
        template: invoices.length
          ? null
          : {
              id: 'customers-invoices-cad',
              name: 'Customers and invoices (CAD)',
            },
        previewDefaults: {
          organization: 'Live Farm LLC',
          organizationAddress: '247 County Road',
        },
        paper: 'letter',
        backHref: '/m/Sale/sale-1?lang=en',
      },
    },
  });
  await tick();
}

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function change(id: string, value: string, event = 'input') {
  const field = target.querySelector<HTMLInputElement | HTMLSelectElement>(id);
  if (!field) throw new Error(`Missing field ${id}`);
  field.value = value;
  field.dispatchEvent(new Event(event, { bubbles: true }));
}

function button(label: string) {
  const found = [...target.querySelectorAll('button')].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

it('shows confirmed defaults and sends only owner facts while preview remains read-only', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ model: 'Invoice', id: 'draft-1' }), {
      status: 201,
    }),
  );
  vi.stubGlobal('fetch', fetch);
  await render();
  expect(
    target.querySelector<HTMLInputElement>('#invoice-draft-from')?.value,
  ).toBe('Juniper Farm');
  expect(
    target.querySelector<HTMLInputElement>('#invoice-draft-tax')?.value,
  ).toBe('1.25');
  expect(target.textContent).toContain('5% of the item subtotal');
  expect(target.querySelector('#invoice-draft-reference')).toBeNull();

  change('#invoice-draft-date', '2026-12-14');
  change('#invoice-draft-from-address', '18 Orchard Lane');
  change('#invoice-draft-customer', 'customer-1', 'change');
  await tick();
  expect(
    target.querySelector<HTMLInputElement>('#invoice-draft-due-date')?.value,
  ).toBe('2026-12-28');
  button('Preview draft invoice').click();
  await vi.waitFor(() => expect(target.textContent).toContain('Apples'));
  expect(fetch).not.toHaveBeenCalled();
  expect(target.textContent).toContain('Harbor Café (verified)');

  button('Edit draft details').click();
  await tick();
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/m/Invoice/draft-1?lang=en'),
  );
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/api/shell/invoice-drafts/Sale/sale-1',
    expect.objectContaining({
      method: 'POST',
      body: expect.any(String),
    }),
  );
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    targetModel: 'Invoice',
    expectedRevision: option.revision,
    attemptId,
    facts: {
      organization: 'Juniper Farm',
      organizationAddress: '18 Orchard Lane',
      counterpartyId: 'customer-1',
      date: '2026-12-14',
      dueDate: '2026-12-28',
      tax: '1.25',
      terms: 'Pay by transfer',
    },
  });
});

it('retries a failed save with the same attempt and retains the temporary preview and template path on legacy apps', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('network lost'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ model: 'Invoice', id: 'draft-1' }), {
        status: 201,
      }),
    );
  vi.stubGlobal('fetch', fetch);
  await render();
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')).toBeTruthy(),
  );
  button('Save draft invoice').click();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[0]).toEqual(fetch.mock.calls[1]);

  await unmount(instance);
  target.remove();
  await render([]);
  expect(
    target.querySelector('a[href="/templates?template=customers-invoices-cad"]')
      ?.textContent,
  ).toBe('Open templates');
  expect(
    target.querySelector<HTMLInputElement>('#invoice-draft-from')?.value,
  ).toBe('Live Farm LLC');
  expect(
    target.querySelector<HTMLTextAreaElement>('#invoice-draft-from-address')
      ?.value,
  ).toBe('247 County Road');
  button('Preview draft invoice').click();
  await vi.waitFor(() => expect(target.textContent).toContain('Apples'));
  expect(target.textContent).toContain('Live Farm LLC');
  expect(target.textContent).toContain('247 County Road');
  expect(fetch).toHaveBeenCalledTimes(2);
});
