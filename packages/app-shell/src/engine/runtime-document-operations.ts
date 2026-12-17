import { createHash } from 'node:crypto';
import { getBusinessSettings } from './business-settings.ts';
import {
  type DocumentDatabase,
  issueDocument,
  lockDocumentIssuance,
  type OfficialImportPreview,
  previewOfficialDocumentImport,
  readDocumentDraftAttempt,
  readDocumentDraftOrigin,
  readInvoiceDraftSource,
  readIssuedDocument,
  readOfficialNumberedBusinessId,
  recordDocumentDraftOrigin,
  recordRecoveredDraftAttempt,
  reserveOfficialDocumentImport,
} from './db/document-issuance.ts';
import { type AppDefinition, builtInFields, tableFor } from './definition.ts';
import type {
  DocumentIdentity,
  DocumentScope,
  IssuableDocumentDraft,
  IssueDocumentRequest,
  IssuedDocumentSnapshot,
} from './document-issuance.ts';
import { defaultDocumentNumbering } from './document-numbering.ts';
import { AppError, EngineError } from './errors.ts';
import { canonical } from './publish.ts';
import { displayRecordLabel } from './record-search-contract.ts';
import {
  documentDraftRevision,
  readRuntimeDocument,
  resolveInvoiceTax,
} from './runtime-document-reads.ts';
import {
  type CreateInvoiceDraftRequest,
  type CreateInvoiceDraftResult,
  describeSaleInvoiceDraft,
  type InvoiceDraftSelection,
  invoiceDraftBinding,
  prepareSaleInvoiceDraft,
  type SaleInvoiceDraftSource,
} from './transaction-drafts.ts';
import {
  type TransactionDocument,
  transactionBindingFor,
  transactionSegment,
} from './transaction-projection.ts';

type Row = Record<string, unknown>;
type Reader = Parameters<typeof readRuntimeDocument>[1];

export type DocumentIssueInput = Pick<
  IssueDocumentRequest,
  | 'attemptId'
  | 'expectedDraftRevision'
  | 'expectedSettingsRevision'
  | 'officialNumber'
>;

export interface RuntimeDocumentRecordState {
  locked: boolean;
  issued: boolean;
  document: TransactionDocument | null;
  buyer?: string;
}

export interface DocumentIssueReview {
  document: TransactionDocument;
  issued: boolean;
  issue: {
    draftRevision: string;
    settingsRevision: number;
    allowManual: boolean;
  } | null;
}

export interface DocumentRuntimeAccess {
  def: AppDefinition;
  scope: DocumentScope;
  actorId: string;
  read: Reader;
  list(model: string, limit: number): Promise<Row[]>;
  create(model: string, row: Row): Promise<Row>;
}

function key(def: AppDefinition, model: string, id: string): DocumentIdentity {
  if (
    !transactionSegment(id) ||
    !transactionSegment(model) ||
    !Object.hasOwn(def.models, model) ||
    def.models[model].extends
  )
    throw new AppError('This document is unavailable.');
  return {
    model,
    modelStamp: tableFor(model, def.models[model]),
    recordId: id,
  };
}

function label(def: AppDefinition, model: string, row: Row) {
  const md = def.models[model];
  if (!md || typeof row.id !== 'string') return;
  return displayRecordLabel(
    { ...builtInFields(model, md), ...md.fields },
    { ...row, id: row.id },
    md.titleField,
  );
}

function verifiedDraftSelection(
  access: DocumentRuntimeAccess,
  input: InvoiceDraftSelection,
) {
  if (!input || typeof input !== 'object' || !input.source)
    throw new AppError('Select an existing sale and invoice model.');
  const source = key(access.def, input.source.model, input.source.id);
  const target = invoiceDraftBinding(access.def, input.targetModel);
  if (
    !target ||
    transactionBindingFor(access.def, source.model)?.kind !== 'sale'
  )
    throw new AppError('Select an existing sale and invoice model.');
  return { source, target: target.binding };
}

async function invoiceFacts(
  access: DocumentRuntimeAccess,
  input: InvoiceDraftSelection,
): Promise<SaleInvoiceDraftSource> {
  const { source } = verifiedDraftSelection(access, input);
  const raw = await readRuntimeDocument(
    access.def,
    access.read,
    source.model,
    source.recordId,
  );
  if (
    raw?.binding.kind !== 'sale' ||
    !raw.document.printable ||
    raw.related.overflow
  )
    throw new AppError('The source sale must have verified amounts and lines.');
  const references = Object.fromEntries(
    [...raw.references].map(([model, rows]) => [
      model,
      Object.fromEntries(
        [...rows].flatMap(([id, row]) => {
          const name = label(access.def, model, row);
          return name ? [[id, name]] : [];
        }),
      ),
    ]),
  );
  return {
    row: raw.row,
    lines: raw.related.rows,
    references,
    postingState: raw.document.postingState,
    settingsRevision: String(getBusinessSettings(access.def)?.revision ?? 0),
  };
}

