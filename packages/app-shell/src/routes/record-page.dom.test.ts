// The record page: title, read view, singular labels, select labels, related
// empty state and table wrapping (jsdom).
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FieldInput from '../lib/components/FieldInput.svelte';
import RecordList from '../lib/components/RecordList.svelte';
import { fieldSpec } from '../lib/ui/fields.ts';
import type { TransactionDocument } from '../lib/ui/transaction-document.ts';
import type { Description, RecordRow } from '../lib/ui/types.ts';
import { description } from '../test/draft-fixtures.ts';
import RecordPage from './m/[model]/[id]/+page.svelte';
import NewPage from './m/[model]/new/+page.svelte';

vi.mock('$app/navigation', () => ({
  invalidate: vi.fn(async () => {}),
  invalidateAll: vi.fn(async () => {}),
  goto: vi.fn(async () => {}),
}));

let container: HTMLDivElement;
let component: ReturnType<typeof mount>;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  if (component) unmount(component);
  container.remove();
  vi.unstubAllGlobals();
});

function shop(): Description {
  const d = description('live');
  d.models = {
    Customer: {
      ...d.models.Customer,
      label: 'Customers',
      fields: {
        code: { type: 'text', label: 'Customer #' },
        name: { type: 'text' },
      },
    },
    Order: {
      ...d.models.Customer,
      label: 'Orders',
      className: 'Order',
      fields: {
        number: { type: 'text' },
        customer: { type: 'reference', ref: 'Customer' },
        placed: { type: 'date' },
        total: { type: 'money', money: { currency: 'CAD', scale: 2 } },
        status: { type: 'choice', choices: ['open', 'paid'] },
      },
    },
  };
  return d;
}
const ada: RecordRow = { id: 'c1', code: 'C003', name: 'Ada Lovelace' };

function page(data: Record<string, unknown>) {
  component = mount(RecordPage, {
    target: container,
    props: { data: { description: shop(), ...data } } as never,
  });
}
const buttons = () => [...container.querySelectorAll('button')];
const byText = (text: string) =>
  buttons().find((b) => b.textContent?.trim() === text);

describe('record page', () => {
  it('links a readable reference in the read view and keeps the edit selector', async () => {
    page({
      model: 'Order',
      record: { id: 'o1', customer: ada.id, placed: null },
      references: { Customer: [ada] },
      referenceLinks: {
        customer: { href: '/m/Customer/c1', label: 'Ada Lovelace' },
      },
      related: [],
      relatedReferences: {},
    });
    await tick();
    const link = () => container.querySelector('dd a');
    expect(link()?.getAttribute('href')).toBe('/m/Customer/c1');
    expect(link()?.textContent).toBe('Ada Lovelace');
    byText('Edit')?.click();
    await tick();
    expect(link()).toBeNull();
    const select = container.querySelector('select');
    expect(select?.value).toBe(ada.id);
    expect(select?.selectedOptions[0].textContent?.trim()).toBe('Ada Lovelace');
    byText('Cancel')?.click();
    await tick();
    expect(link()?.getAttribute('href')).toBe('/m/Customer/c1');
  });

  it('shows plain text, existing labels and a null placeholder without a verified link', async () => {
    page({
      model: 'Order',
      record: { id: 'o1', customer: ada.id, placed: null },
      references: { Customer: [ada] },
      related: [],
      relatedReferences: {},
    });
    await tick();
    expect(container.querySelector('dd a')).toBeNull();
    expect(container.querySelector('dl')?.textContent).toContain(
      'Ada Lovelace',
    );
    expect(container.querySelector('dl')?.textContent).toContain('—');
  });

  it('titles the page by the name, shows a read view, and Edit opens the form', async () => {
    page({
      model: 'Customer',
      record: ada,
      references: {},
      related: [
        { key: 'Order.customer', total: 0, truncated: false, records: [] },
      ],
      relatedReferences: {},
    });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Ada Lovelace');
    expect(container.querySelector('.smrt-app-shell__sub')?.textContent).toBe(
      'Customer',
    );
    expect(container.querySelector('dl')?.textContent).toContain('C003');
    expect(container.querySelector('form')).toBeNull();
    byText('Edit')?.click();
    await tick();
    expect(container.querySelector('form')).not.toBeNull();
    expect(container.querySelector('dl')).toBeNull();
    byText('Cancel')?.click();
    await tick();
    expect(container.querySelector('form')).toBeNull();
  });
});

