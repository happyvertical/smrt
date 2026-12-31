<script lang="ts" generics="T">
/**
 * DataTable - A flexible, accessible data table component
 *
 * Features:
 * - Sortable columns with custom sort functions
 * - Row selection (single and multi-select)
 * - Custom cell and header renderers via Snippets
 * - Loading and empty states
 * - Responsive with sticky header option
 * - Material 3 styling with theme token support
 */

import { onDestroy, type Snippet, tick, untrack } from 'svelte';
import { M } from '../../i18n/strings.js';
import Trans from '../../i18n/Trans.svelte';
import { useI18n } from '../../i18n/use-i18n.js';
import Pagination from '../ui/Pagination.svelte';
import {
  compareDataTableRowIds,
  createDataTableController,
  type DataTableCommand,
  type DataTableController,
  type DataTableFilter,
  type DataTableModes,
  type DataTableRowId,
  type DataTableSelection,
  type DataTableSnapshot,
  type DataTableViewState,
  type DataTableViewStateInput,
  dataTableRowIdKey,
} from './DataTableController.js';
import { resolveDataTableRows } from './DataTableIdentity.js';
import {
  type DataTableResolvedColumn,
  resolveDataTableLayout,
} from './DataTableLayout.js';
import { responsiveColumns } from './DataTableResponsive.js';
import {
  buildDataTableSummaryRow,
  isNumericSummary,
} from './DataTableSummaries.js';
import {
  maximumDataTableVirtualScrollTop,
  resolveDataTableVirtualWindow,
  scrollTopForDataTableRow,
} from './DataTableVirtualization.js';
import type {
  DataSurfaceJsonValue,
  DataSurfaceSelectionReference,
} from './data-surface.js';
import { normalizeDataSurfaceDescriptor } from './data-surface.js';
import { dataTableCommandFromDataSurfaceCommand } from './data-table-surface.js';
import type {
  DataTableColumn,
  DataTableDataSurfaceOptions,
  DataTableProps,
  DataTableStructuralRow,
  SortState,
} from './types.js';
import { defaultSort, getNestedValue } from './types.js';

const i18n = useI18n();
const { t } = i18n;

interface ExtendedProps<T> extends DataTableProps<T> {
  /** Global cell renderer - takes precedence over column.cell */
  cell?: Snippet<
    [{ column: DataTableColumn<T>; row: T; value: unknown; index: number }]
  >;
}

let {
  data = [],
  columns: declaredColumns = [],
  rowKey,
  agentAddressable = false,
  selectable = false,
  selected = $bindable(new Set<string | number>()),
  onSelectionChange,
  onRowClick,
  rowLabel,
  sortable = false,
  sort = $bindable({ columnId: null, direction: null }),
  onSortChange,
  sortClearable = true,
  manualSorting = false,
  filterFn,
  page = $bindable(1),
  pageSize,
  manualPagination = false,
  virtualization,
  totalRows,
  onPageChange,
  expanded = $bindable(new Set<string | number>()),
  onExpandedChange,
  canExpand,
  expandedContent,
  toolbar,
  footer,
  structuralRows = [],
  summaries,
  summaryLabel,
  visibleColumnIds,
  loading = false,
  refreshing = false,
  stale = false,
  partialResults = false,
  error = null,
  onRetry,
  empty,
  rowClass,
  size = 'md',
  density,
  responsiveMode = 'scroll',
  responsiveBreakpoint = 800,
  responsiveColumnMinWidth = 160,
  striped = false,
  hoverable = true,
  stickyHeader = false,
  phoneLayout = 'scroll',
  caption,
  dense = false,
  cell,
  controller,
  state: controlledState,
  initialState,
  onStateChange,
  modes,
  dataSurface,
}: ExtendedProps<T> = $props();

const dataTableId = $props.id();

// A `sum` / `avg` summary marks a numeric column: right-aligned unless the
// column says otherwise, so figures and their total line up.
const columns = $derived(
  summaries
    ? declaredColumns.map((column) =>
        column.align === undefined && isNumericSummary(summaries[column.id])
          ? { ...column, align: 'right' as const }
          : column,
      )
    : declaredColumns,
);

function legacyModes(): DataTableModes {
  return {
    filtering: modes?.filtering ?? 'local',
    sorting: modes?.sorting ?? (manualSorting ? 'manual' : 'local'),
    pagination: modes?.pagination ?? (manualPagination ? 'manual' : 'local'),
  };
}

function legacyViewState(): Partial<DataTableViewState> {
  const next: Partial<DataTableViewState> = {
    sorting:
      sort.columnId && sort.direction
        ? [{ columnId: sort.columnId, direction: sort.direction }]
        : [],
    page,
    pageSize: pageSize ?? null,
    selectedRowIds: [...selected],
    expandedRowIds: [...expanded],
  };
  if (visibleColumnIds) {
    next.columnVisibility = columns.map((column) => ({
      columnId: column.id,
      visible: visibleColumnIds.has(column.id),
    }));
  }
  return next;
}

function mergedLegacyState(): Omit<DataTableViewState, 'selection'> {
  const { selection: _selection, ...current } = localController.getState();
  return { ...current, ...legacyViewState() };
}

const localController = createDataTableController({
  modes: legacyModes(),
  onStateChange: (next, command) => onStateChange?.(next, command),
});

let controllerSnapshot = $state<DataTableSnapshot>(localController.snapshot());
let measuredColumnWidths = $state<Record<string, number>>({});
let publishedLegacySignature: string | undefined;
let localControllerInitialized = false;
let hasHorizontalOverflow = $state(false);
let canScrollLeft = $state(false);
let canScrollRight = $state(false);
let surfaceHighlighted = $state(false);

interface DataTableSurfaceRegistration<T> {
  surface: DataTableDataSurfaceOptions;
  registry: DataTableDataSurfaceOptions['registry'];
  descriptorSignature: string;
  tableBindingSignature: string;
  controller: DataTableController;
  columns: DataTableColumn<T>[];
  rowKey: DataTableProps<T>['rowKey'];
  visibleColumnIds: Set<string> | undefined;
  cleanup: () => void;
}

let surfaceRegistration: DataTableSurfaceRegistration<T> | undefined;

function activeController(): DataTableController {
  return controller ?? localController;
}

function legacySignature(): string {
  const legacy = legacyViewState();
  return JSON.stringify({
    sorting: legacy.sorting,
    page: legacy.page,
    pageSize: legacy.pageSize,
    columnVisibility: legacy.columnVisibility,
    selectedRowIds: [...(legacy.selectedRowIds ?? [])].sort(),
    expandedRowIds: [...(legacy.expandedRowIds ?? [])].sort(),
  });
}

function legacySort(next: DataTableViewState): SortState {
  const rule = next.sorting[0];
  return rule
    ? { columnId: rule.columnId, direction: rule.direction }
    : { columnId: null, direction: null };
}

function publishLegacyState(
  next: DataTableViewState,
  command: DataTableCommand,
  previous: DataTableViewState,
) {
  const nextSort = legacySort(next);
  const previousSort = legacySort(previous);
  sort = nextSort;
  page = next.page;
  selected = new Set(next.selectedRowIds);
  expanded = new Set(next.expandedRowIds);
  publishedLegacySignature = legacySignature();

  if (
    nextSort.columnId !== previousSort.columnId ||
    nextSort.direction !== previousSort.direction
  ) {
    onSortChange?.(nextSort);
  }
  if (
    JSON.stringify(next.selectedRowIds) !==
    JSON.stringify(previous.selectedRowIds)
  ) {
    onSelectionChange?.(new Set(next.selectedRowIds));
  }
  if (
    JSON.stringify(next.expandedRowIds) !==
    JSON.stringify(previous.expandedRowIds)
  ) {
    onExpandedChange?.(new Set(next.expandedRowIds));
  }
  if (next.page !== previous.page) onPageChange?.(next.page);
  void command;
}

$effect(() => {
  if (controller) return;

  localController.setControlled(controlledState !== undefined);
  localController.setModes(legacyModes());
  const columnIds = columns.map((column) => column.id);
  const hiddenColumnIds = columns
    .filter(
      (column) =>
        column.hidden ||
        (visibleColumnIds !== undefined && !visibleColumnIds.has(column.id)),
    )
    .map((column) => column.id);

  if (!localControllerInitialized) {
    localControllerInitialized = true;
    const nextState: DataTableViewStateInput = controlledState ?? {
      ...mergedLegacyState(),
      ...initialState,
    };
    localController.replaceState(nextState);
    localController.setColumnIds(columnIds, hiddenColumnIds);
    return;
  }

  localController.setColumnIds(columnIds, hiddenColumnIds);

  if (controlledState !== undefined) {
    localController.replaceState(controlledState);
    return;
  }

  const signature = legacySignature();
  if (signature === publishedLegacySignature) {
    publishedLegacySignature = undefined;
    return;
  }
  localController.replaceState(mergedLegacyState());
});

$effect(() => {
  const current = activeController();
  current.setColumnIds(
    columns.map((column) => column.id),
    columns
      .filter(
        (column) =>
          column.hidden ||
          (visibleColumnIds !== undefined && !visibleColumnIds.has(column.id)),
      )
      .map((column) => column.id),
  );
  controllerSnapshot = current.snapshot();
  return current.subscribe((transition) => {
    controllerSnapshot = transition.next;
    if (
      current === localController &&
      controlledState === undefined &&
      transition.command
    ) {
      publishLegacyState(
        transition.next.state,
        transition.command,
        transition.previous.state,
      );
    }
  });
});

const tableState = $derived(controllerSnapshot.state);
const tableModes = $derived(controllerSnapshot.modes);
const constrainedLayoutState = $derived.by(() => ({
  ...tableState,
  columnWidths: tableState.columnWidths.map((entry) => {
    const column = columns.find((candidate) => candidate.id === entry.columnId);
    return column
      ? { ...entry, width: clampedColumnWidth(column, entry.width) }
      : entry;
  }),
}));
const requiresStableRowIdentity = $derived(
  selectable ||
    Boolean(expandedContent) ||
    agentAddressable ||
    tableModes.filtering === 'manual' ||
    tableModes.sorting === 'manual' ||
    tableModes.pagination === 'manual' ||
    Boolean(virtualization),
);
const sourceRows = $derived.by(() =>
  resolveDataTableRows(data, rowKey, {
    requireStableIdentity: requiresStableRowIdentity,
  }),
);

