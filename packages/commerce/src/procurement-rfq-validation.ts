import { ISO_4217_MINOR_UNITS } from '@happyvertical/smrt-ui/currency';
import type {
  ProcurementRfqComparisonCell,
  ProcurementRfqDraft,
  ProcurementRfqDraftInput,
  ProcurementRfqLine,
  ProcurementRfqLineTerms,
  ProcurementRfqSupplementalLine,
  SubmitProcurementRfqResponseInput,
} from './procurement-rfq-types.js';
import { ProcurementRfqError } from './procurement-rfq-types.js';
import {
  type ReceivedPurchaseMoneyFacts,
  validateReceivedPurchaseMoneyFacts,
} from './received-purchase-money.js';

function invalid(message: string): never {
  throw new ProcurementRfqError('INVALID_INPUT', message);
}

export function requiredText(value: unknown, label: string, max = 160): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    value.length > max
  )
    invalid(
      `${label} must be nonempty trimmed text of at most ${max} characters`,
    );
  return value;
}

export function recordInput(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(`${label} must be an object`);
  return value as Record<string, unknown>;
}

export function validId(value: unknown, label: string): string {
  const id = requiredText(value, label);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
    invalid(`${label} must be a UUID`);
  return id.toLowerCase();
}

export function validRevision(revision: unknown): number {
  if (
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  )
    invalid('Revision must be a positive safe integer');
  return revision;
}

export function optionalExpiry(value: unknown): string {
  if (value === undefined) return '';
  const date = requiredText(value, 'Expiry');
  const time = new Date(date);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== date)
    invalid('Expiry must be an ISO UTC timestamp with milliseconds');
  return date;
}

function quantityText(value: unknown): string {
  const input = requiredText(value, 'Quantity', 40);
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input))
    invalid('Quantity must be positive decimal text');
  const [whole, fraction = ''] = input.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  if (whole === '0' && !trimmed) invalid('Quantity must be positive');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function lineTerms(value: unknown): ProcurementRfqLineTerms {
  const term = recordInput(value, 'Line terms');
  return {
    lineId: requiredText(term.lineId, 'Line ID'),
    quantity: quantityText(term.quantity),
    unit: requiredText(term.unit, 'Unit', 32),
  };
}

function unique<T>(values: readonly T[], label: string): void {
  if (new Set(values).size !== values.length) invalid(`Duplicate ${label}`);
}

export function normalizeDraft(
  input: ProcurementRfqDraftInput,
): ProcurementRfqDraft {
  const value = recordInput(input, 'RFQ draft');
  const currency = requiredText(value.currency, 'Currency', 3);
  if (
    !ISO_4217_MINOR_UNITS.has(currency) ||
    ISO_4217_MINOR_UNITS.get(currency) === null
  )
    invalid('Currency must have ISO 4217 minor units');
  if (
    !Array.isArray(value.lines) ||
    value.lines.length < 1 ||
    value.lines.length > 100
  )
    invalid('An RFQ requires 1 to 100 lines');
  const notes = value.notes === undefined ? '' : value.notes;
  if (typeof notes !== 'string' || notes.length > 5000)
    invalid('Invalid RFQ notes');
  const lines = value.lines.map(
    (line: unknown): ProcurementRfqLine => ({
      ...lineTerms(line),
      description: requiredText(
        recordInput(line, 'Line').description,
        'Description',
        2000,
      ),
    }),
  );
  unique(
    lines.map(({ lineId }) => lineId),
    'line ID',
  );
  return { title: requiredText(value.title, 'Title'), currency, notes, lines };
}

export function normalizeVendors(value: readonly string[]): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100)
    invalid('An RFQ requires 1 to 100 vendors');
  const ids = value.map((id) => validId(id, 'Vendor ID')).sort();
  unique(ids, 'vendor ID');
  return ids;
}

function supplementalMinor(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    invalid(`${label} must be a nonnegative safe integer`);
  return value;
}

