import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { describe, expect, it } from 'vitest';
import {
  CustomerCollection,
  ensureCommerceTenant,
  InvoiceCollection,
} from '../index.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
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
