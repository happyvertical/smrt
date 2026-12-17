import { mount, tick, unmount } from 'svelte';
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import RecordList from '../lib/components/RecordList.svelte';
import TransactionRows from '../lib/components/TransactionRows.svelte';
import { description } from '../test/draft-fixtures.ts';
import ModelPage from './m/[model]/+page.svelte';

const navigation = vi.hoisted(() => ({
  goto: vi.fn(async (_href: string) => {}),
  invalidate: vi.fn(async () => {}),
}));
vi.mock('$app/navigation', () => navigation);
let component: ReturnType<typeof mount>;
let container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  if (component) unmount(component);
  container.remove();
  vi.unstubAllGlobals();
});

describe('record list search', () => {
  it('submits an all-record field query and routes manual paging and sorting with the relationship', async () => {
    const app = description('live');
    app.models.Order = {
      ...app.models.Customer,
      label: 'Orders',
      table: 'orders',
      className: 'Order',
      ownFields: ['name', 'priority', 'customer', 'privateNotes', 'status'],
      fields: {
        name: { type: 'text' },
        priority: { type: 'integer' },
        customer: { type: 'reference', ref: 'Customer' },
        privateNotes: { type: 'text', hidden: true },
        status: { type: 'choice', choices: ['Open', 'Closed'] },
      },
    };
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: app,
          model: 'Order',
          rows: [
            {
              id: 'result-26',
              name: 'Saved order',
              priority: 4,
              customer: 'customer1',
            },
          ],
          references: { Customer: [{ id: 'customer1', name: 'Ada' }] },
          filter: { field: 'customer', id: 'customer1', ref: 'Customer' },
          pathname: '/m/Order',
          persistent: { where: 'customer:customer1' },
          searchForm: { field: 'name', query: 'saved %_', sort: '' },
          search: { page: 2, total: 55 },
        },
      } as never,
    });
    await tick();

    const form = container.querySelector<HTMLFormElement>('form');
    assert(form);
    expect(form.method).toBe('get');
    expect(new FormData(form).get('where')).toBe('customer:customer1');
    expect(new FormData(form).get('q')).toBe('saved %_');
    expect(new FormData(form).has('page')).toBe(false);
    const fields = [...form.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Fields',
    );
    assert(fields);
    fields.click();
    await tick();
    const searchField = form.querySelector<HTMLSelectElement>(
      '[role="dialog"] select[aria-label="Search field"]',
    );
    assert(searchField);
    expect(
      [...searchField.options].map((option) => option.textContent),
    ).toEqual(['Name', 'Priority', 'Status']);
    searchField.value = 'status';
    searchField.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const choice = form.querySelector<HTMLSelectElement>('select[name="q"]');
    assert(choice);
    expect(choice.required).toBe(true);
    expect(choice.value).toBe('');
    choice.value = 'Closed';
    expect(new FormData(form).get('q')).toBe('Closed');
    expect(new FormData(form).get('searchField')).toBe('status');
    expect(container.querySelector('header')?.textContent).toContain(
      '55 records',
    );
    expect(
      container.querySelector('[data-smrt-component="DataTable"] table'),
    ).not.toBeNull();
    expect(container.querySelector('table.smrt-app-shell__table')).toBeNull();
    expect(container.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Order/result-26',
    );
    expect(
      [...container.querySelectorAll('tbody a')].map((link) =>
        link.getAttribute('href'),
      ),
    ).toContain('/m/Order/result-26');

    const next = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next page"]',
    );
    assert(next);
    next.click();
    await tick();
    let url = new URL(
      String(navigation.goto.mock.calls.at(-1)?.[0]),
      'http://localhost',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      where: 'customer:customer1',
      q: 'saved %_',
      searchField: 'name',
      page: '3',
    });

    const sort = container.querySelector<HTMLButtonElement>(
      'th[data-column-id="priority"] button',
    );
    assert(sort);
    sort.click();
    await tick();
    url = new URL(
      String(navigation.goto.mock.calls.at(-1)?.[0]),
      'http://localhost',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      where: 'customer:customer1',
      q: 'saved %_',
      searchField: 'name',
      sort: 'priority:asc',
    });
    const clear = container.querySelector('a[aria-label="Clear search"]');
    expect(clear?.getAttribute('href')).toBe(
      '/m/Order?where=customer%3Acustomer1',
    );
    const remove = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            approvalId: 'delete-search-result',
            summary: 'Delete saved order',
            preview: {},
          }),
          { status: 202 },
        ),
    );
    vi.stubGlobal('fetch', remove);
    const deleteButton = container.querySelector<HTMLButtonElement>(
      'tbody button[aria-label="Delete Saved order"]',
    );
    assert(deleteButton);
    deleteButton.click();
    await tick();
    container
      .querySelector('dialog')
      ?.querySelectorAll<HTMLButtonElement>('button')[1]
      ?.click();
    await vi.waitFor(() =>
      expect(remove).toHaveBeenCalledWith(
        '/api/shell/records/Order/result-26?target=live',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });

  it('keeps transaction facts in one link and preserves exact sorting and the return view', async () => {
    const app = description('live');
    app.models.Ledger = {
      ...app.models.Customer,
      label: 'Sales',
      className: 'Ledger',
      fields: {
        taxMemo: { type: 'text' },
        extraOne: { type: 'text' },
        extraTwo: { type: 'text' },
        extraThree: { type: 'text' },
        extraFour: { type: 'text' },
        entryId: { type: 'text', label: 'Reference' },
        account: { type: 'text', label: 'Buyer' },
        soldOn: { type: 'date', label: 'Date' },
        settled: {
          type: 'money',
          label: 'Total',
          money: { currency: 'CAD', scale: 2 },
        },
      },
      titleField: 'entryId',
      ownFields: ['account', 'entryId'],
    };
    app.transactions = [
      {
        kind: 'sale',
        model: 'Ledger',
        header: {
          counterparty: 'account',
          date: 'soldOn',
          total: 'settled',
          reference: 'entryId',
        },
        lines: {
          model: 'Part',
          parentField: 'ledger',
          subject: 'product',
          quantity: 'quantity',
          unitPrice: 'price',
        },
      },
    ];
    const returnTo =
      '/m/Ledger?searchField=account&q=Juniper%20Kitchen&sort=soldOn%3Aasc&page=2';
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: app,
          model: 'Ledger',
          rows: [
            {
              id: 'posted',
              entryId: 'Sale 2',
              account: 'Juniper Kitchen',
              soldOn: '2026-08-20',
              settled: 7200,
            },
            {
              id: 'writable',
              entryId: 'Sale 3',
              account: 'Juniper Kitchen',
              soldOn: '2026-08-21',
              settled: null,
            },
          ],
          itemPreviews: {
            posted: {
              subject: 'Basil',
              quantity: 8,
              unit: 'bunch',
              additional: 1,
            },
            writable: {
              subject: 'Potatoes',
              quantity: 12,
              unit: 'half bushel share',
              additional: 0,
            },
          },
          lockedIds: ['posted'],
          references: {},
          pathname: '/m/Ledger',
          returnTo,
          filter: null,
          persistent: {},
          searchForm: {
            field: 'account',
            query: 'Juniper Kitchen',
            sort: 'soldOn:asc',
          },
          search: {
            page: 2,
            total: 30,
            sort: { field: 'soldOn', direction: 'asc' },
          },
        },
      } as never,
    });
    await tick();

    const list = container.querySelector(
      '.smrt-app-shell-transaction-rows__root',
    );
    assert(list);
    const [posted, writable] = list.querySelectorAll('ul li a');
    expect(list.querySelectorAll('ul li a')).toHaveLength(2);
    expect(posted.textContent).toContain('Juniper Kitchen');
    expect(posted.textContent).toContain('72.00');
    expect(posted.textContent).toContain('Aug 20, 2026');
    expect(posted.textContent).toContain('Basil · 8 bunches');
    expect(posted.textContent).toContain('+1 more');
    expect(posted.textContent).not.toContain('Sale 2');
    expect(posted.getAttribute('href')).toBe(
      `/m/Ledger/posted?returnTo=${encodeURIComponent(returnTo)}`,
    );
    expect(writable.textContent).toContain('12 × Potatoes · half bushel share');
    expect(writable.textContent).not.toMatch(/Sale 3|Edit|Delete|View/);
    expect(container.querySelector('header')?.textContent).toContain(
      '30 records',
    );
    expect(list.textContent).toContain('CAD');

    list
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Sort Total · CAD ascending"]',
      )
      ?.click();
    const href = navigation.goto.mock.calls.at(-1)?.[0];
    const url = new URL(String(href), 'https://example.test');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      searchField: 'account',
      q: 'Juniper Kitchen',
      sort: 'settled:asc',
    });
  });

  it('keeps local sorting and omits the limit note below the browse cap', async () => {
    component = mount(ModelPage, {
      target: container,
      props: {
        data: {
          description: description(),
          model: 'Customer',
          rows: [
            { id: 'ada', name: 'Ada', createdAt: '2026-12-01T00:00:00Z' },
            { id: 'bea', name: 'Bea', createdAt: '2026-12-02T00:00:00Z' },
          ],
          references: {},
          filter: null,
          pathname: '/m/Customer',
          persistent: {},
          searchForm: { field: 'name', query: '', sort: '' },
          search: null,
        },
      } as never,
    });
    await tick();

    const table = container.querySelector(
      '[data-smrt-component="DataTable"] table',
    );
    assert(table);
    expect(table.querySelector('th[aria-sort]')).toBeNull();
    expect(container.querySelector('header')?.textContent).toContain(
      '2 records',
    );
    expect(container.textContent).not.toContain(
      'Browse shows up to 500 records.',
    );
    expect(table.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Customer/bea',
    );
    table
      .querySelector('th button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
    expect(table.querySelector('tbody a')?.getAttribute('href')).toBe(
      '/m/Customer/ada',
    );
    expect(
      table.querySelector('th[aria-sort="ascending"]')?.textContent,
    ).toContain('Name');
    expect(navigation.goto).not.toHaveBeenCalled();
  });
});

