import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WorkbookPage from '../../cookbook-template/src/routes/workbook/+page.svelte';

const kit = vi.hoisted(() => ({
  forms: new Map<HTMLFormElement, (input: any) => any>(),
  goto: vi.fn(async () => {}),
}));
// Every `$app/*` module is one stand-in file in these tests.
vi.mock('$app/forms', async (original) => ({
  ...(await original<object>()),
  enhance: (form: HTMLFormElement, submit: (input: any) => any) => {
    kit.forms.set(form, submit);
    return { update: (next: (input: any) => any) => kit.forms.set(form, next) };
  },
  applyAction: async () => {},
  goto: kit.goto,
}));

const region = JSON.stringify(['Stock', 3]);
const upload = {
  uploadId: 'u1',
  filename: 'farm.xlsx',
  priorHref: null,
  regions: [{ key: region, sheet: 'Stock', headerRow: 3, columns: [1, 2, 3, 4].map((column) => ({ column, header: `C${column}` })) }],
};
const matched = {
  'opening.region': region, 'opening.product': '1', 'opening.unit': '2', 'opening.quantity': '3', 'opening.location': '4',
};
const review = {
  cookbookId: 'stock-market', summary: { openingRows: 9, saleLines: 0 }, dates: [], sales: [], salesSample: [], opening: [],
  newProducts: 9, newProductNames: ['Eggs'], linkedProducts: 0, recounts: [], recountsChanged: 0, recountsSame: 0, leftOutRows: 0, leftOut: [],
  zeroOpeningRows: 1, stockSample: [{ row: 4, product: 'Eggs', quantity: 42, unit: 'dozen', location: 'Hen house' }],
};
const base = { catalog: {}, backHref: '/operations', setupComplete: true, canOpenRecords: true, previous: [], onboardingHref: '/onboarding' };
let submitted: HTMLFormElement[] = [];
let target: HTMLElement;
let page: ReturnType<typeof mount>;

async function open(props: Record<string, unknown>) {
  target = document.body.appendChild(document.createElement('div'));
  page = mount(WorkbookPage, { target, props: props as never });
  await tick();
  await tick();
}
beforeEach(() => {
  submitted = [];
  vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement) {
    submitted.push(this);
  });
});
afterEach(async () => {
  await unmount(page);
  target.remove();
  kit.forms.clear();
  vi.restoreAllMocks();
});
const button = (name: RegExp) => [...target.querySelectorAll('button')].find((el) => name.test(el.textContent ?? ''))!;

it('checks an already matched workbook by itself, and never imports by itself', async () => {
  await open({ data: { ...base, upload, values: matched } });
  expect(submitted.map((form) => form.getAttribute('action'))).toEqual(['/workbook?/preview']);
});

it('waits for the person when something is not matched', async () => {
  await open({ data: { ...base, upload, values: { ...matched, 'opening.unit': '' } } });
  expect(submitted).toEqual([]);
  expect(target.querySelector('details.matching')?.hasAttribute('open')).toBe(true);
});

it('imports the reviewed rows from one button and says it is working', async () => {
  await open({ data: { ...base, upload, values: matched }, form: { review, canSave: true, digest: 'd1', values: matched } });
  const go = button(/Import 9 rows/);
  const form = go.closest('form')!;
  expect(form.getAttribute('action')).toBe('/workbook?/save');
  expect(new FormData(form).get('digest')).toBe('d1');
  const cancel = vi.fn();
  const finish = kit.forms.get(form)!({ cancel });
  await tick();
  expect(target.textContent).toContain('Importing');
  // A second press while it runs does nothing.
  kit.forms.get(form)!({ cancel });
  expect(cancel).toHaveBeenCalledOnce();
  await finish({ result: { type: 'redirect', location: '/workbook?proposal=p1' } });
  expect(kit.goto).toHaveBeenCalledWith('/workbook?proposal=p1', { invalidateAll: true });
});

it('shows what went wrong, and keeps the review, when the app cannot be reached', async () => {
  await open({ data: { ...base, upload, values: matched }, form: { review, canSave: true, digest: 'd1', values: matched } });
  const form = button(/Import 9 rows/).closest('form')!;
  await kit.forms.get(form)!({ cancel: vi.fn() })({ result: { type: 'error' } });
  await tick();
  expect(target.querySelector('.problem')).toBe(document.activeElement);
  expect(target.querySelector('.problem')?.textContent?.trim()).toBeTruthy();
  expect(button(/Import 9 rows/).disabled).toBe(false);
});

it('says that an import which went on after a reload did not finish', async () => {
  const saved = { filename: 'farm.xlsx', applied: false, canApply: true, digest: 'd1', review, receipt: null };
  await open({ data: { ...base, saved, importFailure: { message: 'The workbook changed.', recoveryHref: '/workbook?proposal=p2' } } });
  expect(target.querySelector('.problem')?.textContent).toContain('The workbook changed.');
  expect(target.querySelector('.problem a[href="/workbook?proposal=p2"]')).toBeTruthy();
});

