<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import { onMount, untrack } from 'svelte';
import {
  createDataTableConformanceRows,
  dataTableConformanceColumns,
  dataTableConformanceRows,
  dataTableConformanceScenarios,
} from '../../components/data/__fixtures__/DataTableConformanceFixture.js';
import DataTable from '../../components/data/DataTable.svelte';
import { createDataTableController } from '../../components/data/DataTableController.js';
import type {
  DataTableColumn,
  DataTableStructuralRow,
} from '../../components/data/types.js';
import Toggle from '../../components/forms/Toggle.svelte';
import Badge from '../../components/ui/Badge.svelte';
import Button from '../../components/ui/Button.svelte';

interface WorkspaceUser {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  lastSeen: string;
}

interface ReportLine {
  id: string;
  account: string;
  actual: number;
  forecast: number;
  variance: number;
  status: string;
  action: string;
}

const users: WorkspaceUser[] = [
  {
    id: 'user-ada',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'Admin',
    status: 'Active',
    lastSeen: '2 min ago',
  },
  {
    id: 'user-grace',
    name: 'Grace Hopper',
    email: 'grace@example.com',
    role: 'Editor',
    status: 'Active',
    lastSeen: '18 min ago',
  },
  {
    id: 'user-alan',
    name: 'Alan Turing',
    email: 'alan@example.com',
    role: 'Viewer',
    status: 'Pending',
    lastSeen: 'Yesterday',
  },
  {
    id: 'user-margaret',
    name: 'Margaret Hamilton',
    email: 'margaret@example.com',
    role: 'Editor',
    status: 'Active',
    lastSeen: 'Yesterday',
  },
  {
    id: 'user-katherine',
    name: 'Katherine Johnson',
    email: 'katherine@example.com',
    role: 'Viewer',
    status: 'Inactive',
    lastSeen: '4 days ago',
  },
];

const columns: DataTableColumn<WorkspaceUser>[] = $derived([
  {
    id: 'name',
    label: t(P['ui.playground.name']),
    sortable: true,
    minWidth: '10rem',
  },
  {
    id: 'email',
    label: t(P['ui.playground.email']),
    sortable: true,
    minWidth: '13rem',
  },
  { id: 'role', label: t(P['ui.playground.role']), sortable: true },
  { id: 'status', label: t(P['ui.playground.status']), sortable: true },
  {
    id: 'lastSeen',
    label: t(P['ui.playground.last_seen']),
    sortable: true,
    align: 'right',
  },
]);

const reportRows: ReportLine[] = [
  {
    id: 'revenue',
    account: 'Subscription revenue',
    actual: 182400,
    forecast: 176000,
    variance: 6400,
    status: 'On track',
    action: 'Review',
  },
  {
    id: 'services',
    account: 'Professional services',
    actual: 48300,
    forecast: 52000,
    variance: -3700,
    status: 'Watch',
    action: 'Review',
  },
];

const reportColumns: DataTableColumn<ReportLine>[] = $derived([
  {
    id: 'account',
    label: t(P['ui.playground.account']),
    headerPath: [{ id: 'dimension', label: t(P['ui.playground.dimensions']) }],
    minWidth: '13rem',
    resizable: true,
  },
  {
    id: 'actual',
    label: t(P['ui.playground.actual']),
    headerPath: [
      { id: 'performance', label: t(P['ui.playground.performance']) },
    ],
    align: 'right',
    resizable: true,
  },
  {
    id: 'forecast',
    label: t(P['ui.playground.forecast']),
    headerPath: [
      { id: 'performance', label: t(P['ui.playground.performance']) },
    ],
    align: 'right',
    resizable: true,
  },
  {
    id: 'variance',
    label: t(P['ui.playground.variance']),
    headerPath: [
      { id: 'performance', label: t(P['ui.playground.performance']) },
    ],
    align: 'right',
  },
  {
    id: 'status',
    label: t(P['ui.playground.status']),
    role: 'status',
    responsive: { keepVisible: true, priority: 10 },
  },
  {
    id: 'action',
    label: t(P['ui.playground.action']),
    role: 'action',
    responsive: { keepVisible: true, priority: 10 },
  },
]);

const reportStructuralRows: DataTableStructuralRow<ReportLine>[] = $derived([
  {
    id: 'forecast-subtotal',
    kind: 'subtotal',
    label: t(P['ui.playground.current_forecast']),
    values: { actual: 230700, forecast: 228000, variance: 2700 },
  },
  {
    id: 'forecast-total',
    kind: 'footer',
    label: t(P['ui.playground.all_accounts']),
    values: { actual: 230700, forecast: 228000, variance: 2700 },
  },
]);

