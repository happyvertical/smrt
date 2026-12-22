import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { expect, vi } from 'vitest';
import { ContractCollection } from '../../collections/ContractCollection.js';
import { TaxCodeCollection } from '../../collections/TaxCodeCollection.js';
import { TaxComponentCollection } from '../../collections/TaxComponentCollection.js';
import { VendorCollection } from '../../collections/VendorCollection.js';
import {
  awardProcurementRfq,
  compareProcurementRfq,
  createProcurementRfq,
  declineProcurementRfqInvitation,
  getProcurementRfq,
  getProcurementRfqInvitation,
  getReceivedPurchaseMoney,
  issueProcurementRfq,
  markProcurementRfqInvitationViewed,
  PROCUREMENT_RFQ_MANAGE,
  type ProcurementRfqDraftInput,
  type ProcurementRfqSupplierScope,
  reviseProcurementRfqResponse,
  revokeProcurementRfqInvitation,
  type SubmitProcurementRfqResponseInput,
  submitProcurementRfqResponse,
  updateProcurementRfq,
} from '../../index.js';
import { PurchaseOrder, SupplierQuote } from '../../models/Contract.js';
import { ProcurementRfqRecord } from '../../models/ProcurementRfq.js';
import { ContractStatus, VendorStatus } from '../../types/index.js';

const draft: ProcurementRfqDraftInput = {
  title: 'Panel installation',
  currency: 'CAD',
  notes: 'Delivery at rear gate',
  lines: [
    {
      lineId: 'panels',
      description: 'Metal panels',
      quantity: '2.00',
      unit: 'sheet',
    },
    {
      lineId: 'delivery',
      description: 'Delivery',
      quantity: '1',
      unit: 'trip',
    },
  ],
};

const quote: SubmitProcurementRfqResponseInput['response'] = {
  evidenceRef: 'supplier:private-attachment',
  facts: {
    currency: 'CAD',
    netMinor: 1000,
    taxMinor: 53,
    grossMinor: 1053,
    taxComponents: null,
    detail: {
      kind: 'lines',
      lines: [
        {
          sourceKey: 'panels',
          description: 'Metal panels',
          netMinor: 1000,
          taxMinor: 53,
          grossMinor: 1053,
        },
        {
          sourceKey: 'delivery',
          description: 'Delivery included',
          netMinor: 0,
          taxMinor: 0,
          grossMinor: 0,
        },
      ],
    },
  },
  lineTerms: [
    { lineId: 'delivery', quantity: '1.0', unit: 'trip' },
    { lineId: 'panels', quantity: '2', unit: 'sheet' },
  ],
};

async function context(db: DatabaseInterface) {
  const tenantId = randomUUID();
  const foreignTenant = randomUUID();
  const buyerId = randomUUID();
  const asBuyer = <T>(fn: () => Promise<T>, tenant = tenantId) =>
    withTenant(
      {
        tenantId: tenant,
        userId: buyerId,
        permissions: new Set([PROCUREMENT_RFQ_MANAGE]),
      },
      fn,
    );
  const addVendor = (
    name: string,
    tenant = tenantId,
    status = VendorStatus.ACTIVE,
  ) =>
    asBuyer(async () => {
      const vendor = await (await VendorCollection.create({ db })).create({
        name,
        status,
      });
      if (!vendor.id) throw new Error('Test Vendor ID unavailable');
      return vendor.id;
    }, tenant);

  const asSupplier = <T>(
    scope: ProcurementRfqSupplierScope,
    fn: () => Promise<T>,
  ) =>
    withTenant(
      {
        tenantId: scope.tenantId,
        userId: scope.subject,
        permissions: new Set(),
      },
      fn,
    );

  return { tenantId, foreignTenant, buyerId, asBuyer, addVendor, asSupplier };
}

