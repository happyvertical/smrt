/** Explicit, host-authorized RFQ commands. Commerce never delivers an invitation. */
import { VendorCollection } from './collections/VendorCollection.js';
import { PROCUREMENT_QUOTE_REFERENCE_PREFIX } from './contract-money.js';
import {
  ProcurementRfqCollection,
  ProcurementRfqInvitationCollection,
  type ProcurementRfqRecord,
  ProcurementRfqRevisionCollection,
  writeProcurementRecord,
} from './models/ProcurementRfq.js';
import {
  type AwardSnapshot,
  acceptPurchaseDocument,
  awardView,
  buyer,
  buyerView,
  createPurchaseDocument,
  expired,
  getSealedQuote,
  type IssuedSnapshot,
  invitationView,
  listInvitations,
  loadInvitation,
  loadRfq,
  loadSupplierInvitation,
  readSnapshot,
  recordId,
  type SealedSubmission,
  supplier,
  unavailable,
  withMutation,
} from './procurement-rfq-store.js';
import {
  type AwardProcurementRfqInput,
  type CreateProcurementRfqInput,
  type GetProcurementRfqInput,
  type GetProcurementRfqInvitationInput,
  type IssueProcurementRfqInput,
  type ProcurementRfq,
  type ProcurementRfqAward,
  type ProcurementRfqComparison,
  ProcurementRfqError,
  type ProcurementRfqInvitation,
  type ProcurementRfqIssue,
  type ProcurementRfqResponseReceipt,
  type ProcurementRfqSupplierInvitation,
  type RevokeProcurementRfqInvitationInput,
  type SubmitProcurementRfqResponseInput,
  type UpdateProcurementRfqInput,
} from './procurement-rfq-types.js';
import {
  compareResponseLines,
  normalizeDraft,
  normalizeResponse,
  normalizeVendors,
  optionalExpiry,
  requiredText,
  validId,
  validRevision,
} from './procurement-rfq-validation.js';
import { recordReceivedPurchaseMoney } from './received-purchase-money.js';
import { ContractStatus } from './types/index.js';

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function conflict(message: string): never {
  throw new ProcurementRfqError('CONFLICT', message);
}

function assertRevision(record: ProcurementRfqRecord, expected: number): void {
  if (record.revision !== expected)
    throw new ProcurementRfqError('STALE_REVISION', 'The RFQ revision changed');
}

/** Create one draft. A retry of the same request and content returns its current state. */
export async function createProcurementRfq(
  input: CreateProcurementRfqInput,
): Promise<ProcurementRfq> {
  const principal = buyer();
  const { tenantId, subject } = principal;
  const requestId = requiredText(input.requestId, 'Request ID');
  const draft = normalizeDraft(input.draft);
  const draftJson = JSON.stringify(draft);
  return withMutation(input.db, principal, async (db) => {
    const rfqs = await ProcurementRfqCollection.create({ db });
    const revisions = await ProcurementRfqRevisionCollection.create({ db });
    const existing = await rfqs.get(
      { tenantId, createRequestId: requestId },
      { cache: false },
    );
    if (existing) {
      const original = await revisions.get(
        {
          tenantId,
          rfqId: recordId(existing),
          revision: 1,
        },
        { cache: false },
      );
      if (
        !original ||
        original.author !== subject ||
        original.draftJson !== draftJson
      )
        conflict('Create request identity already used');
      return buyerView(db, await loadRfq(db, tenantId, recordId(existing)));
    }
    const rfq = await rfqs.insert({ tenantId, createRequestId: requestId });
    const revision = await revisions.insert({
      tenantId,
      rfqId: recordId(rfq),
      revision: 1,
      requestId,
      author: subject,
      draftJson,
    });
    return buyerView(db, { rfq, revision, draft });
  });
}

