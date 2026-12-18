import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importPGlite } from '@happyvertical/sql/pglite';
import { expect, it } from 'vitest';
import { SHIPPED_TEMPLATES } from '../lib/templates/shipped.ts';
import { hostOwner } from '../test/engine-principal.ts';
import type { DatabaseConfig, PGliteClient } from './db/index.ts';
import { withSchemaAdmin } from './db/index.ts';
import { dumpSchema } from './db/postgres-copy.ts';
import type { AppDefinition } from './definition.ts';
import { AppHost } from './host.ts';
import { enginePrincipal, MemoryVersionStore } from './index.ts';
import { slugFor } from './permissions.ts';

const serverUrl = process.env.SMRT_TEST_POSTGRES_URL;
const backends = [
  'sqlite',
  'pglite',
  ...(serverUrl ? ['postgres'] : []),
] as const;

const money = { type: 'money', money: { currency: 'CAD', scale: 2 } } as const;
function template(id: string) {
  const entry = SHIPPED_TEMPLATES.find((candidate) => candidate.id === id);
  if (!entry) throw new Error('Template fixture unavailable');
  return entry.template.definition;
}
const invoice = template('customers-invoices-cad');
const purchasing = template('supplier-purchase-orders');
const definition: AppDefinition = {
  format: 1,
  name: 'Farm office',
  recipes: [],
  models: {
    ...invoice.models,
    ...purchasing.models,
    Sale: {
      fields: {
        buyer: { type: 'text' },
        gross: money,
        status: { type: 'text' },
      },
    },
    SaleLine: {
      fields: {
        sale: { type: 'reference', ref: 'Sale', required: true },
        product: { type: 'text', required: true },
        units: { type: 'text' },
        quantity: { type: 'integer', required: true },
        unitPrice: money,
      },
    },
  },
  transactions: [
    ...(invoice.transactions ?? []),
    ...(purchasing.transactions ?? []),
    {
      kind: 'sale',
      model: 'Sale',
      header: { counterparty: 'buyer', total: 'gross', status: 'status' },
      lines: {
        model: 'SaleLine',
        parentField: 'sale',
        subject: 'product',
        unit: 'units',
        quantity: 'quantity',
        unitPrice: 'unitPrice',
      },
    },
  ],
};