it('directs empty transaction-owned line lists to the parent instead of offering standalone entry', async () => {
  component = mount(ModelPage, {
    target: container,
    props: {
      data: {
        description: description('live'),
        model: 'Customer',
        parentEntryOnly: true,
        rows: [],
        references: {},
      },
    } as never,
  });
  await tick();
  expect(container.querySelector('a[href="/m/Customer/new"]')).toBeNull();
  expect(container.textContent).toContain('Add items from the parent record');
});

it('changes and resets visible fields without losing the record link or row actions', async () => {
  const app = description('live');
  app.models.Customer.fields = {
    name: { type: 'text' },
    company: { type: 'text' },
    address: { type: 'text' },
    email: { type: 'text' },
    phone: { type: 'text' },
    notes: { type: 'text' },
    secret: { type: 'text', hidden: true },
    metadata: { type: 'json' },
  };
  const props = {
    data: {
      description: app,
      model: 'Customer',
      rows: [
        { id: 'ada', name: 'Ada', company: 'Example', notes: 'Wholesale' },
      ],
      references: {},
    },
  } as never;
  component = mount(ModelPage, { target: container, props });
  await tick();

  const trigger = () => {
    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    );
    assert(button);
    return button;
  };
  const checkbox = (field: string) =>
    [...container.querySelectorAll('label')]
      .find(
        (label) =>
          label.querySelector('[data-smrt-part=label]')?.textContent === field,
      )
      ?.querySelector('input');
  const header = (name: string) =>
    container.querySelector(`th[data-column-id="${name}"]`);
  expect(header('notes')).toBeNull();
  trigger().click();
  await tick();
  const menu = container.querySelector('[role="dialog"][aria-label="Fields"]');
  assert(menu);
  await vi.waitFor(() => expect(document.activeElement).toBe(menu));
  expect(checkbox('Name')?.checked).toBe(true);
  expect(checkbox('Notes')?.checked).toBe(false);
  expect(checkbox('Secret')).toBeUndefined();
  expect(checkbox('Metadata')).toBeUndefined();

  checkbox('Name')?.click();
  checkbox('Notes')?.click();
  await tick();
  expect(header('name')).toBeNull();
  expect(header('notes')).not.toBeNull();
  expect(container.querySelector('td a')?.getAttribute('href')).toBe(
    '/m/Customer/ada',
  );
  expect(
    container
      .querySelector('[data-column-id="$actions"] button')
      ?.getAttribute('aria-label'),
  ).toBe('Delete Ada');

  checkbox('Notes')?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  await tick();
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger());

  await unmount(component);
  component = mount(ModelPage, { target: container, props });
  await tick();
  expect(header('name')).toBeNull();
  expect(header('notes')).not.toBeNull();
  trigger().click();
  await tick();
  const reset = [
    ...container.querySelectorAll<HTMLButtonElement>('button'),
  ].find((button) => button.textContent?.trim() === 'Reset fields');
  assert(reset);
  reset.click();
  await tick();
  expect(checkbox('Name')?.checked).toBe(true);
  expect(checkbox('Notes')?.checked).toBe(false);
  expect(header('name')).not.toBeNull();
  expect(header('notes')).toBeNull();
});

