// The record page: title, read view, singular labels, select labels, related
// empty state and table wrapping (jsdom).
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FieldInput from '../lib/components/FieldInput.svelte';
import RecordList from '../lib/components/RecordList.svelte';
import { fieldSpec } from '../lib/ui/fields.ts';
import { TAB_ROWS } from '../lib/ui/related.ts';
import type { Description, RecordRow } from '../lib/ui/types.ts';
import { page as currentPage } from '../test/app-state.ts';
import { description } from '../test/draft-fixtures.ts';
import RecordPage from './m/[model]/[id]/+page.svelte';
import NewPage from './m/[model]/new/+page.svelte';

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
  vi.unstubAllGlobals();
  currentPage.url = new URL('http://localhost/');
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
  it('links an approved transaction to print preview and keeps the record fields reachable', async () => {
    currentPage.url = new URL('http://localhost/m/Order/o1?lang=en');
    page({
      model: 'Order',
      record: { id: 'o1', customer: ada.id },
      references: { Customer: [ada] },
      related: [],
      relatedReferences: {},
      transaction: {
        model: 'Order',
        id: 'o1',
        title: 'Order',
        kind: 'order',
        header: { reference: 'ORD-101', status: 'Open' },
        lines: [],
        totals: {},
        issues: [],
        printable: false,
      },
    });
    await tick();
    expect(container.querySelector('h1')?.textContent).toBe('ORD-101');
    const preview = container.querySelector(
      'a[href="/m/Order/o1/print?lang=en"]',
    );
    expect(preview?.textContent).toBe('Print preview');
    expect(container.querySelector('details summary')?.textContent).toBe(
      'Record fields',
    );
  });

  it.each([
    { role: 'owner', lines: [], canRead: true, canCreate: true },
    {
      role: 'staff with create',
      lines: [{ id: 'line1', subject: 'Feed' }],
      canRead: true,
      canCreate: true,
    },
    {
      role: 'read-only staff',
      lines: [{ id: 'line1', subject: 'Feed' }],
      canRead: true,
      canCreate: false,
    },
    {
      role: 'staff without line access',
      lines: [],
      canRead: false,
      canCreate: false,
    },
    {
      role: 'staff with a stale line grant',
      lines: [],
      canRead: false,
      canCreate: false,
      staleRelation: true,
    },
  ])('retains authorized line links for $role', async ({
    role,
    lines,
    canRead,
    canCreate,
    staleRelation = false,
  }) => {
    const d = shop();
    if (canRead || staleRelation) {
      d.models.OrderLine = {
        ...d.models.Customer,
        label: 'Order lines',
        fields: { order: { type: 'reference', ref: 'Order' } },
      };
    }
    if (role !== 'owner') {
      d.staff = true;
      d.access = {
        Order: { read: true, create: false, update: false },
        OrderLine: { read: canRead, create: canCreate, update: false },
      };
    }
    page({
      description: d,
      model: 'Order',
      record: { id: 'o1' },
      references: {},
      related: [],
      relatedReferences: {},
      transaction: {
        model: 'Order',
        id: 'o1',
        title: 'Order',
        kind: 'order',
        header: {},
        lines,
        totals: {},
        issues: canRead ? [] : ['lines-unavailable'],
        printable: false,
        lineRelationKey:
          canRead || staleRelation ? 'OrderLine.order' : undefined,
      },
    });
    await tick();
    expect(
      container.querySelectorAll('a[href="/m/OrderLine/new?with=order%3Ao1"]'),
    ).toHaveLength(canCreate ? 1 : 0);
    expect(
      container.querySelectorAll('a[href="/m/OrderLine?where=order%3Ao1"]'),
    ).toHaveLength(canRead ? 1 : 0);
    expect(container.querySelectorAll('table')).toHaveLength(
      lines.length ? 1 : 0,
    );
    expect(container.querySelector('[data-smrt-part="related"]')).toBeNull();
  });

  it.each([
    false,
    true,
  ])('keeps the 501-line fallback links within staff create grant %s', async (create) => {
    const d = shop();
    d.models.OrderLine = {
      ...d.models.Customer,
      label: 'Order lines',
      fields: {
        name: { type: 'text' },
        order: { type: 'reference', ref: 'Order' },
      },
    };
    d.staff = true;
    d.access = {
      Order: { read: true, create: false, update: false },
      OrderLine: { read: true, create, update: false },
    };
    const lines = Array.from({ length: 501 }, (_, index) => ({
      id: `line${index}`,
      name: `Item ${index}`,
      order: 'o1',
    }));
    page({
      description: d,
      model: 'Order',
      record: { id: 'o1' },
      references: {},
      related: [
        {
          key: 'OrderLine.order',
          total: lines.length,
          truncated: false,
          records: lines.slice(0, TAB_ROWS),
        },
      ],
      relatedReferences: {},
      transaction: {
        model: 'Order',
        id: 'o1',
        title: 'Order',
        kind: 'order',
        header: {},
        lines: [],
        totals: {},
        issues: ['too-many-lines'],
        printable: false,
      },
    });
    await tick();
    const fallback = container.querySelector('[data-smrt-part="related"]');
    expect(fallback?.querySelectorAll('tbody tr')).toHaveLength(TAB_ROWS);
    expect(fallback?.textContent).toContain('501');
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(
      container.querySelectorAll('a[href="/m/OrderLine/new?with=order%3Ao1"]'),
    ).toHaveLength(create ? 1 : 0);
    expect(
      container.querySelectorAll('a[href="/m/OrderLine?where=order%3Ao1"]'),
    ).toHaveLength(1);
  });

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
    expect(container.querySelector('a[href$="/print"]')).toBeNull();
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

describe('singular buttons and select labels', () => {
  it('uses a singular list action and the full create-page heading', async () => {
    const d = shop();
    component = mount(RecordList, {
      target: container,
      props: { model: 'Order', description: d, rows: [] },
    });
    await tick();
    expect(container.textContent).toContain('New order');
    expect(container.textContent).not.toContain('New orders');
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
