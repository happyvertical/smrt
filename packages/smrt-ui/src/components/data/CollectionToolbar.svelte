<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import { onDestroy, type Snippet, untrack } from 'svelte';
import Input from '../forms/Input.svelte';
import SegmentedControl from '../forms/SegmentedControl.svelte';
import type {
  DataTableController,
  DataTableViewState,
} from './DataTableController.js';
import {
  type DataSurfaceJsonValue,
  type DataSurfaceRegistry,
  normalizeDataSurfaceDescriptor,
} from './data-surface.js';
import type { CollectionToolbarDataSurfaceOptions } from './types.js';

export interface Props {
  /** Current search query string (bindable). */
  search?: string;
  /** Label for the search input field. */
  searchLabel?: string;
  /** Placeholder text shown in the search input when empty. */
  searchPlaceholder?: string;
  /** Currently active view mode: list, grid, or table. */
  view?: 'list' | 'grid' | 'table';
  /** Available view modes to choose from. */
  views?: Array<'list' | 'grid' | 'table'>;
  /** Total number of results in the current collection. */
  resultCount?: number;
  /** Number of items currently selected. */
  selectedCount?: number;
  /** Snippet to render filter controls in the toolbar. */
  filters?: Snippet;
  /** Snippet to render action buttons in the toolbar. */
  actions?: Snippet;
  /** Snippet to render bulk action buttons (shown when items are selected). */
  bulkActions?: Snippet;
  /** Callback when the user types in the search field. */
  onsearchchange?: (value: string) => void;
  /** Callback when the view mode is changed. */
  onviewchange?: (view: 'list' | 'grid' | 'table') => void;
  /** Shares search state with a DataTable controller when supplied. */
  controller?: DataTableController;
  /** Registers this toolbar only when explicitly supplied. */
  dataSurface?: CollectionToolbarDataSurfaceOptions;
  /** Target density; omit to inherit the ThemeProvider setting. */
  density?: 'comfortable' | 'touch';
  /** CSS class to apply to the toolbar container. */
  class?: string;
}

let {
  search = $bindable(''),
  searchLabel: providedSearchLabel,
  searchPlaceholder: providedSearchPlaceholder,
  view = $bindable('list'),
  views = ['list', 'grid'],
  resultCount,
  selectedCount = 0,
  filters,
  actions,
  bulkActions,
  onsearchchange,
  onviewchange,
  controller,
  dataSurface,
  density,
  class: className = '',
}: Props = $props();

const searchLabel = $derived(
  providedSearchLabel ?? t('ui.collection_toolbar.search_label'),
);
const searchPlaceholder = $derived(
  providedSearchPlaceholder ?? t('ui.collection_toolbar.search_placeholder'),
);

let controllerState = $state<DataTableViewState | undefined>(undefined);
let toolbarElement = $state<HTMLDivElement>();
let surfaceHighlighted = $state(false);
let surfaceRegistration:
  | {
      surface: CollectionToolbarDataSurfaceOptions;
      registry: DataSurfaceRegistry;
      descriptorSignature: string;
      controller: DataTableController | undefined;
      cleanup: () => void;
    }
  | undefined;

$effect(() => {
  if (!controller) {
    controllerState = undefined;
    return;
  }
  controllerState = controller.getState();
  return controller.subscribe((transition) => {
    if (!transition.changed) return;
    controllerState = transition.next.state;
  });
});

const viewOptions = $derived(
  views.map((value) => ({
    value,
    label: t(`ui.collection_toolbar.view_${value}`),
  })),
);

function changeView(next: string | number) {
  const candidate = String(next);
  if (!views.includes(candidate as typeof view)) return;
  view = candidate as typeof view;
  onviewchange?.(view);
}

function changeSearch(next: string) {
  if (controller) {
    const transition = controller.dispatch({ type: 'setSearch', search: next });
    if (!transition.changed) return;
  } else {
    if (search === next) return;
    search = next;
  }
  onsearchchange?.(next);
}

function payloadObject(
  value: DataSurfaceJsonValue | undefined,
): Record<string, DataSurfaceJsonValue> | undefined {
  return value && !Array.isArray(value) && typeof value === 'object'
    ? value
    : undefined;
}

