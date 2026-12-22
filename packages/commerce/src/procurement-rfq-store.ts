/** Internal readers and write affinity for the RFQ aggregate. */
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import { ContractCollection } from './collections/ContractCollection.js';
import { VendorCollection } from './collections/VendorCollection.js';
import { acceptProcurementQuote } from './contract-money.js';
import { isMoneyTransaction } from './document-money-internal.js';
import { PurchaseOrder, SupplierQuote } from './models/Contract.js';
import {
  ProcurementRfqCollection,
  ProcurementRfqInvitationCollection,
  type ProcurementRfqInvitationRecord,
  type ProcurementRfqRecord,
  type ProcurementRfqResponseRevisionRecord,
  ProcurementRfqRevisionCollection,
} from './models/ProcurementRfq.js';
import {
  PROCUREMENT_RFQ_MANAGE,
  type ProcurementRfq,
  type ProcurementRfqAward,
  type ProcurementRfqDraft,
  ProcurementRfqError,
  type ProcurementRfqInvitation,
  type ProcurementRfqLineTerms,
  type ProcurementRfqSupplierAppendix,
  type ProcurementRfqSupplierScope,
} from './procurement-rfq-types.js';
import { optionalExpiry, validId } from './procurement-rfq-validation.js';
import { getReceivedPurchaseMoney } from './received-purchase-money.js';
import { withTenantMoneyRuntime } from './tenant-money-barrier.js';
import { ContractStatus } from './types/index.js';

export interface ProcurementActor {
  tenantId: string;
  subject: string;
}

export interface IssuedSnapshot {
  requestId: string;
  subject: string;
  revision: number;
  vendorIds: string[];
  expiresAt: string;
  issuedAt: string;
}

export interface SealedSubmission {
  requestId: string;
  subject: string;
  submittedAt: string;
  lineTerms: ProcurementRfqLineTerms[];
  supplierAppendix?: Pick<ProcurementRfqSupplierAppendix, 'currency' | 'lines'>;
}

export interface AwardSnapshot
  extends Omit<ProcurementRfqAward, 'responseRevision'> {
  responseRevision?: number;
  requestId: string;
  subject: string;
  awardedAt: string;
}

export function unavailable(): never {
  throw new ProcurementRfqError('NOT_FOUND', 'RFQ or invitation unavailable');
}

function actor(): ProcurementActor {
  const tenant = getCurrentTenant();
  if (!tenant?.tenantId || !tenant.userId)
    throw new ProcurementRfqError(
      'FORBIDDEN',
      'Authenticated tenant principal required',
    );
  return { tenantId: tenant.tenantId, subject: tenant.userId };
}

export function buyer(): ProcurementActor {
  const principal = actor();
  if (!getCurrentTenant()?.permissions.has(PROCUREMENT_RFQ_MANAGE))
    throw new ProcurementRfqError(
      'FORBIDDEN',
      'Buyer procurement permission required',
    );
  return principal;
}

export function supplier(
  scope: ProcurementRfqSupplierScope,
  action: ProcurementRfqSupplierScope['action'],
): ProcurementActor {
  const principal = actor();
  if (
    !scope ||
    scope.tenantId !== principal.tenantId ||
    scope.subject !== principal.subject ||
    scope.action !== action
  )
    throw new ProcurementRfqError(
      'FORBIDDEN',
      'Authorized supplier invitation required',
    );
  return principal;
}

export function expired(expiresAt: string): boolean {
  return !!expiresAt && Date.parse(expiresAt) <= Date.now();
}

export function readSnapshot<T>(value: string): T {
  const result: unknown = JSON.parse(value);
  if (result === null || typeof result !== 'object' || Array.isArray(result))
    throw new Error('Invalid stored procurement snapshot');
  return result as T;
}

export function recordId(record: { id: string | null | undefined }): string {
  if (!record.id) throw new Error('Procurement record is missing its identity');
  return record.id;
}