let loading = $state(false);
let dense = $state(false);
const tableController = createDataTableController({
  columnIds: untrack(() => columns.map((column) => column.id)),
  initialState: { pageSize: 3 },
});
const reportController = createDataTableController({
  columnIds: untrack(() => reportColumns.map((column) => column.id)),
  initialState: {
    columnOrder: untrack(() => reportColumns.map((column) => column.id)),
    columnWidths: [
      { columnId: 'account', width: 240 },
      { columnId: 'actual', width: 112 },
      { columnId: 'forecast', width: 112 },
    ],
    columnPinning: [
      { columnId: 'account', position: 'start' },
      { columnId: 'action', position: 'end' },
    ],
  },
});
const manualController = createDataTableController({
  columnIds: dataTableConformanceColumns.map((column) => column.id),
  modes: { filtering: 'manual', sorting: 'manual', pagination: 'manual' },
  initialState: { page: 2, pageSize: 25 },
});
const virtualRows = createDataTableConformanceRows(120);
const conformanceColumnLabels = $derived(
  new Map([
    ['account', t(P['ui.playground.account'])],
    ['team', t(P['ui.playground.team'])],
    ['actual', t(P['ui.playground.actual'])],
    ['forecast', t(P['ui.playground.forecast'])],
    ['variance', t(P['ui.playground.variance'])],
    ['status', t(P['ui.playground.status'])],
    ['action', t(P['ui.playground.action'])],
  ]),
);
const conformanceGroupLabels = $derived(
  new Map([
    ['dimensions', t(P['ui.playground.dimensions'])],
    ['performance', t(P['ui.playground.performance'])],
  ]),
);
const conformanceColumns = $derived(
  dataTableConformanceColumns.map((column) => ({
    ...column,
    label: conformanceColumnLabels.get(column.id) ?? column.label,
    headerPath: column.headerPath?.map((header) => ({
      ...header,
      label: conformanceGroupLabels.get(header.id) ?? header.label,
    })),
  })),
);
const virtualColumns = $derived(conformanceColumns.slice(0, 2));
const virtualization = { rowHeight: 32, viewportHeight: 176, overscan: 3 };
const manualQueryCommands = new Set([
  'setSearch',
  'setFilters',
  'setSorting',
  'toggleSorting',
  'setPage',
  'setPageSize',
]);
let tableState = $state(tableController.getState());
let manualState = $state(manualController.getState());
let manualLifecycle = $state<'ready' | 'refreshing' | 'stale' | 'error'>(
  'ready',
);
let manualQueryRevision = $state(1);
const manualQueryFingerprint = $derived(
  JSON.stringify({
    search: manualState.search,
    filters: manualState.filters,
    sorting: manualState.sorting,
    page: manualState.page,
    pageSize: manualState.pageSize,
  }),
);

onMount(() => {
  const unsubscribeTable = tableController.subscribe((transition) => {
    tableState = transition.next.state;
  });
  const unsubscribeManual = manualController.subscribe((transition) => {
    manualState = transition.next.state;
    if (
      transition.command &&
      manualQueryCommands.has(transition.command.type)
    ) {
      manualQueryRevision += 1;
      manualLifecycle = 'refreshing';
    }
  });
  return () => {
    unsubscribeTable();
    unsubscribeManual();
  };
});

function clearSelection() {
  tableController.dispatch({ type: 'setSelectedRows', rowIds: [] });
}

function toggleActiveFilter() {
  tableController.dispatch({
    type: 'setFilters',
    filters: tableState.filters.length
      ? []
      : [{ columnId: 'status', operator: 'equals', value: 'Active' }],
  });
}

function restoreReportLayout() {
  reportController.replaceState({
    ...reportController.getState(),
    columnOrder: reportColumns.map((column) => column.id),
    columnVisibility: reportColumns.map((column) => ({
      columnId: column.id,
      visible: true,
    })),
    columnWidths: [
      { columnId: 'account', width: 240 },
      { columnId: 'actual', width: 112 },
      { columnId: 'forecast', width: 112 },
    ],
    columnPinning: [
      { columnId: 'account', position: 'start' },
      { columnId: 'action', position: 'end' },
    ],
  });
}

function showStaleManualResult() {
  manualQueryRevision += 1;
  manualLifecycle = 'stale';
}

function resolveManualQuery() {
  manualLifecycle = 'ready';
}

function retryManualQuery() {
  manualLifecycle = 'refreshing';
  manualQueryRevision += 1;
}

