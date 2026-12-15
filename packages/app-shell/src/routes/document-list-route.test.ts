import { beforeEach, expect, it, vi } from 'vitest';
import {
  type AppDefinition,
  RECIPES,
  type TransactionBinding,
} from '../engine/definition.ts';
import { slugFor } from '../engine/permissions.ts';
import { enginePrincipal } from '../engine/principal.ts';
import { description } from '../test/draft-fixtures.ts';
import { load } from './m/[model]/+page.server.ts';

const service = vi.hoisted(() => ({
  host: vi.fn(),
  principal: vi.fn(),
  records: vi.fn(),
  references: vi.fn(),
  locks: vi.fn(),
  names: vi.fn(),
  search: vi.fn(),
  linked: vi.fn(),
}));
vi.mock('#lib/server/host.js', () => ({ hostFor: service.host }));
vi.mock('#lib/server/http.js', () => ({
  callerOf: async () => ({ kind: 'owner' }),
  loadError: (cause: unknown) => {
    throw cause;
  },
  principalOfCaller: service.principal,
}));
vi.mock('#lib/ui/load.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/ui/load.js')>()),
  loadRecords: service.records,
  loadReferences: service.references,
}));

const bindings = [
  {
    kind: 'invoice',
    model: 'Invoice',
    header: { counterparty: 'customer', reference: 'number', status: 'status' },
    lines: {
      model: 'InvoiceLine',
      parentField: 'document',
      subject: 'description',
      quantity: 'quantity',
      unitPrice: 'unitPrice',
    },
  },
  {
    kind: 'purchase-order',
    model: 'PurchaseOrder',
    header: { counterparty: 'supplier', reference: 'number', status: 'status' },
    lines: {
      model: 'PurchaseOrderLine',
      parentField: 'document',
      subject: 'description',
      quantity: 'quantity',
      unitPrice: 'unitPrice',
    },
  },
] satisfies TransactionBinding[];

const view = description('live');
for (const model of ['Invoice', 'PurchaseOrder'] as const) {
  const party = model === 'Invoice' ? 'customer' : 'supplier';
  view.models[model] = {
    ...view.models.Customer,
    className: model,
    table: model === 'Invoice' ? 'invoices' : 'purchase_orders',
    fields: {
      [party]: {
        type: 'reference',
        ref: model === 'Invoice' ? 'Customer' : 'Supplier',
      },
      number: { type: 'text', label: 'Number' },
      status: { type: 'text', label: 'Status' },
    },
    ownFields: [party, 'number', 'status'],
  };
}
view.models.Supplier = {
  ...view.models.Customer,
  className: 'Supplier',
  table: 'suppliers',
};
view.transactions = bindings;
const def = {
  format: 1 as const,
  name: 'Synthetic farm',
  recipes: [],
  models: {
    Invoice: { fields: view.models.Invoice.fields },
    PurchaseOrder: { fields: view.models.PurchaseOrder.fields },
    Customer: { fields: view.models.Customer.fields },
    Supplier: { fields: view.models.Supplier.fields },
  },
  transactions: bindings,
};
const runtime = {
  def,
  documentRecordLocks: service.locks,
  documentListCounterparties: service.names,
  searchRecords: service.search,
  listByIds: service.linked,
};

const principalFor = (models: string[], definition: AppDefinition = def) =>
  enginePrincipal({
    kind: 'user',
    tenantId: 'desktop',
    userId: 'synthetic-reader',
    permissions: models.flatMap((model) => [
      slugFor(definition, model, 'get'),
      slugFor(definition, model, 'list'),
    ]),
  });
function request(model: string, query = '') {
  return {
    url: new URL(`http://shell.example/m/${model}${query}`),
    params: { model },
    depends: vi.fn(),
    fetch: vi.fn(),
    parent: async () => ({ description: view, i18n: { locale: 'en' } }),
  } as never;
}

