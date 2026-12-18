import { createHash } from 'node:crypto';
import { getBusinessSettings } from './business-settings.ts';
import type {
  AppDefinition,
  FieldDef,
  TransactionBinding,
} from './definition.ts';
import { EngineError } from './errors.ts';
import { canonical } from './publish.ts';
import { MAX_SALE_LINES } from './sale-posting.ts';
import {
  documentDate,
  documentDueDate,
  INVOICE_DRAFT_FIELDS,
  type InvoiceDraftField,
  type InvoiceDraftFields,
} from './transaction-draft-fields.ts';
import {
  multiplyDocumentMoney,
  transactionBindingFor,
  transactionSegment,
} from './transaction-projection.ts';

export type {
  InvoiceDraftField,
  InvoiceDraftFields,
} from './transaction-draft-fields.ts';

export type DraftRow = Record<string, unknown>;

export interface DraftRecordIdentity {
  model: string;
  id: string;
}

export interface InvoiceDraftSelection {
  source: DraftRecordIdentity;
  targetModel: string;
}

export interface CreateInvoiceDraftRequest extends InvoiceDraftSelection {
  expectedRevision: string;
  attemptId: string;
  /** The current invoice the owner reviewed before asking for another draft. */
  afterRecordId?: string;
  afterGeneration?: number;
  facts: InvoiceDraftFields;
}

export interface ExistingInvoiceDraft extends DraftRecordIdentity {
  generation: number;
}

export type CreateInvoiceDraftResult =
  | (DraftRecordIdentity & { reused?: false })
  | (ExistingInvoiceDraft & { reused: true });

export interface SaleInvoiceDraftSource {
  row: DraftRow;
  lines: DraftRow[];
  postingState?: 'posted' | 'historical' | 'draft';
  /** Scoped display labels resolved by the authority from the actual referenced rows. */
  references: Readonly<Record<string, Readonly<Record<string, string>>>>;
  settingsRevision: string;
}

interface InvoiceDraftReviewLine {
  id: string;
  subject: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceDraftDescription {
  revision: string;
  buyerLabel?: string;
  existing?: ExistingInvoiceDraft;
  counterpartyModel?: string;
  counterpartyId?: string;
  customerOptions?: { id: string; label: string }[];
  fields: InvoiceDraftField[];
  defaults: InvoiceDraftFields;
  dueDays?: number;
  taxRate?: number;
  review: {
    currency: NonNullable<FieldDef['money']>;
    items: InvoiceDraftReviewLine[];
  };
}

export const MAX_INVOICE_SOURCE_LINES = 500;
const POSTED_SALE_STATUS = new Set(['posted', 'historical', 'completed']);

const unavailable = () =>
  new EngineError(
    'Invoice draft source or destination is unavailable.',
    'not_found',
  );

function visible(def: AppDefinition, model: string, field: string | undefined) {
  const fields = Object.hasOwn(def.models, model) && def.models[model].fields;
  if (
    !fields ||
    !field ||
    !Object.hasOwn(fields, field) ||
    fields[field].hidden
  )
    return;
  return fields[field];
}

function getText(value: unknown) {
  if (typeof value === 'string' && value.trim()) return value.trim();
}

function referenceLabel(
  source: SaleInvoiceDraftSource,
  model: string,
  id: string,
) {
  const rows = Object.hasOwn(source.references, model)
    ? source.references[model]
    : undefined;
  return rows && Object.hasOwn(rows, id) ? getText(rows[id]) : undefined;
}

function label(
  source: SaleInvoiceDraftSource,
  field: FieldDef | undefined,
  value: unknown,
) {
  const text = getText(value);
  return field?.ref && text ? referenceLabel(source, field.ref, text) : text;
}

function writable(field: FieldDef | undefined) {
  return field && !field.calculated;
}

export function saleDraftSourceBinding(
  def: AppDefinition,
  model: string,
): TransactionBinding | undefined {
  const binding = transactionBindingFor(def, model);
  return binding?.kind === 'sale' ? binding : undefined;
}

export function invoiceDraftBinding(def: AppDefinition, model: string) {
  const binding = def.transactions?.find(
    (candidate) => candidate.model === model && candidate.kind === 'invoice',
  );
  if (
    !binding ||
    def.transactionViewDisabled?.includes(model) ||
    def.salePosting?.sale.model === model
  )
    return;
  const { lines, header } = binding;
  const requiredLineFields = [
    lines.parentField,
    lines.subject,
    lines.quantity,
    lines.unitPrice,
  ];
  if (
    requiredLineFields.some(
      (field) => !writable(visible(def, lines.model, field)),
    )
  )
    return;
  const status = visible(def, model, header.status);
  const draftStatus =
    writable(status) && status?.type === 'choice'
      ? status.choices?.find(
          (choice) => choice.trim().toLowerCase() === 'draft',
        )
      : undefined;
  if (draftStatus) return { binding, draftStatus };
}

const moneyDefinition = (
  def: AppDefinition,
  lines: TransactionBinding['lines'],
) => visible(def, lines.model, lines.unitPrice)?.money;

const sameCurrency = (a: FieldDef['money'], b: FieldDef['money']) =>
  a && b && a.currency === b.currency && a.scale === b.scale;

function safeMinor(value: unknown): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw unavailable();
  return BigInt(value);
}