export async function describeInvoiceDraft(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
  access: DocumentRuntimeAccess,
  input: InvoiceDraftSelection,
) {
  const { source, target } = verifiedDraftSelection(access, input);
  const description = describeSaleInvoiceDraft(
    access.def,
    input,
    await invoiceFacts(access, input),
  );
  const { id, highWater } = await readInvoiceDraftSource(
    db,
    dialect,
    access.scope,
    source,
    {
      model: target.model,
      modelStamp: tableFor(target.model, access.def.models[target.model]),
    },
  );
  if (id) {
    await access.read.get(target.model, id);
    description.existing = { model: target.model, id, generation: highWater };
  }
  const model = description.counterpartyModel;
  if (!model) return description;
  const customers = await access.list(model, 250);
  return {
    ...description,
    customerOptions: customers.flatMap((row) => {
      const name = label(access.def, model, row);
      return name && typeof row.id === 'string'
        ? [{ id: row.id, label: name }]
        : [];
    }),
  };
}

function invoiceOriginRemoved(): EngineError {
  return new EngineError(
    'The previous invoice is unavailable. Review the details before saving a replacement.',
    'refused',
    { reason: 'invoice-origin-removed' },
  );
}

async function readRecoveredInvoice(
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
): Promise<void> {
  try {
    const row = await access.read.get(model, id);
    if (row.id === id) return;
  } catch (error) {
    // The runtime's get reports a missing row as AppError. Confirm absence
    // with its exact scoped reference lookup, and preserve permission and
    // other read failures.
    if (
      !(error instanceof AppError) &&
      !(error instanceof EngineError && error.code === 'not_found')
    )
      throw error;
    if (
      (await access.read.references(model, [id])).some((row) => row.id === id)
    )
      throw error;
  }
  throw invoiceOriginRemoved();
}

export async function createInvoiceDraft(
  db: DocumentDatabase,
  dialect: 'sqlite' | 'postgres',
  access: DocumentRuntimeAccess,
  input: CreateInvoiceDraftRequest,
): Promise<CreateInvoiceDraftResult> {
  const { source, target } = verifiedDraftSelection(access, input);
  await lockDocumentIssuance(db, access.scope);
  await access.read.get(source.model, source.recordId);
  const targetStamp = tableFor(target.model, access.def.models[target.model]);
  const { afterRecordId: after, afterGeneration } = input;
  if (
    (after === undefined && afterGeneration !== undefined) ||
    (after !== undefined &&
      (!transactionSegment(after) ||
        afterGeneration === undefined ||
        !Number.isSafeInteger(afterGeneration) ||
        afterGeneration < 0))
  )
    throw new AppError('The invoice to follow is unavailable.');
  const requestDigest = createHash('sha256')
    .update(canonical(input))
    .digest('hex');
  const previous = await readDocumentDraftAttempt(
    db,
    access.scope,
    input.attemptId,
  );
  if (previous) {
    if (
      previous.requestDigest !== requestDigest ||
      previous.identity.model !== target.model ||
      previous.identity.modelStamp !== targetStamp
    )
      throw new AppError(
        'That draft attempt already contains different details.',
      );
    const { recordId: id } = previous.identity;
    if ('reused' in previous) {
      await readRecoveredInvoice(access, target.model, id);
      return {
        model: target.model,
        id,
        generation: previous.generation,
        reused: true,
      };
    }
    await access.read.get(target.model, id);
    return { model: target.model, id };
  }
  const existing = await readInvoiceDraftSource(
    db,
    dialect,
    access.scope,
    source,
    {
      model: target.model,
      modelStamp: targetStamp,
    },
  );
  if (existing.id) await access.read.get(target.model, existing.id);
  if (
    existing.id &&
    (after !== existing.id || afterGeneration !== existing.highWater)
  ) {
    await recordRecoveredDraftAttempt(db, access.scope, {
      identity: {
        model: target.model,
        modelStamp: targetStamp,
        recordId: existing.id,
      },
      attemptId: input.attemptId,
      requestDigest,
      generation: existing.highWater,
    });
    return {
      model: target.model,
      id: existing.id,
      generation: existing.highWater,
      reused: true,
    };
  }
  if (after !== existing.id) throw invoiceOriginRemoved();

  const facts = await invoiceFacts(access, input);
  const description = describeSaleInvoiceDraft(access.def, input, facts);
  const selected = input.facts?.counterpartyId || description.counterpartyId;
  let customer: { model: string; id: string } | undefined;
  if (selected && description.counterpartyModel) {
    const model = description.counterpartyModel;
    const row = await access.read.get(model, selected);
    if (row.id !== selected)
      throw new AppError('The selected customer is unavailable.');
    customer = { model, id: selected };
  }
  const prepared = prepareSaleInvoiceDraft(access.def, input, facts, customer);
  const invoice = await access.create(target.model, prepared.header);
  if (typeof invoice.id !== 'string')
    throw new AppError('The invoice draft could not be saved.');
  for (const { values } of prepared.lines)
    await access.create(target.lines.model, {
      ...values,
      [target.lines.parentField]: invoice.id,
    });
  const sourceBinding = transactionBindingFor(access.def, source.model);
  if (!sourceBinding) throw new AppError('The source sale is unavailable.');
  await recordDocumentDraftOrigin(db, access.scope, {
    identity: key(access.def, target.model, invoice.id),
    attemptId: input.attemptId,
    requestDigest,
    sourceOrdinal: existing.highWater + 1,
    source: {
      model: source.model,
      recordId: source.recordId,
      lineModel: sourceBinding.lines.model,
      lineIds: prepared.lines.map(({ sourceId }) => sourceId),
    },
    ...(prepared.buyerLabel ? { counterpartyLabel: prepared.buyerLabel } : {}),
  });
  return { model: target.model, id: invoice.id };
}

