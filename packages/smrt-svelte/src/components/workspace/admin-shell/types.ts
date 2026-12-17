import type { Component, Snippet } from 'svelte';
import type { ShellLayout } from './layout.js';
import type { PhoneBottomBarItem } from './mobile-shell.js';
import type { ShellRegion, ShellSlot } from './slots.js';

export type PanelEdge = 'top' | 'left' | 'right' | 'bottom';

/**
 * Keys of resizable widths: the four edges plus the docked `panel` (the column
 * between the left sidebar and the main area, `AdminShell` `panel`).
 */
export type ShellSizeKey = PanelEdge | 'panel';
export type ShellScope = 'app' | 'tenant' | 'focus' | 'system';
export type PanelState = 'hidden' | 'collapsed' | 'expanded';
export type VisiblePanelState = Exclude<PanelState, 'hidden'>;
export type PanelPresentation = 'push' | 'overlay';
/**
 * Width class the shell is laid out for: `phone` up to 48rem (edges become
 * drawers), `tablet` up to 64rem, `desktop` from 64rem. See
 * `ADMIN_SHELL_PHONE_QUERY` / `ADMIN_SHELL_DESKTOP_QUERY`.
 */
export type ShellViewport = 'phone' | 'tablet' | 'desktop';
/**
 * How a side edge is presented on phones: `drawer` (the default, slides in
 * from its side), `sheet` (right edge only: rises from the bottom), or
 * `hidden` (not rendered on phones; the host shows its content elsewhere).
 */