export async function withMutation<T>(
  db: DatabaseInterface,
  actor: ProcurementActor,
  operation: (db: DatabaseInterface) => Promise<T>,
): Promise<T> {
  if (!db.transaction)
    throw new ProcurementRfqError(
      'INVALID_INPUT',
      'RFQ commands require transactions',
    );
  // A nested call through the Commerce money runtime already holds the tenant
  // lock. Give the command its own savepoint so a failure cannot keep a
  // partially written RFQ, quote, or order in an enclosing transaction.
  if (isMoneyTransaction(db)) {
    return db.transaction((tx) =>
      withTenantMoneyRuntime(tx, actor.tenantId, ({ db }) => operation(db)),
    );
  }
  return withTenantMoneyRuntime(db, actor.tenantId, ({ db }) => operation(db));
}

export async function loadRfq(
  db: DatabaseInterface,
  tenantId: string,
  id: string,
) {
  const rfqs = await ProcurementRfqCollection.create({ db });
  const rfq = await rfqs.get({ id, tenantId }, { cache: false });
  if (!rfq || rfq.tenantId !== tenantId) unavailable();
  const revision = await loadRevision(db, rfq);
  return {
    rfq,
    revision,
    draft: readSnapshot<ProcurementRfqDraft>(revision.draftJson),
  };
}

export async function loadRevision(
  db: DatabaseInterface,
  rfq: ProcurementRfqRecord,
) {
  const revisions = await ProcurementRfqRevisionCollection.create({ db });
  const result = await revisions.get(
    { tenantId: rfq.tenantId, rfqId: recordId(rfq), revision: rfq.revision },
    { cache: false },
  );
  if (!result) throw new Error('Procurement revision unavailable');
  return result;
}

export async function listInvitations(
  db: DatabaseInterface,
  tenantId: string,
  revisionId: string,
) {
  const invitations = await ProcurementRfqInvitationCollection.create({ db });
  return invitations.list({
    where: { tenantId, revisionId },
    orderBy: 'vendorId ASC',
    limit: 100,
  });
}

export async function loadInvitation(
  db: DatabaseInterface,
  tenantId: string,
  id: string,
) {
  const invitations = await ProcurementRfqInvitationCollection.create({ db });
  const invitation = await invitations.get({ id, tenantId }, { cache: false });
  if (!invitation || invitation.tenantId !== tenantId) unavailable();
  const revisions = await ProcurementRfqRevisionCollection.create({ db });
  const addressed = await revisions.get(
    { id: invitation.revisionId, tenantId },
    { cache: false },
  );
  if (!addressed) unavailable();
  const current = await loadRfq(db, tenantId, addressed.rfqId);
  if (
    recordId(current.revision) !== invitation.revisionId ||
    current.rfq.status === 'draft'
  )
    unavailable();
  return { ...current, invitation };
}

export async function loadSupplierInvitation(
  db: DatabaseInterface,
  principal: ProcurementActor,
  scope: ProcurementRfqSupplierScope,
) {
  // Check the trusted capability bound and vendor before inspecting quote/evidence.
  if (expired(optionalExpiry(scope.expiresAt))) unavailable();
  const invitationId = validId(scope.invitationId, 'Invitation ID');
  const vendorId = validId(scope.vendorId, 'Vendor ID');
  const result = await loadInvitation(db, principal.tenantId, invitationId);
  if (
    result.invitation.vendorId !== vendorId ||
    result.invitation.revokedAt ||
    expired(result.invitation.expiresAt?.toISOString() ?? '')
  )
    unavailable();
  const vendor = await (await VendorCollection.create({ db })).get(
    { id: vendorId, tenantId: principal.tenantId },
    { cache: false },
  );
  if (!vendor?.isActive()) unavailable();
  return result;
}

export async function getSealedQuote(
  db: DatabaseInterface,
  invitation: ProcurementRfqInvitationRecord,
  revision?: ProcurementRfqResponseRevisionRecord,
) {
  const id = revision?.supplierQuoteId ?? invitation.supplierQuoteId;
  if (!id) return null;
  const quote = await (await ContractCollection.create({ db })).get(
    { id, tenantId: invitation.tenantId },
    { cache: false },
  );
  if (
    !(quote instanceof SupplierQuote) ||
    quote.vendorId !== invitation.vendorId ||
    quote.tenantId !== invitation.tenantId
  )
    throw new Error('Sealed supplier quote unavailable');
  const money = getReceivedPurchaseMoney(quote);
  if (!money)
    throw new Error('Sealed supplier quote is missing its received money');
  const submission = readSnapshot<SealedSubmission>(
    revision?.submissionJson ?? invitation.submissionJson,
  );
  return { quote, money, submission };
}

