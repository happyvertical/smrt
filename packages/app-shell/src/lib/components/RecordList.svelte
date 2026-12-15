<script lang="ts">
import { Button, Icon } from '@happyvertical/smrt-ui';
import {
  createDataTableController,
  DataTable,
  type DataTableColumn,
  type DataTableCommand,
  type DataTableSortRule,
  type DataTableViewState,
} from '@happyvertical/smrt-ui/data';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import type {
  AppExperienceTask,
  TransactionBinding,
} from '../../engine/definition.ts';
import { RECORD_SEARCH_PAGE_SIZE } from '../../engine/record-search-contract.ts';
import { M as ShellM } from '../../i18n/messages.js';
import { localizeStoredMessage } from '../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { recordLabel, singularLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));
const { cellText, indexReferences, selectColumns } = $derived(
  createLocalizedColumns(shellT, shellI18n.locale),
);

import { can } from '#lib/ui/access.js';
import { ApiError, records as api, isPendingApproval } from '#lib/ui/api.js';
import { createLocalizedColumns } from '#lib/ui/columns.js';
import { DEPENDS } from '#lib/ui/events.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import { recordSearchSortFields } from '#lib/ui/record-search.js';
import { prefilledNewHref } from '#lib/ui/related.js';
import {
  defaultTransactionFields,
  documentCounterpartyField,
  formatTransactionListDate,
  sortListRows,
  type TransactionItemPreview,
  transactionListColumns,
} from '#lib/ui/transaction-list.js';
import type { Description, PendingApproval, RecordRow } from '#lib/ui/types.js';
import { invalidate } from '$app/navigation';
import ConfirmDialog from './ConfirmDialog.svelte';
import MethodRunner from './MethodRunner.svelte';
import TransactionRows from './TransactionRows.svelte';

interface Props {
  model: string;
  description: Description;
  rows: RecordRow[];
  /** Records of referenced models, to show their labels. */
  references?: Record<string, RecordRow[]>;
  /** Authorized names for generated invoice and PO first cells. */
  counterpartyLabels?: Record<string, string>;
  search?: { page: number; total: number; sort?: DataTableSortRule };
  browse?: { page: number; total: number } | null;
  itemPreviews?: Record<string, TransactionItemPreview>;
  parentEntryOnly?: boolean;
  hideReference?: boolean;
  visibleFields?: ReadonlySet<string>;
  transaction?: TransactionBinding;
  browseSort?: DataTableSortRule;
  returnTo?: string;
  lockedIds?: string[];
  picker?: Extract<AppExperienceTask, { kind: 'related' }> | null;
  onSearchViewChange?: (page: number, sort?: DataTableSortRule) => void;
}

let {
  model,
  description,
  rows,
  references = {},
  counterpartyLabels = {},
  search,
  browse,
  itemPreviews = {},
  parentEntryOnly,
  hideReference,
  visibleFields,
  transaction,
  browseSort,
  returnTo,
  lockedIds = [],
  picker,
  onSearchViewChange,
}: Props = $props();

const info = $derived(description.models[model]);
const sortableSearchFields = $derived(
  recordSearchSortFields(info, transaction),
);
const columns = $derived(
  visibleFields
    ? transactionListColumns(info, transaction, Infinity).filter((column) =>
        visibleFields.has(column.name),
      )
    : transactionListColumns(info, transaction, Infinity).filter((column) =>
        defaultTransactionFields(info, transaction).includes(column.name),
      ),
);
const locked = $derived(new Set(lockedIds));
const documentParty = $derived(documentCounterpartyField(transaction));
let localSort = $state<DataTableSortRule>();
let sortedModel = $state<string>();
$effect.pre(() => {
  if (sortedModel !== model) {
    sortedModel = model;
    localSort = undefined;
  }
});
const activeSort = $derived(
  search ? search.sort : transaction ? browseSort : localSort,
);
const descending = $derived(activeSort?.direction === 'desc');
const sorted = $derived(
  search || browse
    ? rows
    : sortListRows(
        info,
        rows,
        activeSort && {
          field: activeSort.columnId,
          direction: activeSort.direction,
        },
        description.models,
        references,
        shellI18n.locale,
      ),
);
const lookup = $derived(indexReferences(references));
const methods = $derived(Object.entries(info.methods));
const base = $derived(modelHref(model));
const canUpdate = $derived(!picker && can(description, model, 'update'));
const canDelete = $derived(!picker && can(description, model, 'delete'));

