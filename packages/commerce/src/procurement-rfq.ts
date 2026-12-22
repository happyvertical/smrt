/** Explicit, host-authorized RFQ commands. Commerce never delivers an invitation. */
import { VendorCollection } from './collections/VendorCollection.js';
import { PROCUREMENT_QUOTE_REFERENCE_PREFIX } from './contract-money.js';
import {
  ProcurementRfqCollection,
  ProcurementRfqInvitationCollection,
  type ProcurementRfqRecord,
  ProcurementRfqResponseRevisionCollection,
  ProcurementRfqRevisionCollection,
  writeProcurementRecord,
} from './models/ProcurementRfq.js';
import { MoneyValidationError } from './money.js';
import {
  type AwardSnapshot,
  acceptPurchaseDocument,
  awardView,
  buyer,
  buyerView,
  createPurchaseDocument,
  currentResponseRevision,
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
  type DeclineProcurementRfqInvitationInput,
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
  type ReviseProcurementRfqResponseInput,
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
import {
  recordReceivedPurchaseMoney,
  validateReceivedTaxConfiguration,
} from './received-purchase-money.js';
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

function supplierView({
  rfq,
  draft,
  invitation,
}: Awaited<
  ReturnType<typeof loadSupplierInvitation>
>): ProcurementRfqSupplierInvitation {
  const view = invitationView(invitation);
  if (view.status === 'revoked') unavailable();
  const open = rfq.status === 'issued' && !invitation.declinedAt;
  return {
    id: view.id,
    rfqId: recordId(rfq),
    revision: rfq.revision,
    draft,
    status: view.status,
    acceptingResponse: open && !invitation.supplierQuoteId,
    acceptingRevision: open && !!invitation.supplierQuoteId,
    responseRevision: view.responseRevision,
    expiresAt: view.expiresAt,
    viewedAt: view.viewedAt,
    declinedAt: view.declinedAt,
    declineReason: view.declineReason,
    ...(view.supplierAppendix
      ? { supplierAppendix: view.supplierAppendix }
      : {}),
  };
}

/** Read-only supplier authorization before host-managed evidence is opened. */
export async function getProcurementRfqInvitation(
  input: GetProcurementRfqInvitationInput,
): Promise<ProcurementRfqSupplierInvitation> {
  const principal = supplier(input.scope, 'read');
  return supplierView(
    await loadSupplierInvitation(input.db, principal, input.scope),
  );
}

/** Explicitly acknowledge the first view; ordinary reads never mutate status. */
export async function markProcurementRfqInvitationViewed(
  input: GetProcurementRfqInvitationInput,
): Promise<ProcurementRfqSupplierInvitation> {
  const principal = supplier(input.scope, 'read');
  return withMutation(input.db, principal, async (db) => {
    const state = await loadSupplierInvitation(db, principal, input.scope);
    if (!state.invitation.viewedAt) {
      if (state.rfq.status !== 'issued' || state.invitation.declinedAt)
        conflict('Invitation is closed');
      state.invitation.viewedAt = new Date();
      await writeProcurementRecord(state.invitation);
    }
    return supplierView(state);
  });
}

/** Decline a solicitation, retaining any prior sealed response as history. */
export async function declineProcurementRfqInvitation(
  input: DeclineProcurementRfqInvitationInput,
): Promise<ProcurementRfqSupplierInvitation> {
  const principal = supplier(input.scope, 'submit');
  const reason =
    input.reason === undefined
      ? ''
      : requiredText(input.reason, 'Decline reason', 500);
  return withMutation(input.db, principal, async (db) => {
    const state = await loadSupplierInvitation(db, principal, input.scope);
    const { rfq, invitation } = state;
    if (invitation.declinedAt) {
      if (
        (invitation.declineReason || '') !== reason ||
        invitation.declinedBy !== principal.subject
      )
        conflict(
          'Invitation was already declined with another reason or actor',
        );
      return supplierView(state);
    }
    if (rfq.status !== 'issued') conflict('RFQ is closed to supplier actions');
    invitation.declinedAt = new Date();
    invitation.declineReason = reason;
    invitation.declinedBy = principal.subject;
    await writeProcurementRecord(invitation);
    return supplierView(state);
  });
}

function receipt(
  invitationId: string,
  quoteId: string,
  responseRevision: number,
): ProcurementRfqResponseReceipt {
  return {
    invitationId,
    responseId: quoteId,
    supplierQuoteId: quoteId,
    responseRevision,
  };
}

/** Seal the first SupplierQuote from explicitly supplied money evidence. */
export async function submitProcurementRfqResponse(
  input: SubmitProcurementRfqResponseInput,
): Promise<ProcurementRfqResponseReceipt> {
  return sealResponse(input, 0);
}

/** Append a separate immutable SupplierQuote for an explicitly selected current response. */
export async function reviseProcurementRfqResponse(
  input: ReviseProcurementRfqResponseInput,
): Promise<ProcurementRfqResponseReceipt> {
  return sealResponse(input, validRevision(input.expectedResponseRevision));
}

async function sealResponse(
  input: SubmitProcurementRfqResponseInput,
  expected: number,
): Promise<ProcurementRfqResponseReceipt> {
  const principal = supplier(input.scope, 'submit');
  const requestId = requiredText(input.requestId, 'Request ID');
  const responseRevision = validRevision(expected + 1);
  return withMutation(input.db, principal, async (db) => {
    const { rfq, draft, invitation } = await loadSupplierInvitation(
      db,
      principal,
      input.scope,
    );
    const id = recordId(invitation);
    const tenantId = principal.tenantId;
    const { evidenceRef, facts, lineTerms, supplementalLines } =
      normalizeResponse(input.response, draft);
    const supplierAppendix = supplementalLines.length
      ? { currency: facts.currency, lines: supplementalLines }
      : undefined;
    const revisions = await ProcurementRfqResponseRevisionCollection.create({
      db,
    });
    const current = currentResponseRevision(invitation);
    const prior = await revisions.get(
      { tenantId, invitationId: id, requestId },
      { cache: false },
    );
    const legacy =
      current === 1 && !invitation.responseRevision
        ? await getSealedQuote(db, invitation)
        : null;
    const replay = prior
      ? await getSealedQuote(db, invitation, prior)
      : legacy?.submission.requestId === requestId
        ? legacy
        : null;
    if (replay) {
      if (
        (prior?.revision ?? 1) !== responseRevision ||
        replay.submission.subject !== principal.subject ||
        replay.submission.requestId !== requestId ||
        replay.money.evidenceRef !== evidenceRef ||
        !same(replay.money.facts, facts) ||
        !same(replay.submission.lineTerms, lineTerms) ||
        !same(replay.submission.supplierAppendix, supplierAppendix)
      )
        conflict('Response request identity already used');
      return receipt(id, recordId(replay.quote), responseRevision);
    }
    if (expected === 0 && current !== 0)
      conflict('Invitation already has a sealed response');
    if (current !== expected)
      throw new ProcurementRfqError(
        'STALE_REVISION',
        'The response revision changed',
      );
    if (rfq.status !== 'issued' || invitation.declinedAt)
      conflict('RFQ or invitation is closed to new responses');

    // Materialize old installations' original response only as part of the first
    // successful revision. Its sealed quote and original receipt remain unchanged.
    if (legacy) {
      await revisions.insert({
        tenantId,
        invitationId: id,
        revision: 1,
        supplierQuoteId: recordId(legacy.quote),
        requestId: legacy.submission.requestId,
        submissionJson: invitation.submissionJson,
      });
    }
    const quote = await createPurchaseDocument(
      db,
      tenantId,
      invitation.vendorId,
      'SupplierQuote',
      facts.currency,
      `${PROCUREMENT_QUOTE_REFERENCE_PREFIX}${id}`,
    );
    const quoteId = recordId(quote);
    await recordReceivedPurchaseMoney({
      db,
      tenantId,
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
      ...(supplierAppendix ? { supplierAppendix } : {}),
    };
    const submissionJson = JSON.stringify(submission);
    await revisions.insert({
      tenantId,
      invitationId: id,
      revision: responseRevision,
      supplierQuoteId: quoteId,
      requestId,
      submissionJson,
    });
    invitation.submissionJson = submissionJson;
    invitation.supplierQuoteId = quoteId;
    invitation.responseRevision = responseRevision;
    await writeProcurementRecord(invitation);
    return receipt(id, quoteId, responseRevision);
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
    let taxValidationError: string | undefined;
    try {
      await validateReceivedTaxConfiguration(
        input.db,
        tenantId,
        sealed.money.facts,
      );
    } catch (error) {
      if (!(error instanceof MoneyValidationError)) throw error;
      taxValidationError = error.message;
    }
    suppliers.push({
      invitation,
      cells,
      ...(taxValidationError ? { taxValidationError } : {}),
      response: {
        responseId: supplierQuoteId,
        responseRevision: currentResponseRevision(record),
        supplierQuoteId,
        currency,
        netMinor,
        taxMinor,
        grossMinor,
      },
      awardable:
        rfq.status === 'issued' &&
        !record.revokedAt &&
        !record.declinedAt &&
        !taxValidationError &&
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
  const expectedResponseRevision =
    input.expectedResponseRevision === undefined
      ? undefined
      : validRevision(input.expectedResponseRevision);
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
        prior.responseId !== responseId ||
        (expectedResponseRevision !== undefined &&
          expectedResponseRevision !== (prior.responseRevision ?? 1))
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
    if (!invitation || invitation.revokedAt || invitation.declinedAt)
      unavailable();
    const responseRevision = currentResponseRevision(invitation);
    if (
      expectedResponseRevision !== undefined &&
      expectedResponseRevision !== responseRevision
    )
      throw new ProcurementRfqError(
        'STALE_REVISION',
        'The response revision changed',
      );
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

    try {
      await validateReceivedTaxConfiguration(db, tenantId, sealed.money.facts);
    } catch (error) {
      if (!(error instanceof MoneyValidationError)) throw error;
      throw new ProcurementRfqError('NOT_AWARDABLE', error.message);
    }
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
      responseRevision,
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