export async function createPurchaseDocument(
  db: DatabaseInterface,
  tenantId: string,
  vendorId: string,
  kind: 'SupplierQuote' | 'PurchaseOrder',
  currency: string,
  reference: string,
) {
  const contracts = await ContractCollection.create({ db });
  const document = await contracts.create({
    _meta_type: `@happyvertical/smrt-commerce:${kind}`,
    tenantId,
    vendorId,
    currency,
    reference,
  });
  if (
    document.tenantId !== tenantId ||
    (kind === 'SupplierQuote'
      ? !(document instanceof SupplierQuote)
      : !(document instanceof PurchaseOrder))
  )
    throw new Error('Procurement document was not created as requested');
  return document;
}

export async function acceptPurchaseDocument(
  db: DatabaseInterface,
  tenantId: string,
  id: string,
) {
  const contract = await (await ContractCollection.create({ db })).get(
    { id, tenantId },
    { cache: false },
  );
  if (
    !contract ||
    contract.tenantId !== tenantId ||
    contract.status !== ContractStatus.DRAFT
  )
    throw new ProcurementRfqError(
      'NOT_AWARDABLE',
      'The procurement document is no longer an open draft',
    );
  if (contract instanceof SupplierQuote) {
    await acceptProcurementQuote(contract);
  } else if (contract instanceof PurchaseOrder) {
    contract.status = ContractStatus.ACCEPTED;
    await contract.save();
  } else {
    throw new Error('Unexpected procurement document type');
  }
  if (!contract.moneySnapshotId)
    throw new Error('Procurement document was not frozen');
}

/** Missing pointer on older submitted invitations denotes the original revision. */
export function currentResponseRevision(
  invitation: ProcurementRfqInvitationRecord,
): number {
  return invitation.supplierQuoteId ? invitation.responseRevision || 1 : 0;
}

export function invitationView(
  invitation: ProcurementRfqInvitationRecord,
): ProcurementRfqInvitation {
  const submission = invitation.supplierQuoteId
    ? readSnapshot<SealedSubmission>(invitation.submissionJson)
    : undefined;
  const appendix = submission?.supplierAppendix;
  return {
    id: recordId(invitation),
    vendorId: invitation.vendorId,
    status: invitation.revokedAt
      ? 'revoked'
      : invitation.declinedAt
        ? 'declined'
        : invitation.supplierQuoteId
          ? 'submitted'
          : invitation.viewedAt
            ? 'viewed'
            : 'pending',
    expiresAt: invitation.expiresAt?.toISOString() ?? null,
    responseId: invitation.supplierQuoteId,
    responseRevision: currentResponseRevision(invitation) || null,
    viewedAt: invitation.viewedAt?.toISOString() ?? null,
    declinedAt: invitation.declinedAt?.toISOString() ?? null,
    declineReason: invitation.declineReason || null,
    ...(submission && appendix
      ? {
          supplierAppendix: {
            currency: appendix.currency,
            lines: appendix.lines,
            subject: submission.subject,
            submittedAt: submission.submittedAt,
          },
        }
      : {}),
  };
}

export function awardView(
  rfq: ProcurementRfqRecord,
): ProcurementRfqAward | null {
  if (!rfq.awardJson) return null;
  const {
    rfqId,
    revision,
    responseId,
    responseRevision = 1,
    supplierQuoteId,
    purchaseOrderId,
    lines,
  } = readSnapshot<AwardSnapshot>(rfq.awardJson);
  return {
    rfqId,
    revision,
    responseId,
    responseRevision,
    supplierQuoteId,
    purchaseOrderId,
    lines,
  };
}

export async function buyerView(
  db: DatabaseInterface,
  { rfq, revision, draft }: Awaited<ReturnType<typeof loadRfq>>,
): Promise<ProcurementRfq> {
  const invitations = await listInvitations(
    db,
    rfq.tenantId,
    recordId(revision),
  );
  return {
    id: recordId(rfq),
    revision: rfq.revision,
    status: rfq.status,
    draft,
    invitations: invitations.map(invitationView),
    award: awardView(rfq),
  };
}
