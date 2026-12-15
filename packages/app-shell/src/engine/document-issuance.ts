import {
  type DocumentNumbering,
  type IssuableDocumentKind,
  validateDocumentNumbering,
} from './document-numbering.ts';
import { EngineError } from './errors.ts';
import {
  multiplyDocumentMoney,
  type TransactionMoney,
} from './transaction-projection.ts';

export interface DocumentScope {
  tenantId: string;
  appId: string;
}

/** A bounded, authorized header label for a generated document list. */
export interface DocumentCounterparty {
  id: string;
  label: string;
  source: 'issued' | 'draft';
}

export interface DocumentIdentity {
  model: string;
  modelStamp: string;
  recordId: string;
}

export interface DocumentDraftOrigin {
  identity: DocumentIdentity;
  attemptId: string;
  requestDigest: string;
  /** Creation order for this sale and destination. Older origins have no ordinal. */
  sourceOrdinal?: number;
  source: {
    model: string;
    recordId: string;
    lineModel: string;
    lineIds: string[];
  };
  counterpartyLabel?: string;
}

export type IssuedDocumentMoney = TransactionMoney;

export interface IssuableDocumentHeader {
  organization?: string;
  organizationAddress?: string;
  counterparty?: string;
  counterpartyAddress?: string;
  date?: string;
  dueDate?: string;
  terms?: string;
  reference?: string;
  status?: string;
}

export interface IssuableDocumentLine {
  id: string;
  subject?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: IssuedDocumentMoney;
  amount?: IssuedDocumentMoney;
}

type Totals = Partial<
  Record<'subtotal' | 'tax' | 'discount' | 'total', IssuedDocumentMoney>
>;

export interface IssuableDocumentDraft {
  kind: IssuableDocumentKind;
  businessId: string;
  revision: string;
  settingsRevision: number;
  numbering: DocumentNumbering;
  allowManualNumber: boolean;
  header: IssuableDocumentHeader;
  lineModel: string;
  lines: IssuableDocumentLine[];
  totals: Totals;
  lineage?: DocumentDraftOrigin['source'];
}

export interface IssueDocumentRequest {
  scope: DocumentScope;
  identity: DocumentIdentity;
  expectedDraftRevision: string;
  expectedSettingsRevision: number;
  attemptId: string;
  actorId: string;
  officialNumber?: string;
}

type CompleteDocumentLine = Required<Omit<IssuableDocumentLine, 'unit'>> &
  Pick<IssuableDocumentLine, 'unit'>;

export interface IssuedDocumentSnapshot {
  version: 1;
  scope: DocumentScope;
  identity: DocumentIdentity;
  kind: IssuableDocumentKind;
  businessId: string;
  draftRevision: string;
  settingsRevision: number;
  numbering: DocumentNumbering;
  attemptId: string;
  actorId: string;
  issuedAt: string;
  officialNumber: string;
  numberSource: 'automatic' | 'manual';
  header: Required<
    Pick<
      IssuableDocumentHeader,
      'organization' | 'organizationAddress' | 'counterparty'
    >
  > &
    Omit<IssuableDocumentHeader, 'date' | 'status' | 'reference'> & {
      date: string;
      status: 'Issued';
      reference: string;
      sourceReference?: string;
      draftDate?: string;
    };
  lineModel: string;
  lines: CompleteDocumentLine[];
  totals: Totals & Required<Pick<Totals, 'subtotal' | 'total'>>;
  tax: 'stated' | 'unknown';
  lineage?: DocumentDraftOrigin['source'];
}

const MAX_LINES = 500;

function invalid(message: string): never {
  throw new EngineError(message, 'refused');
}

export function assertDocumentKey(value: string): void {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value))
    throw new EngineError('The document identity is invalid.');
}

export function assertDocumentIdentity(identity: DocumentIdentity): void {
  assertDocumentKey(identity.model);
  assertDocumentKey(identity.modelStamp);
  assertDocumentKey(identity.recordId);
}

export function assertDocumentScope(scope: DocumentScope): void {
  assertDocumentKey(scope.tenantId);
  assertDocumentKey(scope.appId);
}

export function assertDocumentAttempt(attemptId: string): void {
  assertDocumentKey(attemptId);
}

function optionalText(value?: string): string | undefined {
  if (value === undefined) return;
  if (typeof value !== 'string' || value.length > 10_000)
    invalid('A document field is invalid or too long.');
  return value.trim() || undefined;
}

function calendarDate(value?: string): string | undefined {
  if (!value) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    invalid('Use a valid calendar date on the document.');
  const date = new Date(value);
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== value
  )
    invalid('Use a valid calendar date on the document.');
  return value;
}

function monetaryAmount(
  value: IssuedDocumentMoney,
  currency: IssuedDocumentMoney,
): bigint {
  if (
    !/^[A-Z]{3}$/.test(value.currency) ||
    !Number.isSafeInteger(value.scale) ||
    value.scale < 0 ||
    value.scale > 6 ||
    value.currency !== currency.currency ||
    value.scale !== currency.scale ||
    typeof value.amountMinor !== 'string' ||
    !/^(?:0|[1-9]\d{0,15})$/.test(value.amountMinor) ||
    !Number.isSafeInteger(Number(value.amountMinor))
  )
    invalid('Document amounts must be exact minor units in the same currency.');
  return BigInt(value.amountMinor);
}

function copyMoney(
  value: IssuedDocumentMoney,
  currency: IssuedDocumentMoney,
): IssuedDocumentMoney {
  monetaryAmount(value, currency);
  return {
    amountMinor: value.amountMinor,
    currency: value.currency,
    scale: value.scale,
  };
}

