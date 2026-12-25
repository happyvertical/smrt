/** Reversing a payment recorded by hand (#6512). */
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  AccountCollection,
  JournalCollection,
  JournalEntryCollection,
} from '@happyvertical/smrt-ledgers';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountingPaymentSyncCollection } from '../collections/AccountingSyncRecordCollections.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import { PaymentAllocationCollection } from '../collections/PaymentAllocationCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import { PayoutCollection } from '../collections/PayoutCollection.js';
import { TaxCodeCollection } from '../collections/TaxCodeCollection.js';
import { TaxComponentCollection } from '../collections/TaxComponentCollection.js';
import { TaxSettingsCollection } from '../collections/TaxSettingsCollection.js';
import { VendorCollection } from '../collections/VendorCollection.js';
import { loadInvoiceDocument } from '../invoice-document.js';
import { writeAccountingSyncRecord } from '../models/AccountingSyncRecords.js';
import { Invoice } from '../models/Invoice.js';
import type { Payment } from '../models/Payment.js';
import {
  PaymentReversalRefusedError,
  type ReverseRecordedPaymentInput,
  reverseRecordedPayment,
} from '../payment-reversal.js';
import {
  ensureTenantSettlementAccounts,
  type TenantSettlementAccounts,
} from '../settlement-accounts.js';
import { InvoiceStatus, PaymentMethod, PaymentStatus } from '../types/index.js';

const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const PAID_ON = '2026-12-01';
const FUTURE = new Date('2099-01-01T12:00:00.000Z');
const PAST = new Date('2026-01-15T12:00:00.000Z');