function dispatch(command: DataTableCommand) {
  activeController().dispatch(command);
}

function assertSurfaceDescriptorMatchesTable(
  surface: DataTableDataSurfaceOptions,
  tableColumns: DataTableColumn<T>[],
  tableRowKey: DataTableProps<T>['rowKey'],
  tableVisibleColumnIds: Set<string> | undefined,
) {
  if (typeof tableRowKey !== 'string') {
    throw new Error(
      'DataTable requires a string rowKey for mounted data surfaces',
    );
  }
  const tableController = activeController();
  const columnState = new Map(
    tableController
      .getState()
      .columnVisibility.map((entry) => [entry.columnId, entry.visible]),
  );
  for (const descriptorColumn of surface.descriptor.columns) {
    if (descriptorColumn.id === surface.descriptor.rowKey) continue;
    const column = tableColumns.find(
      (candidate) => candidate.id === descriptorColumn.id,
    );
    if (
      !column ||
      column.hidden ||
      tableVisibleColumnIds?.has(column.id) === false ||
      columnState.get(column.id) === false
    ) {
      throw new Error(
        `DataSurface descriptor exposes a non-visible DataTable column: ${descriptorColumn.id}`,
      );
    }
  }
  if (surface.descriptor.rowKey !== tableRowKey) {
    throw new Error(
      'DataSurface descriptor rowKey must match the DataTable rowKey',
    );
  }
}

function descriptorColumnAllows(
  surface: DataTableDataSurfaceOptions,
  tableColumns: DataTableColumn<T>[],
  columnId: string,
  capability?: 'filter' | 'sort',
): boolean {
  const descriptorColumn = surface.descriptor.columns.find(
    (column) => column.id === columnId,
  );
  const tableColumn = tableColumns.find((column) => column.id === columnId);
  if (!descriptorColumn || !tableColumn) return false;
  if (!descriptorColumn.capabilities.includes('read')) return false;
  return capability === undefined
    ? true
    : descriptorColumn.capabilities.includes(capability);
}

function descriptorAllowsTableCommand(
  surface: DataTableDataSurfaceOptions,
  tableColumns: DataTableColumn<T>[],
  command: DataTableCommand,
): boolean {
  switch (command.type) {
    case 'setFilters':
      return command.filters.every((filter) => {
        const column = tableColumns.find(
          (candidate) => candidate.id === filter.columnId,
        );
        return (
          column?.filterable !== false &&
          descriptorColumnAllows(
            surface,
            tableColumns,
            filter.columnId,
            'filter',
          )
        );
      });
    case 'setSorting':
      return command.sorting.every((sortRule) => {
        const column = tableColumns.find(
          (candidate) => candidate.id === sortRule.columnId,
        );
        return (
          column?.sortable === true &&
          descriptorColumnAllows(
            surface,
            tableColumns,
            sortRule.columnId,
            'sort',
          )
        );
      });
    case 'toggleSorting': {
      const column = tableColumns.find(
        (candidate) => candidate.id === command.columnId,
      );
      return (
        column?.sortable === true &&
        descriptorColumnAllows(surface, tableColumns, command.columnId, 'sort')
      );
    }
    case 'setColumnOrder':
      return command.columnIds.every((columnId) =>
        descriptorColumnAllows(surface, tableColumns, columnId),
      );
    case 'setColumnVisibility':
      return command.columns.every((column) =>
        descriptorColumnAllows(surface, tableColumns, column.columnId),
      );
    default:
      return true;
  }
}

function dataSurfaceSelection(
  selection: DataTableSelection,
): DataSurfaceSelectionReference | null {
  if (selection.scope === 'page') return { scope: 'current-page' };
  if (selection.scope === 'allMatching') {
    return {
      scope: 'all-matching',
      queryFingerprint: selection.queryFingerprint,
    };
  }
  return selection.rowIds.length > 0
    ? { scope: 'explicit-ids', rowIds: selection.rowIds }
    : null;
}

function preservesDeclaredVisibleColumns(
  surface: DataTableDataSurfaceOptions,
  visibility: DataTableViewState['columnVisibility'],
): boolean {
  const requested = new Map(
    visibility.map((column) => [column.columnId, column.visible]),
  );
  return surface.descriptor.columns
    .filter((column) => column.id !== surface.descriptor.rowKey)
    .every((column) => requested.get(column.id) === true);
}

function preservesDeclaredVisibleColumnsForCommand(
  surface: DataTableDataSurfaceOptions,
  command: DataTableCommand,
): boolean {
  return command.type !== 'setColumnVisibility'
    ? true
    : preservesDeclaredVisibleColumns(surface, command.columns);
}

$effect(() => {
  const surface = dataSurface;
  const surfaceController = activeController();
  if (!surface) {
    surfaceRegistration?.cleanup();
    surfaceRegistration = undefined;
    return;
  }
  assertSurfaceDescriptorMatchesTable(
    surface,
    columns,
    rowKey,
    visibleColumnIds,
  );
  const descriptorSignature = JSON.stringify(
    normalizeDataSurfaceDescriptor(surface.descriptor),
  );
  const tableBindingSignature = JSON.stringify({
    rowKey,
    visibleColumnIds: visibleColumnIds ? [...visibleColumnIds].sort() : null,
    columns: columns.map((column) => ({
      id: column.id,
      hidden: column.hidden === true,
      sortable: column.sortable === true,
      filterable: column.filterable !== false,
    })),
  });
  if (
    surfaceRegistration?.registry === surface.registry &&
    surfaceRegistration.descriptorSignature === descriptorSignature &&
    surfaceRegistration.tableBindingSignature === tableBindingSignature &&
    surfaceRegistration.controller === surfaceController
  ) {
    surfaceRegistration.surface = surface;
    surfaceRegistration.columns = columns;
    surfaceRegistration.rowKey = rowKey;
    surfaceRegistration.visibleColumnIds = visibleColumnIds;
    return;
  }
  surfaceRegistration?.cleanup();
  surfaceRegistration = undefined;
  const registration: DataTableSurfaceRegistration<T> = {
    surface,
    registry: surface.registry,
    descriptorSignature,
    tableBindingSignature,
    controller: surfaceController,
    columns,
    rowKey,
    visibleColumnIds,
    cleanup: () => {},
  };
  const cleanup = untrack(() => {
    let revision = 0;
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;
    let restoringInvalidVisibility = false;
    const unsubscribe = surfaceController.subscribe((transition) => {
      if (
        !restoringInvalidVisibility &&
        !preservesDeclaredVisibleColumns(
          registration.surface,
          transition.next.state.columnVisibility,
        )
      ) {
        restoringInvalidVisibility = true;
        try {
          surfaceController.replaceState(transition.previous.state);
        } finally {
          restoringInvalidVisibility = false;
        }
        return;
      }
      if (transition.changed) revision += 1;
    });
    const unregister = surface.registry.register({
      descriptor: registration.surface.descriptor,
      getSnapshot: () => {
        const snapshot = surfaceController.snapshot();
        return {
          revision,
          state: { table: snapshot as unknown as DataSurfaceJsonValue },
          selection: dataSurfaceSelection(snapshot.state.selection),
        };
      },
      execute: async (command) => {
        const tableCommand = dataTableCommandFromDataSurfaceCommand(command);
        if (tableCommand) {
          if (
            !descriptorAllowsTableCommand(
              registration.surface,
              registration.columns,
              tableCommand,
            ) ||
            !preservesDeclaredVisibleColumnsForCommand(
              registration.surface,
              tableCommand,
            )
          ) {
            return { ok: false };
          }
          const transition = surfaceController.dispatch(tableCommand);
          if (surfaceController.isControlled() && transition.changed) {
            const settled = await registration.surface.applyControlledState?.(
              transition.next.state,
              tableCommand,
            );
            if (settled) surfaceController.replaceState(settled);
            if (
              JSON.stringify(surfaceController.getState()) !==
              JSON.stringify(transition.next.state)
            ) {
              return { ok: false };
            }
          }
          return;
        }
        switch (command.controlId) {
          case 'focus':
            tableContainer?.focus();
            return;
          case 'reveal':
            tableContainer?.scrollIntoView({ block: 'nearest' });
            return;
          case 'highlight':
            surfaceHighlighted = true;
            if (highlightTimer) clearTimeout(highlightTimer);
            highlightTimer = setTimeout(() => {
              surfaceHighlighted = false;
            }, 1_000);
            return;
          case 'refresh':
            if (!registration.surface.onRefresh) return { ok: false };
            await registration.surface.onRefresh();
            return;
          case 'retry':
            if (!registration.surface.onRetry) return { ok: false };
            await registration.surface.onRetry();
            return;
          default:
            return { ok: false };
        }
      },
    });
    return () => {
      if (highlightTimer) clearTimeout(highlightTimer);
      unsubscribe();
      unregister();
    };
  });
  registration.cleanup = cleanup;
  surfaceRegistration = registration;
});

onDestroy(() => surfaceRegistration?.cleanup());

function handleSort(column: DataTableColumn<T>, event: MouseEvent) {
  if (!sortable || !column.sortable) return;
  dispatch({
    type: 'toggleSorting',
    columnId: column.id,
    multi: event.shiftKey,
    ...(column.sortFirstDirection
      ? { firstDirection: column.sortFirstDirection }
      : {}),
    ...(sortClearable ? {} : { clearable: false }),
  });
}

function usesAutomaticSortButton(column: DataTableColumn<T>): boolean {
  return (
    sortable && column.sortable === true && column.headerSortMode !== 'manual'
  );
}

function sortActionLabel(column: DataTableColumn<T>): string {
  const columnSort = tableState.sorting.find(
    (sort) => sort.columnId === column.id,
  );
  const first = column.sortFirstDirection === 'desc' ? 'desc' : 'asc';
  const next = !columnSort
    ? first
    : !sortClearable
      ? columnSort.direction === 'asc'
        ? 'desc'
        : 'asc'
      : columnSort.direction === first
        ? first === 'asc'
          ? 'desc'
          : 'asc'
        : null;
  if (next === 'asc') {
    return t(M['ui.data_table.sort_ascending'], { column: column.label });
  }
  if (next === 'desc') {
    return t(M['ui.data_table.sort_descending'], { column: column.label });
  }
  return t(M['ui.data_table.clear_sort'], { column: column.label });
}

