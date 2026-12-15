import {
  type AppDefinition,
  builtInFields,
  type FieldDef,
  type TransactionBinding,
} from '../../engine/definition.ts';
import { EngineError } from '../../engine/errors.ts';
import type { AppHost } from '../../engine/host.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import {
  displayRecordLabel,
  recordLabelFields,
} from '../../engine/record-search-contract.ts';
import { MAX_SALE_LINES } from '../../engine/sale-posting.ts';
import { modelHref } from '../ui/menu.ts';
import type {
  TransactionDocument,
  TransactionDocumentIssue,
  TransactionDocumentLine,
  TransactionMoney,
} from '../ui/transaction-document.ts';
import { type AuthenticatedCaller, principalOfCaller } from './http.ts';

const MAX_DOCUMENT_LINES = 500;
type Row = Record<string, unknown>;
type Currency = NonNullable<FieldDef['money']>;
type PostingState = NonNullable<TransactionDocument['postingState']>;
type TransactionReader = Pick<
  AppHost,
  'def' | 'get' | 'listByIds' | 'listRelatedExact' | 'getSalePostingState'
>;

const TEXT_ROLES = [
  'counterparty',
  'status',
  'reference',
  'organization',
  'organizationAddress',
  'counterpartyAddress',
  'terms',
] as const;
const DATE_ROLES = ['date', 'dueDate'] as const;
const TOTAL_ROLES = ['subtotal', 'tax', 'discount', 'total'] as const;

function knownFields(def: AppDefinition, model: string) {
  const info = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  return { ...builtInFields(model, info), ...info?.fields };
}

function visibleField(fields: Record<string, FieldDef>, key?: string) {
  if (!key || !Object.hasOwn(fields, key) || fields[key].hidden) return;
  return fields[key];
}

function boundValue(fields: Record<string, FieldDef>, row: Row, key?: string) {
  return key && visibleField(fields, key) ? row[key] : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function calendarDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value))
    return;
  const start = new Date(value.slice(0, 10));
  if (
    Number.isFinite(start.getTime()) &&
    start.toISOString().startsWith(value.slice(0, 10))
  )
    return value.slice(0, 10);
}

function segment(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_.:-]{1,128}$/.test(value) &&
    !['.', '..', 'new'].includes(value)
  );
}

function recordHref(model: string, id: string) {
  if (segment(model) && segment(id))
    return `${modelHref(model)}/${encodeURIComponent(id)}`;
}

/** Only SalePosting establishes legacy transaction semantics. A matching
 * explicit binding can add document fields without replacing the locked
 * sale total, protected lines or inventory reference. */
function bindingFor(
  def: AppDefinition,
  model: string,
): TransactionBinding | undefined {
  if (def.transactionViewDisabled?.includes(model)) return;
  const explicit = def.transactions?.find((binding) => binding.model === model);
  const posting = def.salePosting;
  if (posting?.sale.model !== model) return explicit;
  const { sale, line } = posting;
  const compatible =
    explicit?.kind === 'sale' &&
    explicit.lines.model === line.model &&
    explicit.lines.parentField === line.sale
      ? explicit
      : undefined;
  // Both shipped workbook sale generators define this exact field.
  const legacyDate =
    sale.gross === 'gross' &&
    sale.request === 'requestFingerprint' &&
    visibleField(knownFields(def, model), 'date')?.type === 'date'
      ? { date: 'date' }
      : {};
  return {
    kind: 'sale',
    model,
    header: { ...legacyDate, ...compatible?.header, total: sale.gross },
    lines: {
      ...compatible?.lines,
      model: line.model,
      parentField: line.sale,
      subject: line.product,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    },
  };
}

function money(
  unit: Currency | undefined,
  value: unknown,
): TransactionMoney | undefined {
  if (!unit || typeof value !== 'number' || !Number.isSafeInteger(value))
    return;
  return { ...unit, amountMinor: String(value) };
}

function boundMoney(
  currency: Currency | undefined,
  fields: Record<string, FieldDef>,
  row: Row,
  key?: string,
) {
  const field = visibleField(fields, key);
  if (
    !key ||
    !currency ||
    field?.type !== 'money' ||
    !field.money ||
    field.money.currency !== currency.currency ||
    field.money.scale !== currency.scale
  )
    return;
  return money(currency, row[key]);
}

/** Quantity is the persisted decimal. Multiply its canonical decimal
 * representation by minor units and accept only an exact integer result. */
function multiply(
  quantity: number | undefined,
  unitPrice: TransactionMoney | undefined,
): TransactionMoney | undefined {
  if (quantity === undefined || unitPrice === undefined) return;
  const [mantissa, exponent = '0'] = String(quantity).split('e');
  const fractionalPlaces = (mantissa.split('.')[1] ?? '').length;
  const factor = Number(exponent) - fractionalPlaces;
  const product =
    BigInt(mantissa.replace('.', '')) * BigInt(unitPrice.amountMinor);
  if (factor >= 0)
    return {
      ...unitPrice,
      amountMinor: String(product * 10n ** BigInt(factor)),
    };
  const divisor = 10n ** BigInt(-factor);
  if (product % divisor === 0n)
    return { ...unitPrice, amountMinor: String(product / divisor) };
}