/** Append a new draft revision. Once issued, the solicitation and scope stay fixed. */
export async function updateProcurementRfq(
  input: UpdateProcurementRfqInput,
): Promise<ProcurementRfq> {
  const principal = buyer();
  const { tenantId, subject } = principal;
  const rfqId = validId(input.rfqId, 'RFQ ID');
  const expected = validRevision(input.expectedRevision);
  const requestId = requiredText(input.requestId, 'Request ID');
  const draft = normalizeDraft(input.draft);
  const draftJson = JSON.stringify(draft);
  return withMutation(input.db, principal, async (db) => {
    const current = await loadRfq(db, tenantId, rfqId);
    const revisions = await ProcurementRfqRevisionCollection.create({ db });
    const existing = await revisions.get(
      { tenantId, rfqId, requestId },
      { cache: false },
    );
    if (existing) {
      if (
        existing.revision !== expected + 1 ||
        existing.author !== subject ||
        existing.draftJson !== draftJson
      )
        conflict('Draft request identity already used');
      return buyerView(db, current);
    }
    assertRevision(current.rfq, expected);
    if (current.rfq.status !== 'draft')
      conflict('Issued RFQs cannot be revised');
    const revision = await revisions.insert({
      tenantId,
      rfqId,
      revision: expected + 1,
      requestId,
      author: subject,
      draftJson,
    });
    current.rfq.revision = expected + 1;
    await writeProcurementRecord(current.rfq);
    return buyerView(db, { rfq: current.rfq, revision, draft });
  });
}

/** Read one buyer-authorized RFQ. Its draft and invitations never cross tenants. */
export async function getProcurementRfq(
  input: GetProcurementRfqInput,
): Promise<ProcurementRfq> {
  const { tenantId } = buyer();
  const id = validId(input.rfqId, 'RFQ ID');
  return buyerView(input.db, await loadRfq(input.db, tenantId, id));
}

/**
 * Issue one immutable revision and persist the exact invited Vendor set.
 * Pass the transaction executor supplied by the host outbox transaction to
 * commit the RFQ and delivery intents together.
 */
export async function issueProcurementRfq(
  input: IssueProcurementRfqInput,
): Promise<ProcurementRfqIssue> {
  const principal = buyer();
  const { tenantId, subject } = principal;
  const rfqId = validId(input.rfqId, 'RFQ ID');
  const revisionNumber = validRevision(input.expectedRevision);
  const requestId = requiredText(input.requestId, 'Request ID');
  const vendorIds = normalizeVendors(input.vendorIds);
  const expiresAt = optionalExpiry(input.expiresAt);
  return withMutation(input.db, principal, async (db) => {
    const { rfq, revision } = await loadRfq(db, tenantId, rfqId);
    assertRevision(rfq, revisionNumber);
    const revisionId = recordId(revision);
    if (rfq.issueJson) {
      const prior = readSnapshot<IssuedSnapshot>(rfq.issueJson);
      if (
        prior.requestId !== requestId ||
        prior.subject !== subject ||
        !same(prior.vendorIds, vendorIds) ||
        prior.expiresAt !== expiresAt
      )
        conflict('RFQ was already issued with another request');
      const rows = await listInvitations(db, tenantId, revisionId);
      return {
        rfqId,
        revision: revisionNumber,
        invitations: rows.map(invitationView),
      };
    }
    if (rfq.status !== 'draft') conflict('RFQ cannot be issued');
    if (expired(expiresAt))
      throw new ProcurementRfqError(
        'INVALID_INPUT',
        'New invitations must expire in the future',
      );

    const vendors = await VendorCollection.create({ db });
    for (const id of vendorIds) {
      const vendor = await vendors.get({ id, tenantId }, { cache: false });
      if (!vendor?.isActive() || vendor.tenantId !== tenantId)
        throw new ProcurementRfqError(
          'INVALID_INPUT',
          'Invitation requires active Vendors in this tenant',
        );
    }

    const collection = await ProcurementRfqInvitationCollection.create({ db });
    const invitations: ProcurementRfqInvitation[] = [];
    for (const vendorId of vendorIds) {
      invitations.push(
        invitationView(
          await collection.insert({
            tenantId,
            revisionId,
            vendorId,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
          }),
        ),
      );
    }
    const issue: IssuedSnapshot = {
      requestId,
      subject,
      revision: revisionNumber,
      vendorIds,
      expiresAt,
      issuedAt: new Date().toISOString(),
    };
    rfq.issueJson = JSON.stringify(issue);
    rfq.status = 'issued';
    await writeProcurementRecord(rfq);
    return { rfqId, revision: revisionNumber, invitations };
  });
}

/** Close an invitation's external access while retaining its historical submission. */
export async function revokeProcurementRfqInvitation(
  input: RevokeProcurementRfqInvitationInput,
): Promise<ProcurementRfqInvitation> {
  const principal = buyer();
  const id = validId(input.invitationId, 'Invitation ID');
  const expected = validRevision(input.expectedRevision);
  return withMutation(input.db, principal, async (db) => {
    const { rfq, invitation } = await loadInvitation(
      db,
      principal.tenantId,
      id,
    );
    assertRevision(rfq, expected);
    if (!invitation.revokedAt) {
      invitation.revokedAt = new Date();
      invitation.revokedBy = principal.subject;
      await writeProcurementRecord(invitation);
    }
    return invitationView(invitation);
  });
}