function handleRowSelect(key: DataTableRowId, event: Event) {
  event.stopPropagation();
  dispatch({ type: 'toggleRowSelection', rowId: key });
}

function handleSelectAll() {
  if (tableState.selection.scope === 'allMatching') {
    dispatch({
      type: 'setSelection',
      selection: { scope: 'explicit', rowIds: [] },
    });
    return;
  }
  const selectedIds = new Set(tableState.selectedRowIds);
  const visibleIds = displayRows.map(({ rowId }) => rowId);
  if (tableState.selection.scope === 'page') {
    dispatch({
      type: 'setPageSelection',
      rowIds: allSelected ? [] : visibleIds,
    });
    return;
  }
  if (allSelected) {
    for (const key of visibleIds) selectedIds.delete(key);
  } else {
    for (const key of visibleIds) selectedIds.add(key);
  }
  dispatch({ type: 'setSelectedRows', rowIds: [...selectedIds] });
}

function handleExpanded(key: DataTableRowId, event: Event) {
  event.stopPropagation();
  dispatch({ type: 'toggleRowExpansion', rowId: key });
}

function handlePageChange(next: number) {
  dispatch({ type: 'setPage', page: next });
}

// Handle row click
function handleRowClick(row: T, index: number) {
  onRowClick?.(row, index);
}

function getRowLabel(row: T, index: number): string {
  return (
    rowLabel?.(row, index) ??
    t(M['ui.data_table.row_number'], {
      number: virtualRowOffset + index + 1,
    })
  );
}

function expansionContentId(key: DataTableRowId): string {
  return `${dataTableId}-expanded-${encodeURIComponent(dataTableRowIdKey(key))}`;
}

function isNestedInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'a, button, input, select, textarea, label, summary, [contenteditable="true"], [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"]',
    ) !== null
  );
}

function handleRowActivation(event: MouseEvent, row: T, index: number) {
  if (isNestedInteractiveTarget(event.target)) return;
  handleRowClick(row, index);
}

function handleRowKeydown(event: KeyboardEvent, row: T, index: number) {
  if (
    !onRowClick ||
    isNestedInteractiveTarget(event.target) ||
    (event.key !== 'Enter' && event.key !== ' ')
  ) {
    return;
  }
  event.preventDefault();
  handleRowClick(row, index);
}

function updateOverflowState() {
  const container = tableContainer;
  if (!container) return;

  containerWidth = container.clientWidth;
  const maxScrollLeft = Math.max(
    0,
    container.scrollWidth - container.clientWidth,
  );
  hasHorizontalOverflow = maxScrollLeft > 1;
  canScrollLeft = hasHorizontalOverflow && container.scrollLeft > 1;
  canScrollRight =
    hasHorizontalOverflow && container.scrollLeft < maxScrollLeft - 1;
}

function handleOverflowKeydown(event: KeyboardEvent) {
  const container = tableContainer;
  if (!container || !hasHorizontalOverflow || event.target !== container) {
    return;
  }

  const maxScrollLeft = Math.max(
    0,
    container.scrollWidth - container.clientWidth,
  );
  const scrollStep = Math.max(Math.floor(container.clientWidth * 0.8), 40);
  let nextScrollLeft: number | undefined;

  switch (event.key) {
    case 'ArrowLeft':
      nextScrollLeft = container.scrollLeft - scrollStep;
      break;
    case 'ArrowRight':
      nextScrollLeft = container.scrollLeft + scrollStep;
      break;
    case 'Home':
      nextScrollLeft = 0;
      break;
    case 'End':
      nextScrollLeft = maxScrollLeft;
      break;
  }

  if (nextScrollLeft === undefined) return;

  const clampedScrollLeft = Math.max(
    0,
    Math.min(maxScrollLeft, nextScrollLeft),
  );
  if (clampedScrollLeft === container.scrollLeft) return;

  event.preventDefault();
  container.scrollLeft = clampedScrollLeft;
  updateOverflowState();
}

// Action to set indeterminate state (can't be set via HTML attribute)
function setIndeterminate(node: HTMLInputElement, value: boolean) {
  node.indeterminate = value;
  return {
    update(newValue: boolean) {
      node.indeterminate = newValue;
    },
  };
}

let containerWidth = $state(0);
const isNarrow = $derived(
  responsiveMode === 'hide-columns' &&
    containerWidth > 0 &&
    containerWidth <=
      (Number.isFinite(responsiveBreakpoint) && responsiveBreakpoint > 0
        ? responsiveBreakpoint
        : 800),
);
const declaredLayout = $derived(
  resolveDataTableLayout(columns, constrainedLayoutState, measuredColumnWidths),
);
const dataTableLayout = $derived(
  isNarrow
    ? resolveDataTableLayout(
        responsiveColumns(
          declaredLayout.columns.map((entry) => entry.column),
          containerWidth - (selectable ? 48 : 0) - (expandedContent ? 48 : 0),
          responsiveColumnMinWidth,
        ),
        { ...constrainedLayoutState, columnWidths: [], columnPinning: [] },
      )
    : declaredLayout,
);
const visibleColumns = $derived(dataTableLayout.columns);
const dataBodyStructuralRows = $derived(
  structuralRows.filter((row) => row.kind !== 'footer'),
);
const summaryRow = $derived.by(() =>
  buildDataTableSummaryRow(
    filteredRows.map(({ row }) => row),
    visibleColumns.map((entry) => entry.column),
    summaries,
    {
      id: `${dataTableId}-summary`,
      label: summaryLabel ?? t(M['ui.data_table.total']),
      locale: i18n.locale,
    },
  ),
);
const footerStructuralRows = $derived([
  ...structuralRows.filter((row) => row.kind === 'footer'),
  ...(summaryRow ? [summaryRow] : []),
]);
const structuralRowCount = $derived(
  dataBodyStructuralRows.length +
    footerStructuralRows.length +
    (footer ? 1 : 0),
);
const headerRowCount = $derived(dataTableLayout.headerRows.length);

function sameFilterValue(value: unknown, expected: unknown): boolean {
  return Object.is(value, expected);
}

function textValue(value: unknown): string {
  return String(value ?? '').toLowerCase();
}

function compareFilterValues(left: unknown, right: unknown): number {
  const leftValue = left instanceof Date ? left.getTime() : left;
  const rightValue = right instanceof Date ? right.getTime() : right;
  if (typeof leftValue === 'number' && typeof rightValue === 'number')
    return leftValue - rightValue;
  const a = String(leftValue ?? '');
  const b = String(rightValue ?? '');
  return a < b ? -1 : a > b ? 1 : 0;
}

function matchesFilter(
  row: T,
  column: DataTableColumn<T>,
  filter: DataTableFilter,
): boolean {
  if (column.filterable === false) return true;
  const value = getCellValue(row, column);
  if (column.filterFn) return column.filterFn(row, value, filter);
  const expected = filter.value;
  const valueText = textValue(value);
  const expectedText = textValue(expected);
  switch (filter.operator) {
    case 'equals':
      return sameFilterValue(value, expected);
    case 'notEquals':
      return !sameFilterValue(value, expected);
    case 'contains':
      return valueText.includes(expectedText);
    case 'notContains':
      return !valueText.includes(expectedText);
    case 'startsWith':
      return valueText.startsWith(expectedText);
    case 'endsWith':
      return valueText.endsWith(expectedText);
    case 'in':
      return (
        Array.isArray(expected) &&
        expected.some((entry) => sameFilterValue(value, entry))
      );
    case 'notIn':
      return (
        Array.isArray(expected) &&
        !expected.some((entry) => sameFilterValue(value, entry))
      );
    case 'gt':
      return compareFilterValues(value, expected) > 0;
    case 'gte':
      return compareFilterValues(value, expected) >= 0;
    case 'lt':
      return compareFilterValues(value, expected) < 0;
    case 'lte':
      return compareFilterValues(value, expected) <= 0;
    case 'isNull':
      return value == null;
    case 'isNotNull':
      return value != null;
  }
}

const filteredRows = $derived.by(() => {
  if (tableModes.filtering === 'manual') return sourceRows;
  const search = tableState.search.toLowerCase();
  return sourceRows.filter(({ row, sourceIndex }) => {
    if (filterFn && !filterFn(row, sourceIndex)) return false;
    if (
      search &&
      !columns.some(
        (column) =>
          column.searchable !== false &&
          textValue(getCellValue(row, column)).includes(search),
      )
    ) {
      return false;
    }
    return tableState.filters.every((filter) => {
      const column = columns.find(
        (candidate) => candidate.id === filter.columnId,
      );
      return Boolean(column && matchesFilter(row, column, filter));
    });
  });
});

const sortedRows = $derived.by(() => {
  if (tableModes.sorting === 'manual' || tableState.sorting.length === 0)
    return filteredRows;
  return filteredRows.slice().sort((left, right) => {
    for (const rule of tableState.sorting) {
      const column = columns.find(
        (candidate) => candidate.id === rule.columnId,
      );
      if (!column) continue;
      const result = column.sortFn
        ? column.sortFn(left.row, right.row, rule.direction)
        : defaultSort(
            left.row,
            right.row,
            String(column.accessor ?? column.id),
            rule.direction,
          );
      if (result !== 0) return result;
    }
    return rowKey
      ? compareDataTableRowIds(left.rowId, right.rowId)
      : left.sourceIndex - right.sourceIndex;
  });
});

const totalRowCount = $derived(
  tableModes.pagination === 'manual' ? totalRows : sortedRows.length,
);
const totalPages = $derived(
  tableState.pageSize
    ? totalRowCount === undefined
      ? null
      : Math.max(1, Math.ceil(totalRowCount / tableState.pageSize))
    : 1,
);
const displayRows = $derived.by(() => {
  if (!tableState.pageSize || tableModes.pagination === 'manual')
    return sortedRows;
  const start = (tableState.page - 1) * tableState.pageSize;
  return sortedRows.slice(start, start + tableState.pageSize);
});