function documentLabel(
  found: Map<string, Map<string, Row>>,
  def: AppDefinition,
  field: FieldDef | undefined,
  value: unknown,
) {
  if (field?.type !== 'reference') return { label: text(value) };
  if (!field.ref || !segment(value)) return {};
  const row = found.get(field.ref)?.get(value);
  if (!row) return {};
  const labelFields = recordLabelFields(
    knownFields(def, field.ref),
    def.models[field.ref].titleField,
  );
  return {
    label: labelFields.map((key) => text(row[key])).find(Boolean),
    href: recordHref(field.ref, value),
  };
}

async function readReferences(
  host: TransactionReader,
  principal: EnginePrincipal,
  def: AppDefinition,
  candidates: { field?: FieldDef; values: unknown[] }[],
) {
  const targets = new Map<string, Set<string>>();
  for (const { field, values } of candidates) {
    if (field?.type !== 'reference' || !field.ref) continue;
    const model = field.ref;
    if (
      !Object.hasOwn(def.models, model) ||
      !holds(principal, slugFor(def, model, 'get'))
    )
      continue;
    const ids = targets.get(model) ?? new Set<string>();
    for (const value of values) if (segment(value)) ids.add(value);
    if (ids.size) targets.set(model, ids);
  }
  return new Map(
    await Promise.all(
      [...targets].map(async ([model, ids]) => {
        const rows = await host
          .listByIds(principal, model, [...ids])
          .catch(() => []);
        return [
          model,
          new Map(
            rows.flatMap((row) =>
              typeof row.id === 'string' && ids.has(row.id)
                ? [[row.id, row] as const]
                : [],
            ),
          ),
        ] as const;
      }),
    ),
  );
}

function compareTotals(
  binding: TransactionBinding,
  totals: TransactionDocument['totals'],
  lines: TransactionDocumentLine[],
  issues: Set<TransactionDocumentIssue>,
  canDeriveSubtotal: boolean,
) {
  if (!lines.length || lines.some(({ amount }) => !amount)) return;
  const summed = lines.reduce(
    (sum, line) => sum + BigInt(line.amount?.amountMinor ?? '0'),
    0n,
  );
  const firstAmount = lines[0].amount;
  if (
    !totals.subtotal &&
    canDeriveSubtotal &&
    firstAmount &&
    (binding.kind !== 'sale' || totals.tax || totals.discount)
  ) {
    totals.subtotal = { ...firstAmount, amountMinor: String(summed) };
  }
  if (totals.subtotal && BigInt(totals.subtotal.amountMinor) !== summed)
    issues.add('totals-mismatch');
  const tax = BigInt(totals.tax?.amountMinor ?? '0');
  const discount = BigInt(totals.discount?.amountMinor ?? '0');
  if (
    totals.total &&
    BigInt(totals.total.amountMinor) !== summed + tax - discount
  )
    issues.add('totals-mismatch');
}

async function readHeader(
  host: TransactionReader,
  principal: EnginePrincipal,
  model: string,
  id: string,
) {
  try {
    return await host.get(principal, model, id);
  } catch (error) {
    if (
      error instanceof EngineError &&
      ['forbidden', 'unauthorized', 'not_found', 'invalid'].includes(error.code)
    )
      return null;
    throw error;
  }
}

