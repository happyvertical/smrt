<script lang="ts">
import { Icon, Pagination } from '@happyvertical/smrt-ui';
import type { DataTableSortRule } from '@happyvertical/smrt-ui/data';
import { Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { RECORD_SEARCH_PAGE_SIZE } from '../../engine/record-search-contract.ts';
import { M } from '../../i18n/messages.js';
import type { TransactionItemPreview } from '../ui/transaction-list.ts';

interface Heading {
  id: string;
  label: string;
  sortable: boolean;
  kind: 'date' | 'number' | 'text';
}

interface Row {
  id: string;
  href: string;
  title: string;
  date: string;
  amount: string;
  status?: string;
  reference?: string;
  item?: TransactionItemPreview;
  details: { label: string; value: string }[];
}

let {
  label,
  rows,
  party,
  date,
  amount,
  extraHeadings,
  sort,
  page,
  total,
  repeatedStatus,
  onchange,
}: {
  label: string;
  rows: Row[];
  party?: Heading;
  date?: Heading;
  amount?: Heading;
  extraHeadings: Heading[];
  sort?: DataTableSortRule;
  page: number;
  total: number;
  repeatedStatus?: string;
  onchange?: (page: number, sort?: DataTableSortRule) => void;
} = $props();

const i18n = useI18n();
const { t } = i18n;
const hasItems = $derived(rows.some(({ item }) => item));
const totalPages = $derived(Math.ceil(total / RECORD_SEARCH_PAGE_SIZE));
const number = $derived(
  new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 20 }),
);
const plural = $derived(
  new Intl.PluralRules(i18n.locale, { maximumFractionDigits: 20 }),
);
const measurements = new Map([
  ['kg', 'kilogram'],
  ['g', 'gram'],
  ['lb', 'pound'],
  ['oz', 'ounce'],
  ['l', 'liter'],
  ['ml', 'milliliter'],
]);
const sortable = $derived(
  [party, date, amount, ...extraHeadings].filter(
    (column): column is Heading => column?.sortable === true,
  ),
);
const sortValue = $derived(sort ? `${sort.columnId}:${sort.direction}` : '');

function changeSort(value: string) {
  const [columnId, direction] = value.split(':');
  if (!value) onchange?.(1);
  else if (direction === 'asc' || direction === 'desc')
    onchange?.(1, { columnId, direction });
}

function itemText(item: TransactionItemPreview) {
  const { quantity, subject, unit } = item;
  if (quantity === null) return unit ? `${subject} · ${unit}` : subject;
  const amount = number.format(quantity);
  const common = unit.toLowerCase();
  const measure = measurements.get(common);
  if (measure) {
    const measured = new Intl.NumberFormat(i18n.locale, {
      style: 'unit',
      unit: measure,
      unitDisplay: 'short',
      maximumFractionDigits: 20,
    }).format(quantity);
    return `${subject} · ${measured}`;
  }
  const one = plural.select(quantity) === 'one';
  if (common === 'bag' || common === 'bags')
    return `${subject} · ${t(M[one ? 'app_shell.record_list.bag_one' : 'app_shell.record_list.bag_other'], { count: amount })}`;
  if (common === 'bunch' || common === 'bunches')
    return `${subject} · ${t(M[one ? 'app_shell.record_list.bunch_one' : 'app_shell.record_list.bunch_other'], { count: amount })}`;
  if (common === 'dozen' || common === 'dozens')
    return `${subject} · ${t(M[one ? 'app_shell.record_list.dozen_one' : 'app_shell.record_list.dozen_other'], { count: amount })}`;
  if (common === 'head' || common === 'heads')
    return `${subject} · ${t(M[one ? 'app_shell.record_list.head_one' : 'app_shell.record_list.head_other'], { count: amount })}`;
  if (common === 'each')
    return `${subject} · ${t(M[one ? 'app_shell.record_list.each_one' : 'app_shell.record_list.each_other'], { count: amount })}`;
  // Other workbook units are entered text, without known inflection.
  return unit ? `${amount} × ${subject} · ${unit}` : `${amount} × ${subject}`;
}

function direction(column: Heading) {
  return sort?.columnId === column.id && sort.direction === 'asc'
    ? ('desc' as const)
    : ('asc' as const);
}
</script>

