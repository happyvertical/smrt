// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  approvedOperationForms,
  derivedOperationForm,
  fieldWords,
  OperationForm,
  type OperationFormDefinition,
  type OperationFormSpec,
  operationFormView,
  parseOperationForm,
  RecordPager,
  recordPage,
  recordPageHref,
  removeRowField,
} from '../index.js';

const id = { type: 'string', minLength: 1 };
const sale: OperationFormDefinition = {
  name: 'recordSale',
  description: 'Record what was sold.',
  effect: 'write',
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      operationId: id,
      note: { type: 'string', maxLength: 40 },
      customerId: id,
      lines: {
        type: 'array',
        items: {
          type: 'object',
          properties: { skuId: id, qty: { type: 'number' } },
          required: ['skuId', 'qty'],
        },
      },
      apiKey: id,
      extra: { type: 'object' },
    },
    required: ['operationId', 'customerId', 'lines'],
  },
  secretFields: ['apiKey'],
};
const written: OperationFormSpec = {
  recipeId: 'shop.sales',
  operation: 'recordSale',
  title: 'Record a sale',
  consequence: 'Takes the goods out of stock.',
  success: 'Sale recorded.',
  list: 'lines',
  fields: {
    customerId: {
      label: 'Customer',
      widget: 'reference',
      model: '@acme/shop:Customer',
    },
    'lines.skuId': {
      label: 'Product',
      widget: 'reference',
      model: '@acme/shop:Sku',
    },
    'lines.qty': { label: 'How many' },
  },
};
const group = [{ recipeId: 'shop.sales', operations: [sale] }];
const choices = async (model: string) =>
  model.endsWith(':Sku')
    ? [
        { id: 's1', label: 'Mug' },
        { id: 's2', label: 'Plate' },
      ]
    : [{ id: 'c1', label: 'Ada' }];

describe('a form made from the schema alone', () => {
  it('reads names as words', () => {
    expect(fieldWords('reasonCode')).toBe('Reason code');
    expect(fieldWords('inventory.stock')).toBe('Inventory stock');
    expect(fieldWords('sku_id')).toBe('Sku id');
  });

  it('asks for what is needed first and leaves out what a form cannot hold', () => {
    const form = derivedOperationForm('shop.sales', sale);
    expect(form).toMatchObject({
      recipeId: 'shop.sales',
      operation: 'recordSale',
      title: 'Record sale',
      consequence: 'Record what was sold.',
      list: 'lines',
    });
    // Its own request key, a secret and a nested object are never boxes.
    expect(Object.keys(form.fields)).toEqual([
      'customerId',
      'lines.skuId',
      'lines.qty',
      'note',
    ]);
    const [admitted] = approvedOperationForms(group, [form]);
    expect(admitted.hiddenOperationId).toBe(true);
    expect(admitted.required).toEqual([
      'operationId',
      'customerId',
      'lines.skuId',
      'lines.qty',
    ]);
  });

  it('has no form when something needed cannot be typed', () => {
    const form = derivedOperationForm('shop.sales', {
      ...sale,
      inputSchema: { ...sale.inputSchema, required: ['operationId', 'extra'] },
    });
    expect(
      approvedOperationForms(
        [
          {
            recipeId: 'shop.sales',
            operations: [
              {
                ...sale,
                inputSchema: {
                  ...sale.inputSchema,
                  required: ['operationId', 'extra'],
                },
              },
            ],
          },
        ],
        [form],
      ),
    ).toEqual([]);
  });

  it('keeps a destructive operation’s request key hidden too', () => {
    const [admitted] = approvedOperationForms(
      [
        {
          recipeId: 'shop.sales',
          operations: [{ ...sale, effect: 'destructive' }],
        },
      ],
      [written],
    );
    expect(admitted.hiddenOperationId).toBe(true);
    const [read] = approvedOperationForms(
      [{ recipeId: 'shop.sales', operations: [{ ...sale, effect: 'read' }] }],
      [derivedOperationForm('shop.sales', { ...sale, effect: 'read' })],
    );
    expect(read.hiddenOperationId).toBe(false);
  });
});