/** Only verified lineage enters the immutable snapshot. Input comes from the
 * engine origin journal, after the original source binding was authorized. */
export function copyDocumentLineage(
  source: DocumentDraftOrigin['source'],
): DocumentDraftOrigin['source'] {
  assertDocumentKey(source.model);
  assertDocumentKey(source.recordId);
  assertDocumentKey(source.lineModel);
  if (
    !Array.isArray(source.lineIds) ||
    source.lineIds.length < 1 ||
    source.lineIds.length > MAX_LINES ||
    new Set(source.lineIds).size !== source.lineIds.length
  )
    invalid('Source document line identity is invalid.');
  source.lineIds.forEach(assertDocumentKey);
  return {
    model: source.model,
    recordId: source.recordId,
    lineModel: source.lineModel,
    lineIds: [...source.lineIds],
  };
}

/** Project only verified document facts. A draft's issue date, status and
 * official number cannot become authoritative by editing its generated row. */
export function makeIssuedDocumentSnapshot(
  request: IssueDocumentRequest,
  draft: IssuableDocumentDraft,
  issuedAt: string,
  officialNumber: string,
): IssuedDocumentSnapshot {
  if (draft.kind !== 'invoice' && draft.kind !== 'purchase-order')
    invalid('Only invoice and purchase order drafts can be issued.');
  if (draft.header.status?.trim().toLowerCase() !== 'draft')
    invalid('Only a current draft can be issued.');
  assertDocumentKey(draft.businessId);
  assertDocumentKey(draft.lineModel);
  validateDocumentNumbering(draft.numbering);
  const organization = optionalText(draft.header.organization);
  const organizationAddress = optionalText(draft.header.organizationAddress);
  const counterparty = optionalText(draft.header.counterparty);
  if (!organization || !organizationAddress || !counterparty)
    invalid(
      'Provide the business name, business address and counterparty before issuing.',
    );
  if (!draft.lines.length || draft.lines.length > MAX_LINES)
    invalid('The draft needs between 1 and 500 lines to issue.');
  const currency = draft.totals.total ?? draft.lines[0].unitPrice;
  if (!currency) invalid('The draft needs exact line amounts to issue.');
  const lineIds = new Set<string>();
  let subtotal = 0n;
  const lines = draft.lines.map((line): CompleteDocumentLine => {
    assertDocumentKey(line.id);
    const subject = optionalText(line.subject);
    if (
      lineIds.has(line.id) ||
      !subject ||
      line.quantity === undefined ||
      !Number.isFinite(line.quantity) ||
      line.quantity <= 0 ||
      !line.unitPrice ||
      !line.amount
    )
      invalid(
        'Every draft line needs an identity, description, quantity and exact amount.',
      );
    lineIds.add(line.id);
    const unitPrice = copyMoney(line.unitPrice, currency);
    const amount = copyMoney(line.amount, currency);
    if (
      multiplyDocumentMoney(line.quantity, unitPrice)?.amountMinor !==
      amount.amountMinor
    )
      invalid(
        'A stated line amount does not match its quantity and unit price.',
      );
    subtotal += BigInt(amount.amountMinor);
    return {
      id: line.id,
      subject,
      unit: optionalText(line.unit),
      quantity: line.quantity,
      unitPrice,
      amount,
    };
  });
  const withAmount = (amount: bigint) =>
    copyMoney({ ...currency, amountMinor: String(amount) }, currency);
  if (
    draft.totals.subtotal &&
    monetaryAmount(draft.totals.subtotal, currency) !== subtotal
  )
    invalid('The stated subtotal does not match the draft lines.');
  const tax = draft.totals.tax && copyMoney(draft.totals.tax, currency);
  const discount =
    draft.totals.discount && copyMoney(draft.totals.discount, currency);
  const finalTotal =
    subtotal +
    BigInt(tax?.amountMinor ?? '0') -
    BigInt(discount?.amountMinor ?? '0');
  if (
    !draft.totals.total ||
    monetaryAmount(draft.totals.total, currency) !== finalTotal
  )
    invalid(
      'The draft needs a stated total that matches its lines and stated adjustments.',
    );
  const date = calendarDate(issuedAt.slice(0, 10));
  if (!date) invalid('The issue date is unavailable.');
  return {
    version: 1,
    scope: { ...request.scope },
    identity: { ...request.identity },
    kind: draft.kind,
    businessId: draft.businessId,
    draftRevision: draft.revision,
    settingsRevision: draft.settingsRevision,
    numbering: { ...draft.numbering },
    attemptId: request.attemptId,
    actorId: request.actorId,
    issuedAt,
    officialNumber,
    numberSource: request.officialNumber === undefined ? 'automatic' : 'manual',
    header: {
      organization,
      organizationAddress,
      counterparty,
      counterpartyAddress: optionalText(draft.header.counterpartyAddress),
      date,
      draftDate: calendarDate(draft.header.date),
      dueDate: calendarDate(draft.header.dueDate),
      terms: optionalText(draft.header.terms),
      status: 'Issued',
      reference: officialNumber,
      sourceReference: optionalText(draft.header.reference),
    },
    lineModel: draft.lineModel,
    lines,
    totals: {
      subtotal: withAmount(subtotal),
      tax,
      discount,
      total: withAmount(finalTotal),
    },
    tax: tax === undefined ? 'unknown' : 'stated',
    lineage: draft.lineage && copyDocumentLineage(draft.lineage),
  };
}