$effect(() => {
  const surface = dataSurface;
  const surfaceController = controller;
  if (!surface) {
    surfaceRegistration?.cleanup();
    surfaceRegistration = undefined;
    return;
  }
  const descriptorSignature = JSON.stringify(
    normalizeDataSurfaceDescriptor(surface.descriptor),
  );
  if (
    surfaceRegistration?.registry === surface.registry &&
    surfaceRegistration?.descriptorSignature === descriptorSignature &&
    surfaceRegistration?.controller === surfaceController
  ) {
    surfaceRegistration.surface = surface;
    return;
  }
  surfaceRegistration?.cleanup();
  surfaceRegistration = undefined;
  const registration = {
    surface,
    registry: surface.registry,
    descriptorSignature,
    controller: surfaceController,
    cleanup: () => {},
  };
  const cleanup = untrack(() => {
    let revision = 0;
    let previousStateSignature: string | undefined;
    const readState = () => {
      const state = {
        search: surfaceController?.getState().search ?? search,
        view,
      };
      const signature = JSON.stringify(state);
      if (
        previousStateSignature !== undefined &&
        previousStateSignature !== signature
      ) {
        revision += 1;
      }
      previousStateSignature = signature;
      return state;
    };
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;
    const unregister = surface.registry.register({
      descriptor: surface.descriptor,
      getSnapshot: () => {
        const state = readState();
        return { revision, state, selection: null };
      },
      execute: async (command) => {
        const payload = payloadObject(command.payload);
        if (
          command.controlId === 'set-search' &&
          typeof payload?.search === 'string'
        ) {
          if (surfaceController) {
            const transition = surfaceController.dispatch({
              type: 'setSearch',
              search: payload.search,
            });
            if (surfaceController.isControlled() && transition.changed) {
              const settled = await registration.surface.applyControlledState?.(
                transition.next.state,
                { type: 'setSearch', search: payload.search },
              );
              if (settled) surfaceController.replaceState(settled);
              if (
                JSON.stringify(surfaceController.getState()) !==
                JSON.stringify(transition.next.state)
              ) {
                return { ok: false };
              }
            }
            onsearchchange?.(payload.search);
            return;
          }
          changeSearch(payload.search);
          return;
        }
        if (
          command.controlId === 'set-view' &&
          typeof payload?.view === 'string'
        ) {
          const prior = view;
          changeView(payload.view);
          return view === prior && payload.view !== prior
            ? { ok: false }
            : undefined;
        }
        switch (command.controlId) {
          case 'focus':
            toolbarElement?.focus();
            return;
          case 'reveal':
            toolbarElement?.scrollIntoView({ block: 'nearest' });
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
      unregister();
    };
  });
  registration.cleanup = cleanup;
  surfaceRegistration = registration;
});

onDestroy(() => surfaceRegistration?.cleanup());
</script>

<div
  bind:this={toolbarElement}
  class="smrt-collection-toolbar__root {className}"
  class:smrt-collection-toolbar__highlighted={surfaceHighlighted}
  role="search"
  tabindex="-1" data-smrt-component="CollectionToolbar"
  data-density={density}
>
  <div class="smrt-collection-toolbar__search" data-smrt-part="search">
    <Input type="search" name="collection-search" {density} aria-label={searchLabel} placeholder={searchPlaceholder} value={controllerState?.search ?? search} oninput={(event) => changeSearch(event.currentTarget.value)} />
  </div>
  {#if filters}<div class="smrt-collection-toolbar__filters" data-smrt-part="filters">{@render filters()}</div>{/if}
  {#if resultCount !== undefined}<span class="smrt-collection-toolbar__count" data-smrt-part="count" aria-live="polite">{t(resultCount === 1 ? 'ui.collection_toolbar.result_one' : 'ui.collection_toolbar.result_other', {count: resultCount})}</span>{/if}
  <span class="smrt-collection-toolbar__spacer" data-smrt-part="spacer"></span>
  {#if selectedCount > 0 && bulkActions}<div class="smrt-collection-toolbar__bulk" data-smrt-part="actions"><span>{t('ui.collection_toolbar.selected', {count: selectedCount})}</span>{@render bulkActions()}</div>{/if}
  {#if actions}<div class="smrt-collection-toolbar__actions" data-smrt-part="actions">{@render actions()}</div>{/if}
  {#if viewOptions.length > 1}
    <SegmentedControl label={t('ui.collection_toolbar.view')} {density} options={viewOptions} value={view} interaction={false} onvaluechange={changeView} />
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-collection-toolbar__root {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) 0;
  }
  .smrt-collection-toolbar__search {
    flex: 1 1 14rem;
    max-width: 24rem;
  }
  .smrt-collection-toolbar__filters, .smrt-collection-toolbar__actions, .smrt-collection-toolbar__bulk {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
  }
  .smrt-collection-toolbar__bulk {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-collection-toolbar__spacer {
    flex: 1;
  }
  /* Controls a host renders in the filters/actions snippets inherit it too. */
  .smrt-collection-toolbar__root[data-density='touch'] {
    --smrt-control-target-min: var(--smrt-touch-target-min);
  }
  .smrt-collection-toolbar__root[data-density='comfortable'] {
    --smrt-control-target-min: calc(var(--smrt-touch-target-min) * 0);
  }
}

@layer smrt.theme {
  .smrt-collection-toolbar__root {
    color: var(--smrt-color-on-surface);
  }
  .smrt-collection-toolbar__highlighted {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-collection-toolbar__bulk {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-collection-toolbar__count {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
  }
}

</style>
