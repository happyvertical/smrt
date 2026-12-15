<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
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
const { cellText, indexReferences, orderRows, selectColumns } = $derived(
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
  documentCounterpartyField,
  transactionListColumns,
} from '#lib/ui/transaction-list.js';
import type { Description, PendingApproval, RecordRow } from '#lib/ui/types.js';
import { invalidate } from '$app/navigation';
import ConfirmDialog from './ConfirmDialog.svelte';
import MethodRunner from './MethodRunner.svelte';

interface Props {
  model: string;
  description: Description;
  rows: RecordRow[];
  /** Records of referenced models, to show their labels. */
  references?: Record<string, RecordRow[]>;
  /** Authorized names for generated invoice and PO first cells. */
  counterpartyLabels?: Record<string, string>;
  search?: { page: number; total: number; sort?: DataTableSortRule };
  visibleFields?: ReadonlySet<string>;
  transaction?: TransactionBinding;
  browseSort?: DataTableSortRule;
  returnTo?: string;
  lockedIds?: string[];
  createLabel?: string;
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
  visibleFields,
  transaction,
  browseSort,
  returnTo,
  lockedIds = [],
  createLabel,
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
    : transactionListColumns(info, transaction),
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
const sorted = $derived.by(() => {
  const ordered = orderRows(info, rows);
  const field = activeSort?.columnId;
  if (!field || !info.fields[field]) return ordered;
  const def = info.fields[field];
  return ordered.sort((a, b) => {
    const x = a[field],
      y = b[field];
    const dateX =
      def.type === 'date' && x != null ? Date.parse(String(x)) : NaN;
    const dateY =
      def.type === 'date' && y != null ? Date.parse(String(y)) : NaN;
    const compared =
      x == null
        ? y == null
          ? 0
          : -1
        : y == null
          ? 1
          : Number.isFinite(dateX) && Number.isFinite(dateY)
            ? dateX - dateY
            : typeof x === 'number' && typeof y === 'number'
              ? x - y
              : cellText(def, x, description.models, lookup).localeCompare(
                  cellText(def, y, description.models, lookup),
                );
    return descending ? -compared : compared;
  });
});
const lookup = $derived(indexReferences(references));
const methods = $derived(Object.entries(info.methods));
const base = $derived(modelHref(model));
const canCreate = $derived(
  !picker &&
    can(description, model, 'create') &&
    (description.salePosting?.sale.model !== model ||
      (!description.staff && description.mode === 'live')),
);
const canUpdate = $derived(!picker && can(description, model, 'update'));
const canDelete = $derived(!picker && can(description, model, 'delete'));

const recordColumnId = '$record';
const actionsColumnId = '$actions';
const tableColumns = $derived.by((): DataTableColumn<RecordRow>[] => {
  const fields: DataTableColumn<RecordRow>[] = columns.map((column) => ({
    id: column.name,
    label: column.label,
    sortable: !search || sortableSearchFields.has(column.name),
    ...(transaction && {
      align: column.def.type === 'money' ? 'right' : 'left',
      className:
        transaction.header.counterparty === column.name
          ? 'smrt-record-list__counterparty'
          : column.def.type === 'date'
            ? 'smrt-record-list__date'
            : undefined,
    }),
  }));
  if (!fields.length)
    fields.push({ id: recordColumnId, label: singularLabel(info.label) });
  if (picker || canUpdate || canDelete || locked.size > 0) {
    fields.push({
      id: actionsColumnId,
      label: shellT(ShellM['app_shell.record_list.actions']),
      role: 'action',
    });
  }
  return fields;
});
const initialTableState = createDataTableController().getState();
const tableState = $derived({
  ...initialTableState,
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

let target: RecordRow | null = $state(null);
let deleting = $state(false);
let deleteError = $state('');
let pending: PendingApproval | null = $state(null);

async function confirmDelete() {
  if (!target) return;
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
    {@const reference = recordLabel(info, row)}
    <a class="smrt-app-shell__link" href={recordHref(row)} data-smrt-part="link">
      {text || reference}{#if transaction && text && reference !== text}<span class="smrt-record-list__sr-only">{' '}{reference}</span>{/if}
    </a>
  {/if}
{/snippet}

{#snippet rowActions(row: RecordRow)}
  {#if picker}
    <Button variant="secondary" size="sm" href={recordHref(row)} data-smrt-part="trigger">
      {shellT(ShellM['app_shell.experience.choose_record'], { record: recordLabel(info, row) })}
    </Button>
  {:else if locked.has(row.id) || canUpdate}
    <Button variant={transaction ? 'ghost' : 'secondary'} size="sm" href={recordHref(row)} data-smrt-part="trigger">
      {shellT(ShellM[locked.has(row.id) ? 'app_shell.record_list.view' : 'app_shell.record_list.edit'])}<span class="smrt-record-list__sr-only" data-smrt-part="label">{' '}{recordLabel(info, row)}</span>
    </Button>
  {/if}
  {#if canDelete && !locked.has(row.id)}
  <Button
    variant="danger"
    size="sm"
    onclick={() => {
      deleteError = '';
      target = row;
    }} data-smrt-part="trigger"
  >
    {shellT(ShellM['app_shell.record_list.delete'])}<span class="smrt-record-list__sr-only" data-smrt-part="label">{' '}{recordLabel(info, row)}</span>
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
    {#if canCreate}
      <p class="smrt-app-shell__muted" data-smrt-part="description">{shellT(ShellM['app_shell.record_list.add_the_first_one_to_get_started'])}</p>
      <Button href="{base}/new" data-smrt-part="trigger">{createLabel ?? `${shellT(ShellM['app_shell.record_list.new'])} ${singularLabel(info.label).toLowerCase()}`}</Button>
    {/if}
  </div>
{:else}
  <div class="smrt-record-list__table" class:smrt-record-list__transactions={Boolean(transaction)}>
    <DataTable
      data={search ? rows : sorted}
      columns={tableColumns}
      rowKey="id"
      caption={tableCaption}
      phoneLayout={transaction ? 'cards' : 'scroll'}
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
          {#if picker || locked.has(row.id) || canUpdate || canDelete}
            <div class="smrt-record-list__row-actions" data-smrt-part="actions">
              {@render rowActions(row)}
            </div>
          {/if}
        {:else if column.id === recordColumnId}
          {@render recordLink(row)}
        {:else}
          {@const text = column.id === documentParty
            ? (Object.hasOwn(counterpartyLabels, row.id) ? counterpartyLabels[row.id] : '—')
            : cellText(info.fields[column.id], row[column.id], description.models, lookup)}
          {#if column.id === columns[0]?.name}
            {@render recordLink(row, text)}
          {:else if transaction && info.fields[column.id].type === 'money'}
            <span class="smrt-record-list__amount">{text || '—'}</span>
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
  .smrt-record-list__table :global([data-smrt-part='cell']),
  .smrt-record-list__table :global([data-smrt-part='sort']) {
    overflow-wrap: normal;
  }

  .smrt-record-list__transactions {
    container: smrt-transaction-list / inline-size;
  }

  .smrt-record-list__transactions :global([data-smrt-part='cell']),
  .smrt-record-list__transactions :global([data-smrt-part='sort']) {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .smrt-record-list__amount {
    white-space: nowrap;
  }

  @media (max-width: 48rem) {
    /* Keep the existing sort buttons visible and focusable above the cards. */
    .smrt-record-list__transactions :global(.smrt-data-table__head) {
      display: block;
      position: static;
      width: auto;
      height: auto;
      overflow: visible;
      clip-path: none;
      clip: auto;
      white-space: normal;
    }

    .smrt-record-list__transactions :global(.smrt-data-table__row--header) {
      display: flex;
      flex-wrap: wrap;
    }

    .smrt-record-list__transactions :global([data-smrt-part='sort']) {
      min-block-size: max(2.75rem, var(--smrt-touch-target-min, 0rem));
      min-inline-size: max(2.75rem, var(--smrt-touch-target-min, 0rem));
    }

    .smrt-record-list__transactions :global(th:not(.smrt-data-table__cell--sortable)) {
      position: absolute;
      inline-size: 0;
      block-size: 0;
      overflow: hidden;
      clip-path: inset(50%);
    }

    .smrt-record-list__transactions :global(tbody .smrt-data-table__row) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: var(--smrt-spacing-sm);
    }

    .smrt-record-list__transactions :global(td.smrt-record-list__counterparty),
    .smrt-record-list__transactions :global(td:has([data-smrt-part='actions'])) {
      grid-column: 1 / -1;
    }

    .smrt-record-list__transactions :global(td:has([data-smrt-part='actions'])::before) {
      display: none;
    }
  }

  @container smrt-transaction-list (width > 36rem) {
    .smrt-record-list__transactions :global(.smrt-record-list__date),
    .smrt-record-list__transactions :global(th[data-column-id='$actions']),
    .smrt-record-list__transactions .smrt-record-list__row-actions :global([data-smrt-part='trigger']) {
      white-space: nowrap;
      overflow-wrap: normal;
    }
  }

  /* A desktop shell sidebar can leave a phone-sized list. Reuse the existing
     table rows, sort controls, and card labels for that content width. */
  @media (width > 48rem) {
    @container smrt-transaction-list (max-width: 36rem) {
      .smrt-record-list__transactions :global(.smrt-data-table__container--phone-cards) {
        overflow: visible;
      }

      .smrt-record-list__transactions :global(.smrt-data-table__overflow-cue) {
        display: none;
      }

      .smrt-record-list__transactions :global(:is(table, thead, tbody, td)) {
        display: block;
      }

      .smrt-record-list__transactions :global(.smrt-data-table__row--header) {
        display: flex;
        flex-wrap: wrap;
        height: auto;
        gap: var(--smrt-spacing-sm);
        padding-inline: var(--smrt-spacing-md);
      }

      .smrt-record-list__transactions :global(th) {
        padding: 0;
      }

      .smrt-record-list__transactions :global(th:not(.smrt-data-table__cell--sortable)) {
        position: absolute;
        inline-size: 0;
        block-size: 0;
        overflow: hidden;
        clip-path: inset(50%);
      }

      .smrt-record-list__transactions :global([data-smrt-part='sort']) {
        min-block-size: max(2.75rem, var(--smrt-touch-target-min, 0rem));
        min-inline-size: max(2.75rem, var(--smrt-touch-target-min, 0rem));
      }

      .smrt-record-list__transactions :global(tbody .smrt-data-table__row) {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        height: auto;
        gap: var(--smrt-spacing-xs) var(--smrt-spacing-sm);
        padding: var(--smrt-spacing-md);
      }

      .smrt-record-list__transactions :global(td) {
        padding: 0;
      }

      .smrt-record-list__transactions :global(td:empty) {
        display: none;
      }

      .smrt-record-list__transactions :global(td.smrt-record-list__counterparty),
      .smrt-record-list__transactions :global(td:has([data-smrt-part='actions'])) {
        grid-column: 1 / -1;
      }

      .smrt-record-list__transactions :global(td[data-label]:not(:has([data-smrt-part='actions']))::before) {
        display: block;
        content: attr(data-label);
        content: attr(data-label) / '';
      }
    }
  }

  .smrt-record-list__row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-xs);
  }

  .smrt-record-list__methods {
    margin-block-start: var(--smrt-spacing-xl, 1.5rem);
  }
  .smrt-record-list__sr-only,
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
  @media (width > 48rem) {
    @container smrt-transaction-list (max-width: 36rem) {
      .smrt-record-list__transactions :global(tbody .smrt-data-table__row) {
        border-block-end: var(--smrt-hairline);
      }

      .smrt-record-list__transactions :global(td) {
        border: 0;
      }

      .smrt-record-list__transactions :global(td[data-label]:not(:has([data-smrt-part='actions']))::before) {
        color: var(--smrt-color-on-surface-variant);
        font-size: var(--smrt-typography-label-small-size);
        font-weight: var(--smrt-typography-weight-medium);
      }
    }
  }

  .smrt-record-list__amount {
    font-variant-numeric: tabular-nums;
  }
}
</style>
