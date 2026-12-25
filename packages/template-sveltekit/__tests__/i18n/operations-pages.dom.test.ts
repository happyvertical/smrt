import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it } from 'vitest';
import Harness from './OperationsPagesHarness.svelte';

let target: HTMLElement;
let instance: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  target.remove();
});

async function render(page: 'list' | 'review' | 'setup' | 'operation' | 'sale' | 'product', data: unknown, form?: unknown) {
  const store = createI18nContext({ locale: 'en', messages: {} });
  instance = mount(Harness, { target, props: { store, page, data: data as never, form: form as never } });
  await tick();
  await tick();
}
const button = (label: string) =>
  [...target.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)!;
const hidden = (name: string, scope: ParentNode = target) =>
  scope.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)?.value;
const primaries = () => [...target.querySelectorAll('.smrt-button__primary')].map((node) => node.textContent?.trim());
/** Counts submits that would really be sent, without leaving the page. */
function sent() {
  const urls: (string | null)[] = [];
  target.addEventListener('submit', (event) => {
    if (!event.defaultPrevented) urls.push((event.target as HTMLElement).getAttribute('action'));
    event.preventDefault();
  });
  return urls;
}

const paging = { page: 1, search: '', more: false, searchable: true };
const stock = {
  setupOperationId: 'setup-1', active: false, approvalId: null, revision: 4,
  draft: { locationId: '', skuUnits: {} }, selectedLocation: undefined,
  omittedProducts: 0, omittedLocation: false,
  locations: [{ id: 'l1', label: 'Shop' }, { id: 'l2', label: 'Van' }],
  products: [{ id: 'p1', label: 'Bread' }, { id: 'p2', label: 'Jam' }],
  locationPage: paging, productPage: paging,
  setupLinks: [{ title: 'Add stock product', href: '/operations/setup/products.simple/add' }], customers: true,
};

it('list: an owner with nothing turned on is told why and where to go', async () => {
  await render('list', { canReview: true, workbook: true, commands: [], reports: false });
  expect(target.textContent).toContain('Before you can record sales');
  expect(target.querySelector('a[href="/operations/review"]')?.textContent?.trim()).toBe('Turn on recording');
});

it('list: someone who cannot review gets an explanation and no dead link', async () => {
  await render('list', { canReview: false, workbook: false, commands: [], reports: false });
  expect(target.textContent).toContain('Ask the owner of this app');
  expect(target.querySelector('a[href="/operations/review"]')).toBeNull();
});

it('list: each command is one link with its title and consequence', async () => {
  await render('list', { canReview: true, workbook: false, reports: true, commands: [{ title: 'Post sale', consequence: 'Takes stock out.', href: '/operations/a/b' }] });
  expect(target.querySelector('a[href="/operations/a/b"]')?.textContent).toContain('Takes stock out.');
  expect(target.querySelector('a[href="/reports"]')).not.toBeNull();
  expect(target.textContent).not.toContain('Nothing to record yet');
});

