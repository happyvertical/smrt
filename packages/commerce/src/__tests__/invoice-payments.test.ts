import { getTestDatabase } from '@happyvertical/smrt-core';
import { JournalCollection } from '@happyvertical/smrt-ledgers';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import { ensureCommerceTenant } from '../index.js';
import {
  recordInvoicePayment,
  recordInvoiceSent,
} from '../invoice-payments.js';
import type { MoneyValidationError } from '../money.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/** A bakery bills a cafe that pays in parts (#6497). */
describe.skipIf(process.env.SMRT_TEST_PGLITE === '1')(
  'invoice payments',
  () => {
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

    const draft = (withLine = true) =>
      inTenant(async () => {
        const customer = await (await CustomerCollection.create({ db })).create(
          {
            name: 'Corner Cafe',
          },
        );
        const invoice = await (await InvoiceCollection.create({ db })).create({
          customerId: customer.id,
          invoiceNumber: 'INV-1',
          currency: 'AUD',
        });
        if (withLine)
          await (await InvoiceLineItemCollection.create({ db })).create({
            invoiceId: invoice.id,
            description: 'Loaves',
            quantity: 5,
            unitPrice: 1775,
          });
        return String(invoice.id);
      });
    const pay = (invoiceId: string, operationId: string, amountMinor: number) =>
      recordInvoicePayment(db, TENANT, { invoiceId, operationId, amountMinor });
    const count = (what: typeof PaymentCollection | typeof JournalCollection) =>
      inTenant(async () => (await what.create({ db } as never)).count());
    const refused = (run: Promise<unknown>) =>
      run.then(
        () => 'accepted',
        (error: MoneyValidationError) =>
          `${error.status} ${error.publicMessage}`,
      );

    it('takes part payments until nothing is owed', async () => {
      const id = await draft();
      expect(await recordInvoiceSent(db, TENANT, id)).toMatchObject({
        status: 'sent',
        currency: 'AUD',
        owedMinor: 8875,
      });
      expect(await pay(id, 'first', 3000)).toMatchObject({
        status: 'partial',
        paidMinor: 3000,
        owedMinor: 5875,
      });
      expect(await pay(id, 'second', 5875)).toMatchObject({
        status: 'paid',
        paidMinor: 8875,
        owedMinor: 0,
      });
      expect(await refused(pay(id, 'third', 1))).toBe(
        '409 Nothing is owed on this invoice.',
      );
    });

    it('takes the money once when a request is repeated', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      const first = await pay(id, 'same', 3000);
      const journals = await count(JournalCollection);
      expect(await pay(id, 'same', 3000)).toEqual(first);
      expect(await count(PaymentCollection)).toBe(1);
      expect(await count(JournalCollection)).toBe(journals);
      expect(await refused(pay(id, 'same', 4000))).toBe(
        '409 This payment was already recorded with other details.',
      );
    });

    it('finishes a payment that was interrupted before it was applied', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      const { paymentId } = await pay(id, 'cut-off', 3000);
      await db.query('DELETE FROM payment_allocations');
      await db.query(
        "UPDATE invoices SET amount_paid = 0, status = 'sent' WHERE id = ?",
        id,
      );
      expect(await pay(id, 'cut-off', 3000)).toMatchObject({
        paymentId,
        paidMinor: 3000,
      });
      expect(await count(PaymentCollection)).toBe(1);
    });

    it('says why in plain words, and changes nothing', async () => {
      const empty = await draft(false);
      expect(await refused(recordInvoiceSent(db, TENANT, empty))).toBe(
        '400 Add at least one line before you send this invoice.',
      );
      const id = await draft();
      expect(await refused(pay(id, 'early', 100))).toBe(
        '409 Mark this invoice as sent before you record a payment.',
      );
      await recordInvoiceSent(db, TENANT, id);
      expect(await refused(pay(id, 'zero', 0))).toBe(
        '400 Enter an amount more than zero.',
      );
      expect(await refused(pay(id, 'over', 8876))).toBe(
        '400 This is more than is still owed on the invoice.',
      );
      expect(
        await refused(
          recordInvoicePayment(db, OTHER, {
            invoiceId: id,
            operationId: 'other-tenant',
            amountMinor: 100,
          }),
        ),
      ).toBe('400 This invoice does not exist.');
      expect(await count(PaymentCollection)).toBe(0);
    });
  },
);
