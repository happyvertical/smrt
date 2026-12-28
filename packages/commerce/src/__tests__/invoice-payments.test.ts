import { getTestDatabase } from '@happyvertical/smrt-core';
import { JournalCollection } from '@happyvertical/smrt-ledgers';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import { PaymentAllocationCollection } from '../collections/PaymentAllocationCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import { readDocumentLines } from '../document-lines.js';
import { ensureCommerceTenant } from '../index.js';
import {
  recordInvoicePayment,
  recordInvoiceSent,
} from '../invoice-payments.js';
import type { MoneyValidationError } from '../money.js';
import { reverseRecordedPayment } from '../payment-reversal.js';
import * as settlement from '../settlement-accounts.js';
import { PaymentMethod } from '../types/index.js';

vi.mock('../settlement-accounts.js', { spy: true });

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/** A bakery bills a cafe that pays in parts (#6497). */
describe.skipIf(process.env.SMRT_TEST_PGLITE === '1')(
  'invoice payments',
  () => {
    let db: DatabaseInterface;
    let number = 0;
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
          invoiceNumber: `INV-${++number}`,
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
        '409 This payment was already recorded with other details. Reload the page to see it.',
      );
    });

    it('refuses to repeat a payment that was reversed', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      const { paymentId } = await pay(id, 'mistake', 8875);
      await inTenant(() =>
        reverseRecordedPayment({
          db,
          tenantId: TENANT,
          paymentId,
          actorId: 'owner',
          reason: 'Wrong invoice',
          requestId: 'undo',
        }),
      );
      expect(await refused(pay(id, 'mistake', 8875))).toBe(
        '409 This payment was recorded and then reversed. Reload the page to record another.',
      );
      expect(await pay(id, 'again', 3000)).toMatchObject({
        status: 'partial',
        paidMinor: 3000,
        owedMinor: 5875,
      });
    });

    it.each([
      { method: PaymentMethod.CHECK, reference: 'RCPT-1' },
      { method: PaymentMethod.CASH, reference: 'CHK-99' },
    ])('refuses to repeat a request with other details %o', async (changed) => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      const first = {
        invoiceId: id,
        operationId: 'one',
        amountMinor: 3000,
        method: PaymentMethod.CASH,
        reference: 'RCPT-1',
      };
      const { paymentId } = await recordInvoicePayment(db, TENANT, first);
      // The same details, typed with a space, are the same request.
      expect(
        await recordInvoicePayment(db, TENANT, {
          ...first,
          reference: ' RCPT-1 ',
        }),
      ).toMatchObject({ paymentId });
      expect(
        await refused(
          recordInvoicePayment(db, TENANT, { ...first, ...changed }),
        ),
      ).toMatch(/^409 This payment was already recorded with other details/);
    });

    it('says only what can be paid now while part is held back', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      await db.query(
        'UPDATE invoices SET retention_state_json = ? WHERE id = ?',
        JSON.stringify({
          version: 1,
          currency: 'AUD',
          creditPolicy: 'retained-first',
          retainedMinor: 875,
          requestId: 'hold',
          policyVersion: '1',
          evidenceRef: 'contract',
          actorId: 'owner',
          reason: 'Held until done',
          recordedAt: '2026-12-01T00:00:00.000Z',
          releases: [],
        }),
        id,
      );
      const shown = () =>
        readDocumentLines(db, TENANT, { document: 'invoice', documentId: id });
      expect(await shown()).toMatchObject({ owedMinor: 8000, heldMinor: 875 });
      expect(await pay(id, 'all', 8000)).toMatchObject({
        owedMinor: 0,
        status: 'partial',
      });
      expect(await shown()).toMatchObject({ owedMinor: 0, paidMinor: 8000 });
    });

    it('can still send a draft whose early payment was taken back', async () => {
      const id = await draft();
      const accounts = await settlement.ensureTenantSettlementAccounts(
        db,
        TENANT,
        { currency: 'AUD' },
      );
      await inTenant(async () => {
        const invoice = await (await InvoiceCollection.create({ db })).get({
          id,
        });
        const payment = await (await PaymentCollection.create({ db })).create({
          customerId: invoice?.customerId,
          amount: 100,
          currency: 'AUD',
          method: PaymentMethod.CASH,
        });
        await payment.recordPayment(accounts);
        await (
          await PaymentAllocationCollection.create({ db })
        ).allocatePayment({
          paymentId: String(payment.id),
          allocations: [
            { id: crypto.randomUUID(), invoiceId: id, amount: 100 },
          ],
        });
        await reverseRecordedPayment({
          db,
          tenantId: TENANT,
          paymentId: String(payment.id),
          actorId: 'owner',
          reason: 'Too early',
          requestId: 'undo',
        });
      });
      expect(
        await readDocumentLines(db, TENANT, {
          document: 'invoice',
          documentId: id,
        }),
      ).toMatchObject({ status: 'draft', editable: false });
      expect(await recordInvoiceSent(db, TENANT, id)).toMatchObject({
        status: 'sent',
        owedMinor: 8875,
      });
    });

    it('keeps nothing when the money cannot be applied', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      const journals = await count(JournalCollection);
      const apply = vi
        .spyOn(PaymentAllocationCollection.prototype, 'allocatePayment')
        .mockRejectedValueOnce(new Error('cut off'));
      await expect(pay(id, 'cut-off', 3000)).rejects.toThrow('cut off');
      apply.mockRestore();
      expect(await count(PaymentCollection)).toBe(0);
      expect(await count(JournalCollection)).toBe(journals);
      expect(await pay(id, 'cut-off', 3000)).toMatchObject({ paidMinor: 3000 });
    });

    it('checks what is owed again once it holds the lock', async () => {
      const id = await draft();
      await recordInvoiceSent(db, TENANT, id);
      // Another person pays in full after the first check, before the money moves.
      const accounts = settlement.ensureTenantSettlementAccounts;
      const between = vi
        .spyOn(settlement, 'ensureTenantSettlementAccounts')
        .mockImplementationOnce(async (...args) => {
          await pay(id, 'other-person', 8875);
          return accounts(...args);
        });
      const answer = await refused(pay(id, 'slow', 8875));
      between.mockRestore();
      expect(answer).toBe('409 Nothing is owed on this invoice.');
      expect(await count(PaymentCollection)).toBe(1);
    });

    it('treats the same request id on another invoice as its own payment', async () => {
      const [one, two] = [await draft(), await draft()];
      await recordInvoiceSent(db, TENANT, one);
      await recordInvoiceSent(db, TENANT, two);
      const first = await pay(one, 'same', 3000);
      const second = await pay(two, 'same', 3000);
      expect(second.paymentId).not.toBe(first.paymentId);
      expect(second).toMatchObject({ invoiceId: two, paidMinor: 3000 });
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
      expect(
        await refused(
          recordInvoicePayment(db, TENANT, {
            invoiceId: id,
            operationId: 'bad-reference',
            amountMinor: 100,
            reference: 7 as never,
          }),
        ),
      ).toBe('400 Enter the reference as text.');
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