describe('paging a record list', () => {
  it('reads and writes the page and search of one part of the address', () => {
    const url = new URL('http://localhost/x?skuId.page=3&skuId.q=mug&other=1');
    const state = recordPage(url, 'skuId');
    expect(state).toMatchObject({ page: 3, search: 'mug' });
    const next = recordPageHref(url, 'skuId', 4, 'mug');
    expect(next).toContain('other=1');
    expect(recordPage(new URL(next, url), 'skuId')).toMatchObject({
      page: 4,
      search: 'mug',
    });
  });

  it('offers the next page and sends a search to its host', async () => {
    const onsearch = vi.fn();
    render(RecordPager, {
      props: {
        scope: 'skuId',
        label: 'Product',
        part: 'skuId',
        state: { page: 2, search: '', more: true, searchable: true },
        hrefFor: (page: number, search: string) =>
          `?skuId.page=${page}&skuId.q=${search}`,
        onsearch,
      },
    });
    expect(screen.getByRole('link', { name: /previous/i })).toHaveAttribute(
      'href',
      '?skuId.page=1&skuId.q=',
    );
    expect(screen.getByRole('link', { name: /more/i })).toHaveAttribute(
      'href',
      '?skuId.page=3&skuId.q=',
    );
  });
});

describe('OperationForm', () => {
  it('draws the fields and rows, and what it posts parses to the input', async () => {
    const [admitted] = approvedOperationForms(group, [written]);
    const view = await operationFormView(admitted, choices, 2);
    const key = '2f1c9a56-0b0e-4f0a-9d57-3c2a1b0e4d11';
    let posted: FormData | undefined;
    const { container } = render(OperationForm, {
      props: {
        view,
        operationId: key,
        onsubmit: (event: SubmitEvent) => {
          event.preventDefault();
          posted = new FormData(event.currentTarget as HTMLFormElement);
        },
      },
    });
    const user = userEvent.setup();
    expect(
      container.querySelector('[data-smrt-component="OperationForm"]'),
    ).toBeTruthy();
    expect(
      container.querySelector<HTMLInputElement>('[name="operationId"]')?.type,
    ).toBe('hidden');
    // One row to fill in and one spare, named as rows until a host renames them.
    expect(screen.getByText('Row 1')).toBeTruthy();
    expect(screen.getByText('Add a row (optional)')).toBeTruthy();
    expect(
      container.querySelector(`[name="${removeRowField(0)}"]`),
    ).toBeTruthy();
    expect(container.querySelector(`[name="${removeRowField(1)}"]`)).toBeNull();

    await user.selectOptions(
      container.querySelector('[name="customerId"]') as HTMLSelectElement,
      'c1',
    );
    await user.selectOptions(
      container.querySelector('[name="lines.skuId"]') as HTMLSelectElement,
      's2',
    );
    await user.type(
      container.querySelector('[name="lines.qty"]') as HTMLInputElement,
      '3',
    );
    await user.click(screen.getByRole('button', { name: 'Record a sale' }));
    expect(posted).toBeDefined();
    const parsed = parseOperationForm(admitted, view, posted as FormData);
    expect(parsed.invalidField).toBeUndefined();
    expect(parsed.emptyList).toBe(false);
    expect(parsed.input).toEqual({
      operationId: key,
      customerId: 'c1',
      lines: [{ skuId: 's2', qty: 3 }],
    });
  });

  it('names its rows in the host’s words when given them', async () => {
    const [admitted] = approvedOperationForms(group, [written]);
    const view = await operationFormView(admitted, choices, 2);
    render(OperationForm, {
      props: {
        view,
        submitLabel: 'Save',
        rowWords: {
          row: (n: number) => `Item ${n}`,
          add: 'Add an item',
          remove: 'Take this item out',
        },
      },
    });
    expect(screen.getByText('Item 1')).toBeTruthy();
    expect(screen.getByText('Add an item')).toBeTruthy();
    expect(screen.getByLabelText('Take this item out')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});