function sales(staff = false): Description {
  const d = shop();
  const base = d.models.Customer;
  d.models = {
    Sale: {
      ...base,
      label: 'Sales',
      className: 'Sale',
      fields: { name: { type: 'text' }, buyer: { type: 'text' } },
    },
    SaleItem: {
      ...base,
      label: 'Sale items',
      className: 'SaleItem',
      fields: {
        sale: { type: 'reference', ref: 'Sale' },
        product: { type: 'reference', ref: 'Stock' },
        unit: { type: 'text' },
      },
    },
    Stock: { ...base, label: 'Products', className: 'Stock' },
  };
  d.salePosting = {
    sale: { model: 'Sale', gross: 'gross', request: 'request' },
    line: {
      model: 'SaleItem',
      sale: 'sale',
      product: 'product',
      quantity: 'quantity',
      unitPrice: 'unitPrice',
    },
    stock: { model: 'Stock', onHand: 'onHand' },
  };
  if (staff) d.staff = true;
  return d;
}

const cad = (amountMinor: string) => ({
  amountMinor,
  currency: 'CAD',
  scale: 2,
});
const historicalSale: TransactionDocument = {
  kind: 'sale',
  model: 'Sale',
  id: 'sale2',
  title: 'Sale 2',
  header: {
    counterparty: 'Juniper Kitchen',
    reference: 'Sale 2',
    date: '2026-08-20',
  },
  postingState: 'historical',
  lines: [
    {
      id: 'basil-line',
      subject: 'Basil',
      productHref: '/m/Stock/basil',
      lineHref: '/m/SaleItem/basil-line',
      unit: 'bunch',
      quantity: 8,
      unitPrice: cad('225'),
      amount: cad('1800'),
    },
    {
      id: 'greens-line',
      subject: 'Salad mix',
      unit: 'bag',
      quantity: 12,
      unitPrice: cad('450'),
      amount: cad('5400'),
    },
  ],
  lineRelationKey: 'SaleItem.sale',
  totals: { subtotal: cad('7200'), total: cad('7200') },
  printable: true,
  archived: true,
  issues: [],
};

function transactionPage(
  transaction: TransactionDocument,
  {
    staff = false,
    mode = 'live',
  }: { staff?: boolean; mode?: Description['mode'] } = {},
) {
  page({
    description: { ...sales(staff), mode },
    model: 'Sale',
    record: { id: transaction.id, name: transaction.title, gross: 7200 },
    references: {},
    referenceLinks: {},
    related: [
      {
        key: 'SaleItem.sale',
        total: 1,
        records: [{ id: 'basil-line', product: 'basil', unit: 'bunch' }],
        truncated: false,
      },
    ],
    relatedReferences: {},
    returnTo: '/m/Sale?searchField=buyer&q=Juniper&sort=date&page=2',
    parentHref: '/m/Sale/sale2',
    editableLineRelations:
      transaction.postingState === 'draft' && !staff ? ['SaleItem.sale'] : [],
    saleLocked: transaction.postingState !== 'draft',
    transaction,
  });
}

function linkByText(text: string) {
  return [...container.querySelectorAll('a')].find(
    (anchor) => anchor.textContent?.trim() === text,
  );
}

function linkByLabel(label: string) {
  return container.querySelector(`a[aria-label="${label}"]`);
}

