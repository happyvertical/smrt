import {
  isRecordSearchField,
  type RecordSearchInput,
} from '../../engine/record-search-contract.ts';
import { selectColumns } from './columns.ts';
import { fieldLabel } from './fields.ts';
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

export function recordSearchSort(
  info: ModelInfo,
  value: string | null,
): RecordSearchInput['sort'] {
  const [field, direction, extra] = value?.split(':') ?? [];
  if (extra !== undefined || (direction !== 'asc' && direction !== 'desc'))
    return undefined;
  if (!selectColumns(info).some((column) => column.name === field))
    return undefined;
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