{#snippet heading(column: Heading)}
  {#if column.sortable}
    {@const next = direction(column)}
    <button
      type="button"
      class="smrt-app-shell-transaction-rows__sort"
      data-active={sort?.columnId === column.id || undefined}
      aria-label={t(next === 'asc' ? 'ui.data_table.sort_ascending' : 'ui.data_table.sort_descending', { column: column.label })}
      aria-pressed={sort?.columnId === column.id}
      onclick={() => onchange?.(1, { columnId: column.id, direction: next })}
    >
      {column.label}
      <span aria-hidden="true">{sort?.columnId === column.id ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</span>
    </button>
  {:else}
    <span class="smrt-app-shell-transaction-rows__heading-label">{column.label}</span>
  {/if}
{/snippet}

<section class="smrt-app-shell-transaction-rows__root" class:smrt-app-shell-transaction-rows__with-items={hasItems} aria-label={label}>
  {#if sortable.length}
    <div class="smrt-app-shell-transaction-rows__compact-sort">
      <span aria-hidden="true">{t('ui.list_sort_select.label')}</span>
      <Select
        aria-label={t('ui.list_sort_select.label')}
        value={sortValue}
        onchange={(event) => changeSort(event.currentTarget.value)}
      >
        <option value="">{t(M['app_shell.record_list.newest_first'])}</option>
        {#each sortable as column (column.id)}
          <option value={`${column.id}:desc`}>{t(`ui.list_sort_select.${column.kind}_desc`, { label: column.label })}</option>
          <option value={`${column.id}:asc`}>{t(`ui.list_sort_select.${column.kind}_asc`, { label: column.label })}</option>
        {/each}
      </Select>
    </div>
  {/if}
  <div class="smrt-app-shell-transaction-rows__head">
    <div class="smrt-app-shell-transaction-rows__party">
      {#if party}{@render heading(party)}{/if}
    </div>
    <div class="smrt-app-shell-transaction-rows__date">
      {#if date}{@render heading(date)}{/if}
    </div>
    {#if hasItems}
      <div class="smrt-app-shell-transaction-rows__item-heading">
        {t(M['app_shell.record_list.items'])}
      </div>
    {/if}
    <div class="smrt-app-shell-transaction-rows__amount">
      {#if amount}{@render heading(amount)}{/if}
    </div>
    {#if extraHeadings.length}
      <div class="smrt-app-shell-transaction-rows__extra-sort">
        {#each extraHeadings as column (column.id)}
          {@render heading(column)}
        {/each}
      </div>
    {/if}
  </div>
  <ul class="smrt-app-shell-transaction-rows__list" role="list">
    {#each rows as row (row.id)}
      <li>
        <a href={row.href} class="smrt-app-shell-transaction-rows__link">
          <span class="smrt-app-shell-transaction-rows__party">
            <strong>{row.title}</strong>
            {#if row.reference || (row.status && row.status !== repeatedStatus)}
              <span class="smrt-app-shell-transaction-rows__identity">
                {#if row.reference}<span>{row.reference}</span>{/if}
                {#if row.status && row.status !== repeatedStatus}<span>{row.status}</span>{/if}
              </span>
            {/if}
            {#if row.status && row.status === repeatedStatus}
              <span class="smrt-app-shell__sr-only">{row.status}</span>
            {/if}
          </span>
          <span class="smrt-app-shell-transaction-rows__context">
            <span class="smrt-app-shell-transaction-rows__date">{row.date}</span>
            {#if hasItems}
              <span class="smrt-app-shell-transaction-rows__item">
                {#if row.item}
                  <span>{itemText(row.item)}</span>
                  {#if row.item.additional === null}
                    <span class="smrt-app-shell-transaction-rows__more">{t(M['app_shell.record_list.more_items'])}</span>
                  {:else if row.item.additional > 0}
                    <span class="smrt-app-shell-transaction-rows__more">{t(M['app_shell.record_list.more_item_count'], { count: number.format(row.item.additional) })}</span>
                  {/if}
                {/if}
              </span>
            {/if}
          </span>
          <span class="smrt-app-shell-transaction-rows__amount">{row.amount}</span>
          <span class="smrt-app-shell-transaction-rows__arrow" aria-hidden="true">
            <Icon name="chevron-right" size={18} />
          </span>
          {#if row.details.length}
            <span class="smrt-app-shell-transaction-rows__details">
              {#each row.details as detail}
                <span>{detail.label} <strong>{detail.value}</strong></span>
              {/each}
            </span>
          {/if}
        </a>
      </li>
    {/each}
  </ul>
  {#if totalPages > 1}
    <Pagination currentPage={page} {totalPages} onPageChange={(next) => onchange?.(next, sort)} />
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-transaction-rows__root {
    container: smrt-app-shell-transaction-rows / inline-size;
  }

  .smrt-app-shell-transaction-rows__head,
  .smrt-app-shell-transaction-rows__link {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(6rem, 0.65fr) minmax(6rem, 0.6fr) 1.125rem;
    grid-template-areas: 'party date amount arrow';
    align-items: center;
    gap: var(--smrt-spacing-xs) var(--smrt-spacing-md);
    padding-inline: var(--smrt-spacing-md);
  }

  .smrt-app-shell-transaction-rows__with-items .smrt-app-shell-transaction-rows__head,
  .smrt-app-shell-transaction-rows__with-items .smrt-app-shell-transaction-rows__link {
    grid-template-columns: minmax(0, 1fr) minmax(6rem, 0.65fr) minmax(0, 1fr) minmax(6rem, 0.6fr) 1.125rem;
    grid-template-areas: 'party date item amount arrow';
  }

  .smrt-app-shell-transaction-rows__list {
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .smrt-app-shell-transaction-rows__link {
    min-block-size: max(var(--smrt-touch-target-min), 3.5rem);
    padding-block: var(--smrt-spacing-sm);
    overflow-wrap: anywhere;
  }

  .smrt-app-shell-transaction-rows__party { grid-area: party; }
  .smrt-app-shell-transaction-rows__date { grid-area: date; }
  .smrt-app-shell-transaction-rows__amount {
    grid-area: amount;
    justify-self: end;
    white-space: nowrap;
  }
  .smrt-app-shell-transaction-rows__item,
  .smrt-app-shell-transaction-rows__item-heading { grid-area: item; }
  .smrt-app-shell-transaction-rows__arrow { grid-area: arrow; display: inline-flex; justify-self: end; }
  .smrt-app-shell-transaction-rows__more {
    display: inline-block;
    margin-inline-start: var(--smrt-spacing-xs);
    white-space: nowrap;
  }
  .smrt-app-shell-transaction-rows__sort {
    min-block-size: max(var(--smrt-control-target-min), 2.25rem);
    padding: 0;
    cursor: pointer;
  }

  .smrt-app-shell-transaction-rows__identity,
  .smrt-app-shell-transaction-rows__details,
  .smrt-app-shell-transaction-rows__extra-sort {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-xs) var(--smrt-spacing-md);
  }

  .smrt-app-shell-transaction-rows__details,
  .smrt-app-shell-transaction-rows__extra-sort { grid-column: 1 / -1; }

  .smrt-app-shell-transaction-rows__compact-sort { display: none; }
  .smrt-app-shell-transaction-rows__context { display: contents; }

  @container smrt-app-shell-transaction-rows (max-width: 39rem) {
    .smrt-app-shell-transaction-rows__head,
    .smrt-app-shell-transaction-rows__with-items .smrt-app-shell-transaction-rows__head,
    .smrt-app-shell-transaction-rows__date:empty,
    .smrt-app-shell-transaction-rows__item:empty,
    .smrt-app-shell-transaction-rows__context:empty {
      display: none;
    }

    .smrt-app-shell-transaction-rows__compact-sort {
      display: flex;
      align-items: center;
      gap: var(--smrt-spacing-sm);
      padding-block: var(--smrt-spacing-xs);
    }

    .smrt-app-shell-transaction-rows__compact-sort :global(select) {
      inline-size: auto;
      min-inline-size: 0;
      max-inline-size: 100%;
    }

    .smrt-app-shell-transaction-rows__link,
    .smrt-app-shell-transaction-rows__with-items .smrt-app-shell-transaction-rows__link {
      align-items: start;
      grid-template-columns: minmax(0, 1fr) auto 1.125rem;
      grid-template-areas: 'party amount arrow' 'context context context';
    }

    .smrt-app-shell-transaction-rows__context {
      grid-area: context;
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--smrt-spacing-xs) var(--smrt-spacing-md);
    }
  }
}

@layer smrt.theme {
  .smrt-app-shell-transaction-rows__head,
  .smrt-app-shell-transaction-rows__compact-sort {
    border-block-end: var(--smrt-hairline);
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-medium-size);
  }

  .smrt-app-shell-transaction-rows__link {
    border-block-end: var(--smrt-hairline);
    text-decoration: none;
    color: var(--smrt-color-on-surface);
  }

  .smrt-app-shell-transaction-rows__link:hover,
  .smrt-app-shell-transaction-rows__link:focus-visible {
    background: var(--smrt-color-surface-container-low);
  }

  .smrt-app-shell-transaction-rows__link:focus-visible,
  .smrt-app-shell-transaction-rows__sort:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }

  .smrt-app-shell-transaction-rows__amount {
    text-align: end;
    font-variant-numeric: tabular-nums;
    font-weight: var(--smrt-typography-weight-semibold);
  }

  .smrt-app-shell-transaction-rows__sort {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  .smrt-app-shell-transaction-rows__sort[data-active] { color: var(--smrt-color-primary); }
  .smrt-app-shell-transaction-rows__date,
  .smrt-app-shell-transaction-rows__item,
  .smrt-app-shell-transaction-rows__identity,
  .smrt-app-shell-transaction-rows__details,
  .smrt-app-shell-transaction-rows__more,
  .smrt-app-shell-transaction-rows__arrow {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell-transaction-rows__date,
  .smrt-app-shell-transaction-rows__item {
    font-size: var(--smrt-typography-body-medium-size);
  }
  .smrt-app-shell-transaction-rows__identity,
  .smrt-app-shell-transaction-rows__details {
    font-size: var(--smrt-typography-label-small-size);
  }
}
</style>