/** Authorize one supplier view before any host-managed evidence is opened. */
export async function getProcurementRfqInvitation(
  input: GetProcurementRfqInvitationInput,
): Promise<ProcurementRfqSupplierInvitation> {
  const principal = supplier(input.scope, 'read');
  const { rfq, draft, invitation } = await loadSupplierInvitation(
    input.db,
    principal,
    input.scope,
  );
  return {
    id: recordId(invitation),
    rfqId: recordId(rfq),
    revision: rfq.revision,
    draft,
    status: invitation.supplierQuoteId ? 'submitted' : 'pending',
    acceptingResponse: rfq.status === 'issued' && !invitation.supplierQuoteId,
    expiresAt: invitation.expiresAt?.toISOString() ?? null,
  };
}

function receipt(
  invitationId: string,
  quoteId: string,
): ProcurementRfqResponseReceipt {
  return { invitationId, responseId: quoteId, supplierQuoteId: quoteId };
}

/**
 * Seal one SupplierQuote from explicitly supplied money evidence. Submitting a
 * response freezes received money. Buyer acceptance occurs only on award.
 */
export async function submitProcurementRfqResponse(
  input: SubmitProcurementRfqResponseInput,
): Promise<ProcurementRfqResponseReceipt> {
  const principal = supplier(input.scope, 'submit');
  const requestId = requiredText(input.requestId, 'Request ID');
  return withMutation(input.db, principal, async (db) => {
    const { rfq, draft, invitation } = await loadSupplierInvitation(
      db,
      principal,
      input.scope,
    );
    const id = recordId(invitation);
    const { evidenceRef, facts, lineTerms } = normalizeResponse(
      input.response,
      draft,
    );
    const sealed = await getSealedQuote(db, invitation);
    if (sealed) {
      if (
        sealed.submission.subject !== principal.subject ||
        sealed.submission.requestId !== requestId ||
        sealed.money.evidenceRef !== evidenceRef ||
        !same(sealed.money.facts, facts) ||
        !same(sealed.submission.lineTerms, lineTerms)
      )
        conflict('Invitation already has a sealed response');
      return receipt(id, recordId(sealed.quote));
    }
    if (rfq.status !== 'issued') conflict('RFQ is closed to new responses');
    const quote = await createPurchaseDocument(
      db,
      principal.tenantId,
      invitation.vendorId,
      'SupplierQuote',
      facts.currency,
      `${PROCUREMENT_QUOTE_REFERENCE_PREFIX}${id}`,
    );
    const quoteId = recordId(quote);
    await recordReceivedPurchaseMoney({
      db,
      tenantId: principal.tenantId,
      contractId: quoteId,
      requestId,
      evidenceRef,
      facts,
    });
    const submission: SealedSubmission = {
      requestId,
      subject: principal.subject,
      submittedAt: new Date().toISOString(),
      lineTerms,
    };
    invitation.submissionJson = JSON.stringify(submission);
    invitation.supplierQuoteId = quoteId;
    await writeProcurementRecord(invitation);
    return receipt(id, quoteId);
  });
}

