import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import type {
  ReceivedPurchaseMoneyFacts,
  ReceivedPurchaseMoneyLine,
} from './received-purchase-money.js';

/** Permission granted by the host to a buyer for its already-authorized procurement scope. */
export const PROCUREMENT_RFQ_MANAGE = 'commerce.procurement.manage';

export type ProcurementRfqErrorCode =
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'STALE_REVISION'
  | 'CONFLICT'
  | 'NOT_AWARDABLE';

export class ProcurementRfqError extends Error {
  readonly name = 'ProcurementRfqError';

  constructor(
    readonly code: ProcurementRfqErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface ProcurementRfqLineTerms {
  lineId: string;
  /** Positive decimal string. Insignificant trailing zeros are removed. */
  quantity: string;
  /** Exact, case-sensitive unit code shared with the supplier. */
  unit: string;
}

export interface ProcurementRfqLine extends ProcurementRfqLineTerms {
  description: string;
}

export interface ProcurementRfqDraftInput {
  title: string;
  currency: string;
  /** Shared solicitation notes. Keep private buyer evidence in the host. */
  notes?: string;
  lines: readonly ProcurementRfqLine[];
}

export interface ProcurementRfqDraft {
  title: string;
  currency: string;
  notes: string;
  lines: readonly ProcurementRfqLine[];
}

/** Supplier-originated optional work, separate from solicitation line offers. */
export interface ProcurementRfqSupplementalLine
  extends ProcurementRfqLineTerms,
    Pick<
      ReceivedPurchaseMoneyLine,
      'description' | 'netMinor' | 'taxMinor' | 'grossMinor'
    > {}

/** Immutable optional pricing retained with the currently visible response revision. */
export interface ProcurementRfqSupplierAppendix {
  /** Subject supplied by the server-authorized supplier principal. */
  subject: string;
  submittedAt: string;
  currency: string;
  lines: readonly ProcurementRfqSupplementalLine[];
}

export type ProcurementRfqStatus = 'draft' | 'issued' | 'awarded';
export type ProcurementRfqInvitationStatus =
  | 'pending'
  | 'viewed'
  | 'declined'
  | 'submitted'
  | 'revoked';

export interface ProcurementRfqInvitation {
  id: string;
  vendorId: string;
  status: ProcurementRfqInvitationStatus;
  /** A UTC ISO timestamp, when the solicitation has a deadline. */
  expiresAt: string | null;
  responseId: string | null;
  responseRevision: number | null;
  viewedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  supplierAppendix?: ProcurementRfqSupplierAppendix;
}

export interface ProcurementRfq {
  id: string;
  revision: number;
  status: ProcurementRfqStatus;
  draft: ProcurementRfqDraft;
  invitations: readonly ProcurementRfqInvitation[];
  award: ProcurementRfqAward | null;
}

export interface ProcurementRfqIssue {
  rfqId: string;
  revision: number;
  /** Original recipient identities and current invitation access state. */
  invitations: readonly ProcurementRfqInvitation[];
}

export interface ProcurementRfqAward {
  rfqId: string;
  revision: number;
  responseId: string;
  responseRevision: number;
  supplierQuoteId: string;
  purchaseOrderId: string;
  /** Exact awarded quantity, unit, and received minor units per requested line. */
  lines: readonly ProcurementRfqLineOffer[];
}

export interface ProcurementRfqCommand {
  /** Pass the existing PostgreSQL or SQLite transaction executor to compose writes. */
  db: DatabaseInterface;
}

export interface CreateProcurementRfqInput extends ProcurementRfqCommand {
  requestId: string;
  draft: ProcurementRfqDraftInput;
}

export interface GetProcurementRfqInput extends ProcurementRfqCommand {
  rfqId: string;
}

export interface UpdateProcurementRfqInput extends CreateProcurementRfqInput {
  rfqId: string;
  expectedRevision: number;
}

export interface IssueProcurementRfqInput extends GetProcurementRfqInput {
  requestId: string;
  expectedRevision: number;
  vendorIds: readonly string[];
  expiresAt?: string;
}

export interface RevokeProcurementRfqInvitationInput
  extends ProcurementRfqCommand {
  invitationId: string;
  expectedRevision: number;
}

/**
 * Construct only on the server after authenticating an explicit grant or
 * resolving an authenticated supplier to its authorized buyer-side Vendor.
 * All fields are trusted host context. Never use a form's tenant or vendor.
 */
export interface ProcurementRfqSupplierScope {
  tenantId: string;
  vendorId: string;
  invitationId: string;
  subject: string;
  action: 'read' | 'submit';
  expiresAt?: string;
}

export interface GetProcurementRfqInvitationInput
  extends ProcurementRfqCommand {
  scope: ProcurementRfqSupplierScope;
}

export interface ProcurementRfqSupplierInvitation {
  id: string;
  rfqId: string;
  revision: number;
  draft: ProcurementRfqDraft;
  status: Exclude<ProcurementRfqInvitationStatus, 'revoked'>;
  /** Whether a first response can be submitted. */
  acceptingResponse: boolean;
  acceptingRevision: boolean;
  responseRevision: number | null;
  viewedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  expiresAt: string | null;
  supplierAppendix?: ProcurementRfqSupplierAppendix;
}

export interface SubmitProcurementRfqResponseInput
  extends GetProcurementRfqInvitationInput {
  requestId: string;
  response: {
    evidenceRef: string;
    facts: ReceivedPurchaseMoneyFacts;
    /** Complete quote lines refer to solicitation line IDs via their sourceKey. */
    lineTerms: readonly ProcurementRfqLineTerms[];
    /** Optional work in facts.currency that will not enter requested-line money or award. */
    supplementalLines?: readonly ProcurementRfqSupplementalLine[];
  };
}

export interface DeclineProcurementRfqInvitationInput
  extends GetProcurementRfqInvitationInput {
  reason?: string;
}

export interface ReviseProcurementRfqResponseInput
  extends SubmitProcurementRfqResponseInput {
  expectedResponseRevision: number;
}

export interface ProcurementRfqResponseReceipt {
  invitationId: string;
  responseId: string;
  responseRevision: number;
  supplierQuoteId: string;
}

export type ProcurementRfqComparisonCell =
  | { status: 'missing' }
  | {
      status: 'incomparable';
      reasons: readonly ('currency' | 'quantity' | 'unit')[];
      offer: ProcurementRfqLineOffer;
    }
  | { status: 'comparable'; offer: ProcurementRfqLineOffer };

export interface ProcurementRfqLineOffer extends ProcurementRfqLineTerms {
  currency: string;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
}

export interface ProcurementRfqComparison {
  rfqId: string;
  revision: number;
  currency: string;
  lines: readonly ProcurementRfqLine[];
  suppliers: readonly {
    invitation: ProcurementRfqInvitation;
    response: {
      responseId: string;
      responseRevision: number;
      supplierQuoteId: string;
      currency: string;
      netMinor: number;
      taxMinor: number;
      grossMinor: number;
    } | null;
    cells: readonly { lineId: string; cell: ProcurementRfqComparisonCell }[];
    awardable: boolean;
    /** Invalid current tax reporting configuration requires a reviewed replacement response. */
    taxValidationError?: string;
  }[];
  award: ProcurementRfqAward | null;
}

export interface AwardProcurementRfqInput extends GetProcurementRfqInput {
  expectedRevision: number;
  /** Optional for older callers; responseId still selects the exact current quote. */
  expectedResponseRevision?: number;
  responseId: string;
  requestId: string;
}
