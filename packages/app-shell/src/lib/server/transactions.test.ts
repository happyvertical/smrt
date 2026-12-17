import { describe, expect, it, vi } from 'vitest';
import type {
  AppDefinition,
  FieldDef,
  TransactionBinding,
} from '../../engine/definition.ts';
import { PermissionDeniedError } from '../../engine/errors.ts';
import { slugFor } from '../../engine/permissions.ts';
import {
  type EnginePrincipal,
  enginePrincipal,
} from '../../engine/principal.ts';
import type { TransactionDocument } from '../../engine/transaction-projection.ts';
import type { AuthenticatedCaller } from './http.ts';
import { principalOfCaller } from './http.ts';
import { readTransactionDocument } from './transactions.ts';

vi.mock('./http.ts', () => ({ principalOfCaller: vi.fn() }));

const caller: AuthenticatedCaller = {
  kind: 'staff',
  principal: { tenantId: 'test', id: 'staff' },
};
const price: FieldDef = { type: 'money', money: { currency: 'CAD', scale: 2 } };

const header = {
  id: 'document-1',
  name: 'Autumn feed',
  seller: 'North Co-op',
  client: 'buyer-1',
  created: '2026-12-14T00:00:00.000Z',
  code: 'PO-12',
  state: 'Draft',
  bill: 325,
  base: 300,
  tax: 25,
  hiddenMemo: 'PRIVATE',
};
const line = {
  id: 'line-1',
  consign: header.id,
  item: 'product-1',
  count: 1.5,
  cost: 200,
  extended: 300,
  metric: 'kg',
};

type Row = Record<string, unknown>;

function fixture(kind: TransactionBinding['kind'] = 'purchase-order') {
  const def: AppDefinition = {
    format: 1,
    name: 'Farm',
    recipes: [],
    models: {
      Consignment: {
        titleField: 'name',
        fields: {
          name: { type: 'text' },
          seller: { type: 'text' },
          client: { type: 'reference', ref: 'Contact' },
          created: { type: 'date' },
          code: { type: 'text' },
          state: { type: 'choice', choices: ['Draft'] },
          bill: price,
          base: price,
          tax: price,
          hiddenMemo: { type: 'text', hidden: true },
        },
      },
      ConsignmentEntry: {
        fields: {
          consign: { type: 'reference', ref: 'Consignment' },
          item: { type: 'reference', ref: 'Catalog' },
          count: { type: 'number' },
          cost: price,
          extended: price,
          metric: { type: 'text' },
        },
      },
      Catalog: {
        titleField: 'display',
        fields: {
          display: { type: 'text' },
          secret: { type: 'text', hidden: true },
        },
      },
      Contact: {
        fields: { name: { type: 'text' } },
      },
    },
    transactions: [
      {
        model: 'Consignment',
        kind,
        header: {
          organization: 'seller',
          counterparty: 'client',
          date: 'created',
          reference: 'code',
          status: 'state',
          total: 'bill',
          subtotal: 'base',
          tax: 'tax',
          terms: 'hiddenMemo',
        },
        lines: {
          model: 'ConsignmentEntry',
          parentField: 'consign',
          subject: 'item',
          quantity: 'count',
          unitPrice: 'cost',
          amount: 'extended',
          unit: 'metric',
        },
      },
    ],
  };
  const get = vi.fn<() => Promise<Row>>(async () => ({ ...header }));
  const listRelatedExact = vi.fn<
    () => Promise<{ rows: Row[]; overflow: boolean }>
  >(async () => ({
    rows: [{ ...line }],
    overflow: false,
  }));
  const listByIds = vi.fn<
    (actor: EnginePrincipal, model: string) => Promise<Row[]>
  >(async (_actor, model) =>
    model === 'Catalog'
      ? [{ id: 'product-1', display: 'Layer feed', secret: 'PRIVATE' }]
      : [{ id: 'buyer-1', name: 'South Farm' }],
  );
  const getSalePostingState = vi.fn<
    () => Promise<'draft' | 'posted' | 'historical'>
  >(async () => 'historical');
  const host = { def, get, listRelatedExact, listByIds, getSalePostingState };
  function grant(...permitted: string[]) {
    const principal = enginePrincipal({
      kind: 'user',
      tenantId: 'test',
      userId: 'staff',
      permissions: permitted.flatMap((model) => [
        slugFor(def, model, 'get'),
        slugFor(def, model, 'list'),
      ]),
    });
    vi.mocked(principalOfCaller).mockResolvedValue(principal);
    return principal;
  }
  return {
    host,
    grant,
    read: () => readTransactionDocument(host, caller, 'Consignment', header.id),
  };
}

