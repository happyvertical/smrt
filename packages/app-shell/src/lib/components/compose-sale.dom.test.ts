import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changes, noChanges } from '../../test/changes-fixtures.ts';
import type { ModelInfo, SalePosting } from '../ui/types.ts';
import ComposeSale from './ComposeSale.svelte';

const posting: SalePosting = {
  sale: { model: 'Sale', gross: 'gross', request: 'request' },
  stock: { model: 'Stock', onHand: 'quantity' },
  line: {
    model: 'Line',
    sale: 'sale',
    product: 'product',
    quantity: 'quantity',
    unitPrice: 'price',
  },
};
function model(name: string, fields: ModelInfo['fields']): ModelInfo {
  return {
    kind: 'app',
    label: name,
    table: name,
    className: name,
    extends: null,
    fields,
    ownFields: Object.keys(fields),
    methods: {},
    titleField: 'name',
  };
}
const models = {
  Sale: model('Sale', { name: { type: 'text' } }),
  Stock: model('Stock', { name: { type: 'text' } }),
  Line: model('Line', {
    product: { type: 'reference', ref: 'Stock', label: 'Product' },
    quantity: { type: 'integer', label: 'Quantity' },
    price: {
      type: 'money',
      money: { currency: 'CAD', scale: 2 },
      label: 'Price',
    },
  }),
};

let container: HTMLDivElement;
let component: ReturnType<typeof mount>;

beforeEach(async () => {
  container = document.createElement('div');
  document.body.append(container);
  component = mount(ComposeSale, {
    target: container,
    props: {
      posting,
      models,
      references: {},
      inventory: {
        records: [{ id: 'apple', name: 'Apple' }],
        truncated: false,
      },
    },
  });
  await tick();
  const product = container.querySelector('select');
  if (!product) throw new Error('Missing product picker');
  product.value = 'apple';
  product.dispatchEvent(new Event('change', { bubbles: true }));
  field('quantity').value = '2';
  field('quantity').dispatchEvent(new Event('input', { bubbles: true }));
  field('price').value = '3.50';
  field('price').dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
});
afterEach(() => {
  unmount(component);
  container.remove();
  vi.unstubAllGlobals();
});

function field(name: string) {
  const input = container.querySelector<HTMLInputElement>(
    `input[id*="-${name}"]`,
  );
  if (!input) throw new Error(`Missing sale field ${name}`);
  return input;
}
const alert = () => container.querySelector('[role=alert]');
const changesWaiting = () =>
  Response.json(
    {
      error: 'Apply or discard waiting changes before posting a sale.',
      code: 'changes_waiting',
    },
    { status: 409 },
  );
function submit() {
  const form = container.querySelector('form');
  if (!form) throw new Error('Missing sale form');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

it.each([
  'apply',
  'discard',
])('preserves the sale and retry ID when the owner reviews and chooses %s', async (decision) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(changesWaiting())
    .mockResolvedValueOnce(Response.json(changes()))
    .mockResolvedValueOnce(Response.json(noChanges()))
    .mockImplementationOnce(async (_path, init) =>
      Response.json({ id: JSON.parse(String(init?.body)).id }),
    );
  vi.stubGlobal('fetch', fetch);
  submit();
  await vi.waitFor(() => {
    expect(alert()?.textContent).toContain('Apply or discard');
    expect(container.querySelector('fieldset')?.disabled).toBe(false);
  });
  const review = alert()?.querySelector('button');
  expect(review?.textContent?.trim()).toBe('Review waiting changes');
  expect(alert()?.textContent).not.toContain('could not confirm');
  const body = fetch.mock.calls[0][1]?.body;
  expect(JSON.parse(String(body))).toMatchObject({
    lines: [{ product: 'apple', quantity: 2, unitPrice: 350 }],
  });

  review?.click();
  const dialog = container.querySelector('dialog');
  await vi.waitFor(() => expect(dialog?.open).toBe(true));
  const label = decision === 'apply' ? 'Apply 2 changes' : 'Discard all';
  const action = [...(dialog?.querySelectorAll('button') ?? [])].find(
    (button) =>
      button.textContent?.trim().toLowerCase() === label.toLowerCase(),
  );
  expect(action).toBeDefined();
  action?.click();
  await vi.waitFor(() => expect(dialog?.open).toBe(false));
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/shell/sales',
    '/api/shell/changes',
    `/api/shell/changes/${decision}`,
  ]);
  expect(field('quantity').value).toBe('2');
  expect(field('price').value).toBe('3.50');
  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role=status]')).toBeTruthy(),
  );
  expect(fetch.mock.calls[3][1]?.body).toBe(body);
});

it.each([
  'lost connection',
  'lost engine claim',
])('keeps a submission fixed after %s and a refusal during refresh', async (failure) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  if (failure === 'lost connection')
    fetch.mockRejectedValueOnce(new TypeError('network disconnected'));
  else
    fetch.mockResolvedValueOnce(
      Response.json(
        {
          error: 'The host lost its claim while the sale was running.',
          code: 'stale_fence',
        },
        { status: 409 },
      ),
    );
  fetch
    .mockResolvedValueOnce(changesWaiting())
    .mockImplementationOnce(async (_path, init) =>
      Response.json({ id: JSON.parse(String(init?.body)).id }),
    );
  vi.stubGlobal('fetch', fetch);
  submit();
  await vi.waitFor(() =>
    expect(alert()?.textContent).toContain('could not confirm'),
  );
  expect(container.querySelector('fieldset')?.disabled).toBe(true);

  submit();
  await vi.waitFor(() =>
    expect(alert()?.textContent).toContain('Apply or discard'),
  );
  expect(alert()?.textContent).toContain('could not confirm');
  expect(container.querySelector('fieldset')?.disabled).toBe(true);

  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role=status]')).toBeTruthy(),
  );
  const [first, refused, resumed] = fetch.mock.calls.map(
    ([, init]) => init?.body,
  );
  expect(refused).toBe(first);
  expect(resumed).toBe(first);
});
