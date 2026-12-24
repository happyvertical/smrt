/** Seller details, their issue-time snapshot and the printable data (#6340). */
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  AccountCollection,
  JournalEntryCollection,
} from '@happyvertical/smrt-ledgers';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContractCollection } from '../collections/ContractCollection.js';
import { ContractLineItemCollection } from '../collections/ContractLineItemCollection.js';
import { CustomerCollection } from '../collections/CustomerCollection.js';
import { DocumentTaxCollection } from '../collections/DocumentTaxCollection.js';
import { InvoiceCollection } from '../collections/InvoiceCollection.js';
import { InvoiceLineItemCollection } from '../collections/InvoiceLineItemCollection.js';
import { PaymentAllocationCollection } from '../collections/PaymentAllocationCollection.js';
import { PaymentCollection } from '../collections/PaymentCollection.js';
import { TaxCodeCollection } from '../collections/TaxCodeCollection.js';
import { TaxComponentCollection } from '../collections/TaxComponentCollection.js';
import { TaxSettingsCollection } from '../collections/TaxSettingsCollection.js';
import {
  approveContractBillingSchedule,
  issueContractMilestoneInvoice,
} from '../contract-billing-schedule.js';
import {
  recordHistoricalCustomerAllocation,
  recordHistoricalCustomerFunds,
} from '../historical-customer-funds.js';
import { loadInvoiceDocument } from '../invoice-document.js';
import { getSellerIdentity, saveSellerIdentity } from '../seller-identity.js';
import { readSellerIdentityForm } from '../seller-identity-form.js';
import {
  ContractStatus,
  InvoiceStatus,
  PaymentMethod,
} from '../types/index.js';

const databaseType = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';
const billTo = { name: 'Riverstone Newsroom', address: '88 River Avenue' };
const DETAILS = {
  legalName: 'Northlight Studio Ltd.',
  address: '200 Example Street\nEdmonton AB',
  email: 'billing@northlight.example',
  phone: '780 555 0100',
  paymentInstructions: 'e-Transfer to billing@northlight.example',
};