describe('reverseRecordedPayment (#6512)', () => {
  let db: DatabaseInterface;
  let tenantId: string;
  let customerId: string;
  let taxCodeId: string;
  let accounts: TenantSettlementAccounts;

  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    enableTenancy();
    tenantId = randomUUID();
    accounts = await ensureTenantSettlementAccounts(db, tenantId, {
      currency: 'CAD',
    });
    await inTenant(async () => {
      const gst = await (await TaxComponentCollection.create({ db })).create({
        name: 'GST',
        percent: '5',
      });
      const code = await (await TaxCodeCollection.create({ db })).create({
        code: 'gst',
        name: 'GST',
        components: [{ taxComponentId: String(gst.id), compound: false }],
      });
      taxCodeId = String(code.id);
      const settings = await (
        await TaxSettingsCollection.create({ db })
      ).getOrCreateForTenant(tenantId);
      settings.defaultSalesTaxCodeId = taxCodeId;
      await settings.save();
      const customer = await (await CustomerCollection.create({ db })).create({
        name: 'Riverstone Newsroom',
      });
      customerId = String(customer.id);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    disableTenancy();
    await db.close?.();
  });

  function inTenant<T>(operation: () => Promise<T>): Promise<T> {
    return withTenant({ tenantId }, operation);
  }
  const invoicesOf = () => InvoiceCollection.create({ db });
  const paymentsOf = () => PaymentCollection.create({ db });
  const allocationsOf = () => PaymentAllocationCollection.create({ db });

  async function loadInvoice(id: string): Promise<Invoice> {
    const invoice = await (await invoicesOf()).get({ id }, { cache: false });
    if (!invoice) throw new Error('Expected invoice');
    return invoice;
  }
  async function loadPayment(id: string): Promise<Payment> {
    const payment = await (await paymentsOf()).get({ id }, { cache: false });
    if (!payment) throw new Error('Expected payment');
    return payment;
  }

  /** An invoice of $100.00 plus $5.00 GST. */
  async function invoice(
    options: {
      dueDate?: Date | null;
      state?: 'draft' | 'sent' | 'viewed';
    } = {},
  ): Promise<string> {
    const { dueDate = FUTURE, state = 'sent' } = options;
    const created = await (await invoicesOf()).create({
      customerId,
      invoiceNumber: `INV-${randomUUID().slice(0, 8)}`,
      currency: 'CAD',
      issueDate: new Date('2026-01-01T12:00:00.000Z'),
      dueDate,
    });
    const id = String(created.id);
    await (await InvoiceLineItemCollection.create({ db })).create({
      invoiceId: id,
      description: 'Service',
      quantity: 1,
      unitPrice: 10000,
      taxMode: 'override',
      taxCodeId,
    });
    if (state === 'draft') return id;
    const sent = await loadInvoice(id);
    sent.markSent();
    await sent.save();
    if (state === 'viewed') {
      const viewed = await loadInvoice(id);
      viewed.markViewed();
      await viewed.save();
    }
    return id;
  }

  /** Record a payment by hand and apply it. */
  async function pay(
    applied: readonly (readonly [invoiceId: string, amount: number])[],
    options: Record<string, unknown> = {},
    record = true,
  ): Promise<string> {
    const payment = await (await paymentsOf()).create({
      customerId,
      amount: applied.reduce((sum, [, amount]) => sum + amount, 0),
      currency: 'CAD',
      method: PaymentMethod.E_TRANSFER,
      reference: 'CA7x2',
      ...options,
    });
    if (record)
      await payment.recordPayment({
        ledgerId: accounts.ledgerId,
        cashAccountId: accounts.cashAccountId,
        receivablesAccountId: accounts.receivablesAccountId,
        effectiveOn: PAID_ON,
      });
    if (applied.length)
      await (await allocationsOf()).allocatePayment({
        paymentId: String(payment.id),
        allocations: applied.map(([invoiceId, amount]) => ({
          id: randomUUID(),
          invoiceId,
          amount,
        })),
      });
    return String(payment.id);
  }

  const reverse = (
    paymentId: string,
    options: Partial<ReverseRecordedPaymentInput> = {},
  ) =>
    reverseRecordedPayment({
      db,
      tenantId,
      paymentId,
      actorId: 'user-1',
      reason: 'Typed against the wrong invoice',
      requestId: 'request-1',
      ...options,
    });

  const journalsOf = async () =>
    (await JournalCollection.create({ db })).list({ where: { tenantId } });

  async function movements(journalId: string) {
    const rows = await (await JournalEntryCollection.create({ db })).list({
      where: { journalId },
    });
    return rows
      .map(({ accountId, debit, credit, currency }) => ({
        accountId,
        debit,
        credit,
        currency,
      }))
      .sort((a, b) => a.debit - b.debit);
  }

  async function refused(
    paymentId: string,
    code: string,
    message: RegExp,
    options: Partial<ReverseRecordedPaymentInput> = {},
  ) {
    const journals = (await journalsOf()).length;
    const before = (await loadPayment(paymentId)).status;
    const error = await reverse(paymentId, options).then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(PaymentReversalRefusedError);
    expect(error).toMatchObject({ code });
    expect((error as PaymentReversalRefusedError).publicMessage).toMatch(
      message,
    );
    expect(await journalsOf()).toHaveLength(journals);
    expect((await loadPayment(paymentId)).status).toBe(before);
  }

  it('keeps the record, posts a dated opposite journal and reopens the invoice', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const paymentId = await pay([[id, 10500]]);
      const before = await loadPayment(paymentId);
      const [row] = await (await allocationsOf()).findByPayment(paymentId);
      const original = await movements(before.journalId);
      expect(await loadInvoice(id)).toMatchObject({ status: 'paid' });

      const outcome = await reverse(paymentId, { effectiveOn: '2026-12-05' });
      expect(outcome).toMatchObject({
        paymentId,
        reversedBy: 'user-1',
        reason: 'Typed against the wrong invoice',
        replayed: false,
        invoices: [
          {
            invoiceId: id,
            status: 'sent',
            amountPaidMinor: 0,
            balanceMinor: 10500,
          },
        ],
      });

      const after = await loadPayment(paymentId);
      expect(after).toMatchObject({
        status: 'reversed',
        amount: 10500,
        method: 'e_transfer',
        reference: 'CA7x2',
        journalId: before.journalId,
        reversalJournalId: outcome.reversalJournalId,
        reversedBy: 'user-1',
        reversalReason: 'Typed against the wrong invoice',
      });
      expect(after.reversedAt).not.toBeNull();
      expect(after.paidAt).toEqual(before.paidAt);
      const kept = await (await allocationsOf()).get(
        { id: row.id },
        { cache: false },
      );
      expect(kept).toMatchObject({ amount: 10500, invoiceId: id, paymentId });
      expect(kept?.reversedAt).not.toBeNull();

      expect(await movements(before.journalId)).toEqual(original);
      expect(await movements(outcome.reversalJournalId)).toEqual([
        {
          accountId: accounts.cashAccountId,
          debit: 0,
          credit: 10500,
          currency: 'CAD',
        },
        {
          accountId: accounts.receivablesAccountId,
          debit: 10500,
          credit: 0,
          currency: 'CAD',
        },
      ]);
      const journals = await JournalCollection.create({ db });
      const reversing = await journals.get({ id: outcome.reversalJournalId });
      expect(reversing).toMatchObject({
        status: 'posted',
        ledgerId: accounts.ledgerId,
        sourceRef: `${paymentId}:reversal`,
      });
      expect(new Date(reversing?.date as Date).toISOString()).toBe(
        '2026-12-05T12:00:00.000Z',
      );
      expect((await journals.get({ id: before.journalId }))?.status).toBe(
        'posted',
      );

      const reopened = await loadInvoice(id);
      expect(reopened).toMatchObject({
        amountPaid: 0,
        taxAmount: 500,
        totalAmount: 10500,
        paidDate: null,
      });
      expect(
        await loadInvoiceDocument({
          db,
          tenantId,
          invoiceId: id,
          billTo: { name: 'Riverstone Newsroom', address: '' },
        }),
      ).toMatchObject({
        payments: [],
        paidMinor: 0,
        taxMinor: 500,
        balanceDueMinor: 10500,
      });
    });
  });

  it.each([
    ['unpaid', 'sent' as const, FUTURE, 'sent'],
    ['viewed', 'viewed' as const, FUTURE, 'viewed'],
    ['past due', 'sent' as const, PAST, 'overdue'],
    ['past due and viewed', 'viewed' as const, PAST, 'overdue'],
    ['without a due date', 'sent' as const, null, 'sent'],
    ['never delivered', 'draft' as const, PAST, 'draft'],
  ])('returns an invoice that is %s to the right state', async (_name, state, dueDate, expected) => {
    await inTenant(async () => {
      const id = await invoice({ state, dueDate });
      const paymentId = await pay([[id, 10500]]);
      expect((await loadInvoice(id)).status).toBe('paid');
      await reverse(paymentId);
      expect(await loadInvoice(id)).toMatchObject({
        status: expected,
        amountPaid: 0,
      });
    });
  });

  it('leaves other payments counted and frees the room it held', async () => {
    await inTenant(async () => {
      const id = await invoice({ dueDate: PAST });
      const wrong = await pay([[id, 6500]]);
      await pay([[id, 4000]], { method: PaymentMethod.CASH });
      await expect(pay([[id, 1]])).rejects.toThrow('over-pay');
      await reverse(wrong);
      expect(await loadInvoice(id)).toMatchObject({
        status: 'partial',
        amountPaid: 4000,
        paidDate: null,
      });
      expect((await loadInvoice(id)).isOverdue()).toBe(true);
      const allocations = await allocationsOf();
      expect(await allocations.getTotalAllocatedToInvoice(id)).toBe(4000);
      expect(await allocations.getTotalAllocatedFromPayment(wrong)).toBe(0);
      expect(await allocations.findByPaymentAndInvoice(wrong, id)).toBeNull();
      expect(await allocations.findByInvoice(id)).toHaveLength(1);
      expect(await allocations.findReversedByPayment(wrong)).toHaveLength(1);
      const printed = await loadInvoiceDocument({
        db,
        tenantId,
        invoiceId: id,
        billTo: { name: 'Riverstone Newsroom', address: '' },
      });
      expect(printed).toMatchObject({
        payments: [{ method: 'cash', amountMinor: 4000 }],
        paidMinor: 4000,
        balanceDueMinor: 6500,
      });
      expect(printed.payments).toHaveLength(1);

      await pay([[id, 6500]]);
      expect((await loadInvoice(id)).status).toBe('paid');
    });
  });

  it('recomputes every invoice of a split payment together, and an unapplied rest', async () => {
    await inTenant(async () => {
      const first = await invoice();
      const second = await invoice({ dueDate: PAST });
      const paymentId = await pay(
        [
          [first, 10500],
          [second, 2000],
        ],
        { amount: 15000 },
      );
      const outcome = await reverse(paymentId);
      expect(outcome.invoices).toHaveLength(2);
      expect(outcome.invoices).toEqual(
        expect.arrayContaining([
          {
            invoiceId: first,
            status: 'sent',
            amountPaidMinor: 0,
            balanceMinor: 10500,
          },
          {
            invoiceId: second,
            status: 'overdue',
            amountPaidMinor: 0,
            balanceMinor: 10500,
          },
        ]),
      );
      expect(
        (await movements(outcome.reversalJournalId)).map((row) => row.debit),
      ).toEqual([0, 15000]);

      const unapplied = await pay([], { amount: 500 });
      expect((await reverse(unapplied)).invoices).toEqual([]);
    });
  });

  it('reverses once when the same request is pressed twice or retried', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const paymentId = await pay([[id, 10500]]);
      const journals = (await journalsOf()).length;
      const first = await reverse(paymentId);
      const again = await reverse(paymentId);
      expect(again).toEqual({ ...first, replayed: true });
      expect(await journalsOf()).toHaveLength(journals + 1);
      await refused(paymentId, 'ALREADY_REVERSED', /already been reversed/, {
        requestId: 'request-2',
      });
      await refused(paymentId, 'ALREADY_REVERSED', /already been reversed/, {
        reason: 'Something else',
      });
    });
  });

  it('reverses once when two presses arrive together', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const paymentId = await pay([[id, 10500]]);
      const journals = (await journalsOf()).length;
      const settled = await Promise.allSettled([
        reverse(paymentId),
        reverse(paymentId),
      ]);
      expect(settled.some((press) => press.status === 'fulfilled')).toBe(true);
      expect((await reverse(paymentId)).replayed).toBe(true);
      expect(await journalsOf()).toHaveLength(journals + 1);
      expect((await loadInvoice(id)).amountPaid).toBe(0);
    });
  });

  it('undoes everything when one invoice cannot be saved', async () => {
    await inTenant(async () => {
      const first = await invoice();
      const second = await invoice();
      const paymentId = await pay([
        [first, 10500],
        [second, 10500],
      ]);
      const journals = (await journalsOf()).length;
      const save = Invoice.prototype.save;
      let saves = 0;
      vi.spyOn(Invoice.prototype, 'save').mockImplementation(async function (
        this: Invoice,
        ...args
      ) {
        saves += 1;
        if (saves === 2) throw new Error('disk full');
        return save.apply(this, args);
      });
      await expect(reverse(paymentId)).rejects.toThrow('disk full');
      vi.restoreAllMocks();
      expect(await loadPayment(paymentId)).toMatchObject({
        status: 'completed',
        reversedBy: '',
      });
      expect(await journalsOf()).toHaveLength(journals);
      expect(
        await (await allocationsOf()).findByPayment(paymentId),
      ).toHaveLength(2);
      for (const id of [first, second])
        expect((await loadInvoice(id)).status).toBe('paid');
      await reverse(paymentId);
      expect((await loadInvoice(second)).status).toBe('sent');
    });
  });

  it.each([
    ['backendId', { backendId: 'stripe' }],
    [
      'crypto backend reference',
      { method: PaymentMethod.CRYPTO, backendTxRef: '0xabc' },
    ],
    ['externalProvider', { externalProvider: 'stripe' }],
    ['externalId', { externalId: 'in_1' }],
    ['nativeCurrency', { nativeCurrency: 'BTC' }],
    [
      'card transaction',
      { method: PaymentMethod.CREDIT_CARD, transactionId: 'pi_1' },
    ],
    [
      'crypto transaction',
      { method: PaymentMethod.CRYPTO, transactionId: '0x1' },
    ],
  ])('refuses money a provider collected (%s)', async (_name, options) => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]], options);
      await refused(paymentId, 'PROVIDER_COLLECTED', /through the provider/);
    });
  });

  it('keeps the proof that a provider collected a completed payment', async () => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]], {
        method: PaymentMethod.CREDIT_CARD,
        externalProvider: 'stripe',
        externalId: 'in_1',
        backendId: 'stripe',
        backendTxRef: 'ch_1',
        transactionId: 'pi_1',
      });
      for (const change of [
        { externalProvider: '' },
        { externalId: '' },
        { backendId: '' },
        { backendTxRef: '' },
        { transactionId: '' },
        { method: PaymentMethod.CASH },
      ]) {
        const edited = Object.assign(await loadPayment(paymentId), change);
        await expect(edited.save()).rejects.toThrow('cannot be cleared');
      }
      const typed = await loadPayment(await pay([], { amount: 500 }));
      typed.externalId = 'books-1';
      typed.method = PaymentMethod.CASH;
      await typed.save();
      expect((await loadPayment(String(typed.id))).externalId).toBe('books-1');
    });
  });

  it('refuses when an account of the original journal is turned off', async () => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]]);
      const account = await (await AccountCollection.create({ db })).get({
        id: accounts.cashAccountId,
      });
      if (!account) throw new Error('Expected account');
      account.active = false;
      await account.save();
      await refused(paymentId, 'ACCOUNT_INACTIVE', /turned off/);
    });
  });

  it('accepts a typed reference kept as the transaction id and backend reference', async () => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]], {
        method: PaymentMethod.BANK_TRANSFER,
        transactionId: 'manual:cheque-42',
        backendTxRef: 'cheque-42',
      });
      expect((await reverse(paymentId)).replayed).toBe(false);
    });
  });

  it.each([
    ['in_flight', '', '', true],
    ['unknown', '', 'UNKNOWN_OUTCOME', true],
    ['synced', '', '', true],
    ['rejected', 'smrt_pay_1', 'REJECTED', true],
    ['rejected', '', 'ABSENT_AT_PROVIDER', true],
    ['rejected', '', 'REJECTED', false],
  ] as const)('checks an accounting push that is %s (pin "%s", %s)', async (status, pinnedRequestId, lastError, refuses) => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]]);
      const row = await (
        await AccountingPaymentSyncCollection.create({ db })
      ).build({
        tenantId,
        realmId: 'realm',
        environment: 'sandbox',
        provider: 'quickbooks',
        paymentId,
        status,
        requestId: 'smrt_pay_1',
        pinnedRequestId,
        lastError,
      });
      await writeAccountingSyncRecord(row, () => row.save());
      if (refuses)
        await refused(paymentId, 'ALREADY_SYNCED', /accounting software/);
      else expect((await reverse(paymentId)).replayed).toBe(false);
    });
  });

  it('refuses a payment marked as synced', async () => {
    await inTenant(async () => {
      for (const options of [
        { syncedAt: new Date() },
        { externalProvider: 'quickbooks', externalId: 'qb-1' },
      ])
        await refused(
          await pay([[await invoice(), 10500]], options),
          'ALREADY_SYNCED',
          /accounting software/,
        );
    });
  });

  it('refuses a payment whose invoice has been credited', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const paymentId = await pay([[id, 10500]]);
      const [line] = await (
        await InvoiceLineItemCollection.create({ db })
      ).findByInvoice(id);
      const credit = await (await invoicesOf()).create({
        kind: 'credit_note',
        creditedInvoiceId: id,
        customerId,
        invoiceNumber: 'CN-1',
        currency: 'CAD',
      });
      await (await InvoiceLineItemCollection.create({ db })).create({
        invoiceId: String(credit.id),
        creditedLineId: String(line.id),
        description: 'Credit',
        quantity: 1,
        unitPrice: 0,
        creditCalculationBasis: {
          kind: 'net_amount',
          netMinor: 1000,
          sourceQuantity: '1',
          sourceUnitPrice: 10000,
          sourceDiscountType: 'none',
          sourceDiscountRate: '0',
          sourceDiscountMinor: 0,
        },
      });
      const issued = await loadInvoice(String(credit.id));
      issued.status = InvoiceStatus.SENT;
      await issued.save();
      await refused(paymentId, 'HAS_REFUND_OR_CREDIT', /credit note or refund/);
    });
  });

  it('refuses a refunded payment, a refund, and one with a refund against it', async () => {
    await inTenant(async () => {
      const refunded = await pay([[await invoice(), 10500]]);
      const row = await loadPayment(refunded);
      row.status = PaymentStatus.REFUNDED;
      await row.save();
      await refused(refunded, 'HAS_REFUND_OR_CREDIT', /has been refunded/);

      const paid = await pay([[await invoice(), 10500]]);
      const refund = await pay([], {
        kind: 'refund',
        amount: 100,
        refundOfPaymentId: paid,
      });
      await refused(refund, 'IS_REFUND', /refund paid to a customer/);
      await refused(paid, 'HAS_REFUND_OR_CREDIT', /has a refund against it/);
    });
  });

  it('refuses a payment that paid a supplier, and a payout from a reversed one', async () => {
    await inTenant(async () => {
      const vendor = await (await VendorCollection.create({ db })).create({
        name: 'Supplier',
      });
      const payouts = await PayoutCollection.create({ db });
      const used = await pay([], { amount: 500 });
      await (
        await payouts.createFromPayment({
          payment: await loadPayment(used),
          vendorId: String(vendor.id),
          operatorFee: 0,
        })
      ).save();
      await refused(used, 'HAS_PAYOUT', /supplier has been paid/);

      const reversed = await pay([], { amount: 500 });
      await reverse(reversed);
      await expect(
        payouts
          .createFromPayment({
            payment: await loadPayment(reversed),
            vendorId: String(vendor.id),
            operatorFee: 0,
          })
          .then((payout) => payout.save()),
      ).rejects.toThrow('reversed payment');
    });
  });

  it('refuses an unrecorded payment, bad input and a date before the payment', async () => {
    await inTenant(async () => {
      const pending = await pay([[await invoice(), 10500]], {}, false);
      await refused(pending, 'NOT_RECORDED', /never recorded/);
      const paymentId = await pay([[await invoice(), 10500]]);
      for (const options of [
        { reason: '  ' },
        { actorId: '' },
        { requestId: '' },
        { effectiveOn: '2026-02-30' },
        { effectiveOn: 'tomorrow' },
      ])
        await refused(paymentId, 'INVALID_INPUT', /./, options);
      await refused(paymentId, 'DATE_BEFORE_PAYMENT', /before the payment/, {
        effectiveOn: '2026-11-30',
      });
      await expect(reverse(randomUUID())).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  it('dates a same-evening reversal no earlier than a payment stamped the next UTC day', async () => {
    await inTenant(async () => {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date('2026-12-06T02:00:00.000Z'),
      });
      try {
        const payment = await (await paymentsOf()).create({
          customerId,
          amount: 500,
          currency: 'CAD',
          method: PaymentMethod.CASH,
        });
        await payment.recordPayment({
          ledgerId: accounts.ledgerId,
          cashAccountId: accounts.cashAccountId,
          receivablesAccountId: accounts.receivablesAccountId,
        });
        const { reversalJournalId } = await reverse(String(payment.id), {
          effectiveOn: '2026-12-05',
        });
        const journal = await (await JournalCollection.create({ db })).get({
          id: reversalJournalId,
        });
        expect(new Date(journal?.date as Date).toISOString()).toBe(
          '2026-12-06T02:00:00.000Z',
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('reverses a payment posted to accounts without a ledger', async () => {
    await inTenant(async () => {
      const chart = await AccountCollection.create({ db });
      const [cash, receivables] = await Promise.all(
        ['1000-old', '1200-old'].map((number) =>
          chart.create({ number, name: number, type: 'asset' }),
        ),
      );
      const payment = await (await paymentsOf()).create({
        customerId,
        amount: 500,
        currency: 'CAD',
        method: PaymentMethod.CASH,
      });
      await payment.recordPayment({
        ledgerId: '',
        cashAccountId: String(cash.id),
        receivablesAccountId: String(receivables.id),
      });
      const { reversalJournalId } = await reverse(String(payment.id));
      expect(await movements(reversalJournalId)).toMatchObject([
        { accountId: cash.id, credit: 500 },
        { accountId: receivables.id, debit: 500 },
      ]);
    });
  });

  it('refuses when the original journal was voided or is missing', async () => {
    await inTenant(async () => {
      const paymentId = await pay([[await invoice(), 10500]]);
      const { journalId } = await loadPayment(paymentId);
      await db.query(
        "UPDATE journals SET status = 'voided' WHERE id = ?",
        journalId,
      );
      await refused(paymentId, 'JOURNAL_UNAVAILABLE', /missing or was voided/);
    });
  });

  it('keeps tenants apart', async () => {
    const paymentId = await inTenant(async () =>
      pay([[await invoice(), 10500]]),
    );
    const other = randomUUID();
    await withTenant({ tenantId: other }, async () => {
      await expect(reverse(paymentId)).rejects.toMatchObject({
        code: 'INVALID_INPUT',
      });
      await expect(
        reverse(paymentId, { tenantId: other }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
    await expect(reverse(paymentId)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await inTenant(async () =>
      expect((await loadPayment(paymentId)).status).toBe('completed'),
    );
  });

  it('keeps a terminal invoice status and lowers only its paid amount', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const paymentId = await pay([[id, 4000]]);
      const lost = await loadInvoice(id);
      lost.writeOff();
      await lost.save();
      expect((await reverse(paymentId)).invoices).toEqual([
        {
          invoiceId: id,
          status: 'written_off',
          amountPaidMinor: 0,
          balanceMinor: 10500,
        },
      ]);
    });
  });

  it('writes reversal evidence only through the command and never again', async () => {
    await inTenant(async () => {
      const id = await invoice();
      const other = await invoice();
      const paymentId = await pay([[id, 10500]]);
      const allocations = await allocationsOf();
      const [row] = await allocations.findByPayment(paymentId);
      const allocationId = String(row.id);

      for (const change of [
        { status: PaymentStatus.REVERSED },
        { reversedAt: new Date() },
        { reversalReason: 'forged' },
      ]) {
        const forged = Object.assign(await loadPayment(paymentId), change);
        await expect(forged.save()).rejects.toThrow('reverseRecordedPayment');
      }
      await expect(
        (await paymentsOf()).create({
          customerId,
          amount: 1,
          currency: 'CAD',
          status: PaymentStatus.REVERSED,
        }),
      ).rejects.toThrow('reverseRecordedPayment');
      row.reversedAt = new Date();
      await expect(row.save()).rejects.toThrow('reverseRecordedPayment');

      await reverse(paymentId);
      const payment = await loadPayment(paymentId);
      expect(payment.isReversed()).toBe(true);
      payment.notes = 'edited';
      await expect(payment.save()).rejects.toThrow('cannot change');
      const restored = await loadPayment(paymentId);
      restored.status = PaymentStatus.COMPLETED;
      await expect(restored.save()).rejects.toThrow('cannot change');
      await expect((await loadPayment(paymentId)).delete()).rejects.toThrow(
        'cannot be deleted',
      );
      const kept = await allocations.get(
        { id: allocationId },
        { cache: false },
      );
      if (!kept) throw new Error('Expected allocation');
      kept.amount = 1;
      await expect(kept.save()).rejects.toThrow('cannot change');
      await expect(allocations.removeAllocation(allocationId)).rejects.toThrow(
        'cannot be deleted',
      );
      for (const allocation of [
        { id: allocationId, invoiceId: id, amount: 10500 },
        { id: randomUUID(), invoiceId: other, amount: 10500 },
      ])
        await expect(
          allocations.allocatePayment({ paymentId, allocations: [allocation] }),
        ).rejects.toThrow('cannot be applied');
      await expect(
        allocations.create({
          tenantId,
          paymentId,
          invoiceId: other,
          amount: 1,
        }),
      ).rejects.toThrow('cannot be applied');
      const payments = await paymentsOf();
      expect(await payments.findCompleted()).toEqual([]);
    });
  });
});
