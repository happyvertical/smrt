/**
 * Typed reads over an authorized slice of existing owner data. This module
 * deliberately has no registry, storage, permission resolver or ambient state.
 */
import type {
  DataQueryCondition,
  DataQueryFieldDescriptor,
  DataQueryScalar,
} from '@happyvertical/smrt-types';
import {
  normalizedInstant,
  normalizeFilter,
  scalarForField,
} from './data-query';

export interface MetadataSubject {
  /** Explicit null denotes a shared record. It never matches a tenant. */
  tenantId: string | null;
  /** Qualified model name from the owner. */
  type: string;
  id: string;
}

export interface MetadataDefinition {
  id: string;
  subjectType: string;
  type: Exclude<DataQueryFieldDescriptor['type'], 'json'>;
  /** Exact unit for numeric values. No implicit conversions. */
  unit?: string;
  multiple?: boolean;
}

export interface MetadataObservation {
  subject: MetadataSubject;
  field: string;
  value: unknown;
  /** Opt in to decoding scalars persisted as strings by the owner. */
  encoding?: 'native' | 'text';
  unit?: string;
  /** RFC 3339 instants, inclusive start and exclusive end. */
  from?: string;
  until?: string;
  /** Opaque references already authorized by the owner for this subject. */
  evidence?: readonly string[];
}

export interface MetadataRead {
  subject: MetadataSubject;
  field: MetadataDefinition;
  asOf: string;
  condition?: DataQueryCondition;
}

type Value = Exclude<DataQueryScalar, null>;

export interface MetadataValue {
  value: Value;
  evidence: string[];
}

function requireKey(value: string): void {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Expected a nonempty metadata identifier');
  }
}

function descriptorFor(field: MetadataDefinition): DataQueryFieldDescriptor {
  requireKey(field.id);
  requireKey(field.subjectType);
  if (
    !['string', 'number', 'datetime', 'boolean'].includes(field.type) ||
    (field.multiple !== undefined && typeof field.multiple !== 'boolean')
  ) {
    throw new TypeError('Invalid metadata definition');
  }
  if (field.unit !== undefined) {
    requireKey(field.unit);
    if (field.type !== 'number')
      throw new TypeError('Units require numeric metadata');
  }
  return {
    id: field.id,
    type: field.type,
    filterOperators:
      field.type === 'number' || field.type === 'datetime'
        ? ['isNotNull', 'eq', 'gt', 'gte', 'lt', 'lte']
        : ['isNotNull', 'eq'],
  };
}

// UTC conversion can move an RFC 3339 instant into a signed, expanded
// year. Keep canonical output valid as input to the same DataQuery parser.
function requireFourDigitYear(instant: string): string {
  if (instant.startsWith('+') || instant.startsWith('-'))
    throw new RangeError('Metadata requires a four-digit UTC year');
  return instant;
}

function decode(
  row: MetadataObservation,
  descriptor: DataQueryFieldDescriptor,
): Value {
  let value = row.value;
  if (row.encoding === 'text') {
    if (typeof value !== 'string')
      throw new TypeError('Expected text metadata');
    if (
      descriptor.type === 'boolean' &&
      (value === 'true' || value === 'false')
    ) {
      value = value === 'true';
    } else if (
      descriptor.type === 'number' &&
      /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)
    ) {
      const parsed = Number(value);
      if (parsed === 0 && /[1-9]/.test(value.split(/[eE]/)[0] ?? '')) {
        throw new RangeError('Metadata number underflows to zero');
      }
      value = parsed;
    }
  } else if (row.encoding !== undefined && row.encoding !== 'native') {
    throw new TypeError('Unknown metadata encoding');
  }
  const scalar = scalarForField(value, descriptor, 'Metadata value');
  if (
    scalar === null ||
    (typeof scalar === 'number' &&
      Number.isInteger(scalar) &&
      !Number.isSafeInteger(scalar))
  ) {
    throw new TypeError(
      'Expected a non-null scalar with safe integer precision',
    );
  }
  return descriptor.type === 'datetime' && typeof scalar === 'string'
    ? requireFourDigitYear(scalar)
    : scalar;
}

function predicate(
  condition: DataQueryCondition | undefined,
  field: DataQueryFieldDescriptor,
) {
  if (condition === undefined) return () => true;
  const test = normalizeFilter(condition, new Map([[field.id, field]]));
  if (test.kind !== 'condition' || test.value === null)
    throw new TypeError('Expected one non-null metadata predicate');
  const right = test.value;
  if (
    typeof right === 'number' &&
    Number.isInteger(right) &&
    !Number.isSafeInteger(right)
  ) {
    throw new RangeError('Unsafe metadata comparison integer');
  }
  if (test.operator === 'isNotNull') return () => true;
  if (field.type === 'datetime' && typeof right === 'string')
    requireFourDigitYear(right);
  if (test.operator === 'eq') return (left: Value) => left === right;
  if (typeof right !== 'number' && typeof right !== 'string')
    throw new TypeError('Expected an ordered metadata value');
  return (left: Value) => {
    if (typeof left === 'boolean') return false;
    switch (test.operator) {
      case 'gt':
        return left > right;
      case 'gte':
        return left >= right;
      case 'lt':
        return left < right;
      case 'lte':
        return left <= right;
      default:
        throw new TypeError('Unsupported metadata predicate');
    }
  };
}

/**
 * Resolve one field of one subject at a given time. Supply only accepted,
 * authorized observations. A mixed scope is an adapter error. Resolve
 * cardinality before filtering so a predicate cannot hide conflicting claims.
 */
export function readMetadata(
  { subject, field, asOf, condition }: MetadataRead,
  rows: readonly MetadataObservation[],
): MetadataValue[] {
  const descriptor = descriptorFor(field);
  if (subject.tenantId !== null) requireKey(subject.tenantId);
  requireKey(subject.id);
  if (field.subjectType !== subject.type)
    throw new TypeError('Wrong metadata subject type');
  const matches = predicate(condition, descriptor);
  const instant = requireFourDigitYear(
    normalizedInstant(asOf, 'Metadata asOf'),
  );
  const values = new Map<Value, Set<string>>();
  for (const row of rows) {
    if (
      row.subject.tenantId !== subject.tenantId ||
      row.subject.id !== subject.id ||
      row.subject.type !== subject.type ||
      row.field !== field.id
    ) {
      throw new TypeError('Metadata subject or field mismatch');
    }
    if (field.unit !== row.unit) throw new TypeError('Metadata unit mismatch');
    const from =
      row.from === undefined
        ? undefined
        : requireFourDigitYear(normalizedInstant(row.from, 'Metadata from'));
    const until =
      row.until === undefined
        ? undefined
        : requireFourDigitYear(normalizedInstant(row.until, 'Metadata until'));
    if (from && until && from >= until)
      throw new TypeError('Invalid metadata interval');
    if ((from && instant < from) || (until && instant >= until)) continue;
    const value = decode(row, descriptor);
    const evidence = values.get(value) ?? new Set<string>();
    if (row.evidence !== undefined) {
      if (!Array.isArray(row.evidence))
        throw new TypeError('Expected metadata evidence references');
      for (const ref of row.evidence) {
        requireKey(ref);
        evidence.add(ref);
      }
    }
    values.set(value, evidence);
  }
  if (!field.multiple && values.size > 1)
    throw new RangeError('Conflicting metadata values');
  return [...values]
    .filter(([value]) => matches(value))
    .map(([value, evidence]) => ({ value, evidence: [...evidence] }));
}