/** Run the same public behavior against each native SQL executor. */
export async function proveProcurementRfq(db: DatabaseInterface) {
  const { tenantId, foreignTenant, asBuyer, addVendor, asSupplier } =
    await context(db);
  const vendor = await addVendor('Exact');
  const other = await addVendor('Incomparable');
  const pending = await addVendor('Pending');
  const revoked = await addVendor('Revoked');
  const incomplete = await addVendor('Incomplete');
  const foreign = await addVendor('Foreign', foreignTenant);
  const inactive = await addVendor('Inactive', tenantId, VendorStatus.INACTIVE);
  const request = { db, requestId: 'create', draft };
  await expect(createProcurementRfq(request)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await expect(
    withTenant({ tenantId }, () => createProcurementRfq(request)),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    asBuyer(() =>
      createProcurementRfq({
        ...request,
        draft: { ...draft, lines: [{ ...draft.lines[0], quantity: '1e7' }] },
      }),
    ),
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const one = await asBuyer(() => createProcurementRfq(request));
  expect(one.draft.lines[0].quantity).toBe('2');
  expect(await asBuyer(() => createProcurementRfq(request))).toEqual(one);
  await expect(
    asBuyer(() =>
      createProcurementRfq({
        ...request,
        draft: { ...draft, title: 'Different' },
      }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    asBuyer(() => getProcurementRfq({ db, rfqId: one.id }), foreignTenant),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const edit = {
    db,
    rfqId: one.id,
    expectedRevision: 1,
    requestId: 'edit',
    draft: { ...draft, title: 'Install roof panels' },
  };
  const two = await asBuyer(() => updateProcurementRfq(edit));
  expect(two).toMatchObject({
    revision: 2,
    status: 'draft',
    draft: { title: edit.draft.title },
  });
  expect(await asBuyer(() => updateProcurementRfq(edit))).toEqual(two);
  await expect(
    asBuyer(() => updateProcurementRfq({ ...edit, requestId: 'stale' })),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });

  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const issue = {
    db,
    rfqId: one.id,
    expectedRevision: 2,
    requestId: 'issue',
    vendorIds: [vendor, other, pending, revoked, incomplete],
    expiresAt,
  };
  for (const vendorIds of [[vendor, foreign], [inactive], [vendor, vendor]]) {
    await expect(
      asBuyer(() => issueProcurementRfq({ ...issue, vendorIds })),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  }
  await expect(
    asBuyer(() => issueProcurementRfq({ ...issue, expectedRevision: 1 })),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(
    (await asBuyer(() => getProcurementRfq({ db, rfqId: one.id }))).invitations,
  ).toEqual([]);
  const issued = await asBuyer(() => issueProcurementRfq(issue));
  expect(issued.invitations).toHaveLength(5);
  expect(
    await asBuyer(() =>
      issueProcurementRfq({
        ...issue,
        vendorIds: [...issue.vendorIds].reverse(),
      }),
    ),
  ).toEqual(issued);
  await expect(
    asBuyer(() => issueProcurementRfq({ ...issue, vendorIds: [vendor] })),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    asBuyer(() =>
      updateProcurementRfq({ ...edit, expectedRevision: 2, requestId: 'late' }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });

  function scope(
    vendorId: string,
    action: ProcurementRfqSupplierScope['action'],
  ): ProcurementRfqSupplierScope {
    const invitation = issued.invitations.find(
      (entry) => entry.vendorId === vendorId,
    );
    if (!invitation) throw new Error('Invitation missing from test fixture');
    return {
      tenantId,
      vendorId,
      action,
      invitationId: invitation.id,
      subject: `subject-${vendorId}`,
    };
  }
  const ownRead = scope(vendor, 'read');
  const ownSubmit = scope(vendor, 'submit');
  const open = () => getProcurementRfqInvitation({ db, scope: ownRead });
  const view = await asSupplier(ownRead, open);
  expect(view).toEqual({
    id: ownRead.invitationId,
    rfqId: one.id,
    revision: 2,
    draft: two.draft,
    status: 'pending',
    acceptingResponse: true,
    acceptingRevision: false,
    responseRevision: null,
    viewedAt: null,
    declinedAt: null,
    declineReason: null,
    expiresAt,
  });
  const forgedVendor = { ...ownRead, vendorId: other };
  const foreignPrincipal = { ...ownRead, tenantId: foreignTenant };
  for (const claim of [
    forgedVendor,
    foreignPrincipal,
    { ...ownRead, invitationId: randomUUID() },
  ]) {
    await expect(
      asSupplier(claim, () =>
        getProcurementRfqInvitation({ db, scope: claim }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  }
  await expect(
    asSupplier({ ...ownRead, subject: 'someone-else' }, open),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    asSupplier(ownSubmit, () =>
      getProcurementRfqInvitation({ db, scope: ownSubmit }),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    asSupplier(ownRead, () => compareProcurementRfq({ db, rfqId: one.id })),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const expiredGrant = { ...ownRead, expiresAt: '2020-01-01T00:00:00.000Z' };
  await expect(
    asSupplier(expiredGrant, () =>
      getProcurementRfqInvitation({ db, scope: expiredGrant }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const submit = (vendorId: string, response = quote, requestId = 'seal') => {
    const access = scope(vendorId, 'submit');
    return asSupplier(access, () =>
      submitProcurementRfqResponse({ db, scope: access, requestId, response }),
    );
  };
  await expect(
    submit(vendor, {
      ...quote,
      lineTerms: [{ ...quote.lineTerms[0], lineId: 'unknown' }],
    }),
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const sealed = await submit(vendor);
  expect(await submit(vendor)).toEqual(sealed);
  await expect(
    submit(vendor, { ...quote, evidenceRef: 'changed-evidence' }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await asSupplier(ownRead, open)).toEqual({
    ...view,
    status: 'submitted',
    acceptingResponse: false,
    acceptingRevision: true,
    responseRevision: 1,
  });

  const inexact = await submit(other, {
    ...quote,
    facts: { ...quote.facts, currency: 'USD' },
    lineTerms: [
      { ...quote.lineTerms[0], quantity: '2' },
      { ...quote.lineTerms[1], unit: 'Sheet' },
    ],
  });
  const headerOnly = await submit(incomplete, {
    ...quote,
    facts: { ...quote.facts, detail: { kind: 'header-only' } },
    lineTerms: [],
  });
  const revokedReceipt = await submit(revoked);
  const revokedRead = scope(revoked, 'read');
  const revoke = {
    db,
    invitationId: revokedRead.invitationId,
    expectedRevision: 2,
  };
  const removed = await asBuyer(() => revokeProcurementRfqInvitation(revoke));
  expect(removed).toMatchObject({
    status: 'revoked',
    responseId: revokedReceipt.responseId,
  });
  expect(await asBuyer(() => revokeProcurementRfqInvitation(revoke))).toEqual(
    removed,
  );
  await expect(
    asSupplier(revokedRead, () =>
      getProcurementRfqInvitation({ db, scope: revokedRead }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(submit(revoked)).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const comparison = await asBuyer(() =>
    compareProcurementRfq({ db, rfqId: one.id }),
  );
  const row = (id: string) =>
    comparison.suppliers.find(({ invitation }) => invitation.vendorId === id);
  expect(row(vendor)).toMatchObject({
    response: { supplierQuoteId: sealed.supplierQuoteId, grossMinor: 1053 },
    awardable: true,
    cells: [
      {
        lineId: 'panels',
        cell: {
          status: 'comparable',
          offer: { quantity: '2', grossMinor: 1053 },
        },
      },
      {
        lineId: 'delivery',
        cell: { status: 'comparable', offer: { quantity: '1', grossMinor: 0 } },
      },
    ],
  });
  expect(row(other)).toMatchObject({
    awardable: false,
    cells: [
      { cell: { status: 'incomparable', reasons: ['currency', 'unit'] } },
      { cell: { status: 'incomparable', reasons: ['currency', 'quantity'] } },
    ],
  });
  expect(row(incomplete)).toMatchObject({
    response: { grossMinor: 1053 },
    cells: [{ cell: { status: 'missing' } }, { cell: { status: 'missing' } }],
  });
  expect(row(pending)).toMatchObject({
    response: null,
    cells: [{ cell: { status: 'missing' } }, { cell: { status: 'missing' } }],
  });
  expect(row(revoked)).toMatchObject({
    awardable: false,
    invitation: { status: 'revoked' },
  });

  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse(expiresAt) + 1);
  try {
    await expect(asSupplier(ownRead, open)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(submit(pending)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      asSupplier(ownRead, () =>
        markProcurementRfqInvitationViewed({ db, scope: ownRead }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      asSupplier(ownSubmit, () =>
        declineProcurementRfqInvitation({ db, scope: ownSubmit }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      asSupplier(ownSubmit, () =>
        reviseProcurementRfqResponse({
          db,
          scope: ownSubmit,
          requestId: 'expired-revision',
          expectedResponseRevision: 1,
          response: quote,
        }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  } finally {
    clock.mockRestore();
  }

  const awardRequest = {
    db,
    rfqId: one.id,
    expectedRevision: 2,
    responseId: sealed.responseId,
    requestId: 'award',
  };
  const contracts = await ContractCollection.create({ db });
  const readQuote = () =>
    asBuyer(() =>
      contracts.get({ id: sealed.supplierQuoteId }, { cache: false }),
    );
  expect(await readQuote()).toBeInstanceOf(SupplierQuote);
  expect(await readQuote()).toMatchObject({
    status: ContractStatus.DRAFT,
    moneyAuthority: 'received',
  });
  const directEdit = await readQuote();
  if (!directEdit) throw new Error('Sealed quote missing');
  directEdit.status = ContractStatus.ACCEPTED;
  await expect(asBuyer(() => directEdit.save())).rejects.toMatchObject({
    code: 'FROZEN_DOCUMENT',
  });
  for (const responseId of [inexact.responseId, headerOnly.responseId]) {
    await expect(
      asBuyer(() => awardProcurementRfq({ ...awardRequest, responseId })),
    ).rejects.toMatchObject({ code: 'NOT_AWARDABLE' });
  }
  await expect(
    asBuyer(() =>
      awardProcurementRfq({
        ...awardRequest,
        responseId: revokedReceipt.responseId,
      }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    asBuyer(() =>
      awardProcurementRfq({ ...awardRequest, expectedRevision: 1 }),
    ),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });

  const transaction = db.transaction?.bind(db);
  if (!transaction) throw new Error('Test requires transaction support');
  const save = ProcurementRfqRecord.prototype.save;
  const failAward = vi
    .spyOn(ProcurementRfqRecord.prototype, 'save')
    .mockImplementation(function (this: ProcurementRfqRecord, options) {
      if (this.status === 'awarded')
        throw new Error('forced failure after PO write');
      return save.call(this, options);
    });
  try {
    // The caller aborts its unit of work after a rejected award, which fails
    // after the quote has been accepted and the PO has been written.
    await expect(
      asBuyer(() =>
        transaction((tx) => awardProcurementRfq({ ...awardRequest, db: tx })),
      ),
    ).rejects.toThrow('forced failure');
  } finally {
    failAward.mockRestore();
  }
  expect(await readQuote()).toMatchObject({ status: ContractStatus.DRAFT });
  const purchaseOrders = () =>
    asBuyer(async () =>
      (await contracts.list({ where: { tenantId, reference: one.id } })).filter(
        (contract) => contract instanceof PurchaseOrder,
      ),
    );
  expect(await purchaseOrders()).toEqual([]);

  const award = await asBuyer(() => awardProcurementRfq(awardRequest));
  expect(award.purchaseOrderId).not.toBe(sealed.supplierQuoteId);
  expect(award.lines).toMatchObject([
    { lineId: 'panels', quantity: '2', unit: 'sheet', grossMinor: 1053 },
    { lineId: 'delivery', quantity: '1', unit: 'trip', grossMinor: 0 },
  ]);
  expect(await asBuyer(() => awardProcurementRfq(awardRequest))).toEqual(award);
  await expect(
    asBuyer(() =>
      awardProcurementRfq({ ...awardRequest, requestId: 'different' }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await readQuote()).toMatchObject({ status: ContractStatus.ACCEPTED });
  const [po] = await purchaseOrders();
  expect(po).toBeInstanceOf(PurchaseOrder);
  expect(po).toMatchObject({
    id: award.purchaseOrderId,
    status: ContractStatus.ACCEPTED,
    vendorId: vendor,
  });
  expect(getReceivedPurchaseMoney(po)).toMatchObject({
    facts: quote.facts,
    sourceQuote: { contractId: sealed.supplierQuoteId, relationship: 'copy' },
  });
  expect(
    (await asBuyer(() => getProcurementRfq({ db, rfqId: one.id }))).award,
  ).toEqual(award);
  await expect(submit(pending)).rejects.toMatchObject({ code: 'CONFLICT' });
  const pendingRead = scope(pending, 'read');
  await expect(
    asSupplier(pendingRead, () =>
      getProcurementRfqInvitation({ db, scope: pendingRead }),
    ),
  ).resolves.toMatchObject({ status: 'pending', acceptingResponse: false });
}

export async function proveProcurementRfqCallerRollback(db: DatabaseInterface) {
  const transaction = db.transaction?.bind(db);
  if (!transaction) throw new Error('Test requires transaction support');
  const { asBuyer, addVendor } = await context(db);
  const vendorId = await addVendor('Outbox vendor');
  const rfq = await asBuyer(() =>
    createProcurementRfq({ db, requestId: 'draft', draft }),
  );
  const issue = {
    db,
    rfqId: rfq.id,
    expectedRevision: rfq.revision,
    requestId: 'issue',
    vendorIds: [vendorId],
  };
  await db.query('CREATE TABLE rfq_test_delivery (id TEXT PRIMARY KEY)', []);
  await expect(
    asBuyer(() =>
      transaction(async (tx) => {
        const result = await issueProcurementRfq({ ...issue, db: tx });
        await tx.insert('rfq_test_delivery', { id: result.invitations[0].id });
        throw new Error('host outbox failed');
      }),
    ),
  ).rejects.toThrow('host outbox failed');
  expect(
    (await asBuyer(() => getProcurementRfq({ db, rfqId: rfq.id }))).status,
  ).toBe('draft');
  expect((await db.query('SELECT id FROM rfq_test_delivery', [])).rows).toEqual(
    [],
  );
  const result = await asBuyer(() =>
    transaction(async (tx) => {
      const issued = await issueProcurementRfq({ ...issue, db: tx });
      await tx.insert('rfq_test_delivery', { id: issued.invitations[0].id });
      return issued;
    }),
  );
  expect((await db.query('SELECT id FROM rfq_test_delivery', [])).rows).toEqual(
    [{ id: result.invitations[0].id }],
  );
  expect(await asBuyer(() => issueProcurementRfq(issue))).toEqual(result);
}

export async function proveProcurementRfqConcurrentRetries(
  db: DatabaseInterface,
) {
  const { tenantId, asBuyer, addVendor, asSupplier } = await context(db);
  const vendorId = await addVendor('Concurrent vendor');
  const rfq = await asBuyer(() =>
    createProcurementRfq({ db, requestId: 'draft', draft }),
  );
  const command = {
    db,
    rfqId: rfq.id,
    expectedRevision: rfq.revision,
    requestId: 'issue',
    vendorIds: [vendorId],
  };
  const [left, right] = await Promise.all([
    asBuyer(() => issueProcurementRfq(command)),
    asBuyer(() => issueProcurementRfq(command)),
  ]);
  expect(right).toEqual(left);
  expect(left.invitations).toHaveLength(1);
  const scope: ProcurementRfqSupplierScope = {
    tenantId,
    vendorId,
    invitationId: left.invitations[0].id,
    subject: 'race-supplier',
    action: 'submit',
  };
  const submit = () =>
    asSupplier(scope, () =>
      submitProcurementRfqResponse({
        db,
        scope,
        requestId: 'submit',
        response: quote,
      }),
    );
  const [submitted, duplicate] = await Promise.all([submit(), submit()]);
  expect(duplicate).toEqual(submitted);
  const award = {
    ...command,
    requestId: 'award',
    responseId: submitted.responseId,
  };
  const awards = await Promise.allSettled([
    asBuyer(() => awardProcurementRfq(award)),
    asBuyer(() => awardProcurementRfq(award)),
    asBuyer(() => awardProcurementRfq({ ...award, requestId: 'conflicting' })),
  ]);
  const committed = awards.find((entry) => entry.status === 'fulfilled')?.value;
  expect(committed).toBeDefined();
  for (const result of awards) {
    if (result.status === 'fulfilled') expect(result.value).toEqual(committed);
    else expect(result.reason).toMatchObject({ code: 'CONFLICT' });
  }
  const contracts = await ContractCollection.create({ db });
  const rows = await asBuyer(() => contracts.list({ where: { tenantId } }));
  expect(rows.filter((row) => row instanceof SupplierQuote)).toHaveLength(1);
  expect(rows.filter((row) => row instanceof PurchaseOrder)).toHaveLength(1);
}

function present<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('RFQ test fixture missing');
  return value;
}

/** Recipient state, pre-ledger migration, revision history and tax drift recovery. */
export async function proveProcurementRfqSupplierAppendix(
  db: DatabaseInterface,
) {
  const { tenantId, foreignTenant, asBuyer, addVendor, asSupplier } =
    await context(db);
  const vendorId = await addVendor('Appendix supplier');
  const otherVendorId = await addVendor('Other supplier');
  const rfq = await asBuyer(() =>
    createProcurementRfq({ db, requestId: 'draft', draft }),
  );
  const issued = await asBuyer(() =>
    issueProcurementRfq({
      db,
      rfqId: rfq.id,
      expectedRevision: 1,
      requestId: 'issue',
      vendorIds: [vendorId, otherVendorId],
    }),
  );
  const invitationId = present(
    issued.invitations.find((item) => item.vendorId === vendorId),
  ).id;
  const scope = {
    tenantId,
    vendorId,
    invitationId,
    subject: 'supplier-reviewer',
    action: 'submit',
  } as const;
  const read = { ...scope, action: 'read' } as const;
  const get = (readScope: ProcurementRfqSupplierScope = read) =>
    asSupplier(readScope, () =>
      getProcurementRfqInvitation({ db, scope: readScope }),
    );
  const zero = {
    lineId: 'cover',
    description: 'Protect floor',
    quantity: '1',
    unit: 'job',
    netMinor: 0,
    taxMinor: 0,
    grossMinor: 0,
  };
  const disposal = {
    lineId: 'disposal',
    description: 'Dispose of removed material',
    quantity: '2.00',
    unit: 'bag',
    netMinor: 400,
    taxMinor: 52,
    grossMinor: 452,
  };
  const response = { ...quote, supplementalLines: [disposal, zero] };
  const submit = (
    input: SubmitProcurementRfqResponseInput['response'] = response,
  ) =>
    asSupplier(scope, () =>
      submitProcurementRfqResponse({
        db,
        scope,
        requestId: 'first',
        response: input,
      }),
    );
  expect(await get()).not.toHaveProperty('supplierAppendix');
  await expect(
    asSupplier(read, () =>
      submitProcurementRfqResponse({
        db,
        scope: read,
        requestId: 'first',
        response,
      }),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });

  for (const supplementalLines of [
    [{ ...disposal, lineId: 'panels' }],
    [disposal, disposal],
    new Array<typeof disposal>(1),
    [{ ...disposal, grossMinor: 451 }],
    [{ ...disposal, taxMinor: -1 }],
    [{ ...disposal, netMinor: 1.2 }],
    [
      {
        ...zero,
        netMinor: Number.MAX_SAFE_INTEGER,
        grossMinor: Number.MAX_SAFE_INTEGER,
      },
      disposal,
    ],
    Array.from({ length: 101 }, (_, i) => ({
      ...disposal,
      lineId: `extra-${i}`,
    })),
  ]) {
    await expect(submit({ ...quote, supplementalLines })).rejects.toMatchObject(
      { code: 'INVALID_INPUT' },
    );
  }

  const spoofed = { ...disposal, subject: 'spoofed-author' };
  const first = await submit({
    ...response,
    supplementalLines: [spoofed, zero],
  });
  expect(first.responseRevision).toBe(1);
  const original = {
    subject: scope.subject,
    submittedAt: expect.any(String),
    currency: 'CAD',
    lines: [{ ...disposal, quantity: '2' }, zero],
  };
  expect((await get()).supplierAppendix).toEqual(original);
  expect(
    await submit({
      ...response,
      supplementalLines: [{ ...disposal, quantity: '2' }, zero],
    }),
  ).toEqual(first);
  await expect(submit()).resolves.toEqual(first);
  await expect(submit(quote)).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    submit({ ...response, supplementalLines: [zero, disposal] }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(get({ ...read, vendorId: otherVendorId })).rejects.toMatchObject(
    { code: 'NOT_FOUND' },
  );
  await expect(get({ ...read, tenantId: foreignTenant })).rejects.toMatchObject(
    { code: 'NOT_FOUND' },
  );
  await expect(
    get({ ...read, expiresAt: '2000-01-01T00:00:00.000Z' }),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const clear = (
    clearResponse: SubmitProcurementRfqResponseInput['response'],
  ) =>
    asSupplier(scope, () =>
      reviseProcurementRfqResponse({
        db,
        scope,
        requestId: 'clear',
        expectedResponseRevision: 1,
        response: clearResponse,
      }),
    );
  const cleared = await clear({ ...quote, supplementalLines: [] });
  expect(cleared.responseRevision).toBe(2);
  expect(await clear(quote)).toEqual(cleared);
  expect(await get()).not.toHaveProperty('supplierAppendix');

  const replacement = { ...disposal, description: 'Revised disposal scope' };
  const revise = (supplementalLines = [replacement]) =>
    asSupplier(scope, () =>
      reviseProcurementRfqResponse({
        db,
        scope,
        requestId: 'revision',
        expectedResponseRevision: 2,
        response: { ...quote, supplementalLines },
      }),
    );
  const third = await revise();
  expect(third.responseRevision).toBe(3);
  expect(await revise()).toEqual(third);
  await expect(
    revise([{ ...replacement, description: 'Other work' }]),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await submit()).toEqual(first);

  const latest = { ...original, lines: [{ ...replacement, quantity: '2' }] };
  expect((await get()).supplierAppendix).toEqual(latest);
  const comparison = await asBuyer(() =>
    compareProcurementRfq({ db, rfqId: rfq.id }),
  );
  const supplier = present(
    comparison.suppliers.find((item) => item.invitation.id === invitationId),
  );
  expect(supplier.invitation.supplierAppendix).toEqual(latest);
  expect(supplier.cells.map(({ lineId }) => lineId)).toEqual([
    'panels',
    'delivery',
  ]);
  expect(supplier.response).toMatchObject({
    netMinor: 1000,
    taxMinor: 53,
    grossMinor: 1053,
  });
  expect(supplier.awardable).toBe(true);

  const awarded = await asBuyer(() =>
    awardProcurementRfq({
      db,
      rfqId: rfq.id,
      expectedRevision: 1,
      responseId: third.responseId,
      expectedResponseRevision: 3,
      requestId: 'award',
    }),
  );
  const order = await asBuyer(async () =>
    present(
      await (await ContractCollection.create({ db })).get({
        id: awarded.purchaseOrderId,
      }),
    ),
  );
  expect(awarded.lines.map(({ lineId }) => lineId)).toEqual([
    'panels',
    'delivery',
  ]);
  expect(getReceivedPurchaseMoney(order)?.facts).toEqual(quote.facts);

  await asBuyer(() =>
    revokeProcurementRfqInvitation({ db, invitationId, expectedRevision: 1 }),
  );
  await expect(get()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(submit()).rejects.toMatchObject({ code: 'NOT_FOUND' });
}

export async function proveProcurementRfqResponseRevisions(
  db: DatabaseInterface,
) {
  const { tenantId, asBuyer, addVendor, asSupplier } = await context(db);
  const vendorId = await addVendor('Revision vendor');
  const declineVendor = await addVendor('Declining vendor');
  const rfq = await asBuyer(() =>
    createProcurementRfq({
      db,
      requestId: 'draft',
      draft,
    }),
  );
  const issued = await asBuyer(() =>
    issueProcurementRfq({
      db,
      rfqId: rfq.id,
      expectedRevision: 1,
      requestId: 'issue',
      vendorIds: [vendorId, declineVendor],
    }),
  );
  const scope = (
    vendor: string,
    action: ProcurementRfqSupplierScope['action'],
  ): ProcurementRfqSupplierScope => ({
    tenantId,
    vendorId: vendor,
    subject: `supplier-${vendor}`,
    action,
    invitationId: present(
      issued.invitations.find((item) => item.vendorId === vendor),
    ).id,
  });
  const read = scope(vendorId, 'read');
  const submit = scope(vendorId, 'submit');
  const get = () =>
    asSupplier(read, () => getProcurementRfqInvitation({ db, scope: read }));
  const view = () =>
    asSupplier(read, () =>
      markProcurementRfqInvitationViewed({ db, scope: read }),
    );
  expect(await get()).toMatchObject({ status: 'pending', viewedAt: null });
  expect(await get()).toMatchObject({ status: 'pending', viewedAt: null });
  await expect(
    asSupplier(submit, () =>
      markProcurementRfqInvitationViewed({ db, scope: submit }),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const viewed = await view();
  expect(viewed).toMatchObject({
    status: 'viewed',
    viewedAt: expect.any(String),
  });
  expect(await view()).toEqual(viewed);
  const declined = scope(declineVendor, 'submit');
  const declinedRead = scope(declineVendor, 'read');
  const decline = (reason?: string) =>
    asSupplier(declined, () =>
      declineProcurementRfqInvitation({ db, scope: declined, reason }),
    );
  await expect(
    asSupplier(declinedRead, () =>
      declineProcurementRfqInvitation({ db, scope: declinedRead }),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(decline('x'.repeat(501))).rejects.toMatchObject({
    code: 'INVALID_INPUT',
  });
  const declinedView = await decline('No capacity');
  expect(declinedView).toMatchObject({
    status: 'declined',
    declineReason: 'No capacity',
    acceptingResponse: false,
  });
  expect(await decline('No capacity')).toEqual(declinedView);
  await expect(decline('Different')).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  await expect(
    asSupplier(declined, () =>
      submitProcurementRfqResponse({
        db,
        scope: declined,
        requestId: 'seal',
        response: quote,
      }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });

  const { code, component, nextTax } = await asBuyer(async () => {
    const components = await TaxComponentCollection.create({ db });
    const component = await components.create({
      name: 'Original tax',
      percent: '5.3',
      recoverable: false,
    });
    const nextTax = await components.create({
      name: 'Revised tax',
      percent: '5.3',
      recoverable: false,
    });
    const code = await (await TaxCodeCollection.create({ db })).create({
      code: 'rfq-tax',
      name: 'RFQ tax',
      components: [{ taxComponentId: present(component.id), compound: false }],
    });
    return { code, component, nextTax };
  });
  const tax = {
    sourceKey: 'tax',
    label: 'Quoted tax',
    amountMinor: 53,
    classification: 'taxable' as const,
    taxCodeId: present(code.id),
    taxComponentId: present(component.id),
    taxableMinor: 1000,
    recoverableMinor: 0,
  };
  const originalResponse = {
    ...quote,
    facts: { ...quote.facts, taxComponents: [tax] },
  };
  const origin = {
    db,
    scope: submit,
    requestId: 'original',
    response: originalResponse,
  };
  const first = await asSupplier(submit, () =>
    submitProcurementRfqResponse(origin),
  );
  expect(first.responseRevision).toBe(1);
  expect(await get()).not.toHaveProperty('supplierAppendix');
  // Simulate the predecessor persistence shape: invitation points directly to
  // its original sealed quote; no history row or revision counter existed.
  await db.query(
    'DELETE FROM procurement_rfq_response_revisions WHERE invitation_id = $1',
    [submit.invitationId],
  );
  await db.query(
    'UPDATE procurement_rfq_invitations SET response_revision = 0 WHERE id = $1',
    [submit.invitationId],
  );
  expect(await get()).toMatchObject({
    status: 'submitted',
    responseRevision: 1,
    acceptingRevision: true,
  });
  expect(
    await asSupplier(submit, () => submitProcurementRfqResponse(origin)),
  ).toEqual(first);
  const compare = () =>
    asBuyer(() => compareProcurementRfq({ db, rfqId: rfq.id }));
  const row = async () =>
    (await compare()).suppliers.find(
      (item) => item.invitation.vendorId === vendorId,
    );
  expect(await row()).toMatchObject({
    awardable: true,
    response: { responseRevision: 1 },
  });
  await asBuyer(async () => {
    code.components = [
      { taxComponentId: present(nextTax.id), compound: false },
    ];
    await code.save();
  });
  expect(await row()).toMatchObject({
    awardable: false,
    taxValidationError: expect.stringContaining('Tax component'),
  });
  const award = {
    db,
    rfqId: rfq.id,
    expectedRevision: 1,
    requestId: 'award',
    responseId: first.responseId,
    expectedResponseRevision: 1,
  };
  await expect(asBuyer(() => awardProcurementRfq(award))).rejects.toMatchObject(
    { code: 'NOT_AWARDABLE' },
  );
  const revise = {
    db,
    scope: submit,
    requestId: 'update',
    expectedResponseRevision: 1,
    response: {
      ...originalResponse,
      evidenceRef: 'supplier:new-proof',
      facts: {
        ...originalResponse.facts,
        taxComponents: [{ ...tax, taxComponentId: present(nextTax.id) }],
      },
    },
  };
  const expiredScope = { ...submit, expiresAt: '2020-01-01T00:00:00.000Z' };
  await expect(
    asSupplier(expiredScope, () =>
      reviseProcurementRfqResponse({ ...revise, scope: expiredScope }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    asSupplier(read, () =>
      reviseProcurementRfqResponse({ ...revise, scope: read }),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    asSupplier({ ...submit, subject: 'other' }, () =>
      reviseProcurementRfqResponse(revise),
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const transaction = db.transaction?.bind(db);
  if (!transaction) throw new Error('Test requires transaction support');
  await expect(
    asSupplier(submit, () =>
      transaction(async (tx) => {
        await reviseProcurementRfqResponse({ ...revise, db: tx });
        throw new Error('host rejected revision');
      }),
    ),
  ).rejects.toThrow('host rejected revision');
  expect(await row()).toMatchObject({
    awardable: false,
    response: { responseId: first.responseId },
  });
  const [second, duplicate] = await Promise.all([
    asSupplier(submit, () => reviseProcurementRfqResponse(revise)),
    asSupplier(submit, () => reviseProcurementRfqResponse(revise)),
  ]);
  expect(duplicate).toEqual(second);
  expect(second.responseId).not.toBe(first.responseId);
  expect(await row()).toMatchObject({
    awardable: true,
    response: { responseId: second.responseId, responseRevision: 2 },
  });
  expect(
    await asSupplier(submit, () => submitProcurementRfqResponse(origin)),
  ).toEqual(first);
  await expect(
    asSupplier(submit, () =>
      reviseProcurementRfqResponse({ ...revise, requestId: 'stale' }),
    ),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  await expect(
    asSupplier(submit, () =>
      reviseProcurementRfqResponse({
        ...revise,
        response: { ...revise.response, evidenceRef: 'changed' },
      }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(asBuyer(() => awardProcurementRfq(award))).rejects.toMatchObject(
    { code: 'NOT_FOUND' },
  );
  await expect(
    asBuyer(() =>
      awardProcurementRfq({ ...award, responseId: second.responseId }),
    ),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  const exactAward = {
    ...award,
    responseId: second.responseId,
    expectedResponseRevision: 2,
  };
  const committed = await asBuyer(() => awardProcurementRfq(exactAward));
  expect(committed).toMatchObject({
    responseId: second.responseId,
    responseRevision: 2,
  });
  expect(await asBuyer(() => awardProcurementRfq(exactAward))).toEqual(
    committed,
  );
  expect(
    await asSupplier(submit, () => reviseProcurementRfqResponse(revise)),
  ).toEqual(second);
  await expect(
    asSupplier(submit, () =>
      reviseProcurementRfqResponse({
        ...revise,
        requestId: 'late',
        expectedResponseRevision: 2,
      }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    asSupplier(submit, () =>
      declineProcurementRfqInvitation({ db, scope: submit }),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  const rows = await asBuyer(async () =>
    (await ContractCollection.create({ db })).list({ where: { tenantId } }),
  );
  expect(rows.filter((row) => row instanceof SupplierQuote)).toHaveLength(2);
  expect(rows.filter((row) => row instanceof PurchaseOrder)).toHaveLength(1);
  const old = present(rows.find((row) => row.id === first.responseId));
  expect(old.status).toBe(ContractStatus.DRAFT);
  expect(getReceivedPurchaseMoney(old)?.facts).toEqual(originalResponse.facts);
  const po = present(rows.find((row) => row.id === committed.purchaseOrderId));
  expect(getReceivedPurchaseMoney(po)).toMatchObject({
    facts: revise.response.facts,
    sourceQuote: { contractId: second.responseId, relationship: 'copy' },
  });
}

/** A competing terminal action and replacement must observe the same pointer. */
export async function proveProcurementRfqRecipientRaces(db: DatabaseInterface) {
  const { tenantId, asBuyer, addVendor, asSupplier } = await context(db);
  const vendorId = await addVendor('Race vendor');
  const setup = async (key: string) => {
    const rfq = await asBuyer(() =>
      createProcurementRfq({ db, requestId: key, draft }),
    );
    const issued = await asBuyer(() =>
      issueProcurementRfq({
        db,
        rfqId: rfq.id,
        expectedRevision: 1,
        requestId: 'issue',
        vendorIds: [vendorId],
      }),
    );
    const scope: ProcurementRfqSupplierScope = {
      tenantId,
      vendorId,
      subject: 'supplier',
      action: 'submit',
      invitationId: issued.invitations[0].id,
    };
    const initial = await asSupplier(scope, () =>
      submitProcurementRfqResponse({
        db,
        scope,
        requestId: 'submit',
        response: quote,
      }),
    );
    const revision = {
      db,
      scope,
      requestId: 'revise',
      expectedResponseRevision: 1,
      response: { ...quote, evidenceRef: 'supplier:replacement' },
    };
    const award = {
      db,
      rfqId: rfq.id,
      expectedRevision: 1,
      requestId: 'award',
      responseId: initial.responseId,
      expectedResponseRevision: 1,
    };
    return {
      rfq,
      scope,
      initial,
      award,
      revise: () =>
        asSupplier(scope, () => reviseProcurementRfqResponse(revision)),
      decline: () =>
        asSupplier(scope, () => declineProcurementRfqInvitation({ db, scope })),
      compare: () =>
        asBuyer(() => compareProcurementRfq({ db, rfqId: rfq.id })),
    };
  };
  const first = await setup('award-vs-revise');
  const [revised, awarded] = await Promise.allSettled([
    first.revise(),
    asBuyer(() => awardProcurementRfq(first.award)),
  ]);
  expect(
    [revised, awarded].filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const comparison = await first.compare();
  if (awarded.status === 'fulfilled') {
    expect(comparison.award).toEqual(awarded.value);
  } else {
    expect(comparison.award).toBeNull();
    expect(comparison.suppliers[0].response?.responseRevision).toBe(2);
  }

  const second = await setup('decline-vs-revise');
  const [declined, replacement] = await Promise.allSettled([
    second.decline(),
    second.revise(),
  ]);
  expect(declined.status).toBe('fulfilled');
  if (replacement.status === 'rejected') {
    expect(replacement.reason).toMatchObject({ code: 'CONFLICT' });
  }
  const closed = (await second.compare()).suppliers[0];
  expect(closed).toMatchObject({
    invitation: { status: 'declined' },
    awardable: false,
  });
  expect(closed.response?.responseRevision).toBe(
    replacement.status === 'fulfilled' ? 2 : 1,
  );
  expect(await second.decline()).toMatchObject({
    status: 'declined',
    declineReason: null,
  });
  const historicalResponse = present(closed.response);
  await expect(
    asBuyer(() =>
      awardProcurementRfq({
        ...second.award,
        responseId: historicalResponse.responseId,
        expectedResponseRevision: historicalResponse.responseRevision,
      }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });

  await asBuyer(() =>
    revokeProcurementRfqInvitation({
      db,
      invitationId: second.scope.invitationId,
      expectedRevision: 1,
    }),
  );
  await expect(second.revise()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(second.decline()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  const revokedRead = { ...second.scope, action: 'read' as const };
  await expect(
    asSupplier(revokedRead, () =>
      markProcurementRfqInvitationViewed({ db, scope: revokedRead }),
    ),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });

  const third = await setup('decline-vs-award');
  const terminal = await Promise.allSettled([
    third.decline(),
    asBuyer(() => awardProcurementRfq(third.award)),
  ]);
  expect(
    terminal.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const final = await third.compare();
  expect(final.suppliers[0].awardable).toBe(false);
  if (terminal[1].status === 'fulfilled') {
    expect(final.award).toEqual(terminal[1].value);
  } else {
    expect(final.award).toBeNull();
    expect(final.suppliers[0].invitation.status).toBe('declined');
  }
}
