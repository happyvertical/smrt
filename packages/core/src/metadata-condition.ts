import type {
  DataQueryCondition,
  DataQueryFieldDescriptor,
} from '@happyvertical/smrt-types';
import { normalizeFilter } from './data-query';

export function metadataOperators(
  type: DataQueryFieldDescriptor['type'],
): DataQueryFieldDescriptor['filterOperators'] {
  return type === 'number' || type === 'datetime'
    ? ['isNotNull', 'eq', 'gt', 'gte', 'lt', 'lte']
    : ['isNotNull', 'eq'];
}

export function normalizeMetadataCondition(
  condition: DataQueryCondition,
  field: DataQueryFieldDescriptor,
) {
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
  return test;
}