beforeEach(() => {
  vi.resetAllMocks();
  service.host.mockResolvedValue(runtime);
  service.principal.mockResolvedValue(
    principalFor(['Invoice', 'PurchaseOrder', 'Customer', 'Supplier']),
  );
  service.references.mockResolvedValue({});
  service.locks.mockResolvedValue({ lockedIds: [], issuedIds: [] });
  service.names.mockResolvedValue([]);
  service.linked.mockResolvedValue([]);
});

it('projects two issued invoices and a draft buyer without changing number columns', async () => {
  service.records.mockResolvedValue([
    { id: 'first', number: 'INV-0001', status: 'Draft' },
    { id: 'second', number: 'INV-0002', status: 'Draft' },
    { id: 'draft', status: 'Draft' },
  ]);
  service.locks.mockResolvedValue({
    lockedIds: ['first', 'second'],
    issuedIds: ['first', 'second'],
  });
  service.names.mockResolvedValue([
    { id: 'first', source: 'issued', label: 'Juniper Kitchen' },
    { id: 'second', source: 'issued', label: 'Fieldstone Grocer' },
    { id: 'draft', source: 'draft', label: 'Orchard Market' },
  ]);
  expect(await load(request('Invoice'))).toMatchObject({
    rows: [
      { id: 'first', number: 'INV-0001', status: 'Issued' },
      { id: 'second', number: 'INV-0002', status: 'Issued' },
      { id: 'draft', status: 'Draft' },
    ],
    counterpartyLabels: {
      first: 'Juniper Kitchen',
      second: 'Fieldstone Grocer',
      draft: 'Orchard Market',
    },
  });
  expect(service.names).toHaveBeenCalledExactlyOnceWith(
    await service.principal.mock.results[0].value,
    'Invoice',
    ['first', 'second', 'draft'],
  );
});

it('projects the searched page only and leaves exact search order, count, and sort intact', async () => {
  service.search.mockResolvedValue({
    rows: [{ id: 'second', number: 'INV-0002', status: 'Draft' }],
    references: {},
    total: 31,
    page: 2,
  });
  service.locks.mockResolvedValue({
    lockedIds: ['second'],
    issuedIds: ['second'],
  });
  service.names.mockResolvedValue([
    { id: 'second', source: 'issued', label: 'Fieldstone Grocer' },
  ]);
  const result = await load(
    request('Invoice', '?searchField=number&q=INV&sort=number:desc&page=2'),
  );
  expect(result).toMatchObject({
    rows: [{ id: 'second', number: 'INV-0002', status: 'Issued' }],
    search: {
      total: 31,
      page: 2,
      sort: { field: 'number', direction: 'desc' },
    },
    counterpartyLabels: { second: 'Fieldstone Grocer' },
  });
  expect(service.records).not.toHaveBeenCalled();
  expect(service.names).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'Invoice',
    ['second'],
  );
});

it('loads an older linked draft supplier by exact id and keeps the issued snapshot name', async () => {
  service.records.mockResolvedValue([
    {
      id: 'issued',
      supplier: 'supplier-old',
      number: 'PO-0001',
      status: 'Draft',
    },
    { id: 'draft', supplier: 'supplier-old', status: 'Draft' },
  ]);
  service.locks.mockResolvedValue({
    lockedIds: ['issued'],
    issuedIds: ['issued'],
  });
  service.names.mockResolvedValue([
    { id: 'issued', source: 'issued', label: 'North Farm Supply' },
  ]);
  service.linked.mockResolvedValue([
    { id: 'supplier-old', name: 'Renamed Farm Supply' },
  ]);
  expect(await load(request('PurchaseOrder'))).toMatchObject({
    rows: [
      { id: 'issued', number: 'PO-0001', status: 'Issued' },
      { id: 'draft', status: 'Draft' },
    ],
    counterpartyLabels: {
      issued: 'North Farm Supply',
      draft: 'Renamed Farm Supply',
    },
  });
  expect(service.names).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'PurchaseOrder',
    ['issued'],
  );
  expect(service.linked).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'Supplier',
    ['supplier-old'],
  );
});