export function snapshotDocument(
  snapshot: IssuedDocumentSnapshot,
  lineRelationKey?: string,
): TransactionDocument {
  const { model, recordId: id } = snapshot.identity;
  return {
    model,
    id,
    kind: snapshot.kind,
    title: snapshot.officialNumber,
    header: snapshot.header,
    lines: snapshot.lines,
    totals: snapshot.totals,
    issues: [],
    printable: true,
    archived: false,
    issued: true,
    ...(lineRelationKey ? { lineRelationKey } : {}),
  };
}

export async function prepareDocumentIssue(
  db: DocumentDatabase,
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
): Promise<{
  review: DocumentIssueReview;
  draft?: IssuableDocumentDraft;
} | null> {
  const identity = key(access.def, model, id);
  await access.read.get(model, id);
  const issued = await readIssuedDocument(db, access.scope, identity);
  if (issued) {
    const binding = transactionBindingFor(access.def, model);
    const relation =
      binding?.lines.model === issued.lineModel
        ? `${issued.lineModel}.${binding.lines.parentField}`
        : undefined;
    return {
      review: {
        document: snapshotDocument(issued, relation),
        issued: true,
        issue: null,
      },
    };
  }

  const origin = await readDocumentDraftOrigin(db, access.scope, identity);
  const projected = await readRuntimeDocument(
    access.def,
    access.read,
    model,
    id,
    origin?.counterpartyLabel,
  );
  if (!projected) return null;
  const { document } = projected;
  const kind = document.kind;
  if (kind !== 'invoice' && kind !== 'purchase-order') return null;
  const settings = getBusinessSettings(access.def);
  const numberingSetting =
    kind === 'invoice'
      ? settings?.values.invoiceNumbering
      : settings?.values.purchaseOrderNumbering;
  const tax =
    document.totals.tax ??
    (kind === 'invoice' && document.totals.subtotal
      ? resolveInvoiceTax(document.totals.subtotal, settings?.values.invoiceTax)
      : undefined);
  const header = {
    ...document.header,
    organization:
      document.header.organization ?? settings?.values.organizationName,
    organizationAddress:
      document.header.organizationAddress ??
      settings?.values.organizationAddress,
  };
  if (
    !settings ||
    !document.printable ||
    header.status?.toLowerCase() !== 'draft' ||
    !header.organization ||
    !header.organizationAddress ||
    !header.counterparty ||
    !document.totals.subtotal ||
    !tax
  )
    return { review: { document, issued: false, issue: null } };
  const subtotal = document.totals.subtotal;
  const total = document.totals.total ?? {
    ...subtotal,
    amountMinor: String(
      BigInt(subtotal.amountMinor) +
        BigInt(tax.amountMinor) -
        BigInt(document.totals.discount?.amountMinor ?? '0'),
    ),
  };
  const draft: IssuableDocumentDraft = {
    kind,
    businessId: settings.businessId,
    revision: documentDraftRevision(projected),
    settingsRevision: settings.revision,
    numbering: numberingSetting ?? defaultDocumentNumbering(kind),
    allowManualNumber: numberingSetting?.allowManual === true,
    header,
    lineModel: projected.binding.lines.model,
    lines: document.lines,
    totals: { ...document.totals, tax, total },
    ...(origin ? { lineage: origin.source } : {}),
  };
  return {
    draft,
    review: {
      document: { ...document, header, totals: draft.totals },
      issued: false,
      issue: {
        draftRevision: draft.revision,
        settingsRevision: draft.settingsRevision,
        allowManual: draft.allowManualNumber,
      },
    },
  };
}