let tableContainer: HTMLDivElement | undefined = $state();
let tableCaption: HTMLTableCaptionElement | undefined = $state();
let tableHead: HTMLTableSectionElement | undefined = $state();
let tableBody: HTMLTableSectionElement | undefined = $state();
let tableStructuralBody: HTMLTableSectionElement | undefined = $state();
let tableFooter: HTMLTableSectionElement | undefined = $state();
let virtualScrollTop = $state(0);
let virtualStructuralHeight = $state(0);
let virtualCaptionHeight = $state(0);
let virtualFooterHeight = $state(0);

// SSR and the first client render do not know the viewport. Start with
// natural-height rows when cards are enabled, then window the wide table.
let wideCardViewport = $state(false);
$effect(() => {
  if (
    !virtualization ||
    phoneLayout !== 'cards' ||
    typeof window.matchMedia !== 'function'
  ) {
    wideCardViewport = false;
    return;
  }
  const query = window.matchMedia('(max-width: 48rem)');
  wideCardViewport = !query.matches;
  const onChange = (event: MediaQueryListEvent) => {
    wideCardViewport = !event.matches;
    if (event.matches) virtualScrollTop = 0;
  };
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
});

const variableRowHeight = $derived(
  Boolean(expandedContent) || (phoneLayout === 'cards' && !wideCardViewport),
);
const virtualizedBody = $derived(Boolean(virtualization) && !variableRowHeight);

const virtualizationWindow = $derived.by(() =>
  resolveDataTableVirtualWindow({
    options: virtualization,
    rowCount: displayRows.length,
    scrollTop: virtualization?.scrollTop ?? virtualScrollTop,
    hasVariableRowHeight: variableRowHeight,
    headerRowCount,
    summaryRowCount: structuralRowCount,
  }),
);
const renderedRows = $derived.by(() =>
  displayRows.slice(
    virtualizationWindow.startIndex,
    virtualizationWindow.endIndex,
  ),
);
const virtualRowCount = $derived(totalRowCount ?? displayRows.length);
const virtualRowOffset = $derived(
  tableModes.pagination === 'manual' && tableState.pageSize
    ? (tableState.page - 1) * tableState.pageSize
    : 0,
);
const virtualContainerHeight = $derived(
  virtualizedBody && virtualization
    ? virtualization.viewportHeight + virtualStructuralHeight
    : undefined,
);

function clampVirtualScrollTop(nextScrollTop: number): number {
  if (!virtualization) return 0;
  const maximum = Math.max(
    0,
    maximumDataTableVirtualScrollTop(
      displayRows.length,
      virtualization,
      virtualFooterHeight,
    ),
  );
  return Math.min(Math.max(0, nextScrollTop), maximum);
}

function setVirtualScrollTop(nextScrollTop: number, notify = false) {
  if (!virtualization || !tableContainer || !virtualizedBody) return;
  const clampedScrollTop = clampVirtualScrollTop(nextScrollTop);
  tableContainer.scrollTop = clampedScrollTop;
  virtualScrollTop = clampedScrollTop;
  if (notify) virtualization.onScrollTopChange?.(clampedScrollTop);
}

function handleTableScroll(event: Event) {
  if (!virtualizationWindow.enabled) return;
  const nextScrollTop = (event.currentTarget as HTMLDivElement).scrollTop;
  const clampedScrollTop = clampVirtualScrollTop(nextScrollTop);
  virtualScrollTop = clampedScrollTop;
  virtualization?.onScrollTopChange?.(clampedScrollTop);
}

function handleVirtualizationKeydown(event: KeyboardEvent) {
  if (!virtualizationWindow.enabled || !virtualization || !tableContainer)
    return;
  const pageStep = Math.max(
    virtualization.rowHeight,
    virtualization.viewportHeight - virtualization.rowHeight,
  );
  const currentScrollTop = tableContainer.scrollTop;
  const nextScrollTop =
    event.key === 'ArrowDown'
      ? currentScrollTop + virtualization.rowHeight
      : event.key === 'ArrowUp'
        ? currentScrollTop - virtualization.rowHeight
        : event.key === 'PageDown'
          ? currentScrollTop + pageStep
          : event.key === 'PageUp'
            ? currentScrollTop - pageStep
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? Number.POSITIVE_INFINITY
                : undefined;
  if (nextScrollTop === undefined) return;
  event.preventDefault();
  setVirtualScrollTop(nextScrollTop, true);
}

function handleRowFocus(rowId: DataTableRowId) {
  virtualization?.onFocusedRowIdChange?.(rowId);
}

$effect(() => {
  if (!virtualizedBody || !tableContainer) return;
  const controlledScrollTop = virtualization?.scrollTop;
  if (controlledScrollTop !== undefined) {
    setVirtualScrollTop(controlledScrollTop);
  }
});

$effect(() => {
  if (!virtualizedBody || !virtualization || !tableContainer) return;
  const focusRowId = virtualization.focusedRowId;
  const focusIndex =
    focusRowId == null
      ? -1
      : displayRows.findIndex(({ rowId }) => rowId === focusRowId);
  if (focusIndex < 0 || focusRowId == null) return;
  const nextScrollTop = scrollTopForDataTableRow(
    focusIndex,
    displayRows.length,
    virtualization,
    tableContainer.scrollTop,
  );
  setVirtualScrollTop(nextScrollTop, virtualization.scrollTop !== undefined);
  const focusContainer = tableContainer;
  void tick().then(() => {
    const focusedRow = Array.from(
      focusContainer.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]'),
    ).find((row) => row.dataset.rowId === dataTableRowIdKey(focusRowId));
    focusedRow?.focus({ preventScroll: true });
  });
});

$effect(() => {
  if (!virtualizedBody || !tableBody) {
    virtualStructuralHeight = 0;
    virtualCaptionHeight = 0;
    virtualFooterHeight = 0;
    return;
  }

  const body = tableBody;
  const captionElement = tableCaption;
  const head = tableHead;
  const structuralBody = tableStructuralBody;
  const footerElement = tableFooter;
  const measureStructure = () => {
    virtualStructuralHeight = body.offsetTop;
    virtualCaptionHeight = captionElement?.offsetHeight ?? 0;
    virtualFooterHeight =
      (structuralBody?.offsetHeight ?? 0) + (footerElement?.offsetHeight ?? 0);
  };
  measureStructure();
  if (typeof ResizeObserver === 'undefined') return;

  const observer = new ResizeObserver(measureStructure);
  if (captionElement) observer.observe(captionElement);
  if (head) observer.observe(head);
  if (structuralBody) observer.observe(structuralBody);
  if (footerElement) observer.observe(footerElement);
  return () => observer.disconnect();
});

$effect(() => {
  const total = totalRows;
  if (total === undefined) return;
  if (tableModes.pagination !== 'manual') {
    throw new TypeError(
      'DataTable totalRows is only valid when pagination mode is manual',
    );
  }
  if (!Number.isFinite(total) || !Number.isInteger(total) || total < 0) {
    throw new TypeError(
      'DataTable totalRows must be a non-negative integer when supplied',
    );
  }
});

$effect(() => {
  void tableState.page;
  void tableState.pageSize;
  activeController().clampPage(totalRowCount);
});

const selectedIds = $derived(new Set(tableState.selectedRowIds));
const expandedIds = $derived(new Set(tableState.expandedRowIds));
const currentSort = $derived(legacySort(tableState));

const allSelected = $derived(
  tableState.selection.scope === 'allMatching' ||
    (displayRows.length > 0 &&
      displayRows.every(({ rowId }) => selectedIds.has(rowId))),
);
const someSelected = $derived(
  tableState.selection.scope !== 'allMatching' &&
    displayRows.some(({ rowId }) => selectedIds.has(rowId)) &&
    !allSelected,
);

const errorMessage = $derived.by(() => {
  if (error == null) return undefined;
  const message = typeof error === 'string' ? error : error.message;
  return message.trim() || t(M['ui.data_table.load_error']);
});
const hasRenderedRows = $derived(displayRows.length > 0);
// Phone cards restyle table, rows and cells as blocks and grids, which drops
// their table roles in WebKit. Explicit roles keep the table, its column
// headers (visually hidden, still in the accessibility tree) and every cell
// announced as such.
const cardsRole = (role: string) =>
  phoneLayout === 'cards' ? role : undefined;
const isInitialLoading = $derived(
  (loading || refreshing) && !hasRenderedRows && !errorMessage,
);
const isRefreshing = $derived(
  (loading || refreshing) && hasRenderedRows && !errorMessage,
);
const isBusy = $derived((loading || refreshing) && !errorMessage);

const columnCount = $derived(
  visibleColumns.length + (selectable ? 1 : 0) + (expandedContent ? 1 : 0),
);
const overflowRegionLabel = $derived(
  caption
    ? t(M['ui.data_table.overflow_region'], { caption })
    : t(M['ui.data_table.default_overflow_region']),
);

function getCellValue(row: T, column: DataTableColumn<T>): unknown {
  const accessor = column.accessor ?? column.id;
  return getNestedValue(row, String(accessor));
}

function widthForColumn(
  column: DataTableResolvedColumn<T>,
): string | undefined {
  if (isNarrow) return undefined;
  return column.width === undefined ? column.column.width : `${column.width}px`;
}

function observeColumnWidth(node: HTMLElement, initialColumnId: string) {
  let columnId = initialColumnId;
  const recordWidth = () => {
    const width = Math.ceil(node.getBoundingClientRect().width);
    if (width <= 0 || measuredColumnWidths[columnId] === width) return;
    measuredColumnWidths = { ...measuredColumnWidths, [columnId]: width };
  };
  recordWidth();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(recordWidth);
  observer.observe(node);
  return {
    update(nextColumnId: string) {
      columnId = nextColumnId;
      recordWidth();
    },
    destroy() {
      observer.disconnect();
    },
  };
}

function numberFromCssPixels(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(value.trim());
  if (!match) return undefined;
  const number = Number(match[1]);
  if (match[2] === 'px') return number;
  const rootFontSize =
    typeof document === 'undefined'
      ? undefined
      : /^\d+(?:\.\d+)?px$/.exec(
          getComputedStyle(document.documentElement).fontSize.trim(),
        );
  return number * (rootFontSize ? Number(rootFontSize[0].slice(0, -2)) : 16);
}

function minimumWidth(column: DataTableColumn<T>): number {
  return numberFromCssPixels(column.minWidth) ?? 40;
}

function maximumWidth(column: DataTableColumn<T>): number | undefined {
  return numberFromCssPixels(column.maxWidth);
}