it('withholds linked supplier and inaccessible snapshot labels for restricted staff', async () => {
  service.principal.mockResolvedValue(principalFor(['PurchaseOrder']));
  service.records.mockResolvedValue([
    {
      id: 'issued',
      supplier: 'restricted',
      number: 'PO-0001',
      status: 'Draft',
    },
    { id: 'draft', supplier: 'restricted', status: 'Draft' },
  ]);
  service.references.mockResolvedValue({
    Supplier: [{ id: 'restricted', name: 'Restricted supplier' }],
  });
  service.locks.mockResolvedValue({
    lockedIds: ['issued'],
    issuedIds: ['issued'],
  });
  const result = await load(request('PurchaseOrder'));
  expect(result).toMatchObject({
    lockedIds: ['issued'],
    counterpartyLabels: {},
  });
  expect(service.linked).not.toHaveBeenCalled();
});

it.each([
  [undefined, 'Juniper Kitchen'],
  ['billingAlias', 'Accounting desk'],
] as const)('chooses the related recipe-backed customer label with title field %s', async (titleField, label) => {
  const profileDef: AppDefinition = {
    ...def,
    recipes: ['profiles'],
    models: {
      ...def.models,
      Profile: {
        extends: RECIPES.profiles.models.Profile.parent,
        titleField,
        fields: { billingAlias: { type: 'text' } },
      },
      Invoice: {
        fields: {
          ...def.models.Invoice.fields,
          customer: { type: 'reference', ref: 'Profile' },
        },
      },
    },
  };
  service.host.mockResolvedValue({ ...runtime, def: profileDef });
  service.principal.mockResolvedValue(
    principalFor(['Invoice', 'Profile'], profileDef),
  );
  service.records.mockResolvedValue([
    { id: 'draft', customer: 'profile-1', status: 'Draft' },
  ]);
  service.linked.mockResolvedValue([
    {
      id: 'profile-1',
      name: 'Juniper Kitchen',
      billingAlias: 'Accounting desk',
    },
  ]);
  expect(await load(request('Invoice'))).toMatchObject({
    counterpartyLabels: { draft: label },
  });
  expect(service.linked).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'Profile',
    ['profile-1'],
  );
});

it('locks a reserved legacy row and keeps its recorded status and linked name', async () => {
  service.locks.mockResolvedValue({ lockedIds: ['legacy'], issuedIds: [] });
  service.records.mockResolvedValue([
    {
      id: 'legacy',
      number: 'INV-0008',
      status: 'Sent',
      customer: 'customer-1',
    },
  ]);
  service.references.mockResolvedValue({
    Customer: [{ id: 'customer-1', name: 'Legacy customer' }],
  });
  expect(await load(request('Invoice'))).toMatchObject({
    lockedIds: ['legacy'],
    rows: [{ id: 'legacy', number: 'INV-0008', status: 'Sent' }],
    counterpartyLabels: { legacy: 'Legacy customer' },
  });
  expect(service.names).not.toHaveBeenCalled();
});

it('keeps a genuine business status on a row with an issued snapshot', async () => {
  service.locks.mockResolvedValue({ lockedIds: ['paid'], issuedIds: ['paid'] });
  service.records.mockResolvedValue([
    { id: 'paid', number: 'INV-0005', status: 'Paid' },
  ]);
  service.names.mockResolvedValue([
    { id: 'paid', source: 'issued', label: 'Saved buyer' },
  ]);
  expect(await load(request('Invoice'))).toMatchObject({
    rows: [{ id: 'paid', number: 'INV-0005', status: 'Paid' }],
    counterpartyLabels: { paid: 'Saved buyer' },
  });
});