function storeMinor(value: bigint): number {
  const minor = Number(value);
  if (!Number.isSafeInteger(minor)) throw unavailable();
  return minor;
}

function minorInput(value: bigint, scale: number) {
  const digits = value.toString().padStart(scale + 1, '0');
  return scale > 0
    ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
    : digits;
}

function parseMinor(text: string, scale: number) {
  const [whole, fraction = ''] = text.split('.');
  if (!/^\d+(?:\.\d+)?$/.test(text) || fraction.length > scale) {
    throw new EngineError(
      'Enter a non-negative amount with the correct currency precision.',
    );
  }
  return BigInt(whole + fraction.padEnd(scale, '0'));
}

function sourceRecords(
  def: AppDefinition,
  identity: DraftRecordIdentity,
  source: SaleInvoiceDraftSource,
) {
  const binding = saleDraftSourceBinding(def, identity.model);
  if (!binding || source.row.id !== identity.id) throw unavailable();
  const { header, lines } = binding;
  const protectedSale = def.salePosting?.sale.model === identity.model;
  const status =
    header.status && getText(source.row[header.status])?.toLowerCase();
  if (
    (protectedSale &&
      !['posted', 'historical'].some(
        (state) => state === source.postingState,
      )) ||
    (!protectedSale &&
      header.status &&
      (!status || !POSTED_SALE_STATUS.has(status))) ||
    !source.lines.length ||
    source.lines.length >
      (protectedSale ? MAX_SALE_LINES : MAX_INVOICE_SOURCE_LINES)
  )
    throw unavailable();

  const currency = moneyDefinition(def, lines);
  if (!currency || !header.total) throw unavailable();
  const subjectField = visible(def, lines.model, lines.subject);
  const ids = new Set<string>();
  let subtotal = 0n;
  const items = source.lines.map((row) => {
    const id = row.id;
    const subject = label(source, subjectField, row[lines.subject]);
    const quantity = row[lines.quantity];
    const unitPrice = storeMinor(safeMinor(row[lines.unitPrice]));
    if (
      !transactionSegment(id) ||
      ids.has(id) ||
      !subject ||
      row[lines.parentField] !== identity.id ||
      typeof quantity !== 'number' ||
      !Number.isFinite(quantity)
    )
      throw unavailable();
    ids.add(id);
    const calculated = multiplyDocumentMoney(quantity, {
      ...currency,
      amountMinor: String(unitPrice),
    });
    if (!calculated) throw unavailable();
    const amount = BigInt(calculated.amountMinor);
    if (lines.amount && safeMinor(row[lines.amount]) !== amount)
      throw unavailable();
    subtotal += amount;
    return {
      id,
      subject,
      subjectId: subjectField?.ref ? getText(row[lines.subject]) : undefined,
      quantity,
      unitPrice,
      amount: storeMinor(amount),
      unit: lines.unit ? getText(row[lines.unit]) : undefined,
    };
  });
  if (header.subtotal && safeMinor(source.row[header.subtotal]) !== subtotal)
    throw unavailable();
  const adjustment = (field?: string) =>
    field && source.row[field] != null ? safeMinor(source.row[field]) : 0n;
  const gross = safeMinor(source.row[header.total]);
  if (gross !== subtotal + adjustment(header.tax) - adjustment(header.discount))
    throw unavailable();
  const buyerField = visible(def, identity.model, header.counterparty);
  const buyer = header.counterparty
    ? source.row[header.counterparty]
    : undefined;
  const buyerLabel = label(source, buyerField, buyer);
  if (buyerField?.ref && buyer != null && buyer !== '' && !buyerLabel)
    throw unavailable();
  return {
    binding,
    currency,
    items,
    subtotal,
    gross,
    buyerField,
    buyer,
    buyerLabel,
    subjectField,
    status,
  };
}

function fitsChoice(field: FieldDef | undefined, value: string) {
  return (
    field?.type === 'text' ||
    (field?.type === 'choice' && field.choices?.includes(value))
  );
}

