/** ContentList-owned mounted data surface, shared by every presentation. */

import {
  type DataSurfaceDescriptor,
  type DataSurfaceJsonObject,
  type DataSurfaceJsonValue,
  type DataSurfaceRegistry,
  type DataTableCommand,
  type DataTableControlledStateApplier,
  type DataTableController,
  mountListDataSurface,
} from '@happyvertical/smrt-ui/data';
import type { ContentListViewMode } from './content-list-controller.js';

/** Freshness and truncation metadata published by ContentList. */
export interface ContentListSurfaceFreshness {
  /** Whether the currently rendered rows are stale relative to the backend. */
  stale: boolean;
  /** Whether a refresh request is currently in flight. */
  refreshing: boolean;
  /** Whether the client is operating without network connectivity. */
  offline: boolean;
  /** ISO timestamp of the last successful query update, or `null`. */
  lastUpdated: string | null;
  /** Whether the backing result set was truncated at a query ceiling. */
  truncated: boolean;
  /** Human-readable freshness or truncation warnings for the surface. */
  warnings: readonly string[];
}

/** App-owned ContentList state folded into the mounted surface snapshot. */
export interface ContentListSurfaceContext {
  /** Current presentation mode (`grid`, `detailed`, or `compact`). */
  viewMode: ContentListViewMode;
  /** Active query fingerprint, or `null` when none is established. */
  queryFingerprint: string | null;
  /** Total matching row count across pages, or `null` if unknown. */
  totalRows: number | null;
  /** Current freshness metadata for the rendered results. */
  freshness: ContentListSurfaceFreshness;
}

/** Options for mounting a ContentList surface via {@link registerContentListDataSurface}. */
export interface ContentListSurfaceRegistrationOptions {
  /** Registry on which the ContentList surface is mounted. */
  registry: DataSurfaceRegistry;
  /** Descriptor declaring identity, columns, controls, actions, and limits. */
  descriptor: DataSurfaceDescriptor;
  /** Headless controller backing search, filter, sort, page, and selection state. */
  controller: DataTableController;
  /** Initial ContentList-owned state folded into every published snapshot. */
  context: ContentListSurfaceContext;
  /** Carries the mounted identity's monotonic revision across re-registration. */
  initialRevision?: number;
  /** Called initially at mount and whenever the mounted revision advances. */
  onRevision?: (revision: number) => void;
  /**
   * ContentList-owned constraints that must hold before a visible command is
   * acknowledged. Returning false denies the command rather than publishing a
   * transient state which a later component effect would correct.
   */
  acceptsTableCommand?: (command: DataTableCommand) => boolean;
  /** Controlled-controller settlement callback passed through to `mountListDataSurface`. */
  applyControlledState?: DataTableControlledStateApplier;
  /** Switches ContentList's rendered presentation mode. */
  setViewMode(viewMode: ContentListViewMode): void;
  /** Triggers a manual refresh; returning `false` denies the command. */
  refresh?: () => boolean | Promise<boolean>;
  /** Triggers a retry of a failed query; returning `false` denies the command. */
  retry?: () => boolean | Promise<boolean>;
  /** Moves focus to the ContentList root or primary interactive element. */
  focus?: () => void;
  /** Scrolls the ContentList into view. */
  reveal?: () => void;
  /** Temporarily highlights the ContentList surface in the UI. */
  highlight?: () => void;
}

/** Handle returned by {@link registerContentListDataSurface} to update or unmount. */
export interface ContentListSurfaceHandle {
  /** Publish updated ContentList context state, advancing revision if changed. */
  update(context: ContentListSurfaceContext): void;
  /** Unsubscribe from the controller and unregister the surface. */
  destroy(): void;
}

const VIEWS = new Set<ContentListViewMode>(['grid', 'detailed', 'compact']);

function contextState(
  context: ContentListSurfaceContext,
): DataSurfaceJsonObject {
  return {
    viewMode: context.viewMode,
    queryFingerprint: context.queryFingerprint,
    totalRows: context.totalRows,
    freshness: {
      stale: context.freshness.stale,
      refreshing: context.freshness.refreshing,
      offline: context.freshness.offline,
      lastUpdated: context.freshness.lastUpdated,
      truncated: context.freshness.truncated,
      warnings: [...context.freshness.warnings],
    },
  };
}

function payloadObject(
  value: DataSurfaceJsonValue | undefined,
): Record<string, DataSurfaceJsonValue> | undefined {
  return value && !Array.isArray(value) && typeof value === 'object'
    ? value
    : undefined;
}

/** Register one stable ContentList identity independently of its view mode. */
export function registerContentListDataSurface(
  options: ContentListSurfaceRegistrationOptions,
): ContentListSurfaceHandle {
  let currentContext = options.context;
  let destroyed = false;
  const handle = mountListDataSurface({
    registry: options.registry,
    descriptor: options.descriptor,
    controller: options.controller,
    context: contextState(options.context),
    initialRevision: options.initialRevision,
    onRevision: options.onRevision,
    acceptsTableCommand: options.acceptsTableCommand,
    applyControlledState: options.applyControlledState,
    refresh: options.refresh,
    retry: options.retry,
    focus: options.focus,
    reveal: options.reveal,
    highlight: options.highlight,
    onControl(controlId, payload) {
      if (controlId !== 'set-view') return { ok: false };
      const view = payloadObject(payload)?.view;
      if (typeof view !== 'string' || !VIEWS.has(view as ContentListViewMode)) {
        return { ok: false };
      }
      const viewMode = view as ContentListViewMode;
      currentContext = { ...currentContext, viewMode };
      handle.update(contextState(currentContext));
      options.setViewMode(viewMode);
      return { ok: true };
    },
  });
  return {
    update(next: ContentListSurfaceContext) {
      if (destroyed) return;
      currentContext = next;
      handle.update(contextState(next));
    },
    destroy() {
      destroyed = true;
      handle.destroy();
    },
  };
}
