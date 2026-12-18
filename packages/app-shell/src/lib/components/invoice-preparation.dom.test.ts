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

async function render(
  invoices: ({ model: string; label: string } & Omit<
    InvoiceDraftDescription,
    'review'
  >)[] = [option],
) {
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

it('opens the origin recovered on reload and requires a separate decision to create another draft', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          model: 'Invoice',
          id: 'newer-draft',
          generation: 2,
          reused: true,
        }),
        { status: 200 },
      ),
    )
    .mockRejectedValueOnce(new TypeError('save response lost'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ model: 'Invoice', id: 'explicit-draft' }), {
        status: 201,
      }),
    );
  vi.stubGlobal('fetch', fetch);
  await render([
    {
      ...option,
      existing: { model: 'Invoice', id: 'saved-draft', generation: 1 },
    },
  ]);
  expect(
    target.querySelector('a[href="/m/Invoice/saved-draft?lang=en"]')
      ?.textContent,
  ).toBe('Open existing invoice');
  expect(target.textContent).not.toContain('Save draft invoice');
  expect(fetch).not.toHaveBeenCalled();

  button('Create another draft').click();
  await tick();
  change('#invoice-draft-from-address', 'Keep this edit');
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(
      target.querySelector('a[href="/m/Invoice/newer-draft?lang=en"]'),
    ).toBeTruthy(),
  );
  expect(goto).not.toHaveBeenCalled();
  expect(
    target.querySelector<HTMLTextAreaElement>('#invoice-draft-from-address')
      ?.value,
  ).toBe('Keep this edit');
  expect(target.textContent).not.toContain('Save draft invoice');

  button('Create another draft').click();
  await tick();
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')).toBeTruthy(),
  );
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/m/Invoice/explicit-draft?lang=en'),
  );
  const requests = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(requests[0].attemptId).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(requests[0].attemptId).not.toBe(attemptId);
  expect(requests[1].attemptId).not.toBe(requests[0].attemptId);
  expect(requests[2]).toEqual(requests[1]);
  expect(requests.slice(0, 2)).toMatchObject([
    {
      afterRecordId: 'saved-draft',
      afterGeneration: 1,
      facts: { organizationAddress: 'Keep this edit' },
    },
    {
      afterRecordId: 'newer-draft',
      afterGeneration: 2,
      facts: { organizationAddress: 'Keep this edit' },
    },
  ]);
});

it('keeps entered details when the previous invoice was deleted before saving another', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ reason: 'invoice-origin-removed' }), {
        status: 409,
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ model: 'Invoice', id: 'replacement' }), {
        status: 201,
      }),
    );
  vi.stubGlobal('fetch', fetch);
  await render([
    {
      ...option,
      existing: { model: 'Invoice', id: 'removed-draft', generation: 1 },
    },
  ]);
  button('Create another draft').click();
  await tick();
  change('#invoice-draft-from-address', 'Retain this edit');
  button('Save draft invoice').click();

  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'previous invoice was removed',
    ),
  );
  expect(
    target.querySelector<HTMLTextAreaElement>('#invoice-draft-from-address')
      ?.value,
  ).toBe('Retain this edit');
  expect(
    target.querySelector('a[href="/m/Invoice/removed-draft?lang=en"]'),
  ).toBeNull();
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/m/Invoice/replacement?lang=en'),
  );
  const request = JSON.parse(fetch.mock.calls[1][1].body);
  const failedRequest = JSON.parse(fetch.mock.calls[0][1].body);
  expect(request.attemptId).not.toBe(failedRequest.attemptId);
  expect(request).not.toHaveProperty('afterRecordId');
  expect(request.facts.organizationAddress).toBe('Retain this edit');
});

it('starts a fresh attempt when the owner edits a submitted payload', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('save response lost'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ model: 'Invoice', id: 'edited-draft' }), {
        status: 201,
      }),
    );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('crypto', {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  });
  await render();

  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')).toBeTruthy(),
  );
  change('#invoice-draft-from-address', 'Updated address');
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/m/Invoice/edited-draft?lang=en'),
  );

  const [first, updated] = fetch.mock.calls.map(([, init]) =>
    JSON.parse(init.body),
  );
  expect(first.attemptId).toBe(attemptId);
  expect(updated.attemptId).not.toBe(first.attemptId);
  expect(updated.attemptId).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(updated.facts.organizationAddress).toBe('Updated address');
});

it('recovers a removed invoice after a lost first save response without a predecessor', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('save response lost'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ reason: 'invoice-origin-removed' }), {
        status: 409,
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ model: 'Invoice', id: 'replacement' }), {
        status: 201,
      }),
    );
  vi.stubGlobal('fetch', fetch);
  await render();

  change('#invoice-draft-from-address', 'Preserve this address');
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')).toBeTruthy(),
  );
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'previous invoice was removed',
    ),
  );
  expect(
    target.querySelector<HTMLTextAreaElement>('#invoice-draft-from-address')
      ?.value,
  ).toBe('Preserve this address');
  button('Save draft invoice').click();
  await vi.waitFor(() =>
    expect(goto).toHaveBeenCalledWith('/m/Invoice/replacement?lang=en'),
  );

  const [first, retry, replacement] = fetch.mock.calls.map(([, init]) =>
    JSON.parse(init.body),
  );
  expect(retry).toEqual(first);
  expect(replacement.attemptId).not.toBe(first.attemptId);
  expect(replacement).not.toHaveProperty('afterRecordId');
  expect(replacement.facts).toEqual(first.facts);
});
