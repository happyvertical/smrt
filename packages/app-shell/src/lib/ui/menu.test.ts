import { describe, expect, it } from 'vitest';
import { buildMenu, modelNavigation, userMenuItems } from './menu.ts';
import type { Description, ModelInfo } from './types.ts';

const model = (label: string) => ({ label }) as ModelInfo;

describe('menu', () => {
  it('has home and a model entry each, nothing else', () => {
    const items = buildMenu({
      models: { Chore: model('Chores'), 'A B': model('') },
    });
    expect(items.map((i) => i.label)).toEqual(['Home', 'Chores', 'A B']);
    expect(items[2].href).toBe('/m/A%20B');
  });

  it('keeps ordinary supporting models and omits internal models from both lists', () => {
    const description = {
      models: {
        Asset: model('Assets'),
        Service: model('Service'),
        Contact: model('Contacts'),
        SaleItem: model('Sale items'),
        SalesSource: model('Workbook sales source'),
      },
      experience: {
        title: 'Operations',
        navigation: [
          { model: 'Contact', visible: true },
          { model: 'Service', visible: false },
          { model: 'Missing', visible: true },
          { model: 'SaleItem', visible: false, internal: true as const },
          { model: 'SalesSource', visible: false, internal: true as const },
        ],
        tasks: [],
      },
    };
    expect(buildMenu(description).map((item) => item.href)).toEqual([
      '/',
      '/m/Contact',
      '/m/Asset',
    ]);
    expect(modelNavigation(description).secondary).toEqual(['Service']);
  });

  it('uses bound transaction, stock, and report icons with readable labels', () => {
    const items = buildMenu({
      models: {
        Ledger: model('Sales'),
        RackCount: model('Inventory'),
        Demand: model('Orders'),
        Payable: model('Invoices'),
        Supply: model('Purchase orders'),
      },
      salePosting: {
        sale: { model: 'Ledger', gross: 'gross', request: 'request' },
        stock: { model: 'RackCount', onHand: 'count' },
        line: {
          model: 'Entry',
          sale: 'ledger',
          product: 'item',
          quantity: 'quantity',
          unitPrice: 'price',
        },
      },
      transactions: (
        [
          ['Ledger', 'sale'],
          ['Demand', 'order'],
          ['Payable', 'invoice'],
          ['Supply', 'purchase-order'],
        ] as const
      ).map(([model, kind]) => ({
        model,
        kind,
        header: {},
        lines: {
          model: 'Entry',
          parentField: 'ledger',
          subject: 'item',
          quantity: 'quantity',
          unitPrice: 'price',
        },
      })),
      reports: {
        revenue: { label: 'Sales revenue' } as NonNullable<
          Description['reports']
        >[string],
      },
    });
    expect(items.map(({ label, icon }) => [label, icon])).toEqual([
      ['Home', 'home'],
      ['Sales', 'receipt'],
      ['Inventory', 'package'],
      ['Orders', 'shoppingCart'],
      ['Invoices', 'fileText'],
      ['Purchase orders', 'clipboard'],
      ['Reports', 'chart'],
    ]);
    expect(items.at(-1)).toMatchObject({ href: '/reports', icon: 'chart' });
    expect(items.at(-1)?.children).toBeUndefined();
  });

  it('keeps implicit transaction lines out of the rail while honouring a deliberate browse task', () => {
    const description = {
      models: { Sale: model('Sales'), SaleLine: model('Sale lines') },
      transactions: [
        {
          kind: 'sale' as const,
          model: 'Sale',
          header: {},
          lines: {
            model: 'SaleLine',
            parentField: 'sale',
            subject: 'product',
            quantity: 'qty',
            unitPrice: 'price',
          },
        },
      ],
      experience: {
        title: 'Sales',
        navigation: [{ model: 'SaleLine', visible: true }],
        tasks: [],
      },
    };
    expect(modelNavigation(description).primary).toEqual(['Sale']);
    expect(
      modelNavigation({
        ...description,
        experience: {
          ...description.experience,
          tasks: [
            {
              id: 'audit-items',
              kind: 'browse',
              model: 'SaleLine',
              label: 'Audit sale items',
            },
          ],
        },
      }).primary,
    ).toContain('SaleLine');
  });

  it('keeps Approvals and History out of the side menu', () => {
    const ids = buildMenu({ models: {} }).map((i) => i.id);
    expect(ids).toEqual(['home']);
    expect(buildMenu(null).map((i) => i.id)).toEqual(['home']);
  });
});

describe('user menu', () => {
  it('lists Approvals then History', () => {
    expect(userMenuItems(0).map((i) => [i.label, i.href])).toEqual([
      ['Approvals', '/approvals'],
      ['History', '/history'],
      ['New from template', '/templates'],
      ['Import workbook', '/import'],
    ]);
  });

  it('badges approvals only when something is pending', () => {
    expect(userMenuItems(0)[0].badge).toBeNull();
    expect(userMenuItems(-2)[0].badge).toBeNull();
    const some = userMenuItems(3)[0];
    expect(some.badge).toBe(3);
    expect(some.badgeLabel).toBe('3 waiting for your decision');
    expect(userMenuItems(3)[1].badge).toBeNull();
  });

  it('offers Needs your attention first, with its count, only when asked', () => {
    expect(userMenuItems(0).map((i) => i.id)).toEqual([
      'approvals',
      'history',
      'templates',
      'import',
    ]);
    const some = userMenuItems(0, { attention: 4 });
    expect(some.map((i) => i.id)).toEqual([
      'attention',
      'approvals',
      'history',
      'templates',
      'import',
    ]);
    expect(some[0]).toMatchObject({ href: '/attention', badge: 4 });
    expect(some[0].badgeLabel).toBe('Waiting for you: 4');
    // unreadable queue: the entry stays, with no count
    expect(userMenuItems(0, { attention: null })[0].badge).toBeNull();
  });

  it('offers Help last, only for a product with a manual', () => {
    expect(userMenuItems(0).some((i) => i.id === 'help')).toBe(false);
    const items = userMenuItems(0, { help: true });
    expect(items.at(-1)).toMatchObject({ id: 'help', href: '/help' });
  });
});