function showManualFailure() {
  manualLifecycle = 'error';
}

function toggleManualFilter() {
  manualController.dispatch({
    type: 'setFilters',
    filters: manualState.filters.length
      ? []
      : [{ columnId: 'status', operator: 'equals', value: 'On track' }],
  });
}

function selectAllMatching() {
  manualController.dispatch({
    type: 'selectAllMatching',
    queryFingerprint: manualQueryFingerprint,
    queryRevision: `revision-${manualQueryRevision}`,
    expectedCount: 120,
  });
}
const scenarioMessages = {
  'semantic-interaction':
    P[
      'ui.playground.semantic_interaction_caption_rowkey_selection_keyboard_row_actions'
    ],
  'manual-query':
    P[
      'ui.playground.manual_query_ownership_modes_totalrows_query_revision_allmatching_selection'
    ],
  'async-lifecycle':
    P[
      'ui.playground.async_lifecycle_loading_refreshing_stale_partial_results_retry'
    ],
  'responsive-overflow':
    P[
      'ui.playground.responsive_overflow_responsive_metadata_named_overflow_region_keyboard_scroll'
    ],
  'report-layout':
    P[
      'ui.playground.report_layout_grouped_headers_structural_rows_widths_pinning'
    ],
  'scale-virtualization':
    P[
      'ui.playground.scale_and_virtualization_rowkey_virtual_body_stable_focus_footer_reachability'
    ],
};
</script>

