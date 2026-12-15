import { mount, tick, unmount } from 'svelte';
import { createSubscriber } from 'svelte/reactivity';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changes, noChanges } from '../../test/changes-fixtures.ts';
import type { ChangesState, ModelInfo, SalePosting } from '../ui/types.ts';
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
let layoutChanges: ChangesState;
let notifyChanges: (() => void) | undefined;
const trackChanges = createSubscriber((notify) => {
  notifyChanges = notify;
  return () => (notifyChanges = undefined);
});
function setLayoutChanges(state: ChangesState) {
  layoutChanges = state;
  notifyChanges?.();
}

beforeEach(async () => {
  layoutChanges = changes();
  container = document.createElement('div');
  document.body.append(container);
  component = mount(ComposeSale, {
    target: container,
    props: {
      posting,
      models,
      references: {},
      get changes() {
        trackChanges();
        return layoutChanges;
      },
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
    `/api/shell/changes/${decision}`,
  ]);
  expect(field('quantity').value).toBe('2');
  expect(field('price').value).toBe('3.50');
  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role=status]')).toBeTruthy(),
  );
  expect(fetch.mock.calls[2][1]?.body).toBe(body);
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

it('updates a second review when verification finishes and posts only on request', async () => {
  const checking = changes({
    batchId: 'second-batch',
    generation: 12,
    digest: '',
    checkState: 'checking',
    canApply: false,
  });
  const ready = changes({
    ...checking,
    digest: 'verified',
    checkState: 'ok',
    canApply: true,
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async (path, init) => {
    if (path === '/api/shell/changes') return Response.json(layoutChanges);
    if (
      path === '/api/shell/changes/discard' ||
      path === '/api/shell/changes/apply'
    ) {
      setLayoutChanges(noChanges());
      return Response.json(noChanges());
    }
    const posts = fetch.mock.calls.filter(
      ([url]) => url === '/api/shell/sales',
    );
    return posts.length <= 2
      ? changesWaiting()
      : Response.json({ id: JSON.parse(String(init?.body)).id });
  });
  vi.stubGlobal('fetch', fetch);
  const dialog = container.querySelector('dialog');
  const button = (label: string) =>
    [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) =>
        button.textContent?.trim().toLowerCase() === label.toLowerCase(),
    );
  const openReview = async () => {
    submit();
    await vi.waitFor(() =>
      expect(alert()?.querySelector('button')).toBeTruthy(),
    );
    alert()?.querySelector('button')?.click();
    await vi.waitFor(() => expect(dialog?.open).toBe(true));
  };

  await openReview();
  button('Back to sale')?.click();
  await vi.waitFor(() => expect(dialog?.open).toBe(false));
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(alert()?.querySelector('button')),
  );
  expect(field('quantity').value).toBe('2');
  alert()?.querySelector('button')?.click();
  await vi.waitFor(() => expect(dialog?.open).toBe(true));
  button('Discard all')?.click();
  await vi.waitFor(() => expect(dialog?.open).toBe(false));
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      container.querySelector('button[type=submit]'),
    ),
  );
  setLayoutChanges(checking);
  await openReview();
  expect(button('Apply 2 changes')?.disabled).toBe(true);

  setLayoutChanges(ready);
  await vi.waitFor(() =>
    expect(button('Apply 2 changes')?.disabled).toBe(false),
  );
  button('Apply 2 changes')?.click();
  await vi.waitFor(() => expect(dialog?.open).toBe(false));
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      container.querySelector('button[type=submit]'),
    ),
  );
  const apply = fetch.mock.calls.find(
    ([path]) => path === '/api/shell/changes/apply',
  );
  expect(JSON.parse(String(apply?.[1]?.body))).toEqual({
    expect: 'verified',
    generation: 12,
  });
  const posts = () =>
    fetch.mock.calls.filter(([path]) => path === '/api/shell/sales');
  expect(posts()).toHaveLength(2);
  expect(fetch.mock.calls.some(([path]) => path === '/api/shell/changes')).toBe(
    false,
  );
  expect(field('quantity').value).toBe('2');
  expect(field('price').value).toBe('3.50');

  submit();
  await vi.waitFor(() =>
    expect(container.querySelector('[role=status]')).toBeTruthy(),
  );
  expect(posts()).toHaveLength(3);
  expect(posts()[2][1]?.body).toBe(posts()[0][1]?.body);
});
