<!--
  ListSortSelect — a "Sort by" picker for lists without column headers
  (card lists, and tables that turn into cards on phones).

  One option per column and direction, in plain words: dates read
  "newest first / oldest first", numbers "highest first / lowest first",
  text "A–Z / Z–A". Calls `onChange` with the chosen sort; server-sorted lists
  navigate to `listSortHref(...)` there.
-->
<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import type {
  ListSort,
  ListSortDirection,
  ListSortSelectColumn,
} from './list-sort.js';
import type { ListSortState } from './list-sort-state.svelte.js';

interface Props {
  /** Sortable columns; each gives two options, one per direction. */
  columns: readonly ListSortSelectColumn[];
  /** The list's sort state; supplies `sort` and `onChange`. */
  list?: ListSortState;
  /** Current sort of the list, when `list` is not given. */
  sort?: ListSort;
  /** Called with the chosen sort, when `list` is not given. */
  onChange?: (sort: ListSort) => void;
  /** Visible label for the picker (default "Sort by"). */
  label?: string;
  /** Id of the select element, tying the label to it. */
  id?: string;
  /** Extra class names. */
  class?: string;
}

let {
  columns,
  list,
  sort: sortProp,
  onChange: onChangeProp,
  label: providedLabel,
  id = `list-sort-${Math.random().toString(36).slice(2, 9)}`,
  class: className = '',
}: Props = $props();

const label = $derived(providedLabel ?? t('ui.list_sort_select.label'));

function directionLabel(
  kind: ListSortSelectColumn['kind'],
  direction: ListSortDirection,
  label: string,
): string {
  const category = kind === 'date' || kind === 'number' ? kind : 'text';
  return t(`ui.list_sort_select.${category}_${direction}`, { label });
}

const sort = $derived<ListSort>(
  list?.sort ??
    sortProp ?? { columnId: columns[0]?.id ?? '', direction: 'desc' },
);
const onChange = (next: ListSort) => {
  if (list) void list.set(next);
  else onChangeProp?.(next);
};

const options = $derived(
  columns.flatMap((column) => {
    const order: ListSortDirection[] =
      column.kind === 'date' || column.kind === 'number'
        ? ['desc', 'asc']
        : ['asc', 'desc'];
    return order.map((direction) => ({
      value: `${column.id}:${direction}`,
      label: directionLabel(column.kind, direction, column.label),
    }));
  }),
);

function handleChange(event: Event) {
  const value = (event.currentTarget as HTMLSelectElement).value;
  const separator = value.lastIndexOf(':');
  const direction = value.slice(separator + 1);
  if (direction !== 'asc' && direction !== 'desc') return;
  onChange({ columnId: value.slice(0, separator), direction });
}
</script>

<div class={`smrt-list-sort-select__root ${className}`} data-smrt-component="ListSortSelect">
  <label class="smrt-list-sort-select__label" data-smrt-part="label" for={id}>{label}</label>
  <select
    {id}
    class="smrt-list-sort-select__control"
    data-smrt-part="input"
    value={`${sort.columnId}:${sort.direction}`}
    onchange={handleChange}
  >
    {#each options as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-list-sort-select__root {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-list-sort-select__label {
    white-space: nowrap;
  }
  .smrt-list-sort-select__control {
    min-height: 2.75rem;
    padding: 0.25rem 0.5rem;
  }
}

@layer smrt.theme {
  .smrt-list-sort-select__label {
    font-size: 0.875rem;
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-list-sort-select__control {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md, 0.375rem);
    background: var(--smrt-color-surface, transparent);
    color: inherit;
    font: inherit;
  }
}

</style>