function invoiceDraftPlan(
  def: AppDefinition,
  selection: InvoiceDraftSelection,
  source: SaleInvoiceDraftSource,
) {
  const target = invoiceDraftBinding(def, selection.targetModel);
  if (!target || selection.source.model === selection.targetModel)
    throw unavailable();
  const from = sourceRecords(def, selection.source, source);
  const { binding, draftStatus } = target;
  const currency = moneyDefinition(def, binding.lines);
  if (!currency || !sameCurrency(from.currency, currency)) throw unavailable();
  const { header, lines } = binding;
  if (
    from.binding.lines.model === lines.model ||
    def.salePosting?.line.model === lines.model ||
    def.salePosting?.stock.model === lines.model ||
    def.salePosting?.line.model === binding.model ||
    def.salePosting?.stock.model === binding.model
  )
    throw unavailable();

  const lineField = (role: 'quantity' | 'subject' | 'unit' | 'amount') =>
    visible(def, lines.model, lines[role]);
  const subjectField = lineField('subject');
  const unitField = lineField('unit');
  const prepared = from.items.map((item) => {
    const subject = subjectField?.ref
      ? subjectField.ref === from.subjectField?.ref && item.subjectId
      : fitsChoice(subjectField, item.subject) && item.subject;
    if (
      !subject ||
      (lineField('quantity')?.type === 'integer' &&
        !Number.isSafeInteger(item.quantity)) ||
      (item.unit &&
        (!writable(unitField) || !fitsChoice(unitField, item.unit))) ||
      (lines.amount && !writable(lineField('amount')))
    )
      throw unavailable();
    return {
      sourceId: item.id,
      values: {
        [lines.subject]: subject,
        [lines.quantity]: item.quantity,
        [lines.unitPrice]: item.unitPrice,
        ...(item.unit && lines.unit ? { [lines.unit]: item.unit } : {}),
        ...(lines.amount ? { [lines.amount]: item.amount } : {}),
      },
    };
  });
  const counterparty = visible(def, binding.model, header.counterparty);
  const counterpartyModel =
    writable(counterparty) && counterparty?.type === 'reference'
      ? counterparty.ref
      : undefined;
  const counterpartyId =
    counterpartyModel &&
    counterpartyModel === from.buyerField?.ref &&
    from.buyerLabel
      ? getText(from.buyer)
      : undefined;
  const fields = INVOICE_DRAFT_FIELDS.filter((role) => {
    if (role === 'counterpartyId') return !!counterpartyModel;
    const field = visible(def, binding.model, header[role]);
    return writable(field) && field?.type !== 'reference';
  });
  const settings = getBusinessSettings(def);
  const values = settings?.values;
  const taxPolicy = values?.invoiceTax;
  const taxRate =
    fields.includes('tax') && taxPolicy?.mode === 'rate' && from.subtotal >= 0n
      ? taxPolicy.basisPoints
      : undefined;
  const tax =
    taxRate !== undefined
      ? minorInput(
          (from.subtotal * BigInt(taxRate) + 5000n) / 10000n,
          currency.scale,
        )
      : taxPolicy?.mode === 'none'
        ? '0'
        : undefined;
  const possibleDefaults: InvoiceDraftFields = {
    organization: values?.organizationName,
    organizationAddress: values?.organizationAddress,
    counterparty: from.buyerLabel,
    counterpartyId,
    terms: values?.invoiceTerms,
    tax,
  };
  const defaults: InvoiceDraftFields = {};
  for (const role of fields) {
    if (possibleDefaults[role] !== undefined)
      defaults[role] = possibleDefaults[role];
  }
  const dueDays =
    fields.includes('date') && fields.includes('dueDate')
      ? values?.invoiceDueDays
      : undefined;
  const revision = createHash('sha256')
    .update(
      canonical({
        selection,
        sourceBinding: from.binding,
        items: from.items.toSorted((a, b) => a.id.localeCompare(b.id)),
        sourceStatus: source.postingState ?? from.status,
        buyer: from.buyer,
        buyerLabel: from.buyerLabel,
        sourceHeader: Object.fromEntries(
          Object.entries(from.binding.header).map(([role, field]) => [
            role,
            source.row[field],
          ]),
        ),
        gross: String(from.gross),
        binding,
        target: def.models[binding.model],
        targetLines: def.models[lines.model],
        settingsRevision: source.settingsRevision,
        defaults,
        dueDays,
        taxRate,
      }),
    )
    .digest('hex');
  const description: InvoiceDraftDescription = {
    revision,
    buyerLabel: from.buyerLabel,
    counterpartyModel,
    counterpartyId,
    fields,
    defaults,
    dueDays,
    taxRate,
    review: {
      currency,
      items: from.items.map(
        ({ id, subject, unit, quantity, unitPrice, amount }) => ({
          id,
          subject,
          unit,
          quantity,
          unitPrice,
          amount,
        }),
      ),
    },
  };
  return {
    description,
    binding,
    draftStatus,
    currency,
    prepared,
    subtotal: from.subtotal,
  };
}

