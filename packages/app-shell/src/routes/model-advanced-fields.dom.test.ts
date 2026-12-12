import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { description } from '../test/draft-fixtures.ts';
import ModelPage from './m/[model]/+page.svelte';

it.each([
  false,
  true,
])('keeps field types and available formulas under the record list (staff: %s)', async (staff) => {
  const app = description('live');
  if (staff) {
    app.staff = true;
    app.access = { Customer: { read: true, create: false, update: false } };
  }
  app.models.Customer = {
    ...app.models.Customer,
    fields: {
      name: { type: 'text' },
      quantity: { type: 'integer', label: 'Quantity' },
      price: { type: 'money', label: 'Price' },
      total: {
        type: 'money',
        label: 'Total',
        calculated: staff
          ? ({} as never)
          : { op: 'mul', left: { col: 'quantity' }, right: { col: 'price' } },
      },
    },
  };
  const container = document.createElement('div');
  const component = mount(ModelPage, {
    target: container,
    props: {
      data: {
        description: app,
        model: 'Customer',
        rows: [
          { id: 'c1', name: 'Acme', quantity: 2, price: 1250, total: 2500 },
        ],
        references: {},
        filter: null,
      },
    } as never,
  });
  try {
    await tick();
    const record = container.querySelector('tbody a');
    const fields = container.querySelector('details');
    expect(record?.textContent?.trim()).toBe('Acme');
    expect(record?.getAttribute('href')).toBe('/m/Customer/c1');
    if (!record || !fields) throw new Error('Missing record or field details');
    expect(record.compareDocumentPosition(fields)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(fields.querySelector('summary')?.textContent).toBe(
      'Advanced fields',
    );
    expect(fields.open).toBe(false);
    expect(fields.textContent).toContain('integer');
    expect(fields.textContent).toContain('Total calculated');
    expect(fields.textContent?.includes('Quantity × Price')).toBe(!staff);
    expect(container.querySelector('header a') !== null).toBe(!staff);
    expect(container.querySelector('tbody button') !== null).toBe(!staff);
  } finally {
    await unmount(component);
  }
});