it.each(
  backends,
)('saves and issues verified invoices and a PO on %s, with immutable lines and numbers', async (backend) => {
  const directory = await mkdtemp(join(tmpdir(), 'app-document-workflow-'));
  const store = new MemoryVersionStore();
  const schema = `app_doc_${randomUUID().replaceAll('-', '')}`;
  const client =
    backend === 'pglite'
      ? ((await (await importPGlite()).PGlite.create()) as PGliteClient)
      : undefined;
  const database: DatabaseConfig = client
    ? { kind: 'pglite', schema, client }
    : backend === 'postgres'
      ? { kind: 'postgres', schema, connection: { url: serverUrl, max: 2 } }
      : { kind: 'sqlite' };
  if (backend !== 'sqlite')
    await withSchemaAdmin(database, (db) =>
      db.transaction((tx) => tx.query(`CREATE SCHEMA "${schema}"`)),
    );
  const open = () =>
    AppHost.open(directory, { store, database, allowUnfencedStore: true });
  let host = await open();
  const owner = () => hostOwner(host);
  const approved = { approved: true, author: 'owner' };
  try {
    await host.execute(
      owner(),
      {
        type: 'importTemplate',
        data: { format: 1, definition },
      },
      approved,
    );
    await host.execute(
      owner(),
      {
        type: 'setBusinessSettings',
        expectedRevision: 0,
        patch: {
          organizationName: 'Willow Field Farm',
          organizationAddress: '12 Fixture Road',
          invoiceTax: { mode: 'none' },
        },
      },
      approved,
    );
    const sale = await host.create(owner(), 'Sale', {
      buyer: 'Juniper Kitchen',
      gross: 7200,
      status: 'Posted',
    });
    for (const [product, units, quantity, unitPrice] of [
      ['Salad mix', 'bag', 12, 400],
      ['Basil', 'bunch', 8, 300],
    ] as const)
      await host.create(owner(), 'SaleLine', {
        sale: sale.id,
        product,
        units,
        quantity,
        unitPrice,
      });
    const selection = {
      source: { model: 'Sale', id: String(sale.id) },
      targetModel: 'Invoice',
    };
    const described = await host.describeInvoiceDraft(owner(), selection);
    expect(described.buyerLabel).toBe('Juniper Kitchen');
    const request = {
      ...selection,
      attemptId: randomUUID(),
      expectedRevision: described.revision,
      facts: { discount: '0.00', tax: '0.00' },
    };
    const otherRequest = { ...request, attemptId: randomUUID() };
    const results = await Promise.all([
      host.createInvoiceDraft(owner(), request),
      host.createInvoiceDraft(owner(), otherRequest),
    ]);
    const winningIndex = results.findIndex(({ reused }) => !reused);
    expect(winningIndex).toBeGreaterThanOrEqual(0);
    const first = results[winningIndex];
    expect(results[1 - winningIndex]).toEqual({
      ...first,
      generation: 1,
      reused: true,
    });
    expect(
      await host.createInvoiceDraft(
        owner(),
        winningIndex === 0 ? request : otherRequest,
      ),
    ).toEqual(first);

    // Simulate a committed save whose response was lost. The next page opens
    // the same record, with no changes from its freshly generated request.
    const reopened = await host.describeInvoiceDraft(owner(), selection);
    expect(reopened.existing).toEqual({ ...first, generation: 1 });
    const recoveredRequest = {
      ...request,
      expectedRevision: reopened.revision,
      attemptId: randomUUID(),
      facts: { ...request.facts, organizationAddress: 'Unsaved address' },
    };
    const recovered = { ...first, generation: 1, reused: true };
    await expect(
      host.createInvoiceDraft(owner(), recoveredRequest),
    ).resolves.toEqual(recovered);
    expect(
      (await host.get(owner(), first.model, first.id)).organizationAddress,
    ).toBe('12 Fixture Road');

    const another = {
      ...request,
      afterRecordId: first.id,
      afterGeneration: 1,
      attemptId: randomUUID(),
    };
    const resultsAfter = await Promise.all([
      host.createInvoiceDraft(owner(), another),
      host.createInvoiceDraft(owner(), { ...another, attemptId: randomUUID() }),
    ]);
    const second = resultsAfter.find(({ reused }) => !reused);
    if (!second) throw new Error('Expected one additional draft.');
    expect(resultsAfter.find(({ reused }) => reused)).toEqual({
      ...second,
      generation: 2,
      reused: true,
    });
    expect(first.id).not.toBe(second.id);
    await expect(
      host.createInvoiceDraft(owner(), recoveredRequest),
    ).resolves.toEqual(recovered);
    await expect(
      host.createInvoiceDraft(owner(), {
        ...recoveredRequest,
        facts: { tax: '1.00' },
      }),
    ).rejects.toThrow(/different details/);
    await expect(
      host.createInvoiceDraft(owner(), {
        ...request,
        afterRecordId: second.id,
        afterGeneration: 1,
        attemptId: randomUUID(),
      }),
    ).resolves.toEqual({ ...second, generation: 2, reused: true });
    expect(await host.list(owner(), 'Invoice')).toHaveLength(2);
    expect(await host.list(owner(), 'InvoiceLine')).toHaveLength(4);
    const beforeIssue =
      backend === 'sqlite'
        ? undefined
        : `${Date.now()}-0-migrate-document-before.pgdump`;
    if (beforeIssue)
      await withSchemaAdmin(database, (db) =>
        dumpSchema(db, schema, join(directory, 'snapshots', beforeIssue)),
      );
    const ready = await host.prepareDocumentIssue(
      owner(),
      first.model,
      first.id,
    );
    expect(ready?.document).toMatchObject({
      header: {
        counterparty: 'Juniper Kitchen',
        organization: 'Willow Field Farm',
      },
      totals: { subtotal: { amountMinor: '7200' } },
      lines: [{ unit: 'bag' }, { unit: 'bunch' }],
    });
    if (!ready?.issue) throw new Error('Expected a complete issue review.');
    const input = {
      attemptId: randomUUID(),
      expectedDraftRevision: ready.issue.draftRevision,
      expectedSettingsRevision: ready.issue.settingsRevision,
    };
    const denied = enginePrincipal({
      kind: 'user',
      tenantId: host.tenantId,
      userId: 'staff',
      permissions: [],
    });
    await expect(
      host.issueDocument(denied, first.model, first.id, input),
    ).rejects.toThrow(/owner/);
    const [issued, retry] = await Promise.all([
      host.issueDocument(owner(), first.model, first.id, input),
      host.issueDocument(owner(), first.model, first.id, input),
    ]);
    expect(issued.officialNumber).toBe('INV-0001');
    expect(await host.get(owner(), first.model, first.id)).toMatchObject({
      number: 'INV-0001',
    });
    expect(
      await host.lockedDocumentRecords(owner(), first.model, [
        first.id,
        second.id,
      ]),
    ).toEqual([first.id]);
    const headerOnly = enginePrincipal({
      kind: 'user',
      tenantId: host.tenantId,
      userId: 'header-only',
      permissions: [
        slugFor(host.def, 'Invoice', 'get'),
        slugFor(host.def, 'Invoice', 'list'),
      ],
    });
    const expectedDraft = {
      id: second.id,
      label: 'Juniper Kitchen',
      source: 'draft',
    };
    const unknownId = randomUUID();
    await expect(
      host.documentListCounterparties(owner(), 'Invoice', [
        first.id,
        second.id,
        unknownId,
      ]),
    ).resolves.toEqual(
      expect.arrayContaining([
        { id: first.id, label: 'Juniper Kitchen', source: 'issued' },
        expectedDraft,
      ]),
    );
    await expect(
      host.documentListCounterparties(headerOnly, 'Invoice', [
        first.id,
        second.id,
        unknownId,
      ]),
    ).resolves.toEqual([expectedDraft]);
    await expect(
      host.documentListCounterparties(denied, 'Invoice', [first.id]),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      host.documentListCounterparties(
        owner(),
        'Invoice',
        Array.from({ length: 501 }, () => randomUUID()),
      ),
    ).rejects.toThrow(/at most 500/);
    if (beforeIssue) {
      await expect(
        host.restoreSnapshot(owner(), beforeIssue, approved),
      ).rejects.toThrow(/official document history/);
      const sameNumbering = `${Date.now()}-0-migrate-document-after.pgdump`;
      await withSchemaAdmin(database, (db) =>
        dumpSchema(db, schema, join(directory, 'snapshots', sameNumbering)),
      );
      await host.restoreSnapshot(owner(), sameNumbering, approved);
    }

    expect(retry).toEqual(issued);
    const readySecond = await host.prepareDocumentIssue(
      owner(),
      second.model,
      second.id,
    );
    if (!readySecond?.issue) throw new Error('Expected second review.');
    const issuedSecond = await host.issueDocument(
      owner(),
      second.model,
      second.id,
      {
        attemptId: randomUUID(),
        expectedDraftRevision: readySecond.issue.draftRevision,
        expectedSettingsRevision: readySecond.issue.settingsRevision,
      },
    );
    expect(issuedSecond.officialNumber).toBe('INV-0002');
    const reopenedIssued = await host.describeInvoiceDraft(owner(), selection);
    expect(reopenedIssued.existing).toEqual({ ...second, generation: 2 });
    await expect(
      host.createInvoiceDraft(owner(), {
        ...request,
        expectedRevision: reopenedIssued.revision,
        attemptId: randomUUID(),
      }),
    ).resolves.toEqual({ ...second, generation: 2, reused: true });
    expect(await host.list(owner(), 'Invoice')).toHaveLength(2);
    await expect(
      host.update(owner(), 'Invoice', first.id, { terms: 'changed' }),
    ).rejects.toThrow(/immutable/);
    await expect(
      host.create(owner(), 'InvoiceLine', {
        document: first.id,
        description: 'extra',
        quantity: 1,
        unitPrice: 1,
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      host.remove(owner(), 'InvoiceLine', issued.lines[0].id),
    ).rejects.toThrow(/immutable/);

    // A committed recovered attempt remains fenced to its destination even
    // when deleting that one invoice leaves no live origin for the sale.
    const removedSale = await host.create(owner(), 'Sale', {
      buyer: 'Buyer of removed draft',
      gross: 300,
      status: 'Posted',
    });
    await host.create(owner(), 'SaleLine', {
      sale: removedSale.id,
      product: 'Test greens',
      quantity: 1,
      unitPrice: 300,
    });
    const removedSelection = {
      ...selection,
      source: { model: 'Sale', id: String(removedSale.id) },
    };
    const removedReview = await host.describeInvoiceDraft(
      owner(),
      removedSelection,
    );
    const removedRequest = {
      ...request,
      ...removedSelection,
      expectedRevision: removedReview.revision,
      attemptId: randomUUID(),
    };
    const deleted = await host.createInvoiceDraft(owner(), removedRequest);
    const replayRemoved = { ...removedRequest, attemptId: randomUUID() };
    await expect(
      host.createInvoiceDraft(owner(), replayRemoved),
    ).resolves.toEqual({
      ...deleted,
      generation: 1,
      reused: true,
    });
    const deletedLines = await host.listRelatedExact(
      owner(),
      'InvoiceLine',
      'document',
      deleted.id,
      10,
    );
    for (const line of deletedLines.rows)
      await host.remove(owner(), 'InvoiceLine', String(line.id));
    await host.remove(owner(), deleted.model, deleted.id);
    await expect(
      host.createInvoiceDraft(owner(), replayRemoved),
    ).rejects.toMatchObject({
      code: 'refused',
      details: { reason: 'invoice-origin-removed' },
    });
    expect(await host.list(owner(), 'Invoice')).toHaveLength(2);
    expect(await host.list(owner(), 'InvoiceLine')).toHaveLength(4);

    const supplier = await host.create(owner(), 'Supplier', {
      name: 'North Farm Supply',
    });
    const order = await host.create(owner(), 'PurchaseOrder', {
      supplier: supplier.id,
      status: 'Draft',
      tax: 0,
      discount: 0,
    });
    await host.create(owner(), 'PurchaseOrderLine', {
      document: order.id,
      description: 'Plant trays',
      quantity: 2,
      unitPrice: 650,
    });
    const po = await host.prepareDocumentIssue(
      owner(),
      'PurchaseOrder',
      String(order.id),
    );
    if (!po?.issue) throw new Error('Expected purchase review.');
    await expect(
      host.issueDocument(owner(), 'PurchaseOrder', String(order.id), {
        attemptId: randomUUID(),
        expectedDraftRevision: po.issue.draftRevision,
        expectedSettingsRevision: po.issue.settingsRevision,
      }),
    ).resolves.toMatchObject({
      officialNumber: 'PO-0001',
      totals: { total: { amountMinor: '1300' } },
    });
    await host.update(owner(), 'Supplier', String(supplier.id), {
      name: 'Renamed supplier',
    });
    await expect(
      host.documentListCounterparties(owner(), 'PurchaseOrder', [
        String(order.id),
      ]),
    ).resolves.toEqual([
      { id: String(order.id), label: 'North Farm Supply', source: 'issued' },
    ]);

    await host.execute(
      owner(),
      {
        type: 'setBusinessSettings',
        expectedRevision: ready.issue.settingsRevision,
        patch: { organizationAddress: '99 Changed Road' },
      },
      approved,
    );
    await host.close();
    host = await open();
    await expect(
      host.createInvoiceDraft(owner(), recoveredRequest),
    ).resolves.toEqual(recovered);
    expect(await host.get(owner(), 'Sale', String(sale.id))).toMatchObject({
      gross: 7200,
    });
    expect(
      await host.documentRecordState(owner(), 'Invoice', first.id),
    ).toMatchObject({
      locked: true,
      issued: true,
      document: {
        header: {
          reference: 'INV-0001',
          organizationAddress: '12 Fixture Road',
        },
      },
    });
    expect(
      await host.documentRecordState(
        owner(),
        'InvoiceLine',
        issued.lines[0].id,
      ),
    ).toMatchObject({ locked: true });
    await expect(
      host.execute(
        owner(),
        { type: 'exportTemplate', includeRecords: true },
        approved,
      ),
    ).rejects.toThrow(/backup/);
  } finally {
    await host.close();
    if (backend !== 'sqlite')
      await withSchemaAdmin(database, (db) =>
        db.transaction((tx) =>
          tx.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`),
        ),
      );
    await client?.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