describe('seller identity and invoice document (#6340)', () => {
  let db: DatabaseInterface;
  let tenantId: string;
  let gstId: string;
  let gstCodeId: string;
  let customerId: string;

  beforeEach(async () => {
    db = await getTestDatabase({ type: databaseType, url: ':memory:' });
    enableTenancy();
    tenantId = randomUUID();
    await inTenant(async () => {
      const gst = await (await TaxComponentCollection.create({ db })).create({
        name: 'GST',
        percent: '5',
      });
      gstId = String(gst.id);
      const code = await (await TaxCodeCollection.create({ db })).create({
        code: 'gst',
        name: 'GST',
        components: [{ taxComponentId: gstId, compound: false }],
      });
      gstCodeId = String(code.id);
      const settings = await (
        await TaxSettingsCollection.create({ db })
      ).getOrCreateForTenant(tenantId);
      settings.defaultSalesTaxCodeId = gstCodeId;
      await settings.save();
      customerId = String(
        (
          await (
            await CustomerCollection.create({ db })
          ).create({
            name: 'Riverstone Newsroom',
          })
        ).id,
      );
    });
  });

  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  function inTenant<T>(operation: () => Promise<T>): Promise<T> {
    return withTenant({ tenantId }, operation);
  }

  const saveDetails = () =>
    inTenant(() =>
      saveSellerIdentity({
        db,
        tenantId,
        ...DETAILS,
        taxRegistrations: [
          { taxComponentId: gstId, label: 'GST', number: 'RT0001' },
        ],
      }),
    );

  async function reload(id: string) {
    const invoice = await (await InvoiceCollection.create({ db })).get(
      { id },
      { cache: false },
    );
    if (!invoice) throw new Error('Expected invoice');
    return invoice;
  }

  async function draft(
    options: {
      paymentInstructions?: string;
      contractId?: string;
      lines?: { description: string; unitPrice: number; taxCodeId?: string }[];
    } = {},
  ) {
    const { lines = [{ description: 'Service', unitPrice: 10000 }], ...rest } =
      options;
    const invoice = await (await InvoiceCollection.create({ db })).create({
      customerId,
      invoiceNumber: `INV-${randomUUID().slice(0, 8)}`,
      currency: 'CAD',
      issueDate: new Date('2026-12-20T00:00:00.000Z'),
      ...rest,
    });
    const items = await InvoiceLineItemCollection.create({ db });
    for (const [sortOrder, line] of lines.entries())
      await items.create({
        invoiceId: String(invoice.id),
        quantity: 1,
        taxMode: 'override',
        taxCodeId: gstCodeId,
        sortOrder,
        ...line,
      });
    return reload(String(invoice.id));
  }

  async function issue(options: Parameters<typeof draft>[0] = {}) {
    const invoice = await draft(options);
    invoice.markSent();
    await invoice.save();
    return reload(String(invoice.id));
  }

  const document = (invoiceId: unknown) =>
    loadInvoiceDocument({
      db,
      tenantId,
      invoiceId: String(invoiceId),
      billTo,
    });

  it('saves only the given details, clears blanks and refuses another tenant', async () => {
    await saveDetails();
    const changed = await inTenant(() =>
      saveSellerIdentity({ db, tenantId, phone: '', address: ' 1 Main\r\nB ' }),
    );
    expect(changed).toEqual({
      ...DETAILS,
      phone: '',
      address: '1 Main\nB',
      taxRegistrations: [
        { taxComponentId: gstId, label: 'GST', number: 'RT0001' },
      ],
    });
    const other = randomUUID();
    await expect(getSellerIdentity({ db, tenantId })).rejects.toThrow();
    await withTenant({ tenantId: other }, async () => {
      await expect(getSellerIdentity({ db, tenantId })).rejects.toThrow(
        'active principal tenant',
      );
      await expect(
        saveSellerIdentity({ db, tenantId, legalName: 'Forged' }),
      ).rejects.toThrow('active principal tenant');
      expect(await getSellerIdentity({ db, tenantId: other })).toMatchObject({
        legalName: '',
        taxRegistrations: [],
      });
      await expect(
        saveSellerIdentity({
          db,
          tenantId: other,
          taxRegistrations: [
            { taxComponentId: gstId, label: 'GST', number: 'X' },
          ],
        }),
      ).rejects.toThrow('belong to its tenant');
    });
    await inTenant(async () => {
      await expect(
        saveSellerIdentity({ db, tenantId, email: 'not an email' }),
      ).rejects.toThrow('email address');
      expect(await getSellerIdentity({ db, tenantId })).toEqual(changed);
    });
  });

  it('reads the posted form and leaves absent tax fields alone', () => {
    const form = new FormData();
    form.set('legalName', ' Northlight ');
    expect(readSellerIdentityForm(form)).toEqual({
      legalName: 'Northlight',
      address: '',
      email: '',
      phone: '',
      paymentInstructions: '',
    });
    for (const [id, number] of [
      ['gst', 'RT0001'],
      ['pst', ''],
    ] as const) {
      form.append('taxComponentId', id);
      form.append('taxLabel', id.toUpperCase());
      form.append('taxNumber', number);
    }
    expect(readSellerIdentityForm(form).taxRegistrations).toEqual([
      { taxComponentId: 'gst', label: 'GST', number: 'RT0001' },
    ]);
  });

  it('stamps when issued and never changes afterwards', async () => {
    await saveDetails();
    await inTenant(async () => {
      const sent = await issue();
      expect(sent.getSellerSnapshot()).toEqual(DETAILS);

      const invoices = await InvoiceCollection.create({ db });
      const created = await invoices.create({
        customerId,
        invoiceNumber: 'INV-DIRECT',
        currency: 'CAD',
        status: InvoiceStatus.SENT,
      });
      expect((await reload(String(created.id))).getSellerSnapshot()).toEqual(
        DETAILS,
      );

      const own = await issue({ paymentInstructions: ' Cheque\r\nplease ' });
      expect(own.getSellerSnapshot()).toEqual({
        ...DETAILS,
        paymentInstructions: 'Cheque\nplease',
      });

      await saveSellerIdentity({
        db,
        tenantId,
        legalName: 'New name',
        paymentInstructions: 'New instructions',
        taxRegistrations: [],
      });
      expect(await document(sent.id)).toMatchObject({
        state: 'issued',
        seller: DETAILS,
        taxRegistrations: [{ label: 'GST', number: 'RT0001' }],
        taxes: [
          {
            name: 'GST',
            percent: '5',
            registrationNumber: 'RT0001',
            amountMinor: 500,
          },
        ],
      });

      for (const change of [
        { paymentInstructions: 'Pay someone else' },
        { sellerSnapshotJson: '' },
        { sellerSnapshotJson: '{"version":1}' },
      ]) {
        const forged = Object.assign(await reload(String(sent.id)), change);
        await expect(forged.save()).rejects.toMatchObject({
          code: 'FROZEN_DOCUMENT',
        });
      }
    });
  });

  it('drops a snapshot supplied on a draft and previews current settings', async () => {
    await saveDetails();
    await inTenant(async () => {
      const invoice = await draft({ paymentInstructions: 'Cheque' });
      invoice.sellerSnapshotJson = JSON.stringify({
        version: 1,
        ...DETAILS,
        legalName: 'Forged',
      });
      await invoice.save();
      const stored = await reload(String(invoice.id));
      expect(stored.sellerSnapshotJson).toBe('');
      expect(stored.getSellerSnapshot()).toBeNull();
      await saveSellerIdentity({ db, tenantId, legalName: 'Current' });
      expect(await document(invoice.id)).toMatchObject({
        state: 'draft',
        seller: { legalName: 'Current', paymentInstructions: 'Cheque' },
      });
    });
  });

  it.each([
    null,
    '',
  ])('keeps an invoice issued before the change without seller details (%j)', async (stored) => {
    const id = await inTenant(async () => String((await issue()).id));
    await db.query(
      `UPDATE invoices SET seller_snapshot_json = ${stored === null ? 'NULL' : "''"}, payment_instructions = ${stored === null ? 'NULL' : "''"} WHERE CAST(id AS TEXT) = ?`,
      id,
    );
    await saveDetails();
    await inTenant(async () => {
      const viewed = await reload(id);
      viewed.markViewed();
      await viewed.save();
      const payment = await pay(id, 4000);
      expect(payment.method).toBe('e_transfer');
      const printed = await document(id);
      expect(printed).toMatchObject({
        state: 'issued',
        seller: null,
        taxRegistrations: [],
        paidMinor: 4000,
        balanceDueMinor: 6500,
      });
      expect(JSON.stringify(printed)).not.toContain('northlight');
      const backfill = await reload(id);
      backfill.sellerSnapshotJson = JSON.stringify({
        version: 1,
        ...DETAILS,
      });
      await expect(backfill.save()).rejects.toMatchObject({
        code: 'FROZEN_DOCUMENT',
      });
    });
  });

  async function pay(invoiceId: string, amount: number) {
    const payment = await (await PaymentCollection.create({ db })).create({
      customerId,
      amount,
      currency: 'CAD',
      method: PaymentMethod.E_TRANSFER,
      paidAt: new Date('2026-12-22T03:00:00.000Z'),
    });
    await (await PaymentAllocationCollection.create({ db })).allocatePayment({
      paymentId: String(payment.id),
      allocations: [{ id: randomUUID(), invoiceId, amount }],
    });
    const stored = await (await PaymentCollection.create({ db })).get(
      { id: payment.id },
      { cache: false },
    );
    if (!stored) throw new Error('Expected payment');
    return stored;
  }

  it('lists payments by local day and contains no record ids', async () => {
    await saveDetails();
    await inTenant(async () => {
      const invoice = await issue();
      await pay(String(invoice.id), 4000);
      const printed = await loadInvoiceDocument({
        db,
        tenantId,
        invoiceId: String(invoice.id),
        billTo,
        timeZone: 'America/Edmonton',
      });
      expect(printed).toMatchObject({
        issueDate: '2026-12-20',
        payments: [
          { date: '2026-12-21', method: 'e_transfer', amountMinor: 4000 },
        ],
        totalMinor: 10500,
        balanceDueMinor: 6500,
      });
      expect(JSON.stringify(printed)).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/u,
      );
    });
    await withTenant({ tenantId: randomUUID() }, async () => {
      await expect(document(randomUUID())).rejects.toThrow('active principal');
    });
  });

  it('lists an imported deposit beside a payment so the rows add up', async () => {
    await saveDetails();
    await inTenant(async () => {
      const invoice = await issue();
      const review = { actorId: 'importer', policyRef: 'books' };
      const receipt = await recordHistoricalCustomerFunds({
        db,
        tenantId,
        customerId,
        requestId: 'deposit',
        evidenceRef: 'deposit',
        review,
        source: {
          namespace: 'old-books',
          key: 'deposit',
          version: 'v1',
          effectiveOn: '2026-12-20',
          depositedOn: null,
          method: 'cheque',
          reference: null,
          originalActorRef: null,
        },
        kind: 'receipt',
        polarity: 'magnitudes',
        originalAmountMinor: 4000,
        currency: 'CAD',
        policy: {
          version: 'v1',
          mode: 'deposit-liability',
          taxTiming: 'invoice-tax-point',
          releaseEligibility: 'any-issued-invoice',
        },
        accounting: {
          state: 'externally-recorded',
          ownerRef: 'old-books',
          originalJournalRef: null,
        },
      });
      await recordHistoricalCustomerAllocation({
        db,
        tenantId,
        invoiceId: String(invoice.id),
        receiptId: String(receipt.id),
        requestId: 'apply',
        evidenceRef: 'apply',
        review,
        source: {
          namespace: 'old-books',
          key: 'apply',
          version: 'v1',
          effectiveOn: '2026-12-21',
        },
        amountMinor: 4000,
        release: {
          kind: 'issued-invoice',
          invoiceSnapshotId: String(invoice.moneySnapshotId),
          policyVersion: 'v1',
          approvalEvidenceRef: 'released',
        },
      });
      await pay(String(invoice.id), 1000);
      expect(await document(invoice.id)).toMatchObject({
        payments: [
          { method: 'e_transfer', amountMinor: 1000 },
          { date: '', method: '', amountMinor: 4000 },
        ],
        paidMinor: 5000,
        balanceDueMinor: 5500,
      });
    });
  });

  /** A deposit deduction: a second line with a negative unit price. */
  const deposit = [
    { description: 'Final milestone', unitPrice: 10000 },
    { description: 'Less deposit already billed', unitPrice: -4000 },
  ];

  it('issues, prints and posts a negative line', async () => {
    await saveDetails();
    await inTenant(async () => {
      const invoice = await issue({ lines: deposit });
      expect(invoice).toMatchObject({
        subtotal: 6000,
        taxAmount: 300,
        totalAmount: 6300,
      });
      const printed = await document(invoice.id);
      expect(printed.lines.map((line) => line.amountMinor)).toEqual([
        10000, -4000,
      ]);
      expect(printed.taxes).toMatchObject([{ amountMinor: 300 }]);

      const accounts = await AccountCollection.create({ db });
      const account = async (number: string, type: string) => {
        const row = await accounts.create({ number, name: number, type });
        row.tenantId = tenantId;
        await row.save();
        return String(row.id);
      };
      const revenueAccountId = await account('4000', 'revenue');
      const journal = await invoice.recognizeRevenue({
        arAccountId: await account('1100', 'asset'),
        revenueAccountId,
        taxAccountId: await account('2100', 'liability'),
        bookCurrency: 'CAD',
      });
      const entries = await (await JournalEntryCollection.create({ db })).list({
        where: { journalId: journal.id },
      });
      expect(
        entries
          .map((entry) => [Number(entry.debit), Number(entry.credit)])
          .sort((left, right) => left[0] - right[0] || left[1] - right[1]),
      ).toEqual([
        [0, 300],
        [0, 6000],
        [6300, 0],
      ]);
    });
  });

  it('prints an exempt deduction beside taxed work', async () => {
    await inTenant(async () => {
      const exempt = await (await TaxCodeCollection.create({ db })).create({
        code: 'none',
        name: 'No tax',
        kind: 'exempt',
        components: [],
      });
      const invoice = await issue({
        lines: [deposit[0], { ...deposit[1], taxCodeId: String(exempt.id) }],
      });
      expect(invoice).toMatchObject({ taxAmount: 500, totalAmount: 6500 });
      expect((await document(invoice.id)).taxes).toMatchObject([
        { name: 'GST', amountMinor: 500 },
      ]);
    });
  });

  it('refuses an invoice whose total would be negative', async () => {
    await inTenant(async () => {
      await expect(draft({ lines: [deposit[1]] })).rejects.toThrow();
    });
  });

  it('stamps a contract milestone invoice that has a negative line', async () => {
    await saveDetails();
    await inTenant(async () => {
      const contracts = await ContractCollection.create({ db });
      const contract = await contracts.create({
        _meta_type: '@happyvertical/smrt-commerce:Order',
        customerId,
        currency: 'CAD',
      });
      const contractId = String(contract.id);
      await (await ContractLineItemCollection.create({ db })).create({
        contractId,
        description: 'Agreed scope',
        quantity: 1,
        unitPrice: 10000,
        taxMode: 'override',
        taxCodeId: gstCodeId,
      });
      const accepted = await contracts.get(
        { id: contractId },
        { cache: false },
      );
      if (!accepted) throw new Error('Expected contract');
      accepted.status = ContractStatus.ACCEPTED;
      await accepted.save();
      await approveContractBillingSchedule({
        db,
        tenantId,
        contractId,
        requestId: 'approve',
        expectedRevision: 0,
        approvalEvidenceRef: 'signed',
        taxPolicyEvidenceRef: 'tax-policy',
        currency: 'CAD',
        basis: 'net',
        amendmentMinor: 0,
        milestones: [
          { key: 'deposit', label: 'Deposit', amountMinor: 4000 },
          { key: 'final', label: 'Final', amountMinor: 6000 },
        ],
      });
      const invoice = await draft({ contractId, lines: deposit });
      const command = {
        db,
        tenantId,
        contractId,
        requestId: 'issue-final',
        revision: 1,
        milestoneKey: 'final',
        invoiceId: String(invoice.id),
        invoiceApprovalEvidenceRef: 'approved',
      };
      // The milestone amount is the invoice after the deduction, not before.
      await expect(
        issueContractMilestoneInvoice({
          ...command,
          approvedMoney: { netMinor: 10000, taxMinor: 500, grossMinor: 10500 },
        }),
      ).rejects.toThrow('approved amounts');
      await issueContractMilestoneInvoice({
        ...command,
        approvedMoney: { netMinor: 6000, taxMinor: 300, grossMinor: 6300 },
      });
      const issued = await reload(String(invoice.id));
      expect(issued.status).toBe(InvoiceStatus.SENT);
      expect(issued.getSellerSnapshot()).toEqual(DETAILS);
      const taxes = await (
        await DocumentTaxCollection.create({ db })
      ).findByDocument(tenantId, 'invoice', String(invoice.id));
      expect(taxes).toMatchObject([{ taxableMinor: 6000, taxMinor: 300 }]);
    });
  });
});