const recordColumnId = '$record';
const actionsColumnId = '$actions';
const recordColumnWidth = 'clamp(8.25rem, 30cqi, 10rem)';
const tableColumns = $derived.by((): DataTableColumn<RecordRow>[] => {
  const fields: DataTableColumn<RecordRow>[] = columns.map((column, index) => ({
    id: column.name,
    label: column.label,
    minWidth: index === 0 ? recordColumnWidth : undefined,
    align: ['integer', 'number', 'money'].includes(column.def.type)
      ? 'right'
      : undefined,
    sortable: !search || sortableSearchFields.has(column.name),
  }));
  if (!fields.length)
    fields.push({
      id: recordColumnId,
      label: singularLabel(info.label),
      minWidth: recordColumnWidth,
    });
  if (
    picker ||
    ((canUpdate || canDelete) && rows.some(({ id }) => !locked.has(id)))
  ) {
    fields.push({
      id: actionsColumnId,
      label: shellT(ShellM['app_shell.record_list.actions']),
      role: 'action',
      width: '1%',
    });
  }
  return fields;
});
const initialTableState = createDataTableController().getState();
const tableState = $derived({
  ...initialTableState,
  columnPinning: tableColumns.some(({ id }) => id === actionsColumnId)
    ? [{ columnId: actionsColumnId, position: 'end' as const }]
    : [],
  sorting: activeSort ? [activeSort] : [],
  page: search?.page ?? 1,
  pageSize: search ? RECORD_SEARCH_PAGE_SIZE : null,
});
const sortedColumn = $derived(
  selectColumns(info, Infinity).find(
    (column) => column.name === activeSort?.columnId,
  ),
);
const tableCaption = $derived(
  `${info.label}, ${
    sortedColumn
      ? `${sortedColumn.label}, ${shellT(ShellM[descending ? 'app_shell.table.descending' : 'app_shell.table.ascending'])}`
      : shellT(ShellM['app_shell.record_list.newest_first'])
  }`,
);

function changeTable(next: DataTableViewState, command: DataTableCommand) {
  if (command.type === 'toggleSorting') {
    const requested = next.sorting.find(
      (rule) => rule.columnId === command.columnId,
    );
    if (search || transaction) onSearchViewChange?.(1, requested);
    else localSort = requested;
  } else if (search && command.type === 'setPage') {
    onSearchViewChange?.(next.page, search.sort);
  }
}

function recordHref(row: RecordRow) {
  if (picker) return prefilledNewHref(picker.model, picker.parentField, row.id);
  const href = `${base}/${encodeURIComponent(row.id)}`;
  return returnTo && returnTo !== base
    ? `${href}?returnTo=${encodeURIComponent(returnTo)}`
    : href;
}

const headerFields = $derived(transaction?.header);
const salePosting = $derived(description.salePosting?.sale.model === model);

function transactionHeading(field?: string) {
  const column = columns.find(({ name }) => name === field);
  if (!column) return undefined;
  const currency = column.def.money?.currency;
  return {
    id: column.name,
    label: currency ? `${column.label} · ${currency}` : column.label,
    sortable: !search || sortableSearchFields.has(column.name),
    kind:
      column.def.type === 'date'
        ? ('date' as const)
        : ['money', 'number', 'integer'].includes(column.def.type)
          ? ('number' as const)
          : ('text' as const),
  };
}