export type PhonePanelPresentation = 'drawer' | 'sheet' | 'hidden';
export type ActivityStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface ShellHotkeyBinding {
  code: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface ShellPanelConfig {
  /** Explicit message provenance; host-authored labels omit this key. */
  labelKey?: string;
  edge: PanelEdge;
  scope: ShellScope;
  label: string;
  initial: PanelState;
  /** Default visibility while the panel is still available in Layout settings. */
  visibleByDefault?: boolean;
  presentation: PanelPresentation;
  hotkey: ShellHotkeyBinding | null;
  collapsedSize: string;
  expandedSize: string;
  exclusiveGroup?: string;
  /**
   * Open/closed state per viewport class, applied on first render and again
   * whenever the viewport class changes (e.g. `{ phone: 'collapsed', tablet:
   * 'collapsed', desktop: 'expanded' }`). The user's toggle sticks until the
   * class changes. An edge with viewport defaults never persists its state.
   */
  viewportDefaults?: Partial<Record<ShellViewport, VisiblePanelState>>;
  /** Phone presentation of a side edge (default `drawer`). */
  phone?: PhonePanelPresentation;
  /**
   * Media query under which an expanded `push` side edge is laid over the
   * page (sliding in above a scrim) instead of pushing it aside, on tablet
   * and desktop. Above it the edge docks as usual. Phones keep their
   * `phone` presentation. E.g. `'(max-width: 99.9375rem)'` overlays up to
   * the Material 3 "Large" window class (under 1600px).
   */
  overlayMedia?: string;
  /**
   * Right edge (the dock): close it when a card inside announces that it
   * navigated the page (`announceShellNavigation`), but only while the dock
   * is laid over the page (an overlay or a phone sheet). Default `true`; a
   * dock beside the page always stays open.
   */
  closeOnNavigate?: boolean;
  /**
   * Drag-to-resize for a `push` side edge on tablet/desktop: a separator on
   * the edge's inner border (pointer drag, arrow keys, Home/End, double-click
   * or Enter to reset). `true` uses the default limits.
   */
  resizable?: boolean | ShellPanelResize;
  /**
   * What the settings adapter stores for this edge (default: everything).
   * `false` stores nothing; `{ state: false }` keeps only the size.
   */
  persist?: boolean | ShellPanelPersist;
  /**
   * Keep the edge's panel content mounted (and hidden) while the edge is
   * collapsed, instead of unmounting it. Use it when the panel holds state
   * that must survive closing, such as an assistant chat's draft on the
   * phone sheet. Applies to the expanded content (`appPanel`,
   * `tenantPanel`, the focus panel, `systemPanel`); the rail still renders
   * as usual. A hidden edge unmounts everything.
   */
  keepMounted?: boolean;
  /**
   * `false`: a side edge has no rail: no focus-tool buttons or edge toggle,
   * open or closed, and no space while closed (nothing to tab to). A host
   * opens and closes it from elsewhere, e.g. a dock toggle in the header.
   * Edit mode still shows its region controls. Default `true`.
   */
  rail?: boolean;
}

/** Limits for a resizable side edge, in CSS pixels. */
export interface ShellPanelResize {
  /** Smallest expanded width (default 240). */
  min?: number;
  /** Largest expanded width (default 720). */
  max?: number;
  /** Arrow-key step (default 16; Shift multiplies by 4). */
  step?: number;
}

/** Which of an edge's user settings the settings adapter stores. */
export interface ShellPanelPersist {
  /** Open/closed state (default true). */
  state?: boolean;
  /** Resized width (default true). */
  size?: boolean;
}

export type ShellPanelDefaults = Partial<
  Record<PanelEdge, Partial<ShellPanelConfig> | false>
>;

export interface ShellSettingsDelta {
  hotkeysEnabled?: boolean;
  keymap?: Partial<Record<PanelEdge, ShellHotkeyBinding | null>>;
  panels?: Partial<Record<PanelEdge, PanelState>>;
  /** Resized expanded widths in px; `null` resets to the configured size. */
  sizes?: Partial<Record<ShellSizeKey, number | null>>;
  activeFocusToolId?: string | null;
  /**
   * The user's shell layout customization (panel visibility, navigation
   * order and visibility). Stored here only when the host passes neither
   * `layout` nor `onlayoutchange` to `AppShell`.
   */
  layout?: ShellLayout;
}

export interface ShellSettingsAdapter {
  read(): ShellSettingsDelta | null | Promise<ShellSettingsDelta | null>;
  write(delta: ShellSettingsDelta): void | Promise<void>;
}

export interface ResolvedShellConfig {
  panels: Record<PanelEdge, ShellPanelConfig>;
}

export interface ShellFocusToolSubject {
  type: string;
  id: string;
  label?: string;
}

/**
 * Visual presentation strategy for the left sidebar navigation (`TenantNav`),
 * layered over `applyShellLayout()` so user layout customizations carry
 * across presentations.
 *
 * - `'contextual-tree'`: Section-grouped sidebar where child contexts,
 *   contextual sessions, and actions nest under their parent section.
 * - `'palette'`: Tools + Layers style. Primary navigation tools form a
 *   responsive multi-column icon grid when widened (collapsing to one column
 *   in the narrow rail), with parent context "Layers" stacked underneath.
 */
export type ShellSidebarPresentation = 'contextual-tree' | 'palette';

/** Labelled, collapsible group of tenant navigation links. */
export interface ShellNavGroup {
  /**
   * Stable identity for layout customization ({@link ShellLayout}). Defaults
   * to `heading`; set it when the heading is translated or may be renamed.
   */
  id?: string;
  heading: string;
  /**
   * `false` renders the items flat, without a visible heading; the group keeps
   * an accessible name. Hosts suggest it; a user's layout can override it.
   */
  showTitle?: boolean;
  /**
   * The section's icon: a shell icon name (`SHELL_SECTION_ICONS`) or a name
   * the host's `iconComponent` renders. Shown by `navMode: 'sections'` and
   * `'palette'`; the user can override it in the layout (`sections[id].icon`).
   */
  icon?: string;
  /**
   * Where the section's or layer's own page (overview) lives. Clicking the
   * section/layer heading navigates here; without it `sectionHref(id)` or the
   * first visible item's href is used where clickable headings apply.
   */
  href?: string;
  /** Optional trailing action or badge control on the group/layer header (sibling to heading link). */
  action?: ShellNavItemAction;
  /** Optional summary badge count/text rendered beside the group heading. */
  badge?: number | string | null;
  /** Accessible description of `badge` when set. */
  badgeLabel?: string;
  /** Optional status label shown on layer/context headers (e.g. "Operating"). */
  status?: string;
  /** Optional tone for status/badge accents (`neutral | info | warning | error | success`). */
  tone?: ShellStatusTone;
  /** Optional secondary metadata line on layer headers. */
  meta?: string;
  /**
   * Structural hint for hosts and presentations (e.g. `'section'` or
   * `'layer'`): a `'layer'` group renders in the Layers stack without adding
   * a duplicate top-tool icon in `'palette'` mode.
   */
  kind?: string;
  /** Suggested expanded state for collapsible layers in `'palette'` mode (default `true`). */
  expanded?: boolean;
  /** Explicit active state override for section/palette tool highlighting across aliased routes. */
  current?: boolean;
  items: ShellNavItem[];
}

/**
 * Optional trailing action link or button on a {@link ShellNavItem} or
 * {@link ShellNavGroup}, for example a settings gear link or an unanswered-
 * question badge button. Rendered as a sibling of the row's primary link (never
 * nested inside it). Not rendered when the nav is collapsed.
 */
export interface ShellNavItemAction {
  /** Destination URL when this action navigates; omit for button-only actions. */
  href?: string;
  /** Accessible name and tooltip, e.g. "Sales options" or "3 unanswered questions". */
  label: string;
  /** Icon name from the set `ShellNavItem.icon` uses. Defaults to `'settings'` when `badge` is absent. */
  icon?: string;
  /** Optional count/text badge rendered on the action control (e.g. unanswered question count). */
  badge?: number | string | null;
  /** Optional visual tone for badge/action styling. */
  tone?: ShellStatusTone;
  /** Optional click handler; when paired with `href`, call `event.preventDefault()` to handle in-place. */
  onclick?: (event: MouseEvent) => void;
  /**
   * `'always'` renders the action whenever the nav is expanded; `'active'`
   * renders it only while the item's section is current (absent otherwise).
   * Default `'always'`.
   */
  visibility?: 'always' | 'active';
}

export interface ShellNavItem {
  /**
   * Stable identity for layout customization ({@link ShellLayout}). Defaults
   * to `href`; set it when the href may change or two items share one.
   */
  id?: string;
  href: string;
  label: string;
  /**
   * Set by `applyShellLayout` on an item the user renamed: the host's original
   * label (`label` then holds the user's). Hosts do not set it.
   */
  defaultLabel?: string;
  icon?: string;
  description?: string;
  badge?: number | string | null;
  /** Accessible description of `badge` when set. */
  badgeLabel?: string;
  /** Optional concise status pill (e.g. "Active", "Intake", "Operating"). */
  status?: string;
  /** Optional tone for status/badge accents. */
  tone?: ShellStatusTone;
  /** Optional semantic kind (e.g. `'project'`, `'session'`, `'planning'`, `'discussion'`). */
  kind?: string;
  /** Optional parent section/context id metadata for host/session correlation. */
  parentContext?: string;
  /** Restrict active highlight to exact `currentHref === href` matches. */
  exact?: boolean;
  /** Optional click handler for opening a contextual thread/panel without full navigation. */
  onclick?: (event: MouseEvent) => void;
  /**
   * Show a "needs attention" dot on the item (also over its icon when the
   * nav is collapsed). `true` announces the default label ("Needs
   * attention"); a string is the accessible label to announce instead
   * (e.g. "A background job failed recently").
   */
  attention?: boolean | string | null;
  children?: ShellNavItem[];
  /**
   * Explicit current state. When defined it overrides the computed
   * longest-href match for this item's own link (`aria-current`).
   */
  current?: boolean;
  /**
   * Trailing action link or button. "Section current" means: for an item in a
   * {@link ShellNavGroup}, any item of the group, their children, or any
   * action href is the current page; for a top-level item, the item, its
   * children, or its action href is current.
   */
  action?: ShellNavItemAction;
}

/** Tenant option rendered by {@link WorkspaceAccountMenu}. */
export interface WorkspaceAccountTenant {
  id: string;
  label: string;
  roleLabel?: string;
  disabled?: boolean;
}

/**
 * A host-supplied destination or action in {@link WorkspaceAccountMenu}
 * (caller-owned, e.g. Approvals or History), shown before Settings. A positive
 * `badge` shows a count on the item and on the closed trigger.
 */
export interface WorkspaceAccountMenuItem {
  /** Stable id (never shown). */
  id: string;
  label: string;
  /** Navigates (a link); without it the item is a button calling `onselect`. */
  href?: string;
  /** Uses a full document navigation for this link in SvelteKit. */
  reload?: boolean;
  /** Runs when the item is chosen (also for a link, before navigation). */
  onselect?: () => void;
  /** Count shown as a badge when greater than zero (capped display at 99+). */
  badge?: number | null;
  /** Accessible description of the badge, e.g. "3 waiting"; default the count. */
  badgeLabel?: string;
}

export interface ShellFocusTool {
  id: string;
  label: string;
  description?: string;
  order?: number;
  badge?: number | string | null;
  /** Optional icon component rendered by the default focus rail. */
  icon?: Component | null;
  component?: Component | null;
  render?: Snippet<[{ tool: ShellFocusTool }]>;
  scopeId?: string;
  subject?: ShellFocusToolSubject;
  activityKinds?: string[];
}

/** Options for opening a dock tool from code (see `useShellDock`). */
export interface ShellDockOpenOptions {
  /** Move focus into the dock once it is open. Default true. */
  focus?: boolean;
  /**
   * Where focus goes back to when the dock closes. Default: the element
   * focused when the dock was opened.
   */
  returnFocus?: HTMLElement | null;
}

export interface ShellActivity {
  id: string;
  label: string;
  kind: string;
  scope: ShellScope;
  status: ActivityStatus;
  subject?: ShellFocusToolSubject;
  edge?: PanelEdge;
  progress?: number | null;
  detailHref?: string;
  message?: string;
  createdAt?: string;
  updatedAt?: string;
  cancel?: () => void | Promise<void>;
}

export interface ShellActivityFilter {
  edge?: PanelEdge;
  scope?: ShellScope;
  kind?: string | string[];
  status?: ActivityStatus | ActivityStatus[];
  subject?: ShellFocusToolSubject;
}

export interface ShellActivityBadge {
  count: number;
  running: number;
  hasFailed: boolean;
  progress: number | null;
}

export interface ShellActivityEvent {
  type: 'upsert' | 'transition' | 'remove';
  activity: ShellActivity;
  previous?: ShellActivity;
}

export type ShellStatusTone =
  | 'neutral'
  | 'success'
  | 'warning'
  | 'error'
  | 'info';

export interface ShellStatusChip {
  id: string;
  label: string;
  value?: string | number;
  tone?: ShellStatusTone;
  href?: string;
}

export interface ShellSystemItem {
  id: string;
  label: string;
  status: string;
  detail?: string;
  href?: string;
  updatedAt?: string;
}

export interface ShellSystemPanel {
  id: string;
  label: string;
  items: ShellSystemItem[];
}

export interface ShellStateSnapshot {
  panels: Record<PanelEdge, PanelState>;
  viewport: ShellViewport;
  activeFocusToolId: string | null;
  settings: ShellSettingsDelta;
}

/** Phone behavior switches for `AdminShell` (`scrim`, `swipeToClose` and `hideOnScroll` default on). */
export interface AdminShellPhoneOptions {
  /** Dim the page behind an open side drawer or sheet; a tap closes it (default true). */
  scrim?: boolean;
  /** Close drawers by swiping them away: left drawer left, right drawer right, sheet down (default true). */
  swipeToClose?: boolean;
  /** Hide the `phoneTopBar` while scrolling down (default true). */
  hideOnScroll?: boolean;
}

/**
 * The in-place layout editing surface `AppShell` hands to `AdminShell`. While
 * `active`, every slot of a visible region renders as a labelled drop zone
 * (`zone` draws its content) and each region in `hiddenRegions` renders as a
 * thin strip (`strip`).
 */
export interface ShellLayoutEditSurface {
  active: boolean;
  /** The slot highlighted as the current drop target, if any. */
  highlight?: ShellSlot | null;
  /** Content of one slot's drop zone. */
  zone: Snippet<[ShellSlot]>;
  /** Regions the user hid, drawn as strips so they can be shown again. */
  hiddenRegions?: readonly ShellRegion[];
  /** Content of one hidden region's strip. */
  strip?: Snippet<[ShellRegion]>;
  /** Edit controls on a visible region (e.g. a hide button). */
  regionControl?: Snippet<[ShellRegion]>;
}

/**
 * What a host's `sectionActions` snippet receives for each navigation section
 * while the layout is being edited: render icon buttons (e.g. an Options gear
 * or Help) and they join the section's overlay icons and floating toolbar.
 */
export interface ShellSectionActionsContext {
  /** The section id (`ShellNavGroup.id ?? heading`, or `custom:...`). */
  sectionId: string;
  /** The section's current (possibly renamed) label. */
  label: string;
  /** A user-created section. */
  custom: boolean;
  /** Always `true` today; actions render only while the layout is edited. */
  editing: boolean;
}

export interface AdminShellProps {
  title?: string;
  /** Optional destination for the default brand and compact rail mark. */
  homeHref?: string;
  /**
   * Show the edge toggle buttons (and their hotkey hints) that open and close
   * the drop-down edge panels: `true` for all four edges, or a per-edge map.
   * Default `false`: no toggles, no hotkeys, and each region is laid out
   * inline (its slots and content visible) instead of a collapsed bar that
   * expands as a drop-down. Visibility then comes from the layout
   * (`ShellLayout.panels`). Existing apps keep the old behaviour with `true`.
   * A phone still gets the Menu opener and drawer for the left sidebar.
   */
  edgeToggles?: boolean | Partial<Record<PanelEdge, boolean>>;
  /**
   * Draw the hairline above the sidebar footer slots (`leftSidebar.footer`,
   * `rightSidebar.footer`) and above the footer of the collapsed left rail.
   * Default `true`. A host whose neighbouring column
   * draws its own line at that height (a docked panel's composer) turns it
   * off so the two do not clash.
   */
  sidebarFooterDivider?: boolean;
  /**
   * Keep the expanded left sidebar footer controls (compact account, utility
   * icons, and collapse chevron) in one horizontal flex-wrap icon row at the
   * bottom of the sidebar instead of splitting a separate utility row above it.
   */
  compactLeftFooter?: boolean;
  /**
   * Keyboard shortcuts (WASD, `?`). Default: active only for edges that have
   * toggles. `true` enables them for every edge (the panels then behave as
   * drop-downs without a button); `false` disables them.
   */
  hotkeys?: boolean;
  /**
   * The brand is rendered by the host as a slot item (`AppShell` supplies
   * `item:brand` in `header.start`), so the top band does not draw its own.
   */
  brandInSlot?: boolean;
  /**
   * @deprecated Alias for `edgeToggles.left`: `true` shows the left edge's
   * toggle, `false` hides it even when `edgeToggles` is on.
   */
  showTenantToggle?: boolean;
  /** Optional brand logo URL. */
  logoSrc?: string;
  /** Alternative text for the logo (decorative by default). */
  logoAlt?: string;
  /** Custom brand content, receiving whether it is in the compact rail. */
  brand?: Snippet<[{ compact: boolean }]>;
  /**
   * Content rendered beside the brand (e.g. a notification bell), outside the
   * home link, in the top band and the left-rail header. Adds a
   * `.smrt-admin-shell__brand-row` wrapper only when given.
   */
  brandEnd?: Snippet<[{ compact: boolean }]>;
  subtitle?: string;
  config?: ShellPanelDefaults;
  settings?: ShellSettingsDelta;
  settingsAdapter?: ShellSettingsAdapter;
  storageKey?: string;
}

export const PANEL_EDGES: PanelEdge[] = ['top', 'left', 'right', 'bottom'];

export const EDGE_SCOPES: Record<PanelEdge, ShellScope> = {
  top: 'app',
  left: 'tenant',
  right: 'focus',
  bottom: 'system',
};

export const SCOPE_EDGES: Record<ShellScope, PanelEdge> = {
  app: 'top',
  tenant: 'left',
  focus: 'right',
  system: 'bottom',
};

/**
 * Public element ids of AdminShell's regions, stable for `aria-controls`,
 * skip links, and host styling. `main` is the page scroller: the shell is
 * pinned to the viewport and page content scrolls inside it.
 */
export const ADMIN_SHELL_REGION_IDS = {
  header: 'smrt-admin-shell-header',
  top: 'smrt-admin-shell-top-panel',
  left: 'smrt-admin-shell-left-panel',
  right: 'smrt-admin-shell-right-panel',
  bottom: 'smrt-admin-shell-bottom-panel',
  main: 'smrt-admin-shell-main',
} as const;

/** One row of the menu, as passed to the `meta` and `actions` snippets. */
export interface ShellSectionMenuEntry {
  id: string;
  href: string;
  /** The displayed label (the user's rename, else the host's). */
  label: string;
  /** The host's label. */
  defaultLabel: string;
  icon?: string;
  hidden: boolean;
  item: ShellNavItem;
}

/**
 * A phone bottom bar entry whose icon is a component, or a name (`icon` as a
 * string, or `iconName`) drawn like navigation icons: a built-in shell icon
 * name draws that icon, any other name goes to the bar's `iconComponent` (as in
 * `TenantNav`). A missing name draws the placeholder glyph.
 */
export type PhoneBottomBarEntry = Omit<PhoneBottomBarItem, 'icon'> & {
  icon?: PhoneBottomBarItem['icon'] | string;
  iconName?: string;
};