function clampedColumnWidth(column: DataTableColumn<T>, width: number): number {
  const maximum = maximumWidth(column);
  return Math.min(
    Math.max(minimumWidth(column), Math.round(width)),
    maximum ?? Infinity,
  );
}

function currentColumnWidth(
  resolved: DataTableResolvedColumn<T>,
  target?: EventTarget | null,
): number {
  const measuredWidth = measuredColumnWidths[resolved.column.id];
  if (measuredWidth !== undefined && measuredWidth > 0) return measuredWidth;
  if (resolved.width !== undefined) return resolved.width;
  const staticWidth = numberFromCssPixels(resolved.column.width);
  if (staticWidth !== undefined) return staticWidth;
  const header = target instanceof Element ? target.closest('th') : undefined;
  return header?.getBoundingClientRect().width ?? 160;
}

function setColumnWidth(column: DataTableColumn<T>, width: number) {
  dispatch({
    type: 'setColumnWidth',
    columnId: column.id,
    width: clampedColumnWidth(column, width),
  });
}

function handleResizeKeydown(
  event: KeyboardEvent,
  resolved: DataTableResolvedColumn<T>,
) {
  const step = event.shiftKey ? 32 : 8;
  const current = currentColumnWidth(resolved, event.currentTarget);
  const maximum = maximumWidth(resolved.column);
  const next =
    event.key === 'ArrowLeft'
      ? current - step
      : event.key === 'ArrowRight'
        ? current + step
        : event.key === 'Home'
          ? minimumWidth(resolved.column)
          : event.key === 'End' && maximum !== undefined
            ? maximum
            : undefined;
  if (next === undefined) return;
  event.preventDefault();
  setColumnWidth(resolved.column, next);
}

function handleResizePointerDown(
  event: PointerEvent,
  resolved: DataTableResolvedColumn<T>,
) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget as HTMLElement;
  const startX = event.clientX;
  const startWidth = currentColumnWidth(resolved, handle);
  handle.setPointerCapture?.(event.pointerId);
  const update = (nextEvent: PointerEvent) =>
    setColumnWidth(resolved.column, startWidth + nextEvent.clientX - startX);
  const finish = () => {
    handle.removeEventListener('pointermove', update);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('pointercancel', finish);
  };
  handle.addEventListener('pointermove', update);
  handle.addEventListener('pointerup', finish, { once: true });
  handle.addEventListener('pointercancel', finish, { once: true });
}

function structuralLabelColumnId(
  row: DataTableStructuralRow<T>,
): string | undefined {
  if (
    row.labelColumnId &&
    visibleColumns.some((column) => column.column.id === row.labelColumnId)
  ) {
    return row.labelColumnId;
  }
  return visibleColumns[0]?.column.id;
}

function structuralRowLabel(row: DataTableStructuralRow<T>): string {
  const kind =
    row.kind === 'summary'
      ? t(M['ui.data_table.summary'])
      : row.kind === 'subtotal'
        ? t(M['ui.data_table.subtotal'])
        : row.kind === 'aggregate'
          ? t(M['ui.data_table.aggregate'])
          : t(M['ui.data_table.footer_row']);
  return t(M['ui.data_table.structural_row'], { kind, label: row.label });
}

function structuralCellValue(
  row: DataTableStructuralRow<T>,
  column: DataTableColumn<T>,
): unknown {
  return (
    row.values?.[column.id] ??
    (column.id === structuralLabelColumnId(row) ? row.label : '')
  );
}

const sizeClasses = {
  sm: 'smrt-data-table__sm',
  md: 'smrt-data-table__md',
  lg: 'smrt-data-table__lg',
};

$effect(() => {
  const container = tableContainer;
  void columnCount;
  void displayRows.length;
  if (!container) return;

  let resizeFrame: number | undefined;
  const scheduleOverflowUpdate = () => {
    if (resizeFrame !== undefined) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined;
      updateOverflowState();
    });
  };
  const resizeObserver =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(scheduleOverflowUpdate);
  resizeObserver?.observe(container);
  const table = container.querySelector('table');
  if (table) resizeObserver?.observe(table);
  window.addEventListener('resize', updateOverflowState);
  updateOverflowState();

  return () => {
    resizeObserver?.disconnect();
    if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
    window.removeEventListener('resize', updateOverflowState);
  };
});
</script>