function normalizeSupplementalLines(
  value: unknown,
  requested: ReadonlySet<string>,
): ProcurementRfqSupplementalLine[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100)
    invalid('An RFQ response permits at most 100 supplemental lines');

  let total = 0n;
  const lines = Array.from(value, (raw: unknown) => {
    const line = recordInput(raw, 'Supplemental line');
    const terms = lineTerms(line);
    if (requested.has(terms.lineId))
      invalid('A supplemental line cannot reuse a solicitation line ID');
    const netMinor = supplementalMinor(line.netMinor, 'Supplemental net');
    const taxMinor = supplementalMinor(line.taxMinor, 'Supplemental tax');
    const grossMinor = supplementalMinor(line.grossMinor, 'Supplemental gross');
    if (BigInt(netMinor) + BigInt(taxMinor) !== BigInt(grossMinor))
      invalid('Supplemental net plus tax must equal gross');
    total += BigInt(grossMinor);
    return {
      ...terms,
      description: requiredText(
        line.description,
        'Supplemental description',
        2000,
      ),
      netMinor,
      taxMinor,
      grossMinor,
    };
  });
  unique(
    lines.map(({ lineId }) => lineId),
    'supplemental line ID',
  );
  if (total > BigInt(Number.MAX_SAFE_INTEGER))
    invalid('Total supplemental gross must be a safe integer');
  return lines;
}

export function normalizeResponse(
  input: SubmitProcurementRfqResponseInput['response'],
  draft: ProcurementRfqDraft,
) {
  const value = recordInput(input, 'Supplier response');
  const evidenceRef = requiredText(
    value.evidenceRef,
    'Evidence reference',
    500,
  );
  const facts = validateReceivedPurchaseMoneyFacts(input.facts);
  if (
    !Array.isArray(value.lineTerms) ||
    value.lineTerms.length > draft.lines.length
  )
    invalid('Invalid supplier line terms');
  const terms = value.lineTerms.map(lineTerms);
  unique(
    terms.map(({ lineId }) => lineId),
    'supplier line ID',
  );
  const byId = new Map(terms.map((line) => [line.lineId, line]));
  const requested = new Set(draft.lines.map(({ lineId }) => lineId));
  const moneyLines = facts.detail.kind === 'lines' ? facts.detail.lines : [];
  if (
    moneyLines.length !== terms.length ||
    moneyLines.some(
      ({ sourceKey }) => !requested.has(sourceKey) || !byId.has(sourceKey),
    )
  )
    invalid(
      'Each supplier money line must match exactly one requested line and its quoted terms',
    );
  for (const { sourceKey, quantityText: reported } of moneyLines) {
    if (
      reported !== undefined &&
      quantityText(reported) !== byId.get(sourceKey)?.quantity
    )
      invalid('Supplier line quantity must match its received money evidence');
  }
  const normalized = draft.lines.flatMap(({ lineId }) => {
    const term = byId.get(lineId);
    return term ? [term] : [];
  });
  const supplementalLines = normalizeSupplementalLines(
    value.supplementalLines,
    requested,
  );
  return { evidenceRef, facts, lineTerms: normalized, supplementalLines };
}

export function compareResponseLines(
  draft: ProcurementRfqDraft,
  facts: ReceivedPurchaseMoneyFacts,
  terms: readonly ProcurementRfqLineTerms[],
): { lineId: string; cell: ProcurementRfqComparisonCell }[] {
  const offers = new Map(
    facts.detail.kind === 'lines'
      ? facts.detail.lines.map((line) => [line.sourceKey, line])
      : [],
  );
  const byId = new Map(terms.map((line) => [line.lineId, line]));
  return draft.lines.map(({ lineId, quantity, unit }) => {
    const money = offers.get(lineId);
    const term = byId.get(lineId);
    if (!money || !term) return { lineId, cell: { status: 'missing' } };
    const { netMinor, taxMinor, grossMinor } = money;
    const offer = {
      ...term,
      currency: facts.currency,
      netMinor,
      taxMinor,
      grossMinor,
    };
    const reasons: ('currency' | 'quantity' | 'unit')[] = [];
    if (draft.currency !== offer.currency) reasons.push('currency');
    if (quantity !== offer.quantity) reasons.push('quantity');
    if (unit !== offer.unit) reasons.push('unit');
    return {
      lineId,
      cell: reasons.length
        ? { status: 'incomparable', offer, reasons }
        : { status: 'comparable', offer },
    };
  });
}