it.each([
  [
    'Invoice',
    'invoice',
    'customer',
    'Customer',
    'INV-0001',
    'INV-0002',
    'Juniper Kitchen',
    'Fieldstone Grocer',
  ],
  [
    'PurchaseOrder',
    'purchase-order',
    'supplier',
    'Supplier',
    'PO-0001',
    'PO-0002',
    'North Farm Supply',
    'South Farm Supply',
  ],
] as const)('renders %s counterparty, number, and status in one recognizable link', async (model, kind, field, label, firstNumber, secondNumber, firstName, secondName) => {
  const app = description('live');
  app.models[model] = {
    ...app.models.Customer,
    label: model === 'Invoice' ? 'Invoices' : 'Purchase Orders',
    titleField: 'number',
    fields: {
      [field]: { type: 'reference', ref: label, label },
      number: { type: 'text', label: 'Number' },
      status: { type: 'choice', label: 'Status', choices: ['Draft', 'Issued'] },
    },
    ownFields: [field, 'number', 'status'],
  };
  app.transactions = [
    {
      model,
      kind,
      header: { counterparty: field, reference: 'number', status: 'status' },
      lines: {
        model: `${model}Line`,
        parentField: 'document',
        subject: 'description',
        quantity: 'quantity',
        unitPrice: 'unitPrice',
      },
    },
  ];
  component = mount(ModelPage, {
    target: container,
    props: {
      data: {
        description: app,
        model,
        rows: [
          { id: 'one', number: firstNumber, status: 'Issued' },
          { id: 'two', number: secondNumber, status: 'Issued' },
          { id: 'draft', status: 'Draft' },
          { id: 'private', [field]: 'private-party-id', status: 'Draft' },
        ],
        references: {},
        counterpartyLabels: {
          one: firstName,
          two: secondName,
          draft: 'Actual draft party',
        },
        lockedIds: ['one', 'two'],
        pathname: `/m/${model}`,
        persistent: {},
      },
    } as never,
  });
  await tick();
  const link = (id: string) =>
    container.querySelector(
      `.smrt-app-shell-transaction-rows__root a[href="/m/${model}/${id}"]`,
    );
  const title = (id: string) => link(id)?.querySelector('strong')?.textContent;
  expect(title('one')).toBe(firstName);
  expect(title('two')).toBe(secondName);
  expect(title('draft')).toBe('Actual draft party');
  expect(title('private')).toBe('—');
  expect(container.textContent).not.toContain('private-party-id');
  expect(link('one')?.textContent).toContain(firstNumber);
  expect(link('two')?.textContent).toContain(secondNumber);
  expect(link('one')?.textContent).toContain('Issued');
  expect(link('draft')?.textContent).toContain('Draft');
});