/** Run under the official sequence lock before a new number can be reserved. */
async function assertOfficialBusiness(
  db: DocumentDatabase,
  scope: DocumentScope,
  businessId: string,
) {
  const official = await readOfficialNumberedBusinessId(db, scope);
  if (official !== null && official !== businessId)
    throw new EngineError(
      'Confirm business settings to recover the official numbering history.',
      'refused',
    );
}

export function issueRuntimeDocument(
  db: DocumentDatabase,
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
  input: DocumentIssueInput,
) {
  const identity = key(access.def, model, id);
  return issueDocument(
    db,
    { ...input, scope: access.scope, identity, actorId: access.actorId },
    {
      authorize: async () => {
        await access.read.get(model, id);
      },
      readDraft: async () => {
        const prepared = await prepareDocumentIssue(db, access, model, id);
        if (!prepared?.draft)
          throw new AppError(
            'Confirm the business details, amounts and tax before issuing.',
          );
        await assertOfficialBusiness(
          db,
          access.scope,
          prepared.draft.businessId,
        );
        return prepared.draft;
      },
    },
  );
}

export interface OfficialNumberReview {
  kind: 'invoice' | 'purchase-order';
  reference: string;
  date: string;
  settingsRevision: number;
  sourceRevision: string;
  preview: OfficialImportPreview;
}

export interface OfficialNumberAdoption {
  expectedSettingsRevision: number;
  expectedSourceRevision: string;
}

async function legacyNumberFacts(
  db: DocumentDatabase,
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
) {
  const identity = key(access.def, model, id);
  await access.read.get(model, id);
  if (await readIssuedDocument(db, access.scope, identity)) return null;
  const projected = await readRuntimeDocument(
    access.def,
    access.read,
    model,
    id,
  );
  const settings = getBusinessSettings(access.def);
  if (!projected || !settings) return null;
  const { kind, header } = projected.document;
  if (kind !== 'invoice' && kind !== 'purchase-order') return null;
  if (
    !header.reference ||
    !header.date ||
    !header.status ||
    header.status.toLowerCase() === 'draft'
  )
    return null;
  const policy =
    kind === 'invoice'
      ? settings.values.invoiceNumbering
      : settings.values.purchaseOrderNumbering;
  return {
    authority: {
      kind,
      businessId: settings.businessId,
      numbering: policy ?? defaultDocumentNumbering(kind),
      source: {
        model,
        recordId: id,
        reference: header.reference,
        date: header.date,
      },
    },
    settingsRevision: settings.revision,
    sourceRevision: documentDraftRevision(projected),
  };
}

export async function previewRuntimeOfficialDocumentNumber(
  db: DocumentDatabase,
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
): Promise<OfficialNumberReview | null> {
  const facts = await legacyNumberFacts(db, access, model, id);
  if (!facts) return null;
  const { authority, settingsRevision, sourceRevision } = facts;
  return {
    kind: authority.kind,
    reference: authority.source.reference,
    date: authority.source.date,
    settingsRevision,
    sourceRevision,
    preview: await previewOfficialDocumentImport(db, access.scope, authority),
  };
}

export function adoptRuntimeOfficialDocumentNumber(
  db: DocumentDatabase,
  access: DocumentRuntimeAccess,
  model: string,
  id: string,
  input: OfficialNumberAdoption,
) {
  return reserveOfficialDocumentImport(
    db,
    access.scope,
    access.actorId,
    async () => {
      const facts = await legacyNumberFacts(db, access, model, id);
      if (
        !facts ||
        facts.settingsRevision !== input.expectedSettingsRevision ||
        facts.sourceRevision !== input.expectedSourceRevision
      )
        throw new AppError('The record or numbering policy has changed.');
      await assertOfficialBusiness(
        db,
        access.scope,
        facts.authority.businessId,
      );
      return facts.authority;
    },
  );
}
