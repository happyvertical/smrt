// Related records on the record page (jsdom): columns, order, empty state,
// singular Add, and table wrapping.
import { readFileSync } from 'node:fs';
import { createI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RelatedRecordsHarness from '../i18n/__tests__/RelatedRecordsHarness.svelte';
import { messageCatalog } from '../i18n/catalog.js';
import RecordList from '../lib/components/RecordList.svelte';
import RelatedRecords from '../lib/components/RelatedRecords.svelte';
import {
  internalWorkbookSources,
  type RelatedData,
} from '../lib/ui/related.ts';
import type { Description, RecordRow } from '../lib/ui/types.ts';
import { description } from '../test/draft-fixtures.ts';

vi.mock('$app/navigation', () => ({
  invalidate: vi.fn(async () => {}),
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
});

function shop(): Description {
  const d = description('live');
  d.models = {
    Customer: {
      ...d.models.Customer,
      label: 'Customers',
      fields: { name: { type: 'text' } },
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
const ada: RecordRow = { id: 'c1', name: 'Ada Lovelace' };
const orders: RecordRow[] = [
  {
    id: 'o1',
    number: 'O-1',
    customer: 'c1',
    placed: '2026-01-05',
    total: 2800,
    status: 'open',
  },
  {
    id: 'o2',
    number: 'O-2',
    customer: 'c1',
    placed: '2026-03-05',
    total: 1500,
    status: 'paid',
  },
];

function related(
  records: RecordRow[],
  options: {
    store?: I18nStore;
    description?: Description;
    others?: RelatedData[];
    editableBoundLine?: boolean;
    internalWorkbookSourceModels?: string[];
  } = {},
) {
  const props = {
    model: 'Customer',
    description: options.description ?? shop(),
    record: ada,
    internalWorkbookSourceModels: options.internalWorkbookSourceModels,
    ...(options.editableBoundLine
      ? {
          parentEntryOnlyModels: ['Order'],
          editableLineRelations: ['Order.customer'],
        }
      : {}),
    related: [
      {
        key: 'Order.customer',
        total: records.length,
        truncated: false,
        records,
      },
      ...(options.others ?? []),
    ],
  };
  component = options.store
    ? mount(RelatedRecordsHarness, {
        target: container,
        props: { ...props, store: options.store },
      })
    : mount(RelatedRecords, { target: container, props });
}

describe('related records', () => {
  it.each([
    { internal: true, workbook: true, editableBoundLine: false, add: false },
    { internal: false, workbook: true, editableBoundLine: false, add: true },
    { internal: true, workbook: false, editableBoundLine: false, add: true },
    { internal: true, workbook: true, editableBoundLine: true, add: true },
  ])('gates only the generic add for internal workbook sources ($internal/$workbook/$editableBoundLine)', async ({
    internal,
    workbook,
    editableBoundLine,
    add,
  }) => {
    const info = shop();
    info.experience = {
      title: 'Customer documents',
      navigation: [
        {
          model: 'Order',
          visible: false,
          ...(internal ? { internal: true } : {}),
        },
      ],
      tasks: [],
    };
    const fields = {
      ...info.models.Order.fields,
      ...(workbook
        ? {
            workbookRow: { type: 'integer' as const, hidden: true },
            workbookLookup: { type: 'text' as const, hidden: true },
          }
        : {}),
    };
    expect(info.models.Order.fields.workbookRow).toBeUndefined();
    related(orders, {
      description: info,
      editableBoundLine,
      internalWorkbookSourceModels: internalWorkbookSources(
        {
          models: { Order: { fields } },
          experience: info.experience,
        },
        info.models,
      ),
    });
    await tick();
    const actions = [...container.querySelectorAll('a')];
    expect(actions.some((a) => a.textContent?.trim() === 'Add order')).toBe(
      add,
    );
    expect(actions.some((a) => a.getAttribute('href') === '/m/Order/o1')).toBe(
      true,
    );
  });

  it('shows an actual related invoice reference or an unknown value, with usable links', async () => {
    const info = shop();
    info.models.Order.fields = {
      issuer: { type: 'text', label: 'Issuer' },
      ...info.models.Order.fields,
      number: { type: 'text', label: 'Invoice number' },
    };
    info.transactions = [
      {
        kind: 'invoice',
        model: 'Order',
        header: { reference: 'number' },
        lines: {
          model: 'OrderLine',
          parentField: 'invoice',
          subject: 'name',
          quantity: 'qty',
          unitPrice: 'price',
        },
      },
    ];
    related(
      [
        { ...orders[0], issuer: 'Bridgeleaf Farm Services', number: '' },
        { ...orders[1], issuer: 'Bridgeleaf Farm Services', number: 'INV-2' },
      ],
      { description: info },
    );
    await tick();
    expect(container.querySelector('th')?.textContent).toBe('Invoice number');
    const links = [...container.querySelectorAll('tbody td:first-child a')];
    expect(
      links.map((link) => [
        link.textContent?.trim(),
        link.getAttribute('href'),
      ]),
    ).toEqual([
      ['INV-2', '/m/Order/o2'],
      ['—', '/m/Order/o1'],
    ]);
  });

  it('identifies historical and newly posted sale items by product in the Sale details', async () => {
    const info = shop();
    const money = {
      type: 'money',
      money: { currency: 'CAD', scale: 2 },
    } as const;
    info.models = {
      Sale: {
        ...info.models.Order,
        className: 'Sale',
        label: 'Sales',
        fields: {},
      },
      SaleItem: {
        ...info.models.Order,
        className: 'SaleItem',
        label: 'Sale items',
        fields: {
          sale: { type: 'reference', ref: 'Sale' },
          unit: { type: 'text' },
          product: { type: 'reference', ref: 'Stock' },
          quantity: { type: 'number' },
          unitPrice: money,
          lineTotal: money,
        },
      },
      Stock: {
        ...info.models.Customer,
        className: 'Stock',
        label: 'Inventory',
      },
    };
    info.salePosting = {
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
    component = mount(RelatedRecords, {
      target: container,
      props: {
        model: 'Sale',
        description: info,
        record: { id: 'sale1' },
        related: [
          {
            key: 'SaleItem.sale',
            total: 2,
            truncated: false,
            records: [
              {
                id: 'historical',
                sale: 'sale1',
                unit: 'dozen',
                product: 'p1',
                quantity: 6,
                unitPrice: 750,
                lineTotal: 4500,
              },
              {
                id: 'posted',
                sale: 'sale1',
                product: 'p2',
                quantity: 2,
                unitPrice: 500,
                lineTotal: 1000,
              },
            ],
          },
        ],
        references: {
          Stock: [
            { id: 'p1', name: 'Pears' },
            { id: 'p2', name: 'Beans' },
          ],
        },
      },
    });
    await tick();
    expect(
      [...container.querySelectorAll('th')].map((cell) =>
        cell.textContent?.trim(),
      ),
    ).toEqual(['Product', 'Quantity', 'Unit price', 'Line total']);
    const links = [
      ...container.querySelectorAll<HTMLAnchorElement>(
        'tbody td:first-child a',
      ),
    ];
    expect(
      links.map((link) => [
        link.textContent?.trim(),
        link.getAttribute('href'),
      ]),
    ).toEqual([
      ['Pears', '/m/SaleItem/historical'],
      ['Beans', '/m/SaleItem/posted'],
    ]);
  });

  it('hides the link-back column, adds Total and Status, and sorts newest first', async () => {
    related(orders);
    await tick();
    const heads = [...container.querySelectorAll('th')].map((t) =>
      t.textContent?.trim(),
    );
    expect(heads).toEqual(['Number', 'Placed', 'Total', 'Status']);
    const firstCells = [
      ...container.querySelectorAll('tbody tr td:first-child'),
    ].map((t) => t.textContent?.trim());
    expect(firstCells).toEqual(['O-2', 'O-1']);
    expect(container.textContent).toContain('Add order');
    expect(container.textContent).not.toContain('Add orders');
  });

  it('says there are no orders yet, with a singular Add, instead of a lone More tab', async () => {
    related([]);
    await tick();
    const empty = container.querySelector('[data-smrt-part="empty"]');
    expect(empty?.textContent?.replace(/\s+/g, ' ')).toContain(
      'No Orders yet · Add order',
    );
    expect(
      [...container.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'More',
      ),
    ).toBe(false);
    expect(empty?.querySelector('a')?.getAttribute('href')).toBe(
      '/m/Order/new?with=customer%3Ac1',
    );
  });

  it.each([
    {
      label: 'VIP Orders',
      enInline: 'No VIP Orders yet · Add vip order',
      esInline: 'No hay VIP Orders todavía · Añadir vip order',
      enSentence: 'No VIP Orders for Ada Lovelace yet.',
      esSentence: 'No hay VIP Orders para Ada Lovelace todavía.',
    },
    {
      label: 'Pedidos',
      enInline: 'No Pedidos yet · Add pedido',
      esInline: 'No hay Pedidos todavía · Añadir pedido',
      enSentence: 'No Pedidos for Ada Lovelace yet.',
      esSentence: 'No hay Pedidos para Ada Lovelace todavía.',
    },
  ])('keeps inline and sentence punctuation across en/es/en with the host label $label', async (copy) => {
    const info = shop();
    info.models.Order.label = copy.label;
    info.models.Visit = {
      ...info.models.Customer,
      className: 'Visit',
      label: 'Visits',
      fields: {
        name: { type: 'text' },
        customer: { type: 'reference', ref: 'Customer' },
      },
    };
    const snapshot = (locale: string) => ({
      locale,
      messages: Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
    });
    const store = createI18nContext(snapshot('en'));
    related([], { store, description: info });
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
      await tick();
      const empty = container.querySelector('[data-smrt-part="empty"] li');
      expect(empty?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        locale === 'es' ? copy.esInline : copy.enInline,
      );
      expect(empty?.querySelector('a')?.getAttribute('href')).toBe(
        '/m/Order/new?with=customer%3Ac1',
      );
    }
    await unmount(component);
    container.replaceChildren();
    related([], {
      store,
      description: info,
      others: [
        {
          key: 'Visit.customer',
          total: 1,
          truncated: false,
          records: [{ id: 'v1', name: 'First visit', customer: 'c1' }],
        },
      ],
    });
    await tick();
    expect(container.querySelector('[role="tabpanel"]')?.textContent).toContain(
      'First visit',
    );
    container
      .querySelector<HTMLButtonElement>('[aria-haspopup="true"]')
      ?.click();
    await tick();
    container
      .querySelector<HTMLButtonElement>('[data-smrt-part="menu"] button')
      ?.click();
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
      await tick();
      expect(
        container
          .querySelector('[role="tabpanel"] [data-smrt-part="empty"]')
          ?.textContent?.trim(),
      ).toBe(locale === 'es' ? copy.esSentence : copy.enSentence);
      expect(info.models.Order.label).toBe(copy.label);
    }
    const spanish = snapshot('es');
    store.snapshot = {
      ...spanish,
      messages: {
        ...spanish.messages,
        'app_shell.related_records.empty_for': '{record} → {label}',
      },
    };
    await tick();
    expect(
      container
        .querySelector('[role="tabpanel"] [data-smrt-part="empty"]')
        ?.textContent?.trim(),
    ).toBe(`Ada Lovelace → ${copy.label}`);
  });

  it('sorts a model list by its main date, newest first', async () => {
    component = mount(RecordList, {
      target: container,
      props: {
        model: 'Order',
        description: shop(),
        rows: orders,
        references: { Customer: [ada] },
      },
    });
    await tick();
    const numbers = [
      ...container.querySelectorAll('tbody tr td:first-child'),
    ].map((t) => t.textContent?.trim());
    expect(numbers).toEqual(['O-2', 'O-1']);
  });

  it('lets table cells break only between words', () => {
    const css = readFileSync('src/lib/ui/ui.css', 'utf8');
    const cells =
      /\.smrt-app-shell__table th,\s*\.smrt-app-shell__table td \{[^}]*\}/.exec(
        css,
      );
    expect(cells?.[0]).toContain('overflow-wrap: normal');
    expect(cells?.[0]).toContain('word-break: normal');
  });
});