describe('record delete by copy', () => {
  it.each([
    'live',
    'draft',
  ] as const)('handles the %s response and tells the owner what happens', async (target) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              target === 'draft'
                ? { deleted: 'row' }
                : {
                    status: 'pending_approval',
                    approvalId: 'delete',
                    summary: 'Delete customer',
                    preview: {},
                  },
            ),
            { status: target === 'draft' ? 200 : 202 },
          ),
      ),
    );
    component = mount(RecordList, {
      target: container,
      props: {
        model: 'Customer',
        description: description(target),
        rows: [{ id: 'row', name: 'Anna' }],
      },
    });
    await tick();
    container.querySelector<HTMLButtonElement>('td button')?.click();
    await tick();
    const dialog = container.querySelector('dialog');
    expect(dialog?.textContent).toContain(
      target === 'draft'
        ? 'Your live record stays unchanged'
        : 'stays until you approve it',
    );
    dialog?.querySelectorAll<HTMLButtonElement>('button')[1]?.click();
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `/api/shell/records/Customer/row?target=${target}`,
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
    if (target === 'draft')
      await vi.waitFor(() =>
        expect(navigation.invalidate).toHaveBeenCalledWith('smrt:records'),
      );
    else
      await vi.waitFor(() =>
        expect(container.textContent).toContain('Waiting for your approval'),
      );
  });
});

it('formats only recognized count units in transaction item previews', async () => {
  const previews = [
    ['Eggs', 5, 'dozen', 'Eggs · 5 dozen'],
    ['Lettuce', 16, 'head', 'Lettuce · 16 heads'],
    ['Apples', 8, 'each', 'Apples · 8 each'],
    ['Chard', 1, 'heads', 'Chard · 1 head'],
    ['Beans', 2, 'bag', 'Beans · 2 bags'],
    ['Carrots', 3, 'bunch', 'Carrots · 3 bunches'],
    ['Mint', 4, 'small head tray', '4 × Mint · small head tray'],
  ] as const;
  component = mount(TransactionRows, {
    target: container,
    props: {
      label: 'Sales',
      page: 1,
      total: previews.length,
      extraHeadings: [],
      rows: previews.map(([subject, quantity, unit], index) => ({
        id: String(index),
        href: `/m/Sale/${index}`,
        title: subject,
        date: '',
        amount: '',
        details: [],
        item: { subject, quantity, unit, additional: 0 },
      })),
    },
  });
  await tick();

  expect(
    [
      ...container.querySelectorAll(
        'ul li a .smrt-app-shell-transaction-rows__item',
      ),
    ].map((item) => item.textContent?.trim()),
  ).toEqual(previews.map(([, , , expected]) => expected));
});
