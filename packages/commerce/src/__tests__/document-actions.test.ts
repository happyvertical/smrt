import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ContractCollection,
  CustomerCollection,
  type Estimate,
  ensureCommerceTenant,
  InvoiceCollection,
  type MoneyValidationError,
  type WholesaleOrder,
} from '../index.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const LINES = ['documentLines', 'setDocumentLines'];

/** The actions behind the record page's lines and payments (#6497). */
describe('document actions', () => {
  const included = (model: string, surface: 'api' | 'mcp') => {
    const config = ObjectRegistry.getClass(
      `@happyvertical/smrt-commerce:${model}`,
    )?.config?.[surface];
    return typeof config === 'object' ? (config.include ?? []) : [];
  };

  it('are on REST, and money writes stay off MCP', () => {
    expect(included('Invoice', 'api')).toEqual(
      expect.arrayContaining([...LINES, 'recordSent', 'recordPayment']),
    );
    for (const model of ['Estimate', 'WholesaleOrder'])
      expect(included(model, 'api')).toEqual(expect.arrayContaining(LINES));
    // Stock orders change through their own operations.
    for (const model of ['Contract', 'Order', 'PurchaseOrder'])
      expect(included(model, 'api')).not.toContain('setDocumentLines');
    for (const model of ['Invoice', 'Estimate', 'WholesaleOrder'])
      expect(included(model, 'mcp')).toEqual(['list', 'get']);
  });

  describe.skipIf(process.env.SMRT_TEST_PGLITE === '1')('refuse', () => {
    let db: DatabaseInterface;
    beforeEach(async () => {
      db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
      enableTenancy();
      await ensureCommerceTenant(db, TENANT);
      await ensureCommerceTenant(db, OTHER);
    });
    afterEach(async () => {
      disableTenancy();
      await db.close?.();
    });
    const open = (tenantId: string) =>
      withTenant({ tenantId }, async () => {
        const facts = {
          customerId: (
            await (
              await CustomerCollection.create({ db })
            ).create({
              name: 'Corner Cafe',
            })
          ).id,
          currency: 'AUD',
        };
        const contracts = await ContractCollection.create({ db });
        return {
          invoice: await (await InvoiceCollection.create({ db })).create(facts),
          estimate: (await contracts.create({
            ...facts,
            _meta_type: 'Estimate',
          } as never)) as Estimate,
          wholesale: (await contracts.create({
            ...facts,
            _meta_type: 'WholesaleOrder',
          } as never)) as WholesaleOrder,
        };
      });
    const answer = (run: () => Promise<unknown>) =>
      withTenant({ tenantId: TENANT }, run).then(
        () => 'accepted',
        (error: MoneyValidationError) => `${error.status} ${error.message}`,
      );

    it('a request with nothing in it, in plain words', async () => {
      const { invoice, estimate, wholesale } = await open(TENANT);
      for (const body of [undefined, null] as never[]) {
        for (const document of [invoice, estimate, wholesale])
          expect(await answer(() => document.setDocumentLines(body))).toBe(
            '400 Send the lines as a list.',
          );
        expect(await answer(() => invoice.recordPayment(body))).toBe(
          '400 This payment has no request id.',
        );
      }
    });

    it("another tenant's document", async () => {
      const { invoice, estimate, wholesale } = await open(OTHER);
      const lines = [{ description: 'Loaves', quantity: 5, unitPrice: 1775 }];
      for (const document of [invoice, estimate, wholesale]) {
        expect(await answer(() => document.documentLines())).toMatch(/^400 /);
        expect(
          await answer(() => document.setDocumentLines({ lines })),
        ).toMatch(/^400 /);
      }
      expect(await answer(() => invoice.recordSent())).toMatch(/^400 /);
      expect(
        await answer(() =>
          invoice.recordPayment({ operationId: 'one', amountMinor: 1 }),
        ),
      ).toMatch(/^400 /);
    });

    it('a document that belongs to no tenant', async () => {
      const { invoice, estimate } = await open(TENANT);
      invoice.tenantId = null;
      estimate.tenantId = null;
      const why = '400 Commerce money documents require a tenant';
      expect(await answer(() => invoice.documentLines())).toBe(why);
      expect(await answer(() => estimate.documentLines())).toBe(why);
      expect(await answer(() => invoice.recordSent())).toBe(why);
      expect(
        await answer(() =>
          invoice.recordPayment({ operationId: 'one', amountMinor: 1 }),
        ),
      ).toBe(why);
    });
  });

  it.skipIf(process.env.SMRT_TEST_PGLITE === '1')(
    'take an invoice from empty to paid',
    async () => {
      const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
      enableTenancy();
      try {
        await ensureCommerceTenant(db, TENANT);
        await withTenant({ tenantId: TENANT }, async () => {
          const customer = await (
            await CustomerCollection.create({ db })
          ).create({ name: 'Corner Cafe' });
          const invoices = await InvoiceCollection.create({ db });
          const { id } = await invoices.create({
            customerId: customer.id,
            currency: 'AUD',
          });
          const open = async () => {
            const invoice = await invoices.get({ id }, { cache: false });
            if (!invoice) throw new Error('The invoice is missing.');
            return invoice;
          };
          expect(
            await (await open()).setDocumentLines({
              lines: [{ description: 'Loaves', quantity: 5, unitPrice: 1775 }],
            }),
          ).toMatchObject({
            editable: true,
            totalMinor: 8875,
            lines: [{ description: 'Loaves', amountMinor: 8875 }],
          });
          await (await open()).recordSent();
          await (await open()).recordPayment({
            operationId: 'one',
            amountMinor: 8000,
          });
          expect(await (await open()).documentLines()).toMatchObject({
            editable: false,
            status: 'partial',
            paidMinor: 8000,
            owedMinor: 875,
          });
        });
      } finally {
        disableTenancy();
        await db.close?.();
      }
    },
  );
});