describe('transaction document', () => {
  it('keeps the bound record fields reachable under Record fields', async () => {
    transactionPage(historicalSale);
    await tick();
    const fields = container.querySelector('details.smrt-record-form__fields');
    expect(fields?.querySelector('summary')?.textContent).toBe('Record fields');
    expect(fields?.querySelector('dl.smrt-record-form__grid')).not.toBeNull();
    expect(fields?.hasAttribute('open')).toBe(false);
  });

  it('reads as one posted sale with authorized product and line links', async () => {
    transactionPage(historicalSale);
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Juniper Kitchen');
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-08-20',
    );
    // The collapsed Record fields section repeats the stored name by design.
    const visible = container.cloneNode(true) as HTMLElement;
    visible
      .querySelectorAll('details.smrt-record-form__fields')
      .forEach((section) => {
        section.remove();
      });
    expect(visible.textContent?.match(/Sale 2/g)).toHaveLength(1);
    expect(container.textContent?.match(/Posted sale/g)).toHaveLength(1);
    expect(container.textContent).toContain('Imported historical sale.');
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(
      [...container.querySelectorAll('th[scope="col"]')].map((cell) =>
        cell.textContent?.trim(),
      ),
    ).toEqual(['Item / unit', 'Qty', 'Unit price', 'Amount']);
    expect(container.querySelector('th[scope="row"] a')?.textContent).toBe(
      'Basil',
    );
    expect(container.querySelector('th[scope="row"] small')?.textContent).toBe(
      'bunch',
    );
    expect(container.querySelectorAll('tbody td')[0]?.textContent).toBe('8');
    expect(linkByText('Basil')?.getAttribute('href')).toBe('/m/Stock/basil');
    expect(
      linkByLabel('View line details for Basil')?.getAttribute('href'),
    ).toBe('/m/SaleItem/basil-line');
    const totals = [...container.querySelectorAll('dt')]
      .filter((cell) => !cell.closest('details'))
      .map((cell) => cell.textContent?.trim());
    expect(totals).toEqual(['Sale total']);
    expect(container.querySelector('dd')?.textContent).toMatch(/CA\$72\.00/);
    const print = linkByLabel('Open printable sale summary');
    expect(print?.getAttribute('href')).toBe(
      '/m/Sale/sale2/print?returnTo=%2Fm%2FSale%3FsearchField%3Dbuyer%26q%3DJuniper%26sort%3Ddate%26page%3D2',
    );
    expect(print?.hasAttribute('data-sveltekit-reload')).toBe(true);
    expect(linkByText('Prepare invoice')?.getAttribute('href')).toBe(
      '/m/Sale/sale2/print?draft=invoice&returnTo=%2Fm%2FSale%3FsearchField%3Dbuyer%26q%3DJuniper%26sort%3Ddate%26page%3D2',
    );
    expect(container.querySelector('a')?.getAttribute('href')).toBe(
      '/m/Sale?searchField=buyer&q=Juniper&sort=date&page=2',
    );
    expect(byText('Edit')).toBeUndefined();
    expect(byText('Delete')).toBeUndefined();
    expect(byText('Post sale')).toBeUndefined();
  });

  it('presents Sale 34 with one contextual return and matching receipt currency', async () => {
    transactionPage({
      ...historicalSale,
      title: 'Sale 34',
      header: { counterparty: 'Saturday Market', date: '2026-09-19' },
      lines: [
        {
          ...historicalSale.lines[0],
          subject: 'Acorn squash',
          unit: 'each',
          quantity: 24,
          unitPrice: cad('475'),
          amount: cad('11400'),
        },
      ],
      totals: { total: cad('11400') },
    });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Saturday Market');
    expect(container.querySelector('header')?.textContent).toContain('#34');
    expect(container.querySelector('time')?.textContent).toBe('Sep 19, 2026');
    expect(container.querySelector('header')?.textContent).toContain(
      'Imported historical sale.',
    );
    expect(
      container.querySelectorAll('a[aria-label="Back to Sales"]'),
    ).toHaveLength(1);
    expect(linkByLabel('Back to Sales')?.textContent?.trim()).toBe('Sales');
    expect(
      linkByLabel('Open printable sale summary')?.querySelector('svg'),
    ).not.toBeNull();
    expect(
      linkByText('Prepare invoice')?.classList.contains('smrt-button__primary'),
    ).toBe(true);
    expect(container.querySelector('tbody')?.textContent).toContain('CA$4.75');
    expect(container.querySelector('tbody')?.textContent).toContain(
      'CA$114.00',
    );
    expect(container.querySelector('dd')?.textContent).toBe('CA$114.00');
  });

  it('keeps published document links out of the draft app view', async () => {
    transactionPage(historicalSale, { mode: 'draft' });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Juniper Kitchen');
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(container.querySelector('a[href*="/print"]')).toBeNull();
  });

  it('keeps normal edit, add item and post actions for an incomplete owner draft', async () => {
    transactionPage({
      ...historicalSale,
      archived: false,
      postingState: 'draft',
      lines: [],
      totals: {},
      printable: false,
      issues: ['no-lines', 'total-unavailable'],
    });
    await tick();
    expect(container.textContent).toContain('Draft sale');
    expect(container.textContent).toContain('No items yet.');
    expect(container.querySelector('dd')?.textContent).toBe('—');
    expect(linkByLabel('Open printable sale summary')).toBeNull();
    expect(linkByText('Prepare invoice')).toBeUndefined();
    expect(linkByText('Add item')?.getAttribute('href')).toBe(
      '/m/SaleItem/new?with=sale%3Asale2&returnTo=%2Fm%2FSale%2Fsale2',
    );
    expect(byText('Post sale')).toBeDefined();
    byText('Edit')?.click();
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Juniper Kitchen');
    expect(container.querySelector('form')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    byText('Cancel')?.click();
    await tick();
    expect(container.querySelector('form')).toBeNull();
    expect(byText('Post sale')).toBeDefined();
  });

  it('shows missing authorized data and omits unavailable actions for staff', async () => {
    transactionPage(
      {
        ...historicalSale,
        archived: false,
        postingState: 'draft',
        lines: [],
        totals: {},
        printable: false,
        issues: ['lines-unavailable'],
      },
      { staff: true },
    );
    await tick();
    expect(container.textContent).toContain('Items are unavailable.');
    expect(container.textContent).not.toContain('No items yet.');
    expect(byText('Edit')).toBeUndefined();
    expect(byText('Delete')).toBeUndefined();
    expect(byText('Post sale')).toBeUndefined();
    expect(linkByText('Add item')).toBeUndefined();
    expect(linkByText('Prepare invoice')).toBeUndefined();
  });

  it('offers review when a saved sale is blocked by changes waiting', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: 'Stored diagnostic', code: 'changes_waiting' },
          { status: 409 },
        ),
      ),
    );
    transactionPage({
      ...historicalSale,
      archived: false,
      postingState: 'draft',
      printable: false,
    });
    await tick();
    byText('Post sale')?.click();
    await vi.waitFor(() => {
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/changes');
      expect(alert?.textContent).not.toContain('Stored diagnostic');
    });
    expect(container.querySelector('h1')?.textContent).toBe('Juniper Kitchen');
  });

  it('titles a sale line by product and gives it a contextual Back action', async () => {
    page({
      description: sales(),
      model: 'SaleItem',
      record: {
        id: 'basil-line',
        unit: 'bunch',
        sale: 'sale2',
        product: 'basil',
      },
      references: {},
      referenceLinks: {
        product: { href: '/m/Stock/basil', label: 'Basil' },
        sale: { href: '/m/Sale/sale2', label: 'Sale 2' },
      },
      related: [],
      relatedReferences: {},
      saleLocked: true,
      parentOrigin: {
        label: 'Sale 2',
        href: '/m/Sale/sale2?returnTo=%2Fm%2FSale%3Fsort%3Ddate',
      },
    });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('Basil');
    expect(linkByLabel('Back to Sale 2')?.getAttribute('href')).toBe(
      '/m/Sale/sale2?returnTo=%2Fm%2FSale%3Fsort%3Ddate',
    );
    expect(linkByText('Back to list')).toBeUndefined();
    expect(
      container.querySelector('dd a[href="/m/Sale/sale2"]')?.textContent,
    ).toBe('Sale 2');
    expect(byText('Edit')).toBeUndefined();
    expect(byText('Delete')).toBeUndefined();
  });
});

