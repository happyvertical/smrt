import { expect, it } from 'vitest';
import {
  appModelFor,
  newRequestKey,
  operationForm,
  operationHref,
  operationTitle,
  type PackageOperationView,
  resultLines,
} from './operation-forms.ts';

const models = {
  Item: { extends: '@acme/catalog:Sku', label: 'Items' },
  Place: { extends: '@acme/stock:StockLocation', label: 'Places' },
  Note: { extends: null, label: 'Notes' },
};
const id = { type: 'string', minLength: 1 };
const receive: PackageOperationView = {
  recipe: 'stock.basic',
  name: 'postReceipt',
  description: 'Receive stock.',
  effect: 'write',
  inputSchema: {
    type: 'object',
    properties: {
      operationId: id,
      note: { type: 'string' },
      skuId: id,
      locationId: id,
      effectiveAt: { type: 'string' },
      qty: { type: 'number' },
    },
    required: ['operationId', 'skuId', 'locationId', 'qty'],
  },
};

it('makes a form from the schema alone, needed fields first', () => {
  const made = operationForm(receive, models);
  expect(made?.hiddenOperationId).toBe(true);
  expect(Object.keys(made?.form.fields ?? {})).toEqual([
    'skuId',
    'locationId',
    'qty',
    'note',
    'effectiveAt',
  ]);
  expect(made?.form.fields).toMatchObject({
    // `<thing>Id` picks from the app's list of that thing, under its name.
    skuId: { widget: 'reference', model: '@acme/catalog:Sku', label: 'Items' },
    locationId: {
      widget: 'reference',
      model: '@acme/stock:StockLocation',
      label: 'Places',
    },
    effectiveAt: { widget: 'date', label: 'Effective' },
    qty: { label: 'Qty' },
  });
  expect(operationTitle(receive)).toBe('Post receipt');
  expect(operationHref('stock.basic', 'postReceipt')).toBe(
    '/actions/stock.basic/postReceipt',
  );
});

it('leaves an id it cannot place as a plain box', () => {
  const made = operationForm(receive, {
    ...models,
    Other: { extends: '@acme/other:WarehouseLocation', label: 'Other' },
  });
  // Two lists could be "location": neither is guessed.
  expect(made?.form.fields.locationId.widget).toBeUndefined();
  expect(operationForm(receive, {})?.form.fields.skuId.widget).toBeUndefined();
});

it('uses the form a package wrote, where the app has the lists it names', () => {
  const written = {
    recipeId: 'stock.basic',
    operation: 'postReceipt',
    title: 'Receive stock',
    consequence: 'Adds to what you hold.',
    success: 'Stock received.',
    fields: {
      skuId: {
        label: 'Product',
        widget: 'reference' as const,
        model: '@acme/catalog:Sku',
      },
      locationId: {
        label: 'Where',
        widget: 'reference' as const,
        model: '@acme/elsewhere:Depot',
      },
      qty: { label: 'How many' },
    },
  };
  const info = { ...receive, form: written };
  const made = operationForm(info, models);
  expect(made?.form.title).toBe('Receive stock');
  expect(Object.keys(made?.form.fields ?? {})).toEqual([
    'skuId',
    'locationId',
    'qty',
  ]);
  expect(made?.form.fields.skuId).toMatchObject({ widget: 'reference' });
  // No list of depots in this app: the id is typed, under the package's label.
  expect(made?.form.fields.locationId).toEqual({ label: 'Where' });
  expect(operationTitle(info)).toBe('Receive stock');
  // A written form that leaves out something needed is not used.
  const { qty: _qty, ...short } = written.fields;
  expect(
    Object.keys(
      operationForm({ ...receive, form: { ...written, fields: short } }, models)
        ?.form.fields ?? {},
    ),
  ).toContain('note');
});

it('has no form for an input a form cannot hold', () => {
  expect(
    operationForm(
      {
        ...receive,
        inputSchema: {
          type: 'object',
          properties: { operationId: id, target: { type: 'object' } },
          required: ['operationId', 'target'],
        },
      },
      models,
    ),
  ).toBeNull();
});

it('keys a change by its own request id, and never a read', () => {
  expect(
    operationForm({ ...receive, effect: 'read' }, models)?.hiddenOperationId,
  ).toBe(false);
  expect(
    operationForm({ ...receive, idempotent: false }, models)?.hiddenOperationId,
  ).toBe(false);
  expect(newRequestKey()).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
  expect(appModelFor(models, '@acme/catalog:Sku')).toBe('Item');
});

it('reads an action’s answer as lines a person can copy', () => {
  expect(
    resultLines({
      skuId: 'abc',
      skuCode: 'MUG-1',
      count: 2,
      nested: {},
      no: '',
    }),
  ).toEqual(['Sku id: abc', 'Sku code: MUG-1', 'Count: 2']);
  expect(resultLines(null)).toEqual([]);
  expect(resultLines(['a'])).toEqual([]);
});

it('reads only free text as a record or a date', () => {
  const made = operationForm(
    {
      ...receive,
      name: 'count',
      inputSchema: {
        type: 'object',
        properties: {
          skuId: { type: 'number' },
          expiresAt: { type: 'number' },
          itemId: { type: 'string', enum: ['a', 'b'] },
        },
        required: ['skuId'],
      },
    },
    models,
  );
  // A number named like an id keeps the action on the page, as a number.
  expect(made).not.toBeNull();
  for (const name of ['skuId', 'expiresAt', 'itemId'])
    expect(made?.form.fields[name].widget).toBeUndefined();
});