export function describeSaleInvoiceDraft(
  def: AppDefinition,
  selection: InvoiceDraftSelection,
  source: SaleInvoiceDraftSource,
): InvoiceDraftDescription {
  return invoiceDraftPlan(def, selection, source).description;
}

export function parseInvoiceDraftFacts(value: unknown): InvoiceDraftFields {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new EngineError('Enter valid invoice draft fields.');
  const facts: InvoiceDraftFields = {};
  for (const [role, raw] of Object.entries(value)) {
    const field = INVOICE_DRAFT_FIELDS.find((candidate) => candidate === role);
    if (
      !field ||
      typeof raw !== 'string' ||
      raw.length > (field.endsWith('Address') ? 500 : 200) ||
      raw.includes('\0')
    ) {
      throw new EngineError('Enter valid invoice draft fields.');
    }
    facts[field] = raw.trim();
  }
  return facts;
}

export function prepareSaleInvoiceDraft(
  def: AppDefinition,
  request: CreateInvoiceDraftRequest,
  source: SaleInvoiceDraftSource,
  verifiedCustomer?: DraftRecordIdentity,
) {
  const { description, binding, draftStatus, currency, prepared, subtotal } =
    invoiceDraftPlan(
      def,
      { source: request.source, targetModel: request.targetModel },
      source,
    );
  if (request.expectedRevision !== description.revision) {
    throw new EngineError(
      'The sale or invoice details changed. Reload the form and review the draft again.',
      'refused',
    );
  }
  const facts = parseInvoiceDraftFacts(request.facts);
  if (
    Object.keys(facts).some(
      (role) => !description.fields.some((field) => field === role),
    )
  ) {
    throw new EngineError('A field is unavailable on the selected invoice.');
  }
  const submitted = { ...description.defaults, ...facts };
  submitted.dueDate ??= documentDueDate(submitted.date, description.dueDays);
  const { date, dueDate, counterpartyId } = submitted;
  if (
    (date && !documentDate(date)) ||
    (dueDate && !documentDate(dueDate)) ||
    (date && dueDate && dueDate < date)
  ) {
    throw new EngineError(
      'Enter valid dates. The due date must be on or after the invoice date.',
    );
  }
  if (
    counterpartyId &&
    counterpartyId !== description.counterpartyId &&
    (verifiedCustomer?.model !== description.counterpartyModel ||
      verifiedCustomer?.id !== counterpartyId)
  )
    throw unavailable();

  const header: DraftRow = {};
  const put = (role: keyof TransactionBinding['header'], value: unknown) => {
    const field = binding.header[role];
    if (
      field &&
      value !== undefined &&
      value !== '' &&
      writable(visible(def, binding.model, field))
    )
      header[field] = value;
  };
  for (const role of description.fields) {
    if (role !== 'counterpartyId' && role !== 'tax' && role !== 'discount')
      put(role, submitted[role]);
  }
  if (description.counterpartyModel) put('counterparty', counterpartyId);
  const tax = submitted.tax
    ? parseMinor(submitted.tax, currency.scale)
    : undefined;
  const discount = submitted.discount
    ? parseMinor(submitted.discount, currency.scale)
    : undefined;
  put('status', draftStatus);
  put('subtotal', storeMinor(subtotal));
  if (tax !== undefined) put('tax', storeMinor(tax));
  if (discount !== undefined) put('discount', storeMinor(discount));
  if (tax !== undefined && discount !== undefined)
    put('total', storeMinor(subtotal + tax - discount));
  return { header, lines: prepared, buyerLabel: description.buyerLabel };
}

/** Prefill only the document's writable semantic roles from confirmed settings. */
export function purchaseOrderDraftDefaults(
  def: AppDefinition,
  model: string,
): Record<string, string> {
  const binding = def.transactions?.find(
    (entry) => entry.model === model && entry.kind === 'purchase-order',
  );
  if (!binding || def.transactionViewDisabled?.includes(model)) return {};
  const values = getBusinessSettings(def)?.values;
  const defaults: Record<string, string> = {};
  for (const [role, value] of [
    ['organization', values?.organizationName],
    ['organizationAddress', values?.organizationAddress],
  ] as const) {
    const field = binding.header[role];
    const target = visible(def, model, field);
    if (field && value && writable(target) && target?.type === 'text')
      defaults[field] = value;
  }
  return defaults;
}