/** Read the same authorized projection for the detail and print routes. */
export async function readTransactionDocument(
  host: TransactionReader,
  caller: AuthenticatedCaller,
  model: string,
  id: string,
): Promise<TransactionDocument | null> {
  const def = host.def;
  const binding = bindingFor(def, model);
  if (!binding) return null;
  const principal = await principalOfCaller(caller, def);
  const row = await readHeader(host, principal, model, id);
  if (row?.id !== id) return null;

  const protectedSale = def.salePosting?.sale.model === model;
  const [related, postingState] = await Promise.all([
    host
      .listRelatedExact(
        principal,
        binding.lines.model,
        binding.lines.parentField,
        id,
        protectedSale ? MAX_SALE_LINES : MAX_DOCUMENT_LINES,
      )
      .catch(() => null),
    protectedSale
      ? host.getSalePostingState(principal, model, id).catch(() => undefined)
      : undefined,
  ]);

  const issues = new Set<TransactionDocumentIssue>();
  if (!related) issues.add('lines-unavailable');
  else if (related.overflow) issues.add('too-many-lines');
  else if (!related.rows.length) issues.add('no-lines');
  const exactLines = related && !related.overflow ? related.rows : [];
  const headerFields = knownFields(def, model);
  const lineFields = knownFields(def, binding.lines.model);
  const lineSubject = visibleField(lineFields, binding.lines.subject);
  const references = await readReferences(host, principal, def, [
    ...TEXT_ROLES.map((role) => ({
      field: visibleField(headerFields, binding.header[role]),
      values: [boundValue(headerFields, row, binding.header[role])],
    })),
    {
      field: lineSubject,
      values: exactLines.map((line) =>
        boundValue(lineFields, line, binding.lines.subject),
      ),
    },
  ]);
  if (host.def !== def) return null;

  const header: TransactionDocument['header'] = {};
  let partyUnavailable = false;
  for (const role of TEXT_ROLES) {
    const key = binding.header[role];
    const field = visibleField(headerFields, key);
    const value = boundValue(headerFields, row, key);
    const { label } = documentLabel(references, def, field, value);
    if (label !== undefined) header[role] = label;
    else if (
      (role === 'counterparty' || role === 'organization') &&
      field?.type === 'reference' &&
      value != null &&
      value !== ''
    )
      partyUnavailable = true;
  }
  for (const role of DATE_ROLES) {
    const date = calendarDate(
      boundValue(headerFields, row, binding.header[role]),
    );
    if (date !== undefined) header[role] = date;
  }
  const storedDraft =
    (binding.kind === 'invoice' || binding.kind === 'purchase-order') &&
    header.status?.trim().toLowerCase() === 'draft';
  if (
    (storedDraft && partyUnavailable) ||
    (!storedDraft &&
      binding.kind !== 'sale' &&
      !(
        header.organization &&
        header.counterparty &&
        header.date &&
        header.reference
      ))
  )
    issues.add('missing-header-details');

  const currency = visibleField(lineFields, binding.lines.unitPrice)?.money;
  if (!currency) issues.add('currency-unavailable');
  const lines: TransactionDocumentLine[] = [];
  for (const line of exactLines) {
    if (typeof line.id !== 'string') {
      issues.add('missing-line-details');
      continue;
    }
    const { label: subject, href: productHref } = documentLabel(
      references,
      def,
      lineSubject,
      boundValue(lineFields, line, binding.lines.subject),
    );
    const lineHref = recordHref(binding.lines.model, line.id);
    const quantityValue = boundValue(lineFields, line, binding.lines.quantity);
    const quantity =
      typeof quantityValue === 'number' && Number.isFinite(quantityValue)
        ? quantityValue
        : undefined;
    const unit = text(boundValue(lineFields, line, binding.lines.unit));
    const unitPrice = boundMoney(
      currency,
      lineFields,
      line,
      binding.lines.unitPrice,
    );
    const calculatedAmount = multiply(quantity, unitPrice);
    const amount = binding.lines.amount
      ? boundMoney(currency, lineFields, line, binding.lines.amount)
      : calculatedAmount;
    if (!subject || quantity === undefined) issues.add('missing-line-details');
    if (!unitPrice || !amount) issues.add('missing-amounts');
    if (
      amount &&
      quantity !== undefined &&
      unitPrice &&
      amount.amountMinor !== calculatedAmount?.amountMinor
    )
      issues.add('totals-mismatch');
    lines.push({
      id: line.id,
      subject,
      unit,
      quantity,
      unitPrice,
      amount,
      productHref,
      lineHref,
    });
  }

  const totals: TransactionDocument['totals'] = {};
  for (const role of TOTAL_ROLES) {
    const amount = boundMoney(
      currency,
      headerFields,
      row,
      binding.header[role],
    );
    if (amount !== undefined) totals[role] = amount;
  }
  const totalAbsent =
    boundValue(headerFields, row, binding.header.total) == null;
  const subtotalAbsent =
    boundValue(headerFields, row, binding.header.subtotal) == null;
  const canDeriveSubtotal =
    !binding.header.subtotal || (storedDraft && subtotalAbsent);
  if (
    (!totals.total && !(storedDraft && totalAbsent)) ||
    (protectedSale && (!postingState || postingState === 'draft'))
  )
    issues.add('total-unavailable');
  if (!totals.subtotal && !canDeriveSubtotal) issues.add('missing-amounts');
  if (lines.length === exactLines.length)
    compareTotals(binding, totals, lines, issues, canDeriveSubtotal);

  return {
    model,
    id,
    kind: binding.kind,
    title: displayRecordLabel(
      headerFields,
      { ...row, id },
      def.models[model].titleField,
    ),
    header,
    lines,
    totals,
    issues: [...issues],
    printable: issues.size === 0,
    archived: postingState === 'historical',
    ...(postingState ? { postingState } : {}),
    ...(related
      ? {
          lineRelationKey: `${binding.lines.model}.${binding.lines.parentField}`,
        }
      : {}),
  };
}