describe('new transaction line form', () => {
  function openLine(data: Record<string, unknown>) {
    component = mount(NewPage, {
      target: container,
      props: {
        data: {
          description: sales(),
          model: 'SaleItem',
          parentEntryOnly: true,
          prefill: {},
          references: {},
          ...data,
        },
      } as never,
    });
  }

  it('offers a clear return and no submit for direct entry without editable parent', async () => {
    openLine({ canCreate: false, transactionParent: null });
    await tick();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Open an editable transaction',
    );
    expect(container.querySelector('button[type="submit"]')).toBeNull();
    expect(linkByText('Back to list')?.getAttribute('href')).toBe(
      '/m/SaleItem',
    );
  });

  it('submits its fixed readable parent and cancels back to the original context', async () => {
    const fetchRecord = vi.fn(async (_: string, _init: RequestInit) =>
      Response.json({ id: 'new-line' }, { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchRecord);
    const href = '/m/Sale/sale2?returnTo=%2Fm%2FSale%3Fsort%3Ddate';
    openLine({
      canCreate: true,
      returnTo: href,
      prefill: { sale: 'different-sale' },
      transactionParent: { id: 'sale2', field: 'sale', label: 'Sale 2', href },
    });
    await tick();
    expect(linkByText('Sale 2')?.getAttribute('href')).toBe(href);
    expect(linkByText('Cancel')?.getAttribute('href')).toBe(href);
    expect(container.querySelectorAll('select')).toHaveLength(1);
    const create = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    expect(create?.disabled).toBe(false);
    create?.click();
    await vi.waitFor(() => expect(fetchRecord).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchRecord.mock.calls[0][1].body))).toMatchObject(
      { sale: 'sale2' },
    );
  });
});

