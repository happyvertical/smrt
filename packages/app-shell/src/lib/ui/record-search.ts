import type { TransactionBinding } from '../../engine/definition.ts';
import {
  isRecordSearchField,
  type RecordSearchInput,
} from '../../engine/record-search-contract.ts';
import { selectColumns } from './columns.ts';
import { fieldLabel } from './fields.ts';
import { transactionListColumns } from './transaction-list.ts';
import type { ModelInfo } from './types.ts';

export function recordSearchOptions(info: ModelInfo) {
  if (info.kind !== 'app') return [];
  return info.ownFields
    .filter(
      (name) =>
        Object.hasOwn(info.fields, name) &&
        isRecordSearchField(info.fields[name]),
    )
    .map((name) => ({
      name,
      label: fieldLabel(name, info.fields[name]),
      def: info.fields[name],
    }));
}

/** Keep legacy sort URLs valid when bound transaction columns take priority. */
export function recordSearchSortFields(
  info: ModelInfo,
  transaction?: TransactionBinding,
): Set<string> {
  return new Set([
    ...selectColumns(info).map(({ name }) => name),
    ...transactionListColumns(info, transaction).map(({ name }) => name),
  ]);
}

export function recordSearchSort(
  info: ModelInfo,
  value: string | null,
  transaction?: TransactionBinding,
  browse = false,
): RecordSearchInput['sort'] {
  const [field, direction, extra] = value?.split(':') ?? [];
  if (extra !== undefined || (direction !== 'asc' && direction !== 'desc'))
    return undefined;
  const keys =
    transaction && browse
      ? new Set(selectColumns(info, Infinity).map(({ name }) => name))
      : recordSearchSortFields(info, transaction);
  if (!keys.has(field)) return undefined;
  return { field, direction };
}

export function recordSearchHref(
  pathname: string,
  params: Record<string, string>,
  changes: Record<string, string | null>,
) {
  const next = new URLSearchParams(params);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}