/** Read exact quoted cells and missing or incomparable terms in requested-line order. */
export async function compareProcurementRfq(
  input: GetProcurementRfqInput,
): Promise<ProcurementRfqComparison> {
  const { tenantId } = buyer();
  const rfqId = validId(input.rfqId, 'RFQ ID');
  const { rfq, revision, draft } = await loadRfq(input.db, tenantId, rfqId);
  const invitations = await listInvitations(
    input.db,
    tenantId,
    recordId(revision),
  );
  const suppliers: ProcurementRfqComparison['suppliers'][number][] = [];
  const vendors = await VendorCollection.create({ db: input.db });
  for (const record of invitations) {
    const invitation = invitationView(record);
    const sealed = await getSealedQuote(input.db, record);
    if (!sealed) {
      suppliers.push({
        invitation,
        response: null,
        awardable: false,
        cells: draft.lines.map(({ lineId }) => ({
          lineId,
          cell: { status: 'missing' },
        })),
      });
      continue;
    }
    const { currency, netMinor, taxMinor, grossMinor } = sealed.money.facts;
    const supplierQuoteId = recordId(sealed.quote);
    const cells = compareResponseLines(
      draft,
      sealed.money.facts,
      sealed.submission.lineTerms,
    );
    suppliers.push({
      invitation,
      cells,
      response: {
        responseId: supplierQuoteId,
        supplierQuoteId,
        currency,
        netMinor,
        taxMinor,
        grossMinor,
      },
      awardable:
        rfq.status === 'issued' &&
        !record.revokedAt &&
        sealed.quote.status === ContractStatus.DRAFT &&
        cells.every(({ cell }) => cell.status === 'comparable') &&
        ((
          await vendors.get({ id: record.vendorId, tenantId }, { cache: false })
        )?.isActive() ??
          false),
    });
  }
  return {
    rfqId,
    revision: rfq.revision,
    currency: draft.currency,
    lines: draft.lines,
    suppliers,
    award: awardView(rfq),
  };
}

/** Approve one full comparable response and create a separate, exact PurchaseOrder. */
export async function awardProcurementRfq(
  input: AwardProcurementRfqInput,
): Promise<ProcurementRfqAward> {
  const principal = buyer();
  const { tenantId, subject } = principal;
  const rfqId = validId(input.rfqId, 'RFQ ID');
  const responseId = validId(input.responseId, 'Response ID');
  const expected = validRevision(input.expectedRevision);
  const requestId = requiredText(input.requestId, 'Request ID');
  return withMutation(input.db, principal, async (db) => {
    const { rfq, revision, draft } = await loadRfq(db, tenantId, rfqId);
    assertRevision(rfq, expected);
    if (rfq.awardJson) {
      const prior = readSnapshot<AwardSnapshot>(rfq.awardJson);
      if (
        prior.requestId !== requestId ||
        prior.subject !== subject ||
        prior.responseId !== responseId
      )
        conflict('RFQ was already awarded with another request');
      return awardView(rfq) as ProcurementRfqAward;
    }
    if (rfq.status !== 'issued') conflict('Only issued RFQs can be awarded');
    const invitations = await ProcurementRfqInvitationCollection.create({ db });
    const invitation = await invitations.get(
      {
        tenantId,
        revisionId: recordId(revision),
        supplierQuoteId: responseId,
      },
      { cache: false },
    );
    if (!invitation || invitation.revokedAt) unavailable();
    const sealed = await getSealedQuote(db, invitation);
    if (!sealed) unavailable();
    const cells = compareResponseLines(
      draft,
      sealed.money.facts,
      sealed.submission.lineTerms,
    );
    const lines = cells.flatMap(({ cell }) =>
      cell.status === 'comparable' ? [cell.offer] : [],
    );
    const vendor = await (await VendorCollection.create({ db })).get(
      { id: invitation.vendorId, tenantId },
      { cache: false },
    );
    if (
      lines.length !== draft.lines.length ||
      !vendor?.isActive() ||
      sealed.quote.status !== ContractStatus.DRAFT
    )
      throw new ProcurementRfqError(
        'NOT_AWARDABLE',
        'Award requires an active supplier and a complete comparable response',
      );

    const supplierQuoteId = recordId(sealed.quote);
    await acceptPurchaseDocument(db, tenantId, supplierQuoteId);
    const order = await createPurchaseDocument(
      db,
      tenantId,
      invitation.vendorId,
      'PurchaseOrder',
      sealed.money.facts.currency,
      rfqId,
    );
    const purchaseOrderId = recordId(order);
    await recordReceivedPurchaseMoney({
      db,
      tenantId,
      contractId: purchaseOrderId,
      requestId,
      evidenceRef: sealed.money.evidenceRef,
      facts: sealed.money.facts,
      sourceQuote: { contractId: supplierQuoteId, relationship: 'copy' },
    });
    await acceptPurchaseDocument(db, tenantId, purchaseOrderId);
    const award = {
      rfqId,
      revision: expected,
      responseId,
      supplierQuoteId,
      purchaseOrderId,
      lines,
    };
    const snapshot: AwardSnapshot = {
      ...award,
      subject,
      requestId,
      awardedAt: new Date().toISOString(),
    };
    rfq.awardJson = JSON.stringify(snapshot);
    rfq.status = 'awarded';
    await writeProcurementRecord(rfq);
    return award;
  });
}