<div class="smrt-data-table-preview__root" data-smrt-component="DataTablePreview">
  <div class="smrt-data-table-preview__header" data-smrt-part="header">
    <div>
      <p class="smrt-data-table-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.interactive_data'])}</p>
      <h4>{t(P['ui.playground.workspace_users'])}</h4>
      <p class="smrt-data-table-preview__supporting" data-smrt-part="description">{t(P['ui.playground.sort_columns_select_rows_and_toggle_the_loading_or_dense_states'])}</p>
    </div>
    <div class="smrt-data-table-preview__summary" data-smrt-part="meta" aria-live="polite">
      <Badge variant={tableState.selectedRowIds.length > 0 ? 'primary' : 'default'}>
        {t(P['ui.playground.count_selected'], { count: tableState.selectedRowIds.length })}
      </Badge>
      <Button
        variant="ghost"
        size="sm"
        disabled={tableState.selectedRowIds.length === 0}
        onclick={clearSelection}
      >{t(P['ui.playground.clear'])}</Button>
    </div>
  </div>

  <div class="smrt-data-table-preview__table-controls" data-smrt-part="row" aria-label={t(P['ui.playground.table_display_controls'])}>
    <Toggle label={t(P['ui.playground.dense_rows'])} size="sm" bind:checked={dense} />
    <Toggle label={t(P['ui.playground.loading_state'])} size="sm" bind:checked={loading} />
    <Button variant="ghost" size="sm" onclick={toggleActiveFilter}>
      {tableState.filters.length ? t(P['ui.playground.clear_active_filter']) : t(P['ui.playground.show_active'])}
    </Button>
    <span>
      {t(P['ui.playground.sort_sorting'], { sorting: tableState.sorting.length ? tableState.sorting.map((rule) => t(rule.direction === 'asc' ? P['ui.playground.column_ascending'] : P['ui.playground.column_descending'], { column: columns.find((column) => column.id === rule.columnId)?.label ?? rule.columnId }) ).join(', ') : t(P['ui.playground.none']) })}
    </span>
  </div>

  <div class="smrt-data-table-preview__table-frame" data-smrt-part="body">
    <DataTable
      data={users}
      {columns}
      rowKey="id"
      selectable
      sortable
      striped
      hoverable
      stickyHeader
      {loading}
      {dense}
      controller={tableController}
      caption={t(P['ui.playground.workspace_users'])}
    />
  </div>

  <section class="smrt-data-table-preview__report-fixture" data-smrt-part="cell" aria-labelledby="report-fixture-title">
    <div class="smrt-data-table-preview__report-fixture-header" data-smrt-part="header">
      <div>
        <p class="smrt-data-table-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.report_structure'])}</p>
        <h4 id="report-fixture-title">{t(P['ui.playground.forecast_report'])}</h4>
        <p class="smrt-data-table-preview__supporting" data-smrt-part="description">{t(P['ui.playground.grouped_headers_structural_totals_restored_widths_and_pinned_status_action_columns'])}</p>
      </div>
      <Button variant="ghost" size="sm" onclick={restoreReportLayout}>{t(P['ui.playground.restore_saved_layout'])}</Button>
    </div>
    <div class="smrt-data-table-preview__table-frame" data-smrt-part="body">
      <DataTable
        data={reportRows}
        columns={reportColumns}
        rowKey="id"
        structuralRows={reportStructuralRows}
        controller={reportController}
        caption={t(P['ui.playground.forecast_report'])}
        hoverable
        stickyHeader
      />
    </div>
  </section>

  <section class="smrt-data-table-preview__manual-fixture" data-smrt-part="cell" aria-labelledby="manual-fixture-title">
    <div class="smrt-data-table-preview__report-fixture-header" data-smrt-part="header">
      <div>
        <p class="smrt-data-table-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.manual_query_and_async_states'])}</p>
        <h4 id="manual-fixture-title">{t(P['ui.playground.server_owned_results'])}</h4>
        <p class="smrt-data-table-preview__supporting" data-smrt-part="description">{t(P['ui.playground.supplied_rows_remain_usable_through_refresh_stale_and_error_states_the_caller_owns_query_revisions_a'])}</p>
      </div>
      <Badge variant={manualLifecycle === 'error' ? 'error' : 'default'}>
        {t(P['ui.playground.revision_revision'], { revision: manualQueryRevision })}
      </Badge>
    </div>
    <div class="smrt-data-table-preview__table-controls" data-smrt-part="row" aria-label={t(P['ui.playground.manual_query_controls'])}>
      <Button variant="ghost" size="sm" onclick={showStaleManualResult}>{t(P['ui.playground.show_stale_result'])}</Button>
      <Button variant="ghost" size="sm" onclick={resolveManualQuery}>{t(P['ui.playground.accept_newer_result'])}</Button>
      <Button variant="ghost" size="sm" onclick={showManualFailure}>{t(P['ui.playground.show_failure'])}</Button>
      <Button variant="ghost" size="sm" onclick={toggleManualFilter}>
        {manualState.filters.length ? t(P['ui.playground.clear_manual_filter']) : t(P['ui.playground.request_manual_filter'])}
      </Button>
      <Button variant="ghost" size="sm" onclick={selectAllMatching}>{t(P['ui.playground.select_all_120_matching'])}</Button>
      {#if manualState.selection.scope === 'allMatching'}
        <span>{t(P['ui.playground.all_matching_selection_is_bound_to_revision'], { revision: manualState.selection.queryRevision })}</span>
      {/if}
    </div>
    <div class="smrt-data-table-preview__table-frame" data-smrt-part="body">
      <DataTable
        data={dataTableConformanceRows}
        columns={conformanceColumns}
        rowKey="id"
        selectable
        controller={manualController}
        sortable
        totalRows={120}
        refreshing={manualLifecycle === 'refreshing'}
        stale={manualLifecycle === 'stale'}
        partialResults={manualLifecycle === 'stale'}
        error={manualLifecycle === 'error' ? t(P['ui.playground.the_query_failed_retry_to_request_the_current_revision']) : null}
        onRetry={retryManualQuery}
        caption={t(P['ui.playground.manual_workspace_report'])}
        stickyHeader
      />
    </div>
  </section>

  <section class="smrt-data-table-preview__scale-fixture" data-smrt-part="cell" aria-labelledby="scale-fixture-title">
    <div>
      <p class="smrt-data-table-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.scale_boundary'])}</p>
      <h4 id="scale-fixture-title">{t(P['ui.playground.virtualized_result_window'])}</h4>
      <p class="smrt-data-table-preview__supporting" data-smrt-part="description">{t(P['ui.playground.a_fixed_height_keyboard_scrollable_body_renders_a_stable_row_key_window_while_its_semantic_header_re'])}</p>
    </div>
    <div class="smrt-data-table-preview__table-frame smrt-data-table-preview__table-frame-virtual" data-smrt-part="body">
      <DataTable
        data={virtualRows}
        columns={virtualColumns}
        rowKey="id"
        {virtualization}
        caption={t(P['ui.playground.virtual_workspace_report'])}
        striped
        stickyHeader
      />
    </div>
  </section>

  <section class="smrt-data-table-preview__coverage-fixture" data-smrt-part="cell" aria-labelledby="coverage-fixture-title">
    <div>
      <p class="smrt-data-table-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.release_conformance'])}</p>
      <h4 id="coverage-fixture-title">{t(P['ui.playground.every_supported_datatable_surface'])}</h4>
    </div>
    <ul>
      {#each dataTableConformanceScenarios as scenario}
        {@const copy = t(scenarioMessages[scenario.id])}
        {@const separator = copy.search(/[:：]/)}
        <li>{#if separator > 0}<strong>{copy.slice(0, separator + 1)}</strong>{copy.slice(separator + 1)}{:else}{copy}{/if}</li>
      {/each}
    </ul>
  </section>

  <div class="smrt-data-table-preview__empty-state" data-smrt-part="cell">
    <div>
      <strong>{t(P['ui.playground.empty_state'])}</strong>
      <span>{t(P['ui.playground.the_same_columns_with_no_records'])}</span>
    </div>
    <div class="smrt-data-table-preview__table-frame" data-smrt-part="body">
      <DataTable
        data={[]}
        columns={columns.slice(0, 3)}
        rowKey="id"
        dense
        caption={t(P['ui.playground.empty_workspace_users'])}
      />
    </div>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-data-table-preview__root {
    display: grid;
    gap: var(--smrt-spacing-5);
  }
  .smrt-data-table-preview__header,
  .smrt-data-table-preview__summary,
  .smrt-data-table-preview__table-controls,
  .smrt-data-table-preview__empty-state > div:first-child {
    display: flex;
    align-items: center;
  }
  .smrt-data-table-preview__header {
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
    padding-bottom: var(--smrt-spacing-4);
  }
  h4,
  p {
    margin: 0;
  }
  .smrt-data-table-preview__eyebrow {
    margin-bottom: var(--smrt-spacing-1);
  }
  .smrt-data-table-preview__supporting {
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-data-table-preview__summary,
  .smrt-data-table-preview__table-controls {
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
  }
  .smrt-data-table-preview__table-controls {
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
  }
  .smrt-data-table-preview__table-controls > span {
    margin-left: auto;
  }
  .smrt-data-table-preview__table-frame {
    overflow: auto;
    max-width: 100%;
  }
  .smrt-data-table-preview__empty-state {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding-top: var(--smrt-spacing-4);
  }
  .smrt-data-table-preview__report-fixture {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding-top: var(--smrt-spacing-4);
  }
  .smrt-data-table-preview__manual-fixture,
  .smrt-data-table-preview__scale-fixture,
  .smrt-data-table-preview__coverage-fixture {
    display: grid;
    gap: var(--smrt-spacing-3);
    padding-top: var(--smrt-spacing-4);
  }
  .smrt-data-table-preview__table-frame-virtual {
    max-height: 20rem;
  }
  .smrt-data-table-preview__coverage-fixture ul {
    display: grid;
    gap: var(--smrt-spacing-2);
    padding: 0;
    margin: 0;
    list-style: none;
  }
  .smrt-data-table-preview__report-fixture-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
  }
  .smrt-data-table-preview__empty-state > div:first-child {
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
  }
  @media (max-width: 760px) {
    .smrt-data-table-preview__header,
    .smrt-data-table-preview__report-fixture-header,
    .smrt-data-table-preview__empty-state > div:first-child {
      align-items: flex-start;
      flex-direction: column;
    }
    .smrt-data-table-preview__table-controls > span {
      width: 100%;
      margin-left: 0;
    }
  }
}

@layer smrt.theme {
  .smrt-data-table-preview__root {
    color: var(--smrt-color-on-surface);
  }
  .smrt-data-table-preview__header {
    border-bottom: var(--smrt-hairline);
  }
  h4 {
    font: var(--smrt-typography-headline-small-font);
  }
  .smrt-data-table-preview__eyebrow {
    color: var(--smrt-color-primary);
    font: var(--smrt-typography-label-small-font);
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .smrt-data-table-preview__supporting {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-medium-font);
  }
  .smrt-data-table-preview__table-controls {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface-container-low);
  }
  .smrt-data-table-preview__table-controls > span {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-small-font);
  }
  .smrt-data-table-preview__table-frame {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-data-table-preview__empty-state {
    border-top: var(--smrt-hairline);
  }
  .smrt-data-table-preview__report-fixture {
    border-top: var(--smrt-hairline);
  }
  .smrt-data-table-preview__manual-fixture,
  .smrt-data-table-preview__scale-fixture,
  .smrt-data-table-preview__coverage-fixture {
    border-top: var(--smrt-hairline);
  }
  .smrt-data-table-preview__coverage-fixture ul {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-small-font);
  }
  .smrt-data-table-preview__coverage-fixture strong {
    color: var(--smrt-color-on-surface);
  }
  .smrt-data-table-preview__empty-state span {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-small-font);
  }
}

</style>