it('uses the Sale action label for its saved-draft entry heading', async () => {
  component = mount(NewPage, {
    target: container,
    props: {
      data: {
        description: sales(),
        model: 'Sale',
        references: {},
        prefill: {},
        canCreate: true,
        addLater: true,
      },
    } as never,
  });
  await tick();
  expect(container.querySelector('h1')?.textContent).toBe('Record a sale');
  expect(document.title).toBe('Record a sale');
});

describe('singular buttons and select labels', () => {
  it('keeps the empty-list copy and the full standalone create-page heading', async () => {
    const d = shop();
    component = mount(RecordList, {
      target: container,
      props: { model: 'Order', description: d, rows: [] },
    });
    await tick();
    expect(container.textContent).toContain('No Orders yet.');
    expect(container.querySelector('a[href$="/new"]')).toBeNull();
    unmount(component);
    component = mount(NewPage, {
      target: container,
      props: {
        data: {
          description: d,
          model: 'Order',
          references: {},
          prefill: {},
          returnTo: null,
        },
      } as never,
    });
    await tick();
    expect(document.title).toBe('Add a record to Orders');
    expect(container.querySelector('h1')?.textContent).toBe(document.title);
  });

  it('labels reference options with the name and sorts them naturally', async () => {
    const d = shop();
    const refModel = d.models.Customer;
    const options: RecordRow[] = [
      { id: 'c5', code: 'C005', name: 'Customer 10' },
      { id: 'c6', code: 'C006', name: 'Customer 8' },
      { id: 'c7', code: 'C007', name: 'Customer 9' },
    ];
    component = mount(FieldInput, {
      target: container,
      props: {
        id: 'f',
        spec: fieldSpec('customer', d.models.Order.fields.customer),
        value: '',
        options,
        refModel,
      },
    });
    await tick();
    const labels = [...container.querySelectorAll('option')].map((o) =>
      o.textContent?.trim(),
    );
    expect(labels).toEqual(['None', 'Customer 8', 'Customer 9', 'Customer 10']);
  });
});