it('review: continuing with nothing chosen says what is missing and moves focus to the first gap', async () => {
  await render('review', stock);
  const posts = sent();
  button('Continue').click();
  await tick();
  await tick();
  expect(posts).toEqual([]);
  const select = target.querySelector('select')!;
  expect(select.required).toBe(true);
  expect(document.activeElement).toBe(select);
  expect(select.getAttribute('aria-invalid')).toBe('true');
  expect(target.querySelector(`#${CSS.escape(select.getAttribute('aria-describedby')!)}`)?.textContent).toBe('Choose where you keep your stock.');
  const alerts = [...target.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
  expect(alerts.some((text) => text?.includes('Type a unit for at least one product'))).toBe(true);
  expect(button('Continue').disabled).toBe(false);
});

it('review: with a location but no unit, focus goes to the units message; then it is sent once', async () => {
  await render('review', { ...stock, locations: [stock.locations[0]] });
  const posts = sent();
  button('Continue').click();
  await tick();
  await tick();
  expect(document.activeElement?.textContent).toContain('Type a unit for at least one product');
  const unit = target.querySelector<HTMLInputElement>('input[name="unit:p1"]')!;
  unit.value = ' each ';
  unit.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  expect(target.textContent).not.toContain('Type a unit for at least one product');
  const form = target.querySelector('form[action="?/review"]') as HTMLFormElement;
  expect(JSON.parse(hidden('draft', form)!)).toEqual({ locationId: 'l1', skuUnits: { p1: 'each' } });
  expect(hidden('expectedRevision', form)).toBe('4');
  const go = button('Continue');
  go.click();
  form.requestSubmit();
  await tick();
  expect(posts).toEqual(['?/review']);
  expect(go.getAttribute('aria-busy')).toBe('true');
});

it('review: one primary action per step, and the way back is a link', async () => {
  await render('review', stock);
  expect(primaries()).toEqual(['Continue']);
  const back = target.querySelector('a[href="/operations"]')!;
  expect(back.textContent?.trim()).toBe('Back to operations');
  expect(back.className).not.toContain('smrt-button');
  await unmount(instance!);
  await render('review', { ...stock, products: [] });
  expect(primaries()).toEqual(['Add stock product']);
  expect(target.querySelector('form[action="?/review"]')).toBeNull();
  await unmount(instance!);
  await render('review', { ...stock, locations: [], products: [] });
  expect(primaries()).toEqual(['Continue']);
  expect(target.querySelector('form[action="?/reviewLocation"]')).not.toBeNull();
});

it('review: a search box is labelled, and only there when the list needs one', async () => {
  await render('review', { ...stock, productPage: { ...paging, more: true } });
  expect(target.textContent).toContain('Find a product');
  expect(target.textContent).not.toContain('Find a stock location');
  expect(target.querySelector<HTMLInputElement>('input[name="products.q"]')?.labels?.[0]?.textContent).toBe('Find a product');
});

it('review: a refused request is a focused, visible message', async () => {
  await render('review', stock, { message: 'Approval could not be saved.' });
  expect(target.querySelector('[role="alert"]')?.textContent).toContain('Approval could not be saved.');
  expect(document.activeElement?.textContent).toContain('Approval could not be saved.');
});

it('review: turning on is a separate, explicit step bound to what was reviewed; changing it keeps the choices', async () => {
  const value = { locationId: 'l1', skuUnits: { p1: 'each' } };
  const sharedSettings = JSON.stringify({ targets: [], value });
  await render('review', stock, {
    review: {
      revision: 4, expectedApprovalId: null, digest: 'digest-1', sharedSettings, location: 'Shop',
      operations: [{ recipeId: 'commerce.market-stock', operations: ['postSale'] }],
      units: [{ id: 'p1', label: 'Bread', unit: 'each' }],
    },
  });
  expect(primaries()).toEqual(['Turn on recording']);
  expect(target.querySelector('form[action="?/review"]')).toBeNull();
  const approve = target.querySelector('form[action="?/approve"]')!;
  expect(['revision', 'digest', 'sharedSettings', 'expectedApprovalId'].map((name) => hidden(name, approve))).toEqual(['4', 'digest-1', sharedSettings, '']);
  expect(target.textContent).toContain('commerce.market-stock: postSale');
  button('Change these choices').click();
  await tick();
  expect(target.querySelector('form[action="?/approve"]')).toBeNull();
  const review = target.querySelector('form[action="?/review"]')!;
  expect(JSON.parse(hidden('draft', review)!)).toEqual(value);
});

it('review: turning recording off names the saved approval', async () => {
  await render('review', { ...stock, active: true, approvalId: 'a1' });
  expect(target.textContent).toContain('Recording is on.');
  expect(hidden('approvalId', target.querySelector('form[action="?/revoke"]')!)).toBe('a1');
  expect(primaries()).toEqual(['Continue']);
});

it('review: a stale answer keeps the reviewed revision until the owner chooses', async () => {
  await render('review', { ...stock, revision: 5, approvalId: 'a2' }, {
    staleReview: true, reconcile: true, expectedRevision: 4, expectedApprovalId: null,
    draft: { locationId: 'l1', skuUnits: { p1: 'each' } }, location: { id: 'l1', label: 'Shop' }, omittedProducts: 0, omittedLocation: false,
  });
  expect(target.querySelector('form[action="?/review"]')).toBeNull();
  expect(document.activeElement?.textContent).toContain('These settings changed since you opened this page.');
  button('Keep my choices').click();
  await tick();
  const review = target.querySelector('form[action="?/review"]')!;
  expect(hidden('expectedRevision', review)).toBe('5');
  expect(hidden('expectedApprovalId', review)).toBe('a2');
});

const view = {
  recipeId: 'products.simple', operation: 'add', title: 'Add stock product', consequence: 'Create one product.', success: 'Added.',
  fields: [{ name: 'name', label: 'Product name', required: true, kind: 'text' }],
};

it('setup: server messages are focused alerts, the field stays required and the way back is a link', async () => {
  await render('setup', { view, operationId: 'op-1' }, { values: { name: ' ' }, operationId: 'op-2', invalidField: 'Product name' });
  expect(target.querySelector('[role="alert"]')?.textContent).toContain('Check Product name and try again.');
  expect(document.activeElement?.textContent).toContain('Check Product name');
  expect(target.querySelector<HTMLInputElement>('input[name="name"]')?.required).toBe(true);
  expect(hidden('operationId')).toBe('op-2');
  expect(target.querySelector('a[href="/operations/review"]')?.className).not.toContain('smrt-button');
});

it('setup: saving is a separate step that sends once', async () => {
  await render('setup', { view, operationId: 'op-1' }, {
    values: { name: 'Bread' }, operationId: 'op-1',
    review: { revision: 7, digest: 'd', input: '{"name":"Bread"}', fields: [{ name: 'name', label: 'Product name', value: 'Bread' }] },
  });
  const posts = sent();
  const form = target.querySelector<HTMLFormElement>('form[action="?/approve"]')!;
  expect(['revision', 'digest', 'input'].map((name) => hidden(name, form))).toEqual(['7', 'd', '{"name":"Bread"}']);
  button('Save').click();
  form.requestSubmit();
  await tick();
  expect(posts).toEqual(['?/approve']);
  expect(target.querySelector('button[type="submit"]')?.getAttribute('aria-busy')).toBe('true');
});

it('operation: a refusal is a focused alert and recording sends once', async () => {
  await render('operation', { view: { ...view, title: 'Post sale' }, paging: {}, missing: [], operationId: 'op-1' }, { values: { name: 'x' }, selected: {}, operationId: 'op-1', message: 'Not enough stock.' });
  expect(document.activeElement?.textContent).toContain('Not enough stock.');
  const posts = sent();
  const form = target.querySelector('form')!;
  button('Post sale').click();
  form.requestSubmit();
  await tick();
  expect(posts).toHaveLength(1);
  expect(hidden('operationId')).toBe('op-1');
});
it('operation: a saved draft leads on to posting it; anything else is done', async () => {
  const data = { view: { ...view, title: 'Create sale draft' }, paging: {}, missing: [], operationId: 'op-1' };
  await render('operation', { ...data, next: { title: 'Post sale', href: '/operations/r/postMarketSale' } }, { success: 'Sale draft created.' });
  expect(primaries()).toEqual(['Post sale']);
  await unmount(instance!);
  instance = undefined;
  await render('operation', { ...data, next: null }, { success: 'Stock received.' });
  expect(primaries()).toEqual(['Done']);
});

const change = {
  view: {
    recipeId: 'commerce.market-stock', operation: 'changeDraftOrder', title: 'Change sale draft', consequence: '', success: 'Sale draft changed.',
    record: 'contractId', list: 'lines', rows: 2,
    fields: [
      { name: 'contractId', label: 'Draft sale', required: true, kind: 'select', widget: 'reference', options: [{ id: 'sale-1', label: 'Saturday (Maya)' }] },
      { name: 'lines.skuId', label: 'Product', required: true, kind: 'select', widget: 'reference', row: 0, options: [{ id: 'jam', label: 'Jam' }] },
      { name: 'lines.skuId.1', label: 'Product', required: false, kind: 'select', widget: 'reference', row: 1, options: [{ id: 'jam', label: 'Jam' }] },
    ],
  },
  paging: {}, missing: [], operationId: 'op-1', next: { title: 'Post sale', href: '/operations/r/postMarketSale' },
  record: {
    href: '/m/commerce/Order?record=sale-1',
    values: { contractId: 'sale-1', 'lines.skuId': 'bread' },
    selected: { contractId: { id: 'sale-1', label: 'Saturday (Maya)' }, 'lines.skuId': { id: 'bread', label: 'Bread' } },
  },
};

it('operation: a draft opens filled in, tied to its sale, and keeps a product that is now hidden', async () => {
  await render('operation', change);
  // The sale cannot be swapped for another under content that is not its own.
  expect(hidden('contractId')).toBe('sale-1');
  expect(target.querySelector('select[name="contractId"]')).toBeNull();
  expect(target.textContent).toContain('Saturday (Maya)');
  const [first, extra] = [...target.querySelectorAll('fieldset')];
  expect(first.querySelector('select')?.value).toBe('bread');
  expect(first.querySelector('input[name="remove.0"]')).not.toBeNull();
  expect(extra.querySelector('legend')?.textContent).toBe('Add a product (optional)');
  expect(extra.querySelector('input[type="checkbox"]')).toBeNull();
  expect(target.querySelector('a[href="/m/commerce/Order?record=sale-1"]')?.textContent).toContain('View sale');
});

it('operation: a product being taken off the sale no longer has to be filled in', async () => {
  // Its product can no longer be named, so the draft opens with that box empty.
  const { 'lines.skuId': _bread, ...selected } = change.record.selected;
  await render('operation', { ...change, record: { ...change.record, values: { contractId: 'sale-1' }, selected } });
  const first = target.querySelector('fieldset')!;
  expect(first.querySelector('select')!.required).toBe(true);
  first.querySelector<HTMLInputElement>('input[name="remove.0"]')!.click();
  await tick();
  expect(first.querySelector('select')!.required).toBe(false);
  first.querySelector<HTMLInputElement>('input[name="remove.0"]')!.click();
  await tick();
  expect(first.querySelector('select')!.required).toBe(true);
});

it('operation: a change with no products left says what to do; a saved one leads on to the same sale', async () => {
  await render('operation', change, { values: change.record.values, selected: change.record.selected, operationId: 'op-1', message: '', emptyList: true });
  expect(target.querySelector('[role="alert"]')?.textContent).toContain('cancel the draft instead');
  await unmount(instance!);
  instance = undefined;
  await render('operation', change, { success: 'Sale draft changed.', order: 'sale-1' });
  expect(target.querySelector('a[href="/operations/r/postMarketSale?record=sale-1"]')?.textContent?.trim()).toBe('Post sale');
  expect(target.textContent).not.toContain('Record another');
});

it('operation: a picker with nothing it can use points at the list, not at adding one', async () => {
  await render('operation', { ...change, record: null, missing: [{ name: 'contractId', label: 'Draft sale', href: '/m/commerce/Order', choose: true }] });
  expect(target.textContent).toContain('Draft sale: there is none right now.');
  expect(target.querySelector('a[href="/m/commerce/Order"]')?.textContent?.trim()).toBe('Open the list');
  expect(target.textContent).not.toContain('Add: ');
});

it('setup: a change opens on its product and stays on it through every step', async () => {
  const data = {
    view: { ...view, title: 'Change product', record: 'skuId', fields: [
      { name: 'skuId', label: 'Product', required: true, kind: 'select' }, { name: 'name', label: 'Product name', required: true, kind: 'text' },
    ] },
    operationId: 'op-1', record: { id: 'sku-1', name: 'Bred', href: '/m/products/Product?record=p1', values: { skuId: 'sku-1', name: 'Bred' } },
  };
  await render('setup', data);
  expect(target.querySelector('form')?.getAttribute('action')).toBe('?/preview&record=sku-1');
  expect(hidden('skuId')).toBe('sku-1');
  expect(target.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('Bred');
  await unmount(instance!);
  instance = undefined;
  await render('setup', data, { success: 'Product changed.' });
  expect([...target.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(Array(2).fill('/m/products/Product?record=p1'));
});

const sale = { id: 'sale-1', reference: 'Saturday', status: 'draft', party: 'Maya', purchase: false, currency: 'CAD', total: 900, lines: [] };
it('sale: shows what can be done with it, and why nothing can while recording is off', async () => {
  await render('sale', { detail: sale, backHref: '/m/commerce/Order', tasks: [{ title: 'Post sale', href: '/post' }, { title: 'Cancel sale draft', href: '/cancel' }] });
  expect(primaries()).toEqual(['Post sale']);
  expect(target.querySelector('a[href="/cancel"]')).not.toBeNull();
  await unmount(instance!);
  instance = undefined;
  await render('sale', { detail: sale, backHref: '/m/commerce/Order', recordingOff: true, turnOnHref: '/operations/review' });
  expect(target.textContent).toContain('Recording is off');
  expect(target.querySelector('a[href="/operations/review"]')).not.toBeNull();
});

it('product: gives a plain reason when the unit is settled, and offers the owner the rest', async () => {
  const item = { id: 'sku-1', name: 'Bread', code: 'B-1', hidden: false, unit: 'each', unitLocked: true, tasks: [{ title: 'Hide product', href: '/hide' }] };
  await render('product', { detail: { name: 'Bread', items: [item] }, backHref: '/m/products/Product', unitHref: '/operations/review' });
  expect(target.textContent).toContain('Stock is already counted in this unit');
  expect(target.querySelector('a[href="/operations/review"]')).toBeNull();
  expect(target.querySelector('a[href="/hide"]')).not.toBeNull();
  await unmount(instance!);
  instance = undefined;
  await render('product', { detail: { name: 'Bread', items: [{ ...item, unitLocked: false, hidden: true, tasks: [] }] }, backHref: '/m/products/Product', unitHref: null });
  expect(target.textContent).toContain('This product is hidden');
  expect(target.textContent).toContain('Only the owner of this app can change products');
});