const partyHeading = $derived(transactionHeading(headerFields?.counterparty));
const dateHeading = $derived(transactionHeading(headerFields?.date));
const amountHeading = $derived(transactionHeading(headerFields?.total));
const extraColumns = $derived(
  columns.filter(
    ({ name }) =>
      ![
        headerFields?.counterparty,
        headerFields?.date,
        headerFields?.total,
      ].includes(name),
  ),
);
const extraHeadings = $derived(
  extraColumns.flatMap(({ name }) => {
    const heading = transactionHeading(name);
    return heading?.sortable ? [heading] : [];
  }),
);

function textFor(row: RecordRow, field?: string): string {
  if (!field || !Object.hasOwn(info.fields, field)) return '';
  const def = info.fields[field];
  if (field === documentParty) return counterpartyLabels[row.id] ?? '';
  if (
    field === headerFields?.counterparty &&
    def.ref &&
    !lookup[def.ref]?.[String(row[field])]
  )
    return '';
  return cellText(def, row[field], description.models, lookup);
}

const transactionRows = $derived.by(() => {
  if (!transaction || !headerFields) return [];
  const items = sorted.map((row) => {
    const title =
      textFor(row, partyHeading?.id) ||
      (documentParty && partyHeading
        ? textFor(row, headerFields.reference) || '—'
        : recordLabel(info, row));
    const date = dateHeading
      ? formatTransactionListDate(row[dateHeading.id], shellI18n.locale)
      : '';
    const amount = textFor(row, amountHeading?.id);
    const item = itemPreviews[row.id];
    const key = JSON.stringify([
      title,
      date,
      amount,
      item?.subject,
      item?.quantity,
      item?.unit,
    ]);
    return { row, title, date, amount, item, key };
  });
  const identities = new Map<string, number>();
  for (const { key } of items)
    identities.set(key, (identities.get(key) ?? 0) + 1);
  return items.map(({ row, title, date, amount, item, key }) => {
    const referenceField = headerFields.reference;
    const reference =
      !hideReference &&
      (columns.some(({ name }) => name === referenceField) ||
        (identities.get(key) ?? 0) > 1)
        ? textFor(row, referenceField)
        : '';
    const statusField = headerFields.status;
    const status = columns.some(({ name }) => name === statusField)
      ? textFor(row, statusField)
      : salePosting
        ? shellT(
            ShellM[
              locked.has(row.id)
                ? 'app_shell.sale.posted'
                : 'app_shell.transaction_detail.draft_sale'
            ],
          )
        : undefined;
    return {
      id: row.id,
      href: recordHref(row),
      title,
      date,
      amount: amount || (amountHeading ? '—' : ''),
      item,
      status,
      reference: reference !== title ? reference : undefined,
      details: extraColumns.flatMap(({ name, label }) => {
        if (name === referenceField || name === statusField) return [];
        const value = textFor(row, name);
        return value ? [{ label, value }] : [];
      }),
    };
  });
});

let target: RecordRow | null = $state(null);
let deleting = $state(false);
let deleteError = $state('');
let pending: PendingApproval | null = $state(null);

async function confirmDelete() {
  if (!target || deleting) return;
  deleting = true;
  deleteError = '';
  try {
    const { data } = await api.remove(model, target.id, description.mode);
    target = null;
    if (isPendingApproval(data)) {
      pending = data;
      await invalidate(DEPENDS.shell);
    } else {
      await invalidate(DEPENDS.records);
    }
  } catch (e) {
    deleteError =
      e instanceof ApiError
        ? e.message
        : ShellM['app_shell.record_list.could_not_delete'];
  } finally {
    deleting = false;
  }
}
</script>