{#if toolbar}<div class="smrt-data-table__toolbar" data-smrt-component="DataTable">{@render toolbar()}</div>{/if}
<!-- svelte-ignore a11y_no_noninteractive_tabindex: the region provides horizontal or virtual keyboard scrolling. -->
<div
  bind:this={tableContainer}
  data-density={density}
  class="smrt-data-table__container"
  class:smrt-data-table__container--narrow={isNarrow}
  class:smrt-data-table__container--sticky={stickyHeader || virtualizedBody}
  class:smrt-data-table__container--overflowing={hasHorizontalOverflow}
  class:smrt-data-table__container--virtualized={virtualizationWindow.enabled}
  class:smrt-data-table__container--highlighted={surfaceHighlighted}
  class:smrt-data-table__container--phone-cards={phoneLayout === 'cards'}
  style:height={virtualContainerHeight === undefined ? undefined : `${virtualContainerHeight}px`}
  tabindex={virtualizationWindow.enabled || hasHorizontalOverflow ? 0 : dataSurface ? -1 : undefined}
  role={virtualizationWindow.enabled || hasHorizontalOverflow ? 'region' : undefined}
  aria-label={virtualizationWindow.enabled
    ? caption
      ? t(M['ui.data_table.virtual_region'], { caption })
      : t(M['ui.data_table.default_virtual_region'])
    : hasHorizontalOverflow
      ? overflowRegionLabel
      : undefined}
  onscroll={(event) => {
    updateOverflowState();
    handleTableScroll(event);
  }}
  onkeydown={(event) => {
    handleVirtualizationKeydown(event);
    if (!event.defaultPrevented) handleOverflowKeydown(event);
  }} data-smrt-component="DataTable"
>
  <table role={cardsRole('table')}
    class="smrt-data-table__root {sizeClasses[size]}"
    data-smrt-part="table"
    class:smrt-data-table__striped={striped}
    class:smrt-data-table__virtualized={virtualizationWindow.enabled}
    class:smrt-data-table__hoverable={hoverable}
    class:smrt-data-table__dense={dense}
    class:smrt-data-table__loading={isInitialLoading}
    aria-busy={isBusy}
    aria-rowcount={virtualizationWindow.enabled
      ? virtualRowCount + headerRowCount + structuralRowCount
      : undefined}
    style={`--smrt-data-table-caption-height: ${virtualCaptionHeight}px`}
  >
    {#if caption}
      <caption bind:this={tableCaption} class="smrt-data-table__caption" data-smrt-part="caption">{caption}</caption>
    {/if}

    <thead role={cardsRole('rowgroup')} bind:this={tableHead} class="smrt-data-table__head" data-smrt-part="header">
      {#each dataTableLayout.headerRows as headerRow, headerIndex (headerIndex)}
        <tr role={cardsRole('row')} class="smrt-data-table__row smrt-data-table__row--header" data-smrt-part="row">
          {#if headerIndex === 0 && expandedContent}
            <th role={cardsRole('columnheader')} class="smrt-data-table__cell smrt-data-table__cell--expand" data-smrt-part="cell" scope="col" rowspan={headerRowCount}>
              <span class="smrt-data-table__visually-hidden" data-smrt-part="label"><Trans key={M['ui.data_table.expand']} /></span>
            </th>
          {/if}
          {#if headerIndex === 0 && selectable}
            <th role={cardsRole('columnheader')} class="smrt-data-table__cell smrt-data-table__cell--checkbox" data-smrt-part="cell" scope="col" rowspan={headerRowCount}>
              <input
                type="checkbox"
                checked={allSelected}
                use:setIndeterminate={someSelected}
                onchange={handleSelectAll}
                aria-label={t(M['ui.data_table.select_current_page'])}
                class="smrt-data-table__checkbox"
                data-smrt-part="input"
              />
            </th>
          {/if}

          {#each headerRow as headerCell, cellIndex (`${headerIndex}:${cellIndex}`)}
            {#if headerCell.kind === 'group'}
              <th role={cardsRole('columnheader')}
                class="smrt-data-table__cell smrt-data-table__cell--header smrt-data-table__cell--header-group" data-smrt-part="cell"
                class:smrt-data-table__cell--pinned-start={headerCell.pin === 'start'}
                class:smrt-data-table__cell--pinned-end={headerCell.pin === 'end'}
                scope="colgroup"
                colspan={headerCell.colspan}
                rowspan={headerCell.rowspan}
                style:left={headerCell.pin === 'start' ? headerCell.stickyOffset : undefined}
                style:right={headerCell.pin === 'end' ? headerCell.stickyOffset : undefined}
              >
                {headerCell.label}
              </th>
            {:else}
              {@const resolvedColumn = headerCell.column}
              {@const column = resolvedColumn.column}
              <th role={cardsRole('columnheader')}
                class="smrt-data-table__cell smrt-data-table__cell--header" data-smrt-part="cell"
                class:smrt-data-table__cell--sortable={usesAutomaticSortButton(column)}
                class:smrt-data-table__cell--sorted={currentSort.columnId === column.id}
                class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                data-column-id={column.id}
                data-column-role={column.role}
                data-responsive-priority={column.responsive?.priority}
                data-keep-visible={column.responsive?.keepVisible ? 'true' : undefined}
                use:observeColumnWidth={column.id}
                style:width={widthForColumn(resolvedColumn)}
                style:min-width={isNarrow ? undefined : column.minWidth}
                style:max-width={isNarrow ? undefined : column.maxWidth}
                style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                style:text-align={column.align}
                scope="col"
                rowspan={headerCell.rowspan}
                aria-label={column.resizable && !column.header
                  ? column.label
                  : undefined}
                aria-sort={currentSort.columnId === column.id
                  ? currentSort.direction === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : undefined}
              >
                {#if usesAutomaticSortButton(column)}
                  {#if column.header}
                    <div class="smrt-data-table__header-content" data-smrt-part="body">
                      {@render column.header({ column })}
                      <button
                        type="button"
                        class="smrt-data-table__sort-button"
                        data-smrt-part="sort"
                        onclick={(event) => handleSort(column, event)}
                        aria-label={sortActionLabel(column)}
                      >
                        <span class="smrt-data-table__sort-icon" data-smrt-part="icon" aria-hidden="true">
                          {#if currentSort.columnId === column.id}
                            {currentSort.direction === 'asc' ? '↑' : '↓'}
                          {:else}
                            ↕
                          {/if}
                        </span>
                      </button>
                    </div>
                  {:else}
                    <button
                      type="button"
                      class="smrt-data-table__sort-button"
                      data-smrt-part="sort"
                      onclick={(event) => handleSort(column, event)}
                      aria-label={sortActionLabel(column)}
                    >
                      <span>{column.label}</span>
                      <span class="smrt-data-table__sort-icon" data-smrt-part="icon" aria-hidden="true">
                        {#if currentSort.columnId === column.id}
                          {currentSort.direction === 'asc' ? '↑' : '↓'}
                        {:else}
                          ↕
                        {/if}
                      </span>
                    </button>
                  {/if}
                {:else if column.header}
                  {@render column.header({ column })}
                {:else}
                  {column.label}
                {/if}
                {#if column.resizable && !isNarrow}
                  <!-- svelte-ignore a11y_no_noninteractive_element_interactions: a focusable ARIA separator is the resize control. -->
                  <span
                    class="smrt-data-table__resize-handle"
                    data-smrt-part="resize"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t(M['ui.data_table.resize_column'], { column: column.label })}
                    aria-valuemin={minimumWidth(column)}
                    aria-valuemax={maximumWidth(column)}
                    aria-valuenow={Math.round(currentColumnWidth(resolvedColumn))}
                    tabindex="0"
                    onpointerdown={(event) => handleResizePointerDown(event, resolvedColumn)}
                    onkeydown={(event) => handleResizeKeydown(event, resolvedColumn)}
                  ></span>
                {/if}
              </th>
            {/if}
          {/each}
        </tr>
      {/each}
    </thead>

    <tbody role={cardsRole('rowgroup')} bind:this={tableBody} class="smrt-data-table__body" data-smrt-part="body">
      {#if errorMessage && !hasRenderedRows}
        <tr role={cardsRole('row')} class="smrt-data-table__row smrt-data-table__row--error">
          <td role={cardsRole('cell')}
            class="smrt-data-table__cell smrt-data-table__cell--error" data-smrt-part="cell"
            colspan={columnCount}
          >
            <div class="smrt-data-table__error-state" data-smrt-part="error" role="alert">
              <span>{errorMessage}</span>
              {#if onRetry}
                <button type="button" class="smrt-data-table__retry-button" data-smrt-part="retry" onclick={onRetry}>
                  {t(M['ui.data_table.retry'])}
                </button>
              {/if}
            </div>
          </td>
        </tr>
      {:else if isInitialLoading}
        <tr role={cardsRole('row')} class="smrt-data-table__row smrt-data-table__row--loading" data-smrt-part="row">
          <td role={cardsRole('cell')}
            class="smrt-data-table__cell smrt-data-table__cell--loading" data-smrt-part="cell"
            colspan={columnCount}
          >
            <div class="smrt-data-table__loading-indicator" data-smrt-part="status" role="status" aria-live="polite">
              <span class="smrt-data-table__spinner" data-smrt-part="spinner"></span>
              <span><Trans key={M['ui.data_table.loading']} /></span>
            </div>
          </td>
        </tr>
      {:else if displayRows.length === 0}
        <tr role={cardsRole('row')} class="smrt-data-table__row smrt-data-table__row--empty" data-smrt-part="row">
          <td role={cardsRole('cell')}
            class="smrt-data-table__cell smrt-data-table__cell--empty" data-smrt-part="cell"
            colspan={columnCount}
          >
            {#if empty}
              {@render empty()}
            {:else}
              <div class="smrt-data-table__empty-state" data-smrt-part="empty">
                <span><Trans key={M['ui.data_table.empty']} /></span>
              </div>
            {/if}
          </td>
        </tr>
      {:else}
        {#if virtualizationWindow.topSpacerHeight > 0}
          <tr role={cardsRole('row')} class="smrt-data-table__virtual-spacer" data-smrt-part="spacer" aria-hidden="true">
            <td role={cardsRole('cell')} colspan={columnCount} style:height={`${virtualizationWindow.topSpacerHeight}px`}></td>
          </tr>
        {/if}
        {#each renderedRows as entry, index (entry.rowId)}
          {@const row = entry.row}
          {@const key = entry.rowId}
          {@const displayIndex = virtualizationWindow.startIndex + index}
          {@const isSelected = tableState.selection.scope === 'allMatching' || selectedIds.has(key)}
          {@const isExpanded = expandedIds.has(key)}
          {@const rowCanExpand = canExpand?.(row, displayIndex) ?? true}
          <tr role={cardsRole('row')}
            class="smrt-data-table__row {rowClass?.(row, displayIndex) ?? ''}" data-smrt-part="row"
            class:smrt-data-table__row--selected={isSelected}
            class:smrt-data-table__row--striped={
              virtualizationWindow.enabled && striped && displayIndex % 2 === 1
            }
            class:smrt-data-table__row--interactive={Boolean(onRowClick)}
            data-row-id={dataTableRowIdKey(key)}
            style:height={virtualizationWindow.enabled && virtualization ? `${virtualization.rowHeight}px` : undefined}
            aria-rowindex={virtualizationWindow.enabled
              ? virtualRowOffset + displayIndex + headerRowCount + 1
              : undefined}
            onclick={(event) => handleRowActivation(event, row, displayIndex)}
            tabindex={onRowClick || virtualizationWindow.enabled ? 0 : undefined}
            onfocusin={() => handleRowFocus(key)}
            onkeydown={(event) => handleRowKeydown(event, row, displayIndex)}
          >
            {#if expandedContent}
              <td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--expand" data-smrt-part="cell">
                {#if rowCanExpand}<button type="button" class="smrt-data-table__expand-button" data-smrt-part="expand" aria-label={isExpanded ? t(M['ui.data_table.collapse_row'], { row: getRowLabel(row, displayIndex) }) : t(M['ui.data_table.expand_row'], { row: getRowLabel(row, displayIndex) })} aria-expanded={isExpanded} aria-controls={expansionContentId(key)} onclick={(event) => handleExpanded(key, event)}>{isExpanded ? '−' : '+'}</button>{/if}
              </td>
            {/if}
            {#if selectable}
              <td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--checkbox" data-smrt-part="cell">
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={tableState.selection.scope === 'allMatching'}
                  onchange={(e) => handleRowSelect(key, e)}
                  aria-label={isSelected ? t(M['ui.data_table.deselect_row'], { row: getRowLabel(row, displayIndex) }) : t(M['ui.data_table.select_row'], { row: getRowLabel(row, displayIndex) })}
                  class="smrt-data-table__checkbox"
                  data-smrt-part="input"
                />
              </td>
            {/if}

            {#each visibleColumns as resolvedColumn (resolvedColumn.column.id)}
              {@const column = resolvedColumn.column}
              {@const value = getCellValue(row, column)}
              <svelte:element this={column.rowHeader ? 'th' : 'td'}
                role={cardsRole(column.rowHeader ? 'rowheader' : 'cell')}
                scope={column.rowHeader ? 'row' : undefined}
                class="smrt-data-table__cell {column.className ?? ''}" data-smrt-part="cell"
                class:smrt-data-table__cell--row-header={column.rowHeader}
                data-label={phoneLayout === 'cards' ? column.label : undefined}
                class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                data-column-id={column.id}
                data-column-role={column.role}
                data-responsive-priority={column.responsive?.priority}
                data-keep-visible={column.responsive?.keepVisible ? 'true' : undefined}
                style:width={widthForColumn(resolvedColumn)}
                style:min-width={isNarrow ? undefined : column.minWidth}
                style:max-width={isNarrow ? undefined : column.maxWidth}
                style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                style:text-align={column.align}
              >
                {#if cell}
                  {@render cell({ column, row, value, index: displayIndex })}
                {:else if column.cell}
                  {@render column.cell({ row, value, index: displayIndex })}
                {:else}
                  {value ?? ''}
                {/if}
              </svelte:element>
            {/each}
          </tr>
          {#if expandedContent && isExpanded}
            <tr role={cardsRole('row')} id={expansionContentId(key)} class="smrt-data-table__row smrt-data-table__row--expanded" data-smrt-part="row">
              <td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--expanded" data-smrt-part="cell" colspan={columnCount}>{@render expandedContent({ row, index: displayIndex })}</td>
            </tr>
          {/if}
        {/each}
        {#if virtualizationWindow.bottomSpacerHeight > 0}
          <tr role={cardsRole('row')} class="smrt-data-table__virtual-spacer" data-smrt-part="spacer" aria-hidden="true">
            <td role={cardsRole('cell')} colspan={columnCount} style:height={`${virtualizationWindow.bottomSpacerHeight}px`}></td>
          </tr>
        {/if}
      {/if}
    </tbody>
    {#if dataBodyStructuralRows.length > 0}
      <tbody role={cardsRole('rowgroup')}
        bind:this={tableStructuralBody}
        class="smrt-data-table__body smrt-data-table__body--structural"
        data-smrt-part="body"
      >
        {#each dataBodyStructuralRows as structuralRow, structuralIndex (structuralRow.id)}
          {@const labelColumnId = structuralLabelColumnId(structuralRow)}
          <tr role={cardsRole('row')}
            class="smrt-data-table__row smrt-data-table__row--structural"
            data-smrt-part="row"
            data-row-kind={structuralRow.kind}
            aria-label={structuralRowLabel(structuralRow)}
            aria-rowindex={virtualizationWindow.enabled
              ? virtualRowOffset + displayRows.length + headerRowCount + structuralIndex + 1
              : undefined}
          >
            {#if expandedContent}<td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--expand" data-smrt-part="cell"></td>{/if}
            {#if selectable}<td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--checkbox" data-smrt-part="cell"></td>{/if}
            {#each visibleColumns as resolvedColumn (resolvedColumn.column.id)}
              {@const column = resolvedColumn.column}
              {@const value = structuralCellValue(structuralRow, column)}
              {#if column.id === labelColumnId}
                <th role={cardsRole('rowheader')}
                  class="smrt-data-table__cell smrt-data-table__cell--structural-label {column.className ?? ''}" data-smrt-part="cell"
                  class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                  class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                  scope="row"
                  data-column-id={column.id}
                  style:width={widthForColumn(resolvedColumn)}
                  style:min-width={isNarrow ? undefined : column.minWidth}
                  style:max-width={isNarrow ? undefined : column.maxWidth}
                  style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                  style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                  style:text-align={column.align}
                >
                  <span class="smrt-data-table__visually-hidden" data-smrt-part="label">{structuralRowLabel(structuralRow)}: </span>
                  {#if structuralRow.cell}
                    {@render structuralRow.cell({ row: structuralRow, column, value })}
                  {:else}
                    {value ?? ''}
                  {/if}
                </th>
              {:else}
                <td role={cardsRole('cell')}
                  class="smrt-data-table__cell {column.className ?? ''}" data-smrt-part="cell"
                  data-label={phoneLayout === 'cards' ? column.label : undefined}
                  class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                  class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                  data-column-id={column.id}
                  style:width={widthForColumn(resolvedColumn)}
                  style:min-width={isNarrow ? undefined : column.minWidth}
                  style:max-width={isNarrow ? undefined : column.maxWidth}
                  style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                  style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                  style:text-align={column.align}
                >
                  {#if structuralRow.cell}
                    {@render structuralRow.cell({ row: structuralRow, column, value })}
                  {:else}
                    {value ?? ''}
                  {/if}
                </td>
              {/if}
            {/each}
          </tr>
        {/each}
      </tbody>
    {/if}
    {#if footer || footerStructuralRows.length > 0}
      <tfoot role={cardsRole('rowgroup')} bind:this={tableFooter}>
        {#each footerStructuralRows as structuralRow, structuralIndex (structuralRow.id)}
          {@const labelColumnId = structuralLabelColumnId(structuralRow)}
          <tr role={cardsRole('row')}
            class="smrt-data-table__row smrt-data-table__row--structural smrt-data-table__row--footer"
            data-smrt-part="row"
            data-row-kind={structuralRow.kind}
            aria-label={structuralRowLabel(structuralRow)}
            aria-rowindex={virtualizationWindow.enabled
              ? virtualRowCount + headerRowCount + dataBodyStructuralRows.length + structuralIndex + 1
              : undefined}
          >
            {#if expandedContent}<td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--expand" data-smrt-part="cell"></td>{/if}
            {#if selectable}<td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__cell--checkbox" data-smrt-part="cell"></td>{/if}
            {#each visibleColumns as resolvedColumn (resolvedColumn.column.id)}
              {@const column = resolvedColumn.column}
              {@const value = structuralCellValue(structuralRow, column)}
              {#if column.id === labelColumnId}
                <th role={cardsRole('rowheader')}
                  class="smrt-data-table__cell smrt-data-table__cell--structural-label {column.className ?? ''}" data-smrt-part="cell"
                  class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                  class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                  scope="row"
                  data-column-id={column.id}
                  style:width={widthForColumn(resolvedColumn)}
                  style:min-width={isNarrow ? undefined : column.minWidth}
                  style:max-width={isNarrow ? undefined : column.maxWidth}
                  style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                  style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                  style:text-align={column.align}
                >
                  <span class="smrt-data-table__visually-hidden" data-smrt-part="label">{structuralRowLabel(structuralRow)}: </span>
                  {#if structuralRow.cell}
                    {@render structuralRow.cell({ row: structuralRow, column, value })}
                  {:else}
                    {value ?? ''}
                  {/if}
                </th>
              {:else}
                <td role={cardsRole('cell')}
                  class="smrt-data-table__cell {column.className ?? ''}" data-smrt-part="cell"
                  data-label={phoneLayout === 'cards' ? column.label : undefined}
                  class:smrt-data-table__cell--pinned-start={resolvedColumn.pin === 'start'}
                  class:smrt-data-table__cell--pinned-end={resolvedColumn.pin === 'end'}
                  data-column-id={column.id}
                  style:width={widthForColumn(resolvedColumn)}
                  style:min-width={isNarrow ? undefined : column.minWidth}
                  style:max-width={isNarrow ? undefined : column.maxWidth}
                  style:left={resolvedColumn.pin === 'start' ? resolvedColumn.stickyOffset : undefined}
                  style:right={resolvedColumn.pin === 'end' ? resolvedColumn.stickyOffset : undefined}
                  style:text-align={column.align}
                >
                  {#if structuralRow.cell}
                    {@render structuralRow.cell({ row: structuralRow, column, value })}
                  {:else}
                    {value ?? ''}
                  {/if}
                </td>
              {/if}
            {/each}
          </tr>
        {/each}
        {#if footer}
          <tr role={cardsRole('row')} aria-rowindex={virtualizationWindow.enabled
            ? virtualRowCount + headerRowCount + structuralRowCount
            : undefined}>
            <td role={cardsRole('cell')} class="smrt-data-table__cell smrt-data-table__footer" data-smrt-part="cell" colspan={columnCount}>
              {@render footer({ rows: displayRows.map(({ row }) => row) })}
            </td>
          </tr>
        {/if}
      </tfoot>
    {/if}
  </table>
  {#if errorMessage && hasRenderedRows}
    <div class="smrt-data-table__async-status smrt-data-table__async-status--error" data-smrt-part="status" role="alert">
      <span>{errorMessage}</span>
      {#if onRetry}
        <button type="button" class="smrt-data-table__retry-button" data-smrt-part="retry" onclick={onRetry}>
          {t(M['ui.data_table.retry'])}
        </button>
      {/if}
    </div>
  {:else if isRefreshing || stale || partialResults}
    <div class="smrt-data-table__async-status" data-smrt-part="status" role="status" aria-live="polite" aria-atomic="true">
      {#if isRefreshing}<span>{t(M['ui.data_table.refreshing'])}</span>{/if}
      {#if stale}<span>{t(M['ui.data_table.stale'])}</span>{/if}
      {#if partialResults}<span>{t(M['ui.data_table.partial_results'])}</span>{/if}
    </div>
  {/if}
</div>
{#if hasHorizontalOverflow}
  <div class="smrt-data-table__overflow-cue" aria-hidden="true" data-smrt-component="DataTable">
    {#if canScrollLeft}<span>← {t(M['ui.data_table.more_columns'])}</span>{/if}
    {#if canScrollRight}<span>{t(M['ui.data_table.more_columns'])} →</span>{/if}
  </div>
{/if}
{#if tableState.pageSize && totalPages && totalPages > 1}<Pagination currentPage={tableState.page} {totalPages} {density} onPageChange={handlePageChange} aria-label={t(M['ui.data_table.pagination'])} />{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-data-table__container {
    position: relative;
    width: 100%;
    overflow-x: auto;
  }
  .smrt-data-table__overflow-cue {
    display: flex;
    justify-content: space-between;
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
    pointer-events: none;
  }
  .smrt-data-table__toolbar {
    margin-bottom: var(--smrt-spacing-2);
  }
  .smrt-data-table__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
  .smrt-data-table__container--sticky {
    max-height: 100%;
    overflow-y: auto;
  }
  .smrt-data-table__container--virtualized {
    overflow: auto;
  }
  /* Keep structural context fixed so scrollTop is measured from data row zero. */
  .smrt-data-table__container--virtualized .smrt-data-table__caption {
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .smrt-data-table__container--sticky.smrt-data-table__container--virtualized .smrt-data-table__head {
    position: sticky;
    top: var(--smrt-data-table-caption-height, 0px);
    z-index: 1;
  }
  .smrt-data-table__root {
    width: 100%;
  }
  .smrt-data-table__caption {
    padding: var(--smrt-spacing-3, 0.75rem);
    caption-side: top;
  }
  .smrt-data-table__container--sticky .smrt-data-table__head {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .smrt-data-table__cell--header {
    position: relative;
    padding: var(--smrt-spacing-3, 0.75rem) var(--smrt-spacing-4, 1rem);
    white-space: nowrap;
  }
  .smrt-data-table__cell--sortable {
    cursor: pointer;
    user-select: none;
  }
  .smrt-data-table__sort-button {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    padding: 0;
    cursor: pointer;
  }
  .smrt-data-table__header-content {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-data-table__resize-handle {
    position: absolute;
    top: 0;
    right: -0.35rem;
    z-index: 3;
    display: block;
    width: 0.7rem;
    height: 100%;
    cursor: col-resize;
    touch-action: none;
  }
  .smrt-data-table__resize-handle::after {
    content: '';
    position: absolute;
    top: 20%;
    right: 0.3rem;
    width: 1px;
    height: 60%;
  }
  .smrt-data-table__virtual-spacer td {
    padding: 0;
  }
  .smrt-data-table__row--interactive {
    cursor: pointer;
  }
  .smrt-data-table__cell {
    padding: var(--smrt-spacing-3, 0.75rem) var(--smrt-spacing-4, 1rem);
  }
  :where(.smrt-data-table__root:not(.smrt-data-table__virtualized)) .smrt-data-table__row {
    height: var(--smrt-table-row-min-height);
  }
  :where(.smrt-data-table__root:not(.smrt-data-table__virtualized)) .smrt-data-table__cell {
    padding-block: var(--smrt-table-cell-padding-block);
  }
  .smrt-data-table__cell--pinned-start,
  .smrt-data-table__cell--pinned-end {
    position: sticky;
    z-index: 1;
  }
  .smrt-data-table__cell--header.smrt-data-table__cell--pinned-start,
  .smrt-data-table__cell--header.smrt-data-table__cell--pinned-end {
    z-index: 3;
  }
  .smrt-data-table__cell--checkbox {
    width: 48px;
  }
  .smrt-data-table__cell--expand {
    width: 2.75rem;
  }
  .smrt-data-table__expand-button {
    width: 1.75rem;
    height: 1.75rem;
    cursor: pointer;
  }
  .smrt-data-table__cell--expanded {
    padding: var(--smrt-spacing-4);
  }
  .smrt-data-table__checkbox {
    width: 18px;
    height: 18px;
    cursor: pointer;
  }
  /* Loading */
  .smrt-data-table__cell--loading,
  .smrt-data-table__cell--empty,
  .smrt-data-table__cell--error {
    padding: var(--smrt-spacing-8, 2rem);
  }
  .smrt-data-table__loading-indicator {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-data-table__spinner {
    width: 20px;
    height: 20px;
  }
  .smrt-data-table__error-state,
  .smrt-data-table__async-status {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-data-table__async-status {
    padding: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-data-table__retry-button {
    cursor: pointer;
    padding: var(--smrt-spacing-1, 0.25rem) var(--smrt-spacing-3, 0.75rem);
  }
  /* Size variants */
  .smrt-data-table__sm .smrt-data-table__cell {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-data-table__sm .smrt-data-table__cell--header {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-data-table__lg .smrt-data-table__cell {
    padding: var(--smrt-spacing-4, 1rem) var(--smrt-spacing-5, 1.25rem);
  }
  .smrt-data-table__lg .smrt-data-table__cell--header {
    padding: var(--smrt-spacing-4, 1rem) var(--smrt-spacing-5, 1.25rem);
  }
  /* Dense mode */
  .smrt-data-table__dense .smrt-data-table__cell {
    padding: var(--smrt-spacing-1, 0.25rem) var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-data-table__dense .smrt-data-table__cell--header {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-2, 0.5rem);
  }
  /* Phones with phoneLayout="cards": one block of stacked cells per row. Each cell shows its
  column's name (data-label) above its value; the header row stays in the accessibility tree,
  visually hidden, and the explicit roles keep the table structure announced. */
  @media (max-width: 48rem) {
    /* A virtualized body keeps its own scroller. */
    .smrt-data-table__container--phone-cards:not(.smrt-data-table__container--virtualized) {
      overflow: visible;
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__root,
    .smrt-data-table__container--phone-cards .smrt-data-table__body {
      display: block;
      width: 100%;
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__head {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__overflow-cue {
      display: none;
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__cell[data-label]:not([data-label=''])::before {
      display: block;
      content: attr(data-label);
      /* The header already names the cell for assistive technology. */
      content: attr(data-label) / '';
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__row {
      display: grid;
      height: auto;
      gap: var(--smrt-spacing-1, 0.35rem);
      padding: var(--smrt-spacing-3, 0.85rem) var(--smrt-spacing-4, 1rem);
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__cell {
      display: block;
      padding: 0;
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__cell:empty {
      display: none;
    }
  }
  .smrt-data-table__sort-button {
    min-height: var(--smrt-control-target-min);
    min-width: var(--smrt-control-target-min);
  }
  .smrt-data-table__container--narrow .smrt-data-table__cell {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .smrt-data-table__container--narrow .smrt-data-table__sort-button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .smrt-data-table__container[data-density='touch'] {
    --smrt-control-target-min: var(--smrt-touch-target-min);
  }
  .smrt-data-table__container[data-density='comfortable'] {
    --smrt-control-target-min: 0px;
  }
  .smrt-data-table__container--narrow .smrt-data-table__root {
    table-layout: fixed;
  }
}

@layer smrt.theme {
  .smrt-data-table__container {
    border-radius: var(--smrt-panel-radius, var(--smrt-radius-none));
    box-shadow: var(--smrt-panel-rim, var(--smrt-elevation-0));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-panel-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-panel-backdrop-filter));
  }
  .smrt-data-table__container--overflowing:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-data-table__container--highlighted {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-data-table__overflow-cue {
    border-top: var(--smrt-hairline);
    background: var(--smrt-fallback-panel-fill, var(--smrt-color-surface-container-low));
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-small-size, 0.75rem);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-data-table__visually-hidden {
    border: 0;
  }
  .smrt-data-table__root {
    border-collapse: collapse;
    border-spacing: 0;
    font-family: var(--smrt-font-family, inherit);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-on-surface);
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-panel));
  }
  .smrt-data-table__caption {
    font-weight: var(--smrt-typography-weight-medium, 500);
    text-align: left;
    color: var(--smrt-color-on-surface-variant);
  }
  /* Header */
  /* --smrt-data-table-head-bg / -color: sunken is darker than every
  surface-container level in both themes, so the head stays visible on a
  surface-container-low page. */
  .smrt-data-table__head {
    background: var(--smrt-fallback-panel-fill, var(--smrt-data-table-head-bg, var(--smrt-surface-sunken)));
    color: var(--smrt-data-table-head-color, var(--smrt-color-on-surface));
  }
  .smrt-data-table__row--header {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-data-table__cell--header {
    font-weight: var(--smrt-typography-weight-semibold, 600);
    text-align: left;
    color: inherit;
  }
  .smrt-data-table__sort-button {
    border: none;
    background: none;
    font: inherit;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: inherit;
  }
  .smrt-data-table__cell--header-group {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
    letter-spacing: 0.02em;
  }
  .smrt-data-table__resize-handle::after {
    background: var(--smrt-color-outline);
  }
  .smrt-data-table__resize-handle:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-data-table__sort-button:hover {
    color: var(--smrt-color-primary);
  }
  .smrt-data-table__sort-icon {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    opacity: 0.5;
  }
  .smrt-data-table__cell--sorted .smrt-data-table__sort-icon {
    opacity: 1;
    color: var(--smrt-color-primary);
  }
  /* Body */
  .smrt-data-table__body {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-panel));
  }
  .smrt-data-table__row {
    border-bottom: var(--smrt-hairline);
    transition: background-color var(--smrt-duration-fast, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-data-table__virtual-spacer td {
    border: 0;
  }
  .smrt-data-table__hoverable .smrt-data-table__row:hover:not(.smrt-data-table__row--loading):not(.smrt-data-table__row--empty):not(.smrt-data-table__row--selected) {
    background: color-mix(
      in srgb,
      var(--smrt-color-on-surface) calc(var(--smrt-state-hover) * 100%),
      var(--smrt-surface-panel)
    );
  }
  .smrt-data-table__row--selected {
    background: color-mix(
      in srgb,
      var(--smrt-color-primary) calc(var(--smrt-state-selected) * 100%),
      var(--smrt-surface-panel)
    );
  }
  .smrt-data-table__striped:not(.smrt-data-table__virtualized) .smrt-data-table__row:nth-child(even):not(.smrt-data-table__row--selected),
  .smrt-data-table__row--striped:not(.smrt-data-table__row--selected) {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-sunken));
  }
  .smrt-data-table__row--interactive:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-data-table__container--virtualized .smrt-data-table__row:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-data-table__cell {
    vertical-align: middle;
  }
  /* A `rowHeader` column's `<th>` looks like every other body cell: drop the
  user agent's bold and centring. Zero specificity, so anything else wins. */
  :where(.smrt-data-table__cell--row-header) {
    font-weight: inherit;
    text-align: inherit;
  }
  .smrt-data-table__cell--pinned-start,
  .smrt-data-table__cell--pinned-end {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-panel));
  }
  .smrt-data-table__cell--header.smrt-data-table__cell--pinned-start,
  .smrt-data-table__cell--header.smrt-data-table__cell--pinned-end {
    background: var(--smrt-fallback-panel-fill, var(--smrt-data-table-head-bg, var(--smrt-surface-sunken)));
  }
  .smrt-data-table__row--selected .smrt-data-table__cell--pinned-start,
  .smrt-data-table__row--selected .smrt-data-table__cell--pinned-end {
    background: color-mix(
      in srgb,
      var(--smrt-color-primary) calc(var(--smrt-state-selected) * 100%),
      var(--smrt-surface-panel)
    );
  }
  .smrt-data-table__cell--checkbox {
    text-align: center;
  }
  .smrt-data-table__cell--expand {
    text-align: center;
  }
  .smrt-data-table__expand-button {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-full);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
  .smrt-data-table__expand-button:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-data-table__cell--expanded {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-sunken));
  }
  .smrt-data-table__footer {
    border-top: var(--smrt-hairline-strong);
    font-weight: var(--smrt-typography-weight-medium);
  }
  .smrt-data-table__row--structural {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-sunken));
  }
  .smrt-data-table__row--footer {
    border-top: var(--smrt-hairline-strong);
  }
  .smrt-data-table__cell--structural-label {
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-data-table__checkbox {
    accent-color: var(--smrt-color-primary);
  }
  /* Loading */
  .smrt-data-table__cell--loading,
  .smrt-data-table__cell--empty,
  .smrt-data-table__cell--error {
    text-align: center;
  }
  .smrt-data-table__loading-indicator {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-data-table__spinner {
    border: 2px solid var(--smrt-color-outline-variant);
    border-top-color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-full);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-data-table__empty-state {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-data-table__error-state,
  .smrt-data-table__async-status {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-data-table__error-state,
  .smrt-data-table__async-status--error {
    color: var(--smrt-color-error);
  }
  .smrt-data-table__async-status {
    border-top: var(--smrt-hairline);
    font: var(--smrt-typography-body-small-font);
  }
  .smrt-data-table__retry-button {
    border: 1px solid currentColor;
    border-radius: var(--smrt-radius-small, 0.25rem);
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .smrt-data-table__retry-button:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  /* Loading overlay */
  .smrt-data-table__loading {
    opacity: 0.7;
  }
  /* Phones with phoneLayout="cards": one block of stacked cells per row. Each cell shows its
  column's name (data-label) above its value; the header row stays in the accessibility tree,
  visually hidden, and the explicit roles keep the table structure announced. */
  @media (max-width: 48rem) {
    .smrt-data-table__container--phone-cards .smrt-data-table__cell[data-label]:not([data-label=''])::before {
      font-size: var(--smrt-typography-label-small-size, 0.75rem);
      font-weight: 600;
      color: var(--smrt-color-on-surface-variant);
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__row {
      border-bottom: var(--smrt-hairline);
    }
    .smrt-data-table__container--phone-cards .smrt-data-table__cell {
      border: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-data-table__spinner {
      animation: none;
    }
  }
  .smrt-data-table__container--narrow .smrt-data-table__sort-button {
    text-align: left;
  }
  /* Forced colors (#3908): system colours where colour alone carries meaning. */
  @media (forced-colors: active) {
    .smrt-data-table__row--selected, .smrt-data-table__row--selected .smrt-data-table__cell--pinned-start, .smrt-data-table__row--selected .smrt-data-table__cell--pinned-end {
      background: Canvas;
    }
    .smrt-data-table__row--selected {
      outline: var(--smrt-focus-ring-width) solid Highlight;
      outline-offset: calc(-1 * var(--smrt-focus-ring-width));
    }
  }
}

</style>