describe('authorized transaction document', () => {
  it('uses a renamed exact foreign key and projects only document fields', async () => {
    const { host, read, grant } = fixture();
    const actor = grant(
      'Consignment',
      'ConsignmentEntry',
      'Contact',
      'Catalog',
    );
    const doc = await read();
    expect(host.get).toHaveBeenCalledWith(actor, 'Consignment', header.id);
    expect(host.listRelatedExact).toHaveBeenCalledWith(
      actor,
      'ConsignmentEntry',
      'consign',
      header.id,
      expect.any(Number),
    );
    expect(host.listByIds).toHaveBeenCalledWith(actor, 'Contact', ['buyer-1']);
    expect(host.listByIds).toHaveBeenCalledWith(actor, 'Catalog', [
      'product-1',
    ]);
    expect(doc).toMatchObject({
      title: 'Autumn feed',
      kind: 'purchase-order',
      header: {
        organization: 'North Co-op',
        counterparty: 'South Farm',
        date: '2026-12-14',
        reference: 'PO-12',
        status: 'Draft',
      },
      lineRelationKey: 'ConsignmentEntry.consign',
      lines: [
        {
          id: 'line-1',
          subject: 'Layer feed',
          unit: 'kg',
          quantity: 1.5,
          unitPrice: { amountMinor: '200', currency: 'CAD', scale: 2 },
          amount: { amountMinor: '300', currency: 'CAD', scale: 2 },
          productHref: '/m/Catalog/product-1',
          lineHref: '/m/ConsignmentEntry/line-1',
        },
      ],
      totals: {
        subtotal: { amountMinor: '300' },
        tax: { amountMinor: '25' },
        total: { amountMinor: '325' },
      },
      issues: [],
      printable: true,
    });
    expect(JSON.stringify(doc)).not.toMatch(
      /PRIVATE|hiddenMemo|product-1.*secret|buyer-1/,
    );
    expect(host.getSalePostingState).not.toHaveBeenCalled();
  });

  it('does not infer an ordinary unbound model or read any rows', async () => {
    const { host, read, grant } = fixture();
    delete host.def.transactions;
    grant('Consignment');
    expect(await read()).toBeNull();
    expect(host.get).not.toHaveBeenCalled();
  });

  it('does not read a denied header’s lines or expose its binding', async () => {
    const { host, read, grant } = fixture();
    grant('ConsignmentEntry', 'Contact', 'Catalog');
    host.get.mockRejectedValue(new PermissionDeniedError());
    expect(await read()).toBeNull();
    expect(host.listRelatedExact).not.toHaveBeenCalled();
    expect(host.listByIds).not.toHaveBeenCalled();
  });

  it('explains unavailable lines without leaking the denied model or suggesting an empty document', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'Contact', 'Catalog');
    host.listRelatedExact.mockRejectedValue(new PermissionDeniedError());
    const doc = await read();
    expect(doc).toMatchObject({
      lines: [],
      issues: ['lines-unavailable'],
      printable: false,
    });
    expect(JSON.stringify(doc)).not.toContain('ConsignmentEntry');
    expect(host.listByIds).not.toHaveBeenCalledWith(
      expect.anything(),
      'Catalog',
      expect.anything(),
    );
  });

  it('omits inaccessible reference labels and destinations even though their IDs were stored', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry');
    const doc = await read();
    expect(doc).toMatchObject({
      lines: [{ id: 'line-1', quantity: 1.5 }],
      issues: ['missing-header-details', 'missing-line-details'],
      printable: false,
    });
    expect(host.listByIds).not.toHaveBeenCalled();
    expect(JSON.stringify(doc)).not.toMatch(
      /product-1|buyer-1|Layer feed|South Farm/,
    );
  });

  it('keeps a document incomplete on overflow and never sums partial rows', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.listRelatedExact.mockResolvedValue({ rows: [line], overflow: true });
    delete host.def.transactions?.[0].header.subtotal;
    const doc = await read();
    expect(doc).toMatchObject({
      lines: [],
      totals: { total: { amountMinor: '325' } },
      issues: ['too-many-lines'],
      printable: false,
    });
    expect(doc?.totals.subtotal).toBeUndefined();
  });

  it('distinguishes an empty authorized document from a denied or overflowing read', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.listRelatedExact.mockResolvedValue({ rows: [], overflow: false });
    expect(await read()).toMatchObject({
      lines: [],
      issues: ['no-lines'],
      printable: false,
    });
  });

  it('preserves stored zero, omits absent tax, and distinguishes missing total', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.listRelatedExact.mockResolvedValue({
      rows: [{ ...line, cost: 0, extended: 0 }],
      overflow: false,
    });
    const stored = { ...header, tax: null, bill: 0, base: 0 };
    host.get.mockImplementation(async () => stored);
    const zero = await read();
    expect(zero).toMatchObject({
      lines: [{ amount: { amountMinor: '0' } }],
      totals: { total: { amountMinor: '0' }, subtotal: { amountMinor: '0' } },
      issues: [],
      printable: true,
    });
    expect(zero?.totals.tax).toBeUndefined();
    const noTotal = { ...stored, bill: null, state: 'Open' };
    host.get.mockResolvedValue(noTotal);
    expect(await read()).toMatchObject({
      issues: ['total-unavailable'],
      printable: false,
    });
  });

  it.each([
    'invoice',
    'purchase-order',
  ] as const)('prints an explicitly stored draft %s with complete exact lines and unrecorded header facts', async (kind) => {
    const { host, read, grant } = fixture(kind);
    grant('Consignment', 'ConsignmentEntry', 'Catalog');
    host.get.mockResolvedValue({
      ...header,
      state: '  dRaFt ',
      seller: null,
      client: null,
      created: null,
      code: null,
      base: null,
      tax: null,
      bill: null,
    });
    const doc = await read();
    expect(doc).toMatchObject({
      kind,
      header: { status: 'dRaFt' },
      totals: { subtotal: { amountMinor: '300', currency: 'CAD' } },
      issues: [],
      printable: true,
    });
    expect(doc?.header).toEqual({ status: 'dRaFt' });
    expect(doc?.totals.total).toBeUndefined();
    expect(doc?.totals.tax).toBeUndefined();
  });

  it('blocks a stored draft when the recorded counterparty cannot be read', async () => {
    const { host, read, grant } = fixture('invoice');
    grant('Consignment', 'ConsignmentEntry', 'Catalog');
    host.get.mockResolvedValue({ ...header, bill: null });
    const doc = await read();
    expect(doc).toMatchObject({
      header: { status: 'Draft' },
      lines: [{ subject: 'Layer feed' }],
      issues: ['missing-header-details'],
      printable: false,
    });
    expect(doc?.header.counterparty).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain('buyer-1');
  });

  it.each([
    'order',
    'invoice',
    'purchase-order',
  ] as const)('keeps missing header and total blocking for an ineligible %s', async (kind) => {
    const { host, read, grant } = fixture(kind);
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.get.mockResolvedValue({
      ...header,
      state: kind === 'order' ? 'Draft' : 'Open',
      client: null,
      bill: null,
    });
    expect(await read()).toMatchObject({
      issues: ['missing-header-details', 'total-unavailable'],
      printable: false,
    });
  });

  it('exposes a mismatch while preserving stored amounts', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.get.mockResolvedValue({ ...header, bill: 1350 });
    expect(await read()).toMatchObject({
      totals: {
        total: { amountMinor: '1350' },
        subtotal: { amountMinor: '300' },
      },
      issues: ['totals-mismatch'],
      printable: false,
    });
  });

  it('does not use an unmapped line calculation to replace a missing stored line amount', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    delete host.def.transactions?.[0].header.subtotal;
    host.listRelatedExact.mockResolvedValue({
      rows: [{ ...line, extended: null }],
      overflow: false,
    });
    const doc = await read();
    expect(doc).toMatchObject({
      issues: ['missing-amounts'],
      printable: false,
    });
    expect(doc?.lines[0].amount).toBeUndefined();
    expect(doc?.totals.subtotal).toBeUndefined();
  });

  it.each([
    { count: 0.1, cost: 1, extended: 0, issues: ['totals-mismatch'] },
    { count: 0.1, cost: 1, extended: 1, issues: ['totals-mismatch'] },
    { count: 1.5, cost: 200, extended: 300, issues: [] },
    { count: 0, cost: 200, extended: 0, issues: [] },
    { count: 0.1, cost: 0, extended: 0, issues: [] },
    { count: null, cost: 200, extended: 0, issues: ['missing-line-details'] },
  ])('checks mapped minor units for quantity $count, unit price $cost, and stored amount $extended', async ({
    count,
    cost,
    extended,
    issues,
  }) => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.get.mockResolvedValue({
      ...header,
      base: extended,
      bill: extended,
      tax: 0,
    });
    host.listRelatedExact.mockResolvedValue({
      rows: [{ ...line, count, cost, extended }],
      overflow: false,
    });
    expect(await read()).toMatchObject({
      issues,
      printable: issues.length === 0,
      lines: [{ amount: { amountMinor: String(extended) } }],
      totals: { total: { amountMinor: String(extended) } },
    });
  });

  it('calculates only exact minor units for an unmapped amount', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    delete host.def.transactions?.[0].lines.amount;
    expect((await read())?.lines[0].amount).toMatchObject({
      amountMinor: '300',
    });
    host.listRelatedExact.mockResolvedValue({
      rows: [{ ...line, cost: 1, count: 0.1 }],
      overflow: false,
    });
    const doc = await read();
    expect(doc).toMatchObject({
      issues: ['missing-amounts'],
      printable: false,
    });
    expect(doc?.lines[0].amount).toBeUndefined();
  });

  it('drops the projection when the definition changes during an authorized read', async () => {
    const { host, read, grant } = fixture();
    grant('Consignment', 'ConsignmentEntry', 'Contact', 'Catalog');
    host.listRelatedExact.mockImplementation(async () => {
      host.def = { ...host.def, transactions: [] };
      return { rows: [line], overflow: false };
    });
    expect(await read()).toBeNull();
  });

  it('recognizes legacy protected sale history using the engine state without exporting lineage', async () => {
    const { host, read, grant } = fixture();
    const actor = grant(
      'Consignment',
      'ConsignmentEntry',
      'Contact',
      'Catalog',
    );
    delete host.def.transactions;
    host.def.salePosting = {
      sale: {
        model: 'Consignment',
        gross: 'bill',
        request: 'requestFingerprint',
      },
      line: {
        model: 'ConsignmentEntry',
        sale: 'consign',
        product: 'item',
        quantity: 'count',
        unitPrice: 'cost',
      },
      stock: { model: 'Catalog', onHand: 'stockCount' },
    };
    host.get.mockResolvedValue({ ...header, bill: 300 });
    const doc = await read();
    expect(host.getSalePostingState).toHaveBeenCalledWith(
      actor,
      'Consignment',
      header.id,
    );
    expect(doc).toMatchObject({
      kind: 'sale',
      postingState: 'historical',
      archived: true,
      printable: true,
    });
    expect(JSON.stringify(doc)).not.toMatch(/workbookRow|requestFingerprint/);
    host.getSalePostingState.mockResolvedValue('posted');
    expect(await read()).toMatchObject({
      postingState: 'posted',
      archived: false,
    });
    host.getSalePostingState.mockResolvedValue('draft');
    expect(await read()).toMatchObject({
      postingState: 'draft',
      archived: false,
      issues: ['total-unavailable'],
      printable: false,
    });

    host.def.transactionViewDisabled = ['Consignment'];
    host.get.mockClear();
    expect(await read()).toBeNull();
    expect(host.get).not.toHaveBeenCalled();
    delete host.def.transactionViewDisabled;
    host.getSalePostingState.mockResolvedValue('historical');
    expect(await read()).toMatchObject({ kind: 'sale', printable: true });
  });
});

