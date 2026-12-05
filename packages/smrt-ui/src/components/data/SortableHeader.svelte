<!--
  SortableHeader — a sortable column header for a hand-rolled table.

  Renders the `<th>` itself so `aria-sort` sits on the column header. The
  control inside is a link when `href` is given (server-sorted lists keep the
  sort in the URL; build it with `listSortHref`) or a button calling `onSort`
  (client-sorted lists; compute the next sort with `toggleListSort`) — or
  pass a list's state (`createUrlListSort` / `createLocalListSort`) as `list`
  and it supplies all three. Both are
  reachable by Tab and activated with Enter (a button also with Space). The
  indicator shows ↑/↓ on the sorted column and a faint ↕ on the others.

  Use `as="div"` with `role="columnheader"` semantics for grid layouts that
  are not a `<table>`.

  Style hooks (set on the header or an ancestor): `--smrt-sortable-header-padding`
  (the control's padding) and `--smrt-sortable-header-font-weight` (default 600;
  `inherit` takes the surrounding head row's weight).
-->
<script lang="ts">
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import type { Snippet } from 'svelte';
import {
  type ListSort,
  type ListSortSpec,
  listSortActionLabel,
  listSortAria,
} from './list-sort.js';
import type { ListSortState } from './list-sort-state.svelte.js';

interface Props {
  /** Id of the column this header sorts by. */
  columnId: string;
  /** Column name shown in the header and used in the sort announcement. */
  label: string;
  /** The list's sort state; supplies `sort`, `spec`, `href`, and `onSort`. */
  list?: ListSortState;
  /** Current sort of the list. */
  sort?: ListSort | null;
  /** Link to the list sorted by this column (server-sorted lists). */
  href?: string;
  /** Called on activation (client-sorted lists). */
  onSort?: (columnId: string) => void;
  /** The list's sort spec; gives the column's first direction for the label. */
  spec?: ListSortSpec;
  /** Render a table `th` (default) or a `div` column header for grid layouts. */
  as?: 'th' | 'div';
  /** Horizontal alignment of the header content. */
  align?: 'start' | 'center' | 'end';
  /** Extra class names. */
  class?: string;
  children?: Snippet;
}

let {
  columnId,
  label,
  list,
  sort: sortProp,
  href: hrefProp,
  onSort: onSortProp,
  spec: specProp,
  as = 'th',
  align = 'start',
  class: className = '',
  children,
}: Props = $props();

const sort = $derived(list ? list.sort : sortProp);
const spec = $derived(list ? list.spec : specProp);
const href = $derived(list ? list.href(columnId) : hrefProp);
const onSort = $derived(
  list ? (id: string) => void list.toggle(id) : onSortProp,
);
const aria = $derived(listSortAria(sort, columnId));
const active = $derived(aria !== 'none');
const actionLabel = $derived(
  listSortActionLabel(sort, columnId, label, spec, t),
);
</script>

{#snippet content()}
  <span class="smrt-sortable-header__label" data-smrt-part="label">
    {#if children}{@render children()}{:else}{label}{/if}
  </span>
  <span class="smrt-sortable-header__icon" class:smrt-sortable-header__active={active} data-smrt-part="icon" aria-hidden="true">
    {#if aria === 'ascending'}↑{:else if aria === 'descending'}↓{:else}↕{/if}
  </span>
{/snippet}

<svelte:element
  this={as}
  class={`smrt-sortable-header__root smrt-sortable-header__${align} ${className}`}
  class:smrt-sortable-header__sorted={active}
  scope={as === 'th' ? 'col' : undefined}
  role={as === 'div' ? 'columnheader' : undefined}
  aria-sort={aria}
  data-sort-column={columnId} data-smrt-component="SortableHeader"
>
  {#if href}
    <a
      class="smrt-sortable-header__control" data-smrt-part="sort"
      {href}
      aria-label={actionLabel}
      data-sveltekit-noscroll
      data-sveltekit-keepfocus
      data-sveltekit-replacestate
      onclick={() => onSort?.(columnId)}
    >
      {@render content()}
    </a>
  {:else}
    <button
      type="button"
      class="smrt-sortable-header__control" data-smrt-part="sort"
      aria-label={actionLabel}
      onclick={() => onSort?.(columnId)}
    >
      {@render content()}
    </button>
  {/if}
</svelte:element>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-sortable-header__root {
    padding: 0;
  }
  .smrt-sortable-header__control {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 2.75rem;
    width: 100%;
    padding: var(--smrt-sortable-header-padding, 0.5rem 0.75rem);
    cursor: pointer;
  }
  .smrt-sortable-header__center .smrt-sortable-header__control {
    justify-content: center;
  }
  .smrt-sortable-header__end .smrt-sortable-header__control {
    justify-content: flex-end;
  }
}

@layer smrt.theme {
  .smrt-sortable-header__root {
    font-weight: inherit;
    text-align: start;
  }
  .smrt-sortable-header__center {
    text-align: center;
  }
  .smrt-sortable-header__end {
    text-align: end;
  }
  .smrt-sortable-header__control {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: var(--smrt-sortable-header-font-weight, 600);
    text-align: inherit;
    text-decoration: none;
  }
  .smrt-sortable-header__control:hover .smrt-sortable-header__label {
    text-decoration: underline;
  }
  .smrt-sortable-header__control:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-sortable-header__icon {
    opacity: 0.35;
    font-size: 0.85em;
  }
  .smrt-sortable-header__icon.smrt-sortable-header__active {
    opacity: 1;
  }
}

</style>