{#snippet recordLink(row: RecordRow, text?: string)}
  {#if picker}
    {text || recordLabel(info, row)}
  {:else}
    <a class="smrt-app-shell__link smrt-record-list__identity" href={recordHref(row)} data-smrt-part="link">
      {text || recordLabel(info, row)}
    </a>
  {/if}
{/snippet}

{#snippet rowActions(row: RecordRow)}
  {#if picker}
    <Button variant="secondary" size="sm" href={recordHref(row)} data-smrt-part="trigger">
      {shellT(ShellM['app_shell.experience.choose_record'], { record: recordLabel(info, row) })}
    </Button>
  {:else if canUpdate && !locked.has(row.id)}
    {@const label = `${shellT(ShellM['app_shell.record_list.edit'])} ${recordLabel(info, row)}`}
    <Button variant="ghost" size="sm" href={recordHref(row)} aria-label={label} title={label} class="smrt-record-list__row-action" data-smrt-part="trigger">
      <Icon name="edit" size={18} />
    </Button>
  {/if}
  {#if canDelete && !locked.has(row.id)}
    {@const label = `${shellT(ShellM['app_shell.record_list.delete'])} ${recordLabel(info, row)}`}
    <Button
      variant="ghost"
      size="sm"
      class="smrt-record-list__row-action smrt-record-list__row-action--delete"
      aria-label={label}
      title={label}
      onclick={() => {
        deleteError = '';
        target = row;
      }}
      data-smrt-part="trigger"
    >
      <Icon name="trash" size={18} />
    </Button>
  {/if}
{/snippet}

{#if pending}
  <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="status" data-smrt-part="status">
    {shellT(ShellM["app_shell.record_list.waiting_for_your_approval"])} {pending.summary}{shellT(ShellM["app_shell.record_list.nothing_is_deleted_yet"])}
    <a class="smrt-app-shell__link" href="/approvals" data-smrt-part="link">{shellT(ShellM["app_shell.record_list.review_it_on_the_approvals_page"])}</a>.
  </p>
{/if}

{#if search && rows.length === 0}
  <p role="status" data-smrt-part="empty">{shellT(ShellM['app_shell.record_search.no_matches'])}</p>
{:else if rows.length === 0}
  <div class="smrt-app-shell__empty" data-smrt-part="empty">
    <p><strong>{shellT(ShellM['app_shell.record_list.empty'], { label: info.label })}</strong></p>
    {#if parentEntryOnly}
      <p class="smrt-app-shell__muted" data-smrt-part="description">{shellT(ShellM['app_shell.record_list.parent_entry'])}</p>
    {/if}
  </div>
{:else if transaction}
  <TransactionRows
    label={info.label}
    rows={transactionRows}
    party={partyHeading}
    date={dateHeading}
    amount={amountHeading}
    {extraHeadings}
    sort={activeSort}
    page={search?.page ?? browse?.page ?? 1}
    total={search?.total ?? browse?.total ?? rows.length}
    repeatedStatus={salePosting ? shellT(ShellM['app_shell.sale.posted']) : undefined}
    onchange={onSearchViewChange}
  />
{:else}
  <div class="smrt-record-list__table">
    <DataTable
      data={search ? rows : sorted}
      columns={tableColumns}
      rowKey="id"
      caption={tableCaption}
      sortable
      manualSorting
      manualPagination={Boolean(search)}
      totalRows={search?.total}
      sortClearable={false}
      state={tableState}
      onStateChange={changeTable}
    >
      {#snippet cell({ column, row })}
        {#if column.id === actionsColumnId}
          {#if picker || (!locked.has(row.id) && (canUpdate || canDelete))}
            <div class="smrt-record-list__row-actions" data-smrt-part="actions">
              {@render rowActions(row)}
            </div>
          {/if}
        {:else if column.id === recordColumnId}
          {@render recordLink(row)}
        {:else}
          {@const text = cellText(info.fields[column.id], row[column.id], description.models, lookup)}
          {#if column.id === columns[0]?.name}
            {@render recordLink(row, text)}
          {:else if column.align === 'right'}
            <span class="smrt-record-list__number">{text}</span>
          {:else}
            {text}
          {/if}
        {/if}
      {/snippet}
    </DataTable>
  </div>
{/if}

{#if !picker && methods.length}
  <section class="smrt-record-list__methods" aria-label={shellT(ShellM["app_shell.recordlist.actions_for_90b2bf"], { value1: info.label })} data-smrt-part="actions">
    <h2>{shellT(ShellM["app_shell.record_list.actions"])}</h2>
    {#each methods as [name, method] (name)}
      <MethodRunner target={description.mode} className={info.className} {name} {method} />
    {/each}
  </section>
{/if}

<ConfirmDialog
  open={target !== null}
  title={shellT(ShellM["app_shell.recordlist.delete_this_3eab72"], { value1: singularLabel(info.label).toLowerCase() })}
  confirmLabel={description.mode === 'draft' ? shellT(ShellM["app_shell.record_list.delete"]) : shellT(ShellM["app_shell.record_list.ask_to_delete"])}
  danger
  busy={deleting}
  error={localizeStoredMessage(deleteError,shellT)}
  onconfirm={confirmDelete}
  oncancel={() => (target = null)}
>
  <p>
    {#if description.mode === 'draft'}
      {shellT(ShellM["app_shell.record_list.delete"])} <strong>{target ? recordLabel(info, target) : ''}</strong> {shellT(ShellM["app_shell.record_list.from_the_draft_your_live_record_stays_unchanged"])}
    {:else}
      <strong>{target ? recordLabel(info, target) : ''}</strong> {shellT(ShellM["app_shell.record_list.will_not_be_deleted_right_away_the_request_goes_to_your_approvals_page_and_"])}
    {/if}
  </p>
</ConfirmDialog>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-record-list__table {
    container-type: inline-size;
  }

  .smrt-record-list__table :global([data-smrt-part='cell']),
  .smrt-record-list__table :global([data-smrt-part='sort']) {
    overflow-wrap: normal;
  }

  @container (max-width: 44rem) {
    .smrt-record-list__table :global([data-smrt-part='cell']) {
      padding-inline: var(--smrt-spacing-2);
    }
  }

  @container (max-width: 28rem) {
    .smrt-record-list__table :global([data-smrt-part='cell']) {
      padding-inline: var(--smrt-spacing-1);
    }
  }

  .smrt-record-list__row-actions {
    display: flex;
    gap: var(--smrt-spacing-xs);
  }

  .smrt-record-list__row-actions :global(.smrt-record-list__row-action) {
    min-inline-size: max(2.25rem, var(--smrt-control-target-min));
    min-block-size: max(2.25rem, var(--smrt-control-target-min));
    padding-inline: var(--smrt-spacing-xs);
  }

  .smrt-record-list__identity {
    overflow-wrap: anywhere;
  }

  .smrt-record-list__methods {
    margin-block-start: var(--smrt-spacing-xl, 1.5rem);
  }
  .smrt-record-list__table :global(caption[data-smrt-part='caption']) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-record-list__number {
    font-variant-numeric: tabular-nums;
  }

  .smrt-record-list__identity {
    color: var(--smrt-color-on-surface);
    font-weight: var(--smrt-typography-weight-semibold);
    text-decoration: none;
  }

  .smrt-record-list__identity:is(:hover, :focus-visible) {
    color: var(--smrt-color-primary);
    text-decoration: underline;
  }

  .smrt-record-list__row-actions :global(.smrt-record-list__row-action) {
    color: var(--smrt-color-on-surface);
  }

  .smrt-record-list__row-actions :global(.smrt-record-list__row-action--delete) {
    color: var(--smrt-color-on-surface-variant);
  }

  .smrt-record-list__row-actions :global(.smrt-record-list__row-action:is(:hover, :focus-visible)) {
    color: var(--smrt-color-primary);
  }

  .smrt-record-list__row-actions :global(.smrt-record-list__row-action--delete:is(:hover, :focus-visible)) {
    color: var(--smrt-color-error);
  }
}
</style>
