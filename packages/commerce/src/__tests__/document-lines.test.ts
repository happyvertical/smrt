import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContractCollection } from '../collections/ContractCollection.js';
import { ContractLineItemCollection } from '../collections/ContractLineItemCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import {
  type DocumentLineInput,
  readDocumentLines,
  setDocumentLines,
} from '../document-lines.js';
import { ensureCommerceTenant } from '../index.js';
import type { MoneyValidationError } from '../money.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const loaves = { description: 'Loaves', quantity: 5, unitPrice: 1775 };
const rolls = { description: 'Rolls', quantity: 2, unitPrice: 100 };

describe.skipIf(process.env.SMRT_TEST_PGLITE === '1')('document lines', () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
    await ensureCommerceTenant(db, TENANT);
  });
  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });
  const inTenant = <T>(run: () => Promise<T>) =>
    withTenant({ tenantId: TENANT }, run);
  const make = (model: string) =>
    inTenant(async () => {
      const customer = await (await CustomerCollection.create({ db })).create({
        name: 'Corner Cafe',
      });
      const facts = { customerId: customer.id, currency: 'AUD' };
      const made =
        model === 'Invoice'
          ? await (await InvoiceCollection.create({ db })).create(facts)
          : await (await ContractCollection.create({ db })).create({
              ...facts,
              _meta_type: model,
            } as never);
      return String(made.id);
    });
  const set = (model: string, documentId: string, lines: DocumentLineInput[]) =>
    setDocumentLines(db, TENANT, {
      document: model === 'Invoice' ? 'invoice' : 'contract',
      documentId,
      lines,
    });
  const stored = (model: string) =>
    inTenant(async () => {
      const items =
        model === 'Invoice'
          ? await InvoiceLineItemCollection.create({ db })
          : await ContractLineItemCollection.create({ db });
      const rows = await items.list({ orderBy: 'sortOrder ASC' });
      return rows.map(({ id, description }) => ({ id, description }));
    });
  const refused = (run: Promise<unknown>) =>
    run.then(
      () => 'accepted',
      (error: MoneyValidationError) => `${error.status} ${error.publicMessage}`,
    );

  it.each([
    'Invoice',
    'WholesaleOrder',
    'Estimate',
  ])('adds, changes and removes lines of a draft %s', async (model) => {
    const id = await make(model);
    expect(await set(model, id, [loaves, rolls])).toEqual({
      totalMinor: 9075,
      currency: 'AUD',
    });
    const [first] = await stored(model);
    expect(
      await set(model, id, [{ ...loaves, id: String(first.id), quantity: 1 }]),
    ).toMatchObject({ totalMinor: 1775 });
    expect(await stored(model)).toEqual([first]);
  });

  it.each([
    'Invoice',
    'WholesaleOrder',
  ])('changes nothing on a %s when one line is refused', async (model) => {
    const id = await make(model);
    await set(model, id, [loaves]);
    const before = await stored(model);
    expect(
      await refused(set(model, id, [rolls, { ...rolls, id: 'not-here' }])),
    ).toBe('400 One of these lines is no longer here.');
    expect(await stored(model)).toEqual(before);
  });

  it.each([
    'Invoice',
    'Estimate',
  ])('keeps a line of a %s that someone else added meanwhile', async (model) => {
    const documentId = await make(model);
    const document = model === 'Invoice' ? 'invoice' : 'contract';
    const save = (lines: DocumentLineInput[], revision: string) =>
      setDocumentLines(db, TENANT, { document, documentId, lines, revision });
    const { revision } = await readDocumentLines(db, TENANT, {
      document,
      documentId,
    });
    await save([loaves], revision);
    // The second person still has the empty list open.
    expect(await refused(save([rolls], revision))).toBe(
      '409 These lines have changed since you opened them. Reload the page to see them.',
    );
    expect(await stored(model)).toMatchObject([{ description: 'Loaves' }]);
    const after = await readDocumentLines(db, TENANT, { document, documentId });
    await save([...after.lines, rolls], after.revision);
    expect(await stored(model)).toHaveLength(2);
  });

  it('replaces every line of a very long draft', async () => {
    const id = await make('Invoice');
    // More lines than one save accepts, as an import can leave behind.
    await db.query(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
       INSERT INTO invoice_line_items (id, slug, context, tenant_id, invoice_id, description, quantity, unit_price, amount)
       SELECT 'old-' || i, 'old-' || i, '', '${TENANT}', '${id}', 'Old', 1, 100, 100 FROM n`,
    );
    await set('Invoice', id, [loaves]);
    expect(await stored('Invoice')).toHaveLength(1);
  }, 60_000);

  it('leaves a draft alone when its money is already fixed', async () => {
    const id = await make('Invoice');
    await set('Invoice', id, [loaves]);
    await db.query("UPDATE invoices SET money_snapshot_id = 'fixed'");
    expect(await refused(set('Invoice', id, []))).toMatch(/^409 /);
    expect(await stored('Invoice')).toHaveLength(1);
  });

  it.each([
    'Estimate',
    'WholesaleOrder',
  ])('leaves a draft %s alone when its money is already fixed', async (model) => {
    const documentId = await make(model);
    await set(model, documentId, [loaves]);
    await db.query("UPDATE contracts SET money_snapshot_id = 'fixed'");
    const before = await stored(model);
    expect(await refused(set(model, documentId, [rolls]))).toMatch(/^409 /);
    expect(await stored(model)).toEqual(before);
    expect(
      await readDocumentLines(db, TENANT, { document: 'contract', documentId }),
    ).toMatchObject({ editable: false, totalMinor: 8875 });
  });

  it.each([
    [
      'prices now include tax',
      "UPDATE invoices SET line_amount_type = 'inclusive'",
    ],
    [
      'the lines were put in another order',
      'UPDATE invoice_line_items SET sort_order = 1 - sort_order',
    ],
    [
      'a line has a discount',
      "UPDATE invoice_line_items SET discount_type = 'percent', discount_rate = '10' WHERE sort_order = 0",
    ],
    [
      'a line has its own tax',
      "UPDATE invoice_line_items SET tax_mode = 'override' WHERE sort_order = 0",
    ],
  ])('refuses an old list when %s', async (_what, change) => {
    const documentId = await make('Invoice');
    const target = { document: 'invoice' as const, documentId };
    await set('Invoice', documentId, [loaves, rolls]);
    const { lines, revision } = await readDocumentLines(db, TENANT, target);
    await db.query(change);
    expect(
      await refused(
        setDocumentLines(db, TENANT, { ...target, lines, revision }),
      ),
    ).toMatch(/^409 /);
  });

  it('refuses a list that was read from another document', async () => {
    const [one, two] = [await make('Invoice'), await make('Invoice')];
    const { revision } = await readDocumentLines(db, TENANT, {
      document: 'invoice',
      documentId: one,
    });
    expect(
      await refused(
        setDocumentLines(db, TENANT, {
          document: 'invoice',
          documentId: two,
          lines: [loaves],
          revision,
        }),
      ),
    ).toMatch(/^409 /);
  });

  it('refuses a line that is not a line', async () => {
    const id = await make('Invoice');
    expect(await refused(set('Invoice', id, [null as never]))).toBe(
      '400 Describe every line.',
    );
  });

  it('refuses prices typed in a currency the document no longer has', async () => {
    const documentId = await make('Invoice');
    const target = { document: 'invoice' as const, documentId };
    const { revision } = await readDocumentLines(db, TENANT, target);
    await inTenant(async () => {
      const invoice = await (await InvoiceCollection.create({ db })).get(
        { id: documentId },
        { cache: false },
      );
      if (!invoice) throw new Error('missing');
      invoice.currency = 'JPY';
      await invoice.save();
    });
    // 17.75 dollars is 1775 cents, which would be 1775 yen.
    expect(
      await refused(
        setDocumentLines(db, TENANT, { ...target, lines: [loaves], revision }),
      ),
    ).toMatch(/^409 /);
    expect(await stored('Invoice')).toEqual([]);
  });

  it('shows a credit note, and does not touch it', async () => {
    const id = await make('Invoice');
    await db.query("UPDATE invoices SET kind = 'credit_note' WHERE id = ?", id);
    expect(await refused(set('Invoice', id, [loaves]))).toBe(
      '400 The lines of a credit note cannot be changed here.',
    );
    expect(await stored('Invoice')).toEqual([]);
    const shown = await readDocumentLines(db, TENANT, {
      document: 'invoice',
      documentId: id,
    });
    expect(shown).toMatchObject({ editable: false, lines: [] });
    expect(shown).not.toHaveProperty('owedMinor');
  });

  it('leaves stock orders and sent invoices alone', async () => {
    const order = await make('Order');
    expect(await refused(set('Order', order, [loaves]))).toBe(
      '400 The items on this order are changed with its stock.',
    );
    const id = await make('Invoice');
    await set('Invoice', id, [loaves]);
    await inTenant(async () => {
      const invoice = await (await InvoiceCollection.create({ db })).get(
        { id },
        { cache: false },
      );
      invoice?.markSent();
      await invoice?.save();
    });
    expect(await refused(set('Invoice', id, []))).toMatch(
      /^409 This is no longer a draft/,
    );
    expect(await stored('Invoice')).toHaveLength(1);
  });
});
