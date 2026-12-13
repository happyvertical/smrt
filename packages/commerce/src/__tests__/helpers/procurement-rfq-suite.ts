import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { expect, vi } from 'vitest';
import { ContractCollection } from '../../collections/ContractCollection.js';
import { VendorCollection } from '../../collections/VendorCollection.js';
import {
  awardProcurementRfq,
  compareProcurementRfq,
  createProcurementRfq,
  getProcurementRfq,
  getProcurementRfqInvitation,
  getReceivedPurchaseMoney,
  issueProcurementRfq,
  PROCUREMENT_RFQ_MANAGE,
  type ProcurementRfqDraftInput,
  type ProcurementRfqSupplierScope,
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