describe('contextual issued line drilldown', () => {
  it.each([
    'invoice',
    'purchase-order',
  ] as const)('keeps %s values frozen and links only its readable current rows', async (kind) => {
    const { host, grant } = fixture(kind);
    grant('Consignment', 'ConsignmentEntry');
    host.listByIds.mockResolvedValue([
      { ...line, item: 'changed-live-name', cost: 1000 },
      { id: 'line-moved', consign: 'different-parent' },
    ]);
    const document: TransactionDocument = {
      id: header.id,
      model: 'Consignment',
      kind,
      title: 'Issued 1',
      header: { status: 'Issued' },
      lines: [
        { id: 'line-1', subject: 'Historical label', quantity: 2 },
        { id: 'line-moved', subject: 'Moved snapshot row' },
        { id: 'line-missing', subject: 'Missing snapshot row' },
      ],
      lineRelationKey: 'ConsignmentEntry.consign',
      totals: {},
      issues: [],
      printable: true,
      archived: false,
      issued: true,
    };
    const reader = {
      ...host,
      documentRecordState: vi
        .fn()
        .mockResolvedValue({ issued: true, document }),
    };
    const result = await readTransactionDocument(
      reader,
      caller,
      'Consignment',
      header.id,
      '/m/Consignment?sort=created%3Aasc&page=2',
    );
    expect(
      result?.lines.map(({ subject, lineHref }) => [subject, lineHref]),
    ).toEqual([
      [
        'Historical label',
        '/m/ConsignmentEntry/line-1?returnTo=%2Fm%2FConsignment%2Fdocument-1%3FreturnTo%3D%252Fm%252FConsignment%253Fsort%253Dcreated%25253Aasc%2526page%253D2',
      ],
      ['Moved snapshot row', undefined],
      ['Missing snapshot row', undefined],
    ]);
    expect(document.lines[0].lineHref).toBeUndefined();
    expect(host.listRelatedExact).not.toHaveBeenCalled();

    host.listByIds.mockClear();
    grant('Consignment');
    const withoutLinePermission = await readTransactionDocument(
      reader,
      caller,
      'Consignment',
      header.id,
      '/m/Consignment',
    );
    expect(
      withoutLinePermission?.lines.every(({ lineHref }) => !lineHref),
    ).toBe(true);
    expect(host.listByIds).not.toHaveBeenCalled();
  });
});
