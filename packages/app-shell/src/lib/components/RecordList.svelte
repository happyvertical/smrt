<script lang="ts">
import {
  createDataTableController,
  DataTable,
  type DataTableColumn,
  type DataTableCommand,
  type DataTableSortRule,
  type DataTableViewState,
} from '@happyvertical/smrt-ui/data';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import type { AppExperienceTask } from '../../engine/definition.ts';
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
import { prefilledNewHref } from '#lib/ui/related.js';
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
  search?: { page: number; total: number; sort?: DataTableSortRule };
  picker?: Extract<AppExperienceTask, { kind: 'related' }> | null;
  onSearchViewChange?: (page: number, sort?: DataTableSortRule) => void;
}

let {
  model,
  description,
  rows,
  references = {},
  search,
  picker,
  onSearchViewChange,
}: Props = $props();

const info = $derived(description.models[model]);
const columns = $derived(selectColumns(info));
let sortField = $state<string | null>(null);
let descending = $state(false);
let sortedModel = $state<string | null>(null);
$effect.pre(() => {
  if (sortedModel !== model) {
    sortedModel = model;
    sortField = null;
    descending = false;
  }
});
const sorted = $derived.by(() => {
  const ordered = orderRows(info, rows);
  if (!sortField || !info.fields[sortField]) return ordered;
  const field = sortField;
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
function sort(name: string) {
  if (sortField === name) descending = !descending;
  else {
    sortField = name;
    descending = false;
  }
}
const lookup = $derived(indexReferences(references));
const methods = $derived(Object.entries(info.methods));
const base = $derived(modelHref(model));
const canCreate = $derived(!picker && can(description, model, 'create'));
const canUpdate = $derived(!picker && can(description, model, 'update'));
const canDelete = $derived(!picker && can(description, model, 'delete'));

const recordColumnId = '$record';
const actionsColumnId = '$actions';
const searchColumns = $derived.by((): DataTableColumn<RecordRow>[] => {
  const fields: DataTableColumn<RecordRow>[] = columns.map((column) => ({
    id: column.name,
    label: column.label,
    sortable: true,
  }));
  if (!fields.length)
    fields.push({ id: recordColumnId, label: singularLabel(info.label) });
  if (picker || canUpdate || canDelete) {
    fields.push({
      id: actionsColumnId,
      label: shellT(ShellM['app_shell.record_list.actions']),
      role: 'action',
    });
  }
  return fields;
});
const initialTableState = createDataTableController().getState();
const searchTableState = $derived({
  ...initialTableState,
  sorting: search?.sort ? [search.sort] : [],
  page: search?.page ?? 1,
  pageSize: RECORD_SEARCH_PAGE_SIZE,
});
const searchSortedColumn = $derived(
  columns.find((column) => column.name === search?.sort?.columnId),
);
const searchCaption = $derived(
  `${info.label}, ${
    searchSortedColumn
      ? `${searchSortedColumn.label}, ${shellT(ShellM[search?.sort?.direction === 'desc' ? 'app_shell.table.descending' : 'app_shell.table.ascending'])}`
      : shellT(ShellM['app_shell.record_list.newest_first'])
  }`,
);

function changeSearchTable(
  next: DataTableViewState,
  command: DataTableCommand,
) {
  if (command.type === 'toggleSorting') {
    const requested = next.sorting.find(
      (rule) => rule.columnId === command.columnId,
    );
    onSearchViewChange?.(1, requested);
  } else if (command.type === 'setPage') {
    onSearchViewChange?.(next.page, search?.sort);
  }
}

function recordHref(row: RecordRow) {
  return picker
    ? prefilledNewHref(picker.model, picker.parentField, row.id)
    : `${base}/${encodeURIComponent(row.id)}`;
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
    <a class="smrt-app-shell__link" href={recordHref(row)} data-smrt-part="link">
      {text || recordLabel(info, row)}
    </a>
  {/if}
{/snippet}

{#snippet rowActions(row: RecordRow)}
  {#if picker}
    <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={recordHref(row)} data-smrt-part="trigger">
      {shellT(ShellM['app_shell.experience.choose_record'], { record: recordLabel(info, row) })}
    </a>
  {:else if canUpdate}
  <a class="smrt-app-shell__btn smrt-app-shell__btn-small" href={recordHref(row)} data-smrt-part="trigger">
    {shellT(ShellM["app_shell.record_list.edit"])}<span class="smrt-record-list__sr-only" data-smrt-part="label"> {recordLabel(info, row)}</span>
  </a>
  {/if}
  {#if canDelete}
  <button
    type="button"
    class="smrt-app-shell__btn smrt-app-shell__btn-small smrt-app-shell__btn-danger"
    onclick={() => {
      deleteError = '';
      target = row;
    }} data-smrt-part="trigger"
  >
    {shellT(ShellM["app_shell.record_list.delete"])}<span class="smrt-record-list__sr-only" data-smrt-part="label"> {recordLabel(info, row)}</span>
  </button>
  {/if}
{/snippet}

{#if pending}
  <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="status" data-smrt-part="status">
    {shellT(ShellM["app_shell.record_list.waiting_for_your_approval"])} {pending.summary}{shellT(ShellM["app_shell.record_list.nothing_is_deleted_yet"])}
    <a class="smrt-app-shell__link" href="/approvals" data-smrt-part="link">{shellT(ShellM["app_shell.record_list.review_it_on_the_approvals_page"])}</a>.
  </p>
{/if}

{#if search}
  {#if rows.length === 0}
    <p role="status" data-smrt-part="empty">{shellT(ShellM['app_shell.record_search.no_matches'])}</p>
  {:else}
    <div class="smrt-record-search__table">
      <DataTable
        data={rows}
        columns={searchColumns}
        rowKey="id"
        caption={searchCaption}
        sortable
        manualSorting
        manualPagination
        totalRows={search.total}
        sortClearable={false}
        state={searchTableState}
        onStateChange={changeSearchTable}
      >
        {#snippet cell({ column, row })}
          {#if column.id === actionsColumnId}
            <div class="smrt-app-shell__row-actions" data-smrt-part="actions">
              {@render rowActions(row)}
            </div>
          {:else if column.id === recordColumnId}
            {@render recordLink(row)}
          {:else}
            {@const text = cellText(info.fields[column.id], row[column.id], description.models, lookup)}
            {#if column.id === columns[0]?.name}
              {@render recordLink(row, text)}
            {:else}
              {text}
            {/if}
          {/if}
        {/snippet}
      </DataTable>
    </div>
  {/if}
{:else if sorted.length === 0}
  <div class="smrt-app-shell__empty" data-smrt-part="empty">
    <p><strong>{shellT(ShellM["app_shell.record_list.empty"], { label: info.label })}</strong></p>
    {#if canCreate}
      <p class="smrt-app-shell__muted" data-smrt-part="description">{shellT(ShellM["app_shell.record_list.add_the_first_one_to_get_started"])}</p>
      <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="{base}/new" data-smrt-part="trigger">{shellT(ShellM["app_shell.record_list.new"])} {singularLabel(info.label).toLowerCase()}</a>
    {/if}
  </div>
{:else}
  <div class="smrt-app-shell__tablewrap" data-smrt-part="body">
    <table class="smrt-app-shell__table" data-smrt-part="table">
      <caption class="smrt-record-list__sr-only" data-smrt-part="label">{info.label}, {sortField ? `${columns.find((column) => column.name === sortField)?.label ?? sortField}, ${descending ? shellT(ShellM['app_shell.table.descending']) : shellT(ShellM['app_shell.table.ascending'])}` : shellT(ShellM["app_shell.record_list.newest_first"])}</caption>
      <thead>
        <tr>
          {#each columns as col (col.name)}<th scope="col" aria-sort={sortField === col.name ? descending ? 'descending' : 'ascending' : 'none'}><button class="smrt-app-shell__btn smrt-app-shell__btn-small" data-smrt-part="trigger" onclick={() => sort(col.name)}>{col.label}</button></th>{/each}
          <th scope="col" class="smrt-record-list__sr-only" data-smrt-part="label">{shellT(ShellM["app_shell.record_list.actions"])}</th>
        </tr>
      </thead>
      <tbody>
        {#each sorted as row (row.id)}
          <tr>
            {#each columns as col, c (col.name)}
              <td>
                {#if c === 0}
                  {@render recordLink(row, cellText(col.def, row[col.name], description.models, lookup))}
                {:else}
                  {cellText(col.def, row[col.name], description.models, lookup)}
                {/if}
              </td>
            {/each}
            {#if columns.length === 0}
              <td>{@render recordLink(row)}</td>
            {/if}
            <td class="smrt-app-shell__row-actions" data-smrt-part="actions">
              {@render rowActions(row)}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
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
  .smrt-record-search__table {
    margin-block-start: var(--smrt-spacing-lg, 1rem);
    overflow-wrap: normal;
  }

  .smrt-record-list__methods {
    margin-block-start: var(--smrt-spacing-xl, 1.5rem);
  }
  .smrt-record-list__sr-only,
  .smrt-record-search__table :global(caption[data-smrt-part='caption']) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@layer smrt.theme {
}
</style>