it('leads to the imported stock', async () => {
  await open({ data: { ...base, saved: { filename: 'farm.xlsx', applied: true, review, receipt: { verified: true, products: 9, openings: 8, sales: 0, salesRows: 0, salesTotals: [] } } } });
  expect(target.querySelector('a[href="/m/inventory/StockLevel"]')?.textContent).toContain('See your stock');
});

it('names the features an import needs, adds them, and checks the same rows again', async () => {
  const missing = [{ id: 'commerce.historical-sales', label: 'Historical sales' }, { id: 'inventory.stock', label: 'Inventory' }];
  await open({ data: { ...base, upload, values: matched }, form: { review, canSave: false, ready: true, allowed: false, missing, digest: 'd1', values: matched } });
  expect(target.textContent).toContain('your app also needs: Historical sales, Inventory.');
  expect(target.textContent).not.toContain('Review and approve your app setup');
  const form = button(/Add and check again/).closest('form')!;
  expect(form.getAttribute('action')).toBe('/workbook?/features');
  submitted = [];
  await kit.forms.get(form)!({ cancel: vi.fn() })({ result: { type: 'redirect', location: '/workbook?upload=u1' } });
  expect(kit.goto).toHaveBeenCalledWith('/workbook?upload=u1', { invalidateAll: true });
  expect(submitted.map((item) => item.getAttribute('action'))).toEqual(['/workbook?/preview']);
});

it('says which rows are left out and why, with new products and new counts', async () => {
  const counted = {
    ...review, newProducts: 1, newProductNames: ['Jam'], linkedProducts: 2, recountsChanged: 1, recountsSame: 1,
    recounts: [{ row: 5, product: 'Eggs', location: 'Hen house', unit: 'dozen', before: 42, after: 30 }],
    leftOutRows: 4, leftOut: [
      { sheet: 'Stock', reason: 'total', from: 12, to: 12, count: 1, text: 'Total' },
      { sheet: 'Stock', reason: 'other_table', from: 20, to: 22, count: 3 },
    ],
  };
  await open({ data: { ...base, upload, values: matched }, form: { review: counted, canSave: true, ready: true, allowed: true, missing: [], digest: 'd1', values: matched } });
  const text = target.textContent!.replace(/\s+/g, ' ');
  expect(text).toContain('Rows left out: 4');
  expect(text).toContain('Stock, row 12: a total (Total)');
  expect(text).toContain('Stock, rows 20 to 22: a different table on the same sheet');
  expect(text).toContain('New products: 1 · Jam');
  expect(text).toContain('Products you already have: 2');
  const row = target.querySelector('table[aria-label="New stock counts: 1"] tbody tr')!;
  expect([...row.children].map((cell) => cell.textContent)).toEqual(['5', 'Eggs', 'Hen house', '42', '30', 'dozen']);
});

it('asks about look-alike products and repeated sales, and sends the answers with the columns', async () => {
  const questions = {
    products: [{ id: 'sales:mugs', role: 'sales', reason: 'several', product: 'Mugs', unit: 'each', rows: [2, 3], rowCount: 2, options: [
      { value: 'sku:a', product: 'Mugs', code: 'M1', unit: 'each', stock: 10 }, { value: 'sku:b', product: 'Mugs', code: 'M2', unit: 'each', stock: 4 },
    ] }],
    productCount: 1, locations: [], problems: [],
    repeats: [{ row: 4, reason: 'same', date: '2026-11-01', product: 'Bowls', quantity: 2, amountMinor: 600, currency: 'CAD', filename: 'nov.xlsx' }],
    repeatCount: 1, repeatChoice: null, repeatRows: [],
  };
  await open({ data: { ...base, upload, values: matched }, form: { review, questions, canSave: false, ready: false, allowed: true, missing: [], digest: 'd1', values: matched } });
  expect(target.textContent).toContain('Some rows need your answer');
  const form = button(/Use these answers/).closest('form')!;
  expect(form.getAttribute('action')).toBe('/workbook?/preview');
  const text = form.textContent!.replace(/\s+/g, ' ');
  expect(text).toContain('It is Mugs · code M1 · each · 10 in stock');
  expect(text).toContain('It is Mugs · code M2 · each · 4 in stock');
  expect(text).toContain('An equal sale is imported already, from nov.xlsx');
  form.querySelector<HTMLInputElement>('input[value="sku:b"]')!.click();
  form.querySelector<HTMLInputElement>('input[name="answer.repeats"][value="choose"]')!.click();
  await tick();
  form.querySelector<HTMLInputElement>('input[name="answer.repeat"]')!.click();
  expect(Object.fromEntries(new FormData(form))).toMatchObject({
    ...matched, 'answer.product.sales:mugs': 'sku:b', 'answer.repeats': 'choose', 'answer.repeat': '4',
  });
});
