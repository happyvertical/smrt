<script lang="ts">
import {
  type ColorScheme,
  type ContrastPreference,
  type PaletteId,
  type ThemeAppearance,
  type ThemeConfig,
  type ThemePreset,
  ThemeProvider,
} from '@happyvertical/smrt-ui/themes';
import '@happyvertical/smrt-ui/themes/styles/all.css';
import '@happyvertical/smrt-ui/themes/styles/base.css';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data';
import {
  createI18nContext,
  type I18nSnapshot,
  tryGetI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type Component, type Snippet, tick, untrack } from 'svelte';
import { M as SORTABLE_STRINGS } from '../../i18n/strings.sortable.js';
import { M } from '../../i18n/strings.workspace.js';
import Provider from '../../Provider.svelte';
import type { User } from '../../state/app-state.js';
import type { WebMcpProviderConfig } from '../../web/webmcp-provider.js';
import CommandPalette from '../command-palette/CommandPalette.svelte';
import { formatSortableAnnouncement } from '../sortable/announce.js';
import { createSortable } from '../sortable/controller.svelte.js';
import AdminShell from '../workspace/admin-shell/AdminShell.svelte';
import AppScopePanel from '../workspace/admin-shell/AppScopePanel.svelte';
import { setAdminShell } from '../workspace/admin-shell/context.js';
import {
  applyShellLayout,
  normalizeShellLayout,
  resolveShellPlacements,
  type ShellLayout,
} from '../workspace/admin-shell/layout.js';
import { setShellLayout } from '../workspace/admin-shell/layout-context.js';
import { ShellLayoutController } from '../workspace/admin-shell/layout-controller.svelte.js';
import ShellBrand from '../workspace/admin-shell/ShellBrand.svelte';
import ShellIconButton from '../workspace/admin-shell/ShellIconButton.svelte';
import ShellNavEditor from '../workspace/admin-shell/ShellNavEditor.svelte';
import { resolveShellConfig } from '../workspace/admin-shell/settings.js';
import {
  SHELL_REGION_MESSAGES,
  SHELL_SLOT_MESSAGES,
  SHELL_SLOT_SHORT_MESSAGES,
} from '../workspace/admin-shell/slot-labels.js';
import {
  resolveSlot,
  SHELL_SLOTS,
  type ShellPlacementItem,
  type ShellRegion,
  type ShellSlot,
  shellDockItemId,
  shellHostSlotItemId,
  slotRegion,
} from '../workspace/admin-shell/slots.js';
import { createShellState } from '../workspace/admin-shell/state.svelte.js';
import TenantNav from '../workspace/admin-shell/TenantNav.svelte';
import {
  provideShellTargets,
  shellTargetAction,
} from '../workspace/admin-shell/targets.js';
import {
  type AdminShellProps,
  PANEL_EDGES,
  type PanelEdge,
  type ShellNavGroup,
  type ShellNavItem,
  type ShellPanelDefaults,
  type ShellPanelResize,
  type ShellSectionActionsContext,
  type ShellSidebarPresentation,
  type ShellViewport,
} from '../workspace/admin-shell/types.js';
import DockSlot from './DockSlot.svelte';
import DockToggles from './DockToggles.svelte';
import type { DockToggle } from './dock-toggle.js';
import PhoneTabBar from './PhoneTabBar.svelte';
import {
  type PhoneTabBarOptions,
  phoneTabNavEntries,
  planPhoneTabs,
  resolvePhoneTabBar,
} from './phone-tabs.js';
import RuntimeDiagnosticsWebMcp from './RuntimeDiagnosticsWebMcp.svelte';
import ShellAccountMenu from './ShellAccountMenu.svelte';
import ShellColorSchemeToggle from './ShellColorSchemeToggle.svelte';
import type { ShellUser } from './shell-user.js';
import type {
  AppShellAccountMenu,
  AppShellCommandPalette,
  AppShellPanelToggle,
  AppShellVoiceToggle,
  ShellSlotItem,
} from './slot-item.js';
import ThemeFonts from './ThemeFonts.svelte';
import { runViewTransition } from './view-transition.js';

interface Props {
  /** Request-scoped locale and resolved messages; forwarded to Provider unchanged. */
  i18n?: I18nSnapshot;
  /** Application name shown in the shell brand and app panel. */
  title?: string;
  /** Secondary line under the application name in the shell brand. */
  subtitle?: string;
  /** Logo shown before the title in the shell brand (and as the compact rail mark). */
  logoSrc?: string;
  /** Alternative text for the logo (decorative by default: the title names the app). */
  logoAlt?: string;
  /** Where the brand links to (e.g. the app's home); unlinked when omitted. */
  homeHref?: string;
  /** localStorage key for the user's shell layout preferences. */
  storageKey?: string;
  /** Navigation rendered in the tenant (left) panel. */
  nav?: ShellNavItem[];
  /** Grouped navigation sections rendered below the flat `nav` items. */
  navGroups?: ShellNavGroup[];
  /** Current path, used to highlight the active link (e.g. `page.url.pathname`). */
  currentHref?: string;
  /** Tenant label shown in the app panel. */
  tenantLabel?: string;
  /** Environment badge text (e.g. `local`). */
  environment?: string;
  /** When set, the app panel links here (e.g. a settings route). */
  settingsHref?: string;
  /**
   * The signed-in user's account menu: the built-in item `item:account`
   * (shown when `user` is set). Default slot `leftSidebar.footer`: the full
   * identity in the expanded sidebar footer, the avatar alone at the bottom of
   * the collapsed rail; on phones the avatar sits at the end of the header
   * band. Menu: name and email, Settings (`settingsHref`) and Sign out
   * (`onSignOut` or `signOutHref`). `false` opts out; `{ slot }` overrides the
   * default slot (users can still move it in the layout editor).
   */
  accountMenu?: AppShellAccountMenu;
  /**
   * Called when the account menu's Sign out is chosen (wins over
   * `signOutHref`). May be async: the menu awaits it, shows a busy state, and
   * on rejection stays open with an inline error.
   */
  onSignOut?: () => unknown;
  /**
   * Where the account menu's Sign out link goes when there is no `onSignOut`.
   * A link is a GET: never point it at the runtime's POST-only `/sign-out`
   * route; pass `onSignOut` for that.
   */
  signOutHref?: string;
  /**
   * The light/dark switch as the built-in item `item:color-scheme`: an
   * icon-only toggle (moon or sun, "Dark mode" with `aria-pressed`). Default
   * slot `leftSidebar.footer`, where it renders in the sidebar's utility row
   * beside the collapse chevron, above the account menu, and stays a compact
   * icon in the collapsed rail; on phones it defaults to `header.end`. On by
   * default; `false` opts out, `{ slot }` sets the default slot (users can
   * still move it in the layout editor).
   */
  colorSchemeToggle?: boolean | { slot?: ShellSlot };
  /**
   * The command palette as the built-in item `item:command-palette` (default
   * slot `header.center`): a search-shaped trigger with the shortcut hint, a
   * search icon button on phones. Mounts the existing `CommandPalette`
   * (trigger, dialog and global shortcut). Off unless given.
   */
  commandPalette?: AppShellCommandPalette;
  /**
   * A docked panel between the left sidebar and the main area (sidebar, panel,
   * content), e.g. an assistant chat. Off unless given, so existing apps are
   * unchanged. Stays mounted while closed. Off phones it has a draggable,
   * keyboard-operable separator (`panelResize`); on phones it is a full-size
   * view over the content that the phone tab bar's panel tab (see
   * `panelToggle`) switches to.
   */
  panel?: Snippet<[{ viewport: ShellViewport; open: boolean }]>;
  /**
   * Turn the docked panel (and its toggle and phone tab) off without removing
   * the `panel` snippet, e.g. when the app runs as a plugin inside a host app
   * that is the chat. Default true.
   */
  panelEnabled?: boolean;
  /**
   * Whether the docked panel is open on tablet and desktop (bindable; the
   * host persists it). On phones the open state is internal: the panel starts
   * closed and closes when the location changes. Use the component’s
   * `openPanel()` method to open it at the current viewport.
   */
  panelOpen?: boolean;
  /** Accessible name of the docked panel (default "Panel"). */
  panelLabel?: string;
  /** Resizing of the docked panel; see `AdminShell` `panelResize` (default on). */
  panelResize?: boolean | ShellPanelResize;
  /** Width in px until the user resizes the panel (default 400). */
  panelSize?: number;
  /** Which side of the content the docked panel sits on (default `start`). */
  panelSide?: 'start' | 'end';
  /**
   * The built-in item `item:panel-toggle`: an icon button with `aria-pressed`
   * that opens and closes the docked panel. Default slot `leftSidebar.footer`,
   * kept as an icon in the collapsed rail; a tab in the phone tab bar. Needs
   * `panel`. `false` or omitted: no toggle (the host drives `panelOpen`).
   */
  panelToggle?: AppShellPanelToggle | false;
  /**
   * The built-in item `item:voice`: an icon button for a voice mode, default
   * slot `leftSidebar.footer`, above the panel toggle; kept as an icon in the
   * collapsed rail. See `AppShellVoiceToggle` (a toggle, or an honest
   * not-available-yet state). `false` or omitted: none.
   */
  voiceToggle?: AppShellVoiceToggle | false;
  /** Options for the Provider's WebMCP integration; passed through unchanged. */
  webmcp?: boolean | WebMcpProviderConfig;
  /**
   * The signed-in identity (`ShellUser`): the runtime's `SessionLayoutUser`
   * (`data.session.user`) or a full `User` both fit without a cast. It is
   * forwarded to the Provider unchanged; `null` renders the shell signed out.
   */
  user?: ShellUser;
  /** The user's resolved permission slugs, forwarded to the Provider for permission-gated UI. */
  permissions?: string[];
  /** Register the read-only runtime diagnostics WebMCP tool. */
  runtimeDiagnostics?: boolean;
  /** Initial panel states and presentation; forwarded to AdminShell. */
  config?: ShellPanelDefaults;
  /**
   * The user's layout customization (panel visibility, navigation order and
   * visibility), applied over `nav`, `navGroups` and `config`. Passing it
   * makes the host the owner: the shell never stores it, and reports edits
   * through `onlayoutchange` for the host to pass back. Pass `null` for "no
   * customization yet". Omit both `layout` and `onlayoutchange` to let the
   * shell keep the layout in the user's settings (`storageKey`).
   */
  layout?: ShellLayout | null;
  /** Called with the next layout whenever the user (or an assistant) edits it. */
  onlayoutchange?: (layout: ShellLayout) => void;
  /** Theme preset applied by the ThemeProvider. */
  preset?: ThemePreset;
  /** Light, dark or system color scheme; the user's persisted choice wins. */
  colorScheme?: ColorScheme;
  /**
   * The app's default colour palette (`blue`, `violet`, `teal`, `green`,
   * `orange`, `rose` or a registered custom id), passed to the ThemeProvider.
   * It applies until the user picks one; the user's persisted pick wins.
   */
  palette?: PaletteId;
  /**
   * Passed to the ThemeProvider. Unset, registered themes get their variables
   * inline and built-in presets use static stylesheets; `false` for a
   * registered theme that ships its own stylesheet.
   */
  inlineVariables?: boolean;
  /** Host-saved appearance for the initial render. */
  initialAppearance?: ThemeAppearance;
  /** Optional host asset loader for the resolved preset's additional font stylesheet. */
  loadThemeFontStylesheet?: (name: string) => Promise<unknown> | undefined;
  /** Corner radius scale passed to the ThemeProvider; the user's persisted choice wins. */
  borderRadius?: ThemeConfig['borderRadius'];
  /** Control target density passed to the ThemeProvider; the user's persisted choice wins. */
  density?: ThemeConfig['density'];
  /** Contrast preference passed to the ThemeProvider (`auto` follows the OS); the user's persisted choice wins. */
  contrast?: ContrastPreference;
  /** Extra app-panel content (e.g. selected-tenant notes). */
  appPanelDocs?: Snippet;
  /**
   * Dock slot, rendered inside the shell so a host can place an assistant in
   * a `ShellDockTool` without this package depending on it. It receives the
   * `DataSurfaceRegistry` of the Provider the shell mounts, the same instance
   * mounted routes register their surfaces on, so
   * `<AssistantDock {registry} />` sees them with no second registry. Routes
   * register on it when the `webmcp` UI is enabled (`webmcp: true`).
   */
  dock?: Snippet<[DataSurfaceRegistry]>;
  /**
   * Icon buttons, each placed in a shell `slot` (default `header.end`), each toggling
   * the `ShellDockTool` with the same id open and closed. `aria-pressed` and
   * `aria-expanded` follow the dock, focus moves into the dock when it
   * opens and back to the button when it closes (Escape included). The
   * `assistant` tool defaults to a chat-bubble icon. Hosts and assistants can
   * drive the same dock from code with `useShellDock()`.
   */
  dockToggles?: DockToggle[];
  /**
   * Host content for any shell slot (`header.start|center|end`,
   * `footer.start|center|end`, `leftSidebar.header|footer`,
   * `rightSidebar.header|footer`). Rendered before dock toggles placed in the
   * same slot. Each snippet is one movable item with id `slot:<slot>`; use
   * `slotItems` for individually movable content.
   */
  slots?: Partial<Record<ShellSlot, Snippet>>;
  /**
   * Host items with stable ids, each in a default slot. Users can move them
   * between slots in the layout editor (`ShellLayout.placements`). Rendered
   * after `slots` content and before dock toggles in the same slot.
   */
  slotItems?: ShellSlotItem[];
  /**
   * Opt in to editing the layout in place. Adds the built-in shell item
   * `item:layout-edit` (a pencil toggle, default slot `header.end`, or
   * `{ slot }`); while on, slots render as labelled drop zones, items and
   * navigation get grips, section headings get overlay icons and a floating
   * toolbar, and hidden regions render as strips with a show control. Hosts
   * and assistants drive it with `useShellLayout()` (`editing`,
   * `setEditing`). Off (the default) leaves existing apps unchanged.
   *
   * `{ floating: true }` instead renders the toggle as a fixed round button
   * in the top-right corner of the shell: not a placeable item (no slot, no
   * grip), so hidden regions never displace it. The header and right sidebar
   * reserve room for it so it covers none of their controls.
   */
  layoutEditing?:
    | boolean
    | { slot?: ShellSlot; floating?: boolean; trigger?: 'button' | 'none' };
  /**
   * Host icon buttons for each navigation section while the layout is edited
   * (e.g. an Options gear or Help), rendered in the section's overlay icons
   * and its floating toolbar. Receives the section id, label, whether it is
   * user-created, and `editing`.
   */
  sectionActions?: Snippet<[ShellSectionActionsContext]>;
  /**
   * `'items'` (default) lists every section's entries in the left sidebar.
   * `'sections'` lists only the sections, one icon link each, to the
   * section's own page (`ShellNavGroup.href`, else `sectionHref`, else its
   * first entry); render the entries there with `ShellSectionMenu`. In edit
   * mode the sidebar edits sections (grip, rename, hide, icon); entries are
   * edited on the section page.
   */
  navMode?: 'items' | 'sections' | 'sections-with-items';
  /**
   * Default sidebar visual presentation (`'contextual-tree'` section tree vs
   * `'palette'` Photoshop-style tool grid + stacked context layers). Users can
   * override this in layout preferences (`ShellLayout.navPresentation`). Default `'contextual-tree'`.
   */
  navPresentation?: ShellSidebarPresentation;
  /** Section page for groups without an `href` (e.g. user-created ones). */
  sectionHref?: (sectionId: string) => string | undefined;
  /** Renders host icon names for sections and entries. */
  iconComponent?: Component<{ name: string; size?: number }>;
  /**
   * Edge toggle buttons and WASD drop-down panels (see `AdminShell`).
   * Default `false`: regions are laid out inline and no toggles or hotkeys
   * exist. Pass `true` (or a per-edge map) for the previous behaviour.
   */
  edgeToggles?: AdminShellProps['edgeToggles'];
  /** Hairline above the sidebar footer (default true); see `AdminShell`. */
  sidebarFooterDivider?: AdminShellProps['sidebarFooterDivider'];
  /**
   * Show the top header band (`true` by default). When `false`, tablet and
   * desktop skip the top bar so sidebars and main start flush at `y = 0`;
   * phone keeps the compact drawer opener bar when `phoneTabBar` is off.
   */
  header?: boolean;
  /**
   * Show the product name (the `item:brand` entry; default `true`). A host
   * whose window title already carries the name turns it off.
   */
  brand?: boolean;
  /** Keyboard shortcuts; default follows `edgeToggles` (see `AdminShell`). */
  hotkeys?: boolean;
  /**
   * Phone bottom tab bar (default `false`): on phones, the footer region's
   * phone presentation (conceptually the footer's center slot) shows the first
   * N navigation items as icon + label tabs (`aria-current` from a nav
   * item's or group's `current`, else the longest `currentHref` match), then a tab for the first `dockToggles` entry (or a "Tools"
   * tab when the right edge has tools), then "More" opening the left drawer
   * when navigation overflows. `N` defaults to 4 and counts the dock tab;
   * `{ items }` overrides it. While on, the header "Tools" opener and the
   * header copy of the dock tab's toggle are not rendered on phones. Read once
   * at mount, like `config`.
   */
  phoneTabBar?: boolean | PhoneTabBarOptions;
  /**
   * Phone context bar over the top of the main region; see `AdminShell`
   * `phoneTopBar` (`PhoneTopBar` with `phoneTopBarFor` fits it). It replaces
   * the default "Menu" strip, also while the header is shown, so without a
   * "More" tab it must offer its own way to the navigation. With
   * `header={false}` and a "More" tab the default strip is left out, and this
   * is how an app fills it.
   */
  phoneTopBar?: Snippet<[{ hidden: boolean }]>;
  /**
   * How the right edge (dock tools) presents on phones: `'sheet'` rises from
   * the bottom above the tab bar (grabber, swipe down or Escape to close),
   * `'drawer'` slides in from the side. Default `'sheet'` when `phoneTabBar`
   * is on, else `'drawer'`. An explicit value wins over `config.right.phone`.
   * Read once at mount.
   */
  phoneDock?: 'sheet' | 'drawer';
  /**
   * Render the shell chrome (default). `false` mounts only the Provider and
   * ThemeProvider around `children`, retaining the canonical shell and layout
   * contexts: no navigation, sidebars, header, or footer. Hosts can compose
   * their own chrome and still render ShellSettingsPage against the same state.
   */
  chrome?: boolean;
  children: Snippet;
}

let {
  i18n,
  title = 'SMRT',
  subtitle,
  logoSrc,
  logoAlt,
  homeHref,
  storageKey = 'smrt-app-shell',
  nav = [],
  navGroups = [],
  currentHref = '',
  tenantLabel = '',
  environment = 'local',
  settingsHref,
  accountMenu = true,
  onSignOut,
  signOutHref,
  colorSchemeToggle = true,
  commandPalette,
  webmcp = false,
  user = null,
  permissions = [],
  runtimeDiagnostics = false,
  config,
  layout,
  onlayoutchange,
  preset = 'smrt',
  colorScheme = 'system',
  palette,
  inlineVariables,
  initialAppearance,
  loadThemeFontStylesheet,
  borderRadius,
  density,
  contrast,
  appPanelDocs,
  dock,
  dockToggles = [],
  panel: panelSnippet,
  panelEnabled = true,
  panelOpen = $bindable(true),
  panelLabel,
  panelResize,
  panelSize,
  panelSide,
  panelToggle = false,
  voiceToggle = false,
  slots: hostSlots,
  slotItems = [],
  layoutEditing = false,
  sectionActions,
  navMode = 'items',
  navPresentation = 'contextual-tree',
  sectionHref,
  iconComponent,
  edgeToggles = false,
  sidebarFooterDivider = true,
  header = true,
  brand = true,
  hotkeys,
  phoneTabBar = false,
  phoneDock,
  phoneTopBar,
  chrome = true,
  children,
}: Props = $props();
/** Stable id of the built-in brand item (title, subtitle). */
const SHELL_BRAND_ITEM_ID = 'item:brand';
/** Stable ids of the built-in header and account items (stored in layouts). */
const SHELL_ACCOUNT_ITEM_ID = 'item:account';
const SHELL_COLOR_SCHEME_ITEM_ID = 'item:color-scheme';
const SHELL_COMMAND_PALETTE_ITEM_ID = 'item:command-palette';
const SHELL_PANEL_TOGGLE_ITEM_ID = 'item:panel-toggle';
const SHELL_VOICE_ITEM_ID = 'item:voice';
const panel = $derived(panelEnabled ? panelSnippet : undefined);
const target = shellTargetAction(provideShellTargets());
/** Stable id of the built-in edit-layout toggle item. */
const layoutFloating = $derived(
  typeof layoutEditing === 'object' && layoutEditing.floating === true,
);
const layoutTriggerHidden = $derived(
  typeof layoutEditing === 'object' && layoutEditing.trigger === 'none',
);
const floatingTriggerShown = $derived(layoutFloating && !layoutTriggerHidden);
const SHELL_LAYOUT_EDIT_ITEM_ID = 'item:layout-edit';
// The shell itself sits above its Provider: seed its own request-local reader
// synchronously as well, so shell labels translate on the first SSR render.
const parentI18n = tryGetI18nContext();
const shellI18n = untrack(() => createI18nContext(i18n, parentI18n));
$effect(() => {
  shellI18n.snapshot = i18n;
});
// The document element follows the language this shell was given: a static
// `app.html` cannot, and a language switch happens without a document load.
$effect(() => {
  const locale = i18n?.locale;
  if (!locale) return;
  const root = document.documentElement;
  const previous = root.getAttribute('lang');
  root.setAttribute('lang', locale);
  return () => {
    if (previous === null) root.removeAttribute('lang');
    else root.setAttribute('lang', previous);
  };
});
const t = shellI18n.t;
// Every movable item, in default order: legacy `slots` snippets, `slotItems`,
// then dock toggles. Ids are stable (`slot:<slot>`, the host's id,
// `dock:<tool>`); the first of a duplicated id wins.
interface PlacedEntry extends ShellPlacementItem {
  render?: Snippet;
  toggle?: DockToggle;
  /** Kept in the collapsed left rail (see `ShellSlotItem.rail`). */
  rail?: boolean;
  /** Stays interactive and is not draggable while the layout is edited. */
  fixed?: boolean;
}
const entries = $derived.by(() => {
  const out: PlacedEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: PlacedEntry) => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    out.push(entry);
  };
  if (brand) {
    add({
      id: SHELL_BRAND_ITEM_ID,
      label: t(M['ui.app_shell.brand_item']),
      slot: 'header.start',
      render: brandItem,
    });
  }
  for (const slot of SHELL_SLOTS) {
    const render = hostSlots?.[slot];
    if (render) {
      add({
        id: shellHostSlotItemId(slot),
        label: t(M['ui.app_shell.slot_content'], {
          slot: t(SHELL_SLOT_MESSAGES[slot]),
        }),
        slot,
        render,
      });
    }
  }
  for (const item of slotItems) add({ ...item });
  if (voiceToggle) {
    add({
      id: SHELL_VOICE_ITEM_ID,
      label: voiceToggle.label,
      slot: voiceToggle.slot ?? 'leftSidebar.footer',
      render: voiceItem,
      rail: true,
    });
  }
  if (panel && panelToggle) {
    add({
      id: SHELL_PANEL_TOGGLE_ITEM_ID,
      label: panelToggle.label,
      slot: panelToggle.slot ?? 'leftSidebar.footer',
      render: panelToggleItem,
      rail: true,
    });
  }
  for (const toggle of dockToggles) {
    add({
      id: shellDockItemId(toggle.tool),
      label: toggle.label,
      slot: toggle.slot ?? 'header.end',
      toggle,
      rail: true,
    });
  }
  if (layoutEditing && !layoutFloating && !layoutTriggerHidden) {
    add({
      id: SHELL_LAYOUT_EDIT_ITEM_ID,
      label: t(M['ui.layout_edit.toggle']),
      slot:
        typeof layoutEditing === 'object'
          ? (layoutEditing.slot ?? 'header.end')
          : 'header.end',
      render: layoutToggle,
      fixed: true,
      rail: true,
    });
  }
  if (colorSchemeToggle !== false) {
    add({
      id: SHELL_COLOR_SCHEME_ITEM_ID,
      label: t(M['ui.app_shell.color_scheme_item']),
      slot:
        (typeof colorSchemeToggle === 'object'
          ? colorSchemeToggle.slot
          : undefined) ??
        (headerEnabled && shell.viewport === 'phone'
          ? 'header.end'
          : 'leftSidebar.footer'),
      render: colorSchemeItem,
    });
  }
  if (commandPalette) {
    add({
      id: SHELL_COMMAND_PALETTE_ITEM_ID,
      label: t(M['ui.app_shell.command_palette_item']),
      slot: 'header.center',
      render: commandPaletteItem,
    });
  }
  // Last, so on phones it ends the header band.
  if (user && accountMenu !== false) {
    add({
      id: SHELL_ACCOUNT_ITEM_ID,
      label: t(M['ui.app_shell.account_item']),
      slot:
        (typeof accountMenu === 'object' ? accountMenu.slot : undefined) ??
        (headerEnabled && shell.viewport === 'phone'
          ? 'header.end'
          : 'leftSidebar.footer'),
      render: accountItem,
    });
  }
  return out;
});
/** The right edge's phone presentation from `phoneDock` / `phoneTabBar`. */
function withEffectiveConfig(base: ShellPanelDefaults | undefined) {
  const mode =
    phoneDock ?? (resolvePhoneTabBar(phoneTabBar) ? 'sheet' : undefined);
  const right = base?.right;
  return !mode || right === false || (!phoneDock && right?.phone !== undefined)
    ? base
    : { ...base, right: { ...right, phone: mode } };
}
// The shell state lives here (not inside AdminShell) so the layout can reach
// it: panel overrides apply to it, and the user's layout is stored in it when
// the host does not own persistence. Keep `top` configurable so clearing a
// headerless override or resetting layout restores the header without remounting.
const shell = untrack(() =>
  createShellState({
    config: withEffectiveConfig(config),
    phoneNavigation: true,
    storageKey,
    layoutPanels: normalizeShellLayout(layout).panels,
  }),
);
// Context belongs to the state owner, including hosts that supply their own chrome.
setAdminShell(shell);

// Hosts that pass only `onlayoutchange` own persistence but not the value:
// keep it in memory so edits show at once.
let localLayout = $state<ShellLayout | undefined>();
const controlled = $derived(layout !== undefined);
const effectiveLayout = $derived(
  normalizeShellLayout(
    controlled ? layout : onlayoutchange ? localLayout : shell.settings.layout,
  ),
);
const headerEnabled = $derived(
  header !== false && effectiveLayout.header !== false,
);
const panelConfigForLayout = $derived<ShellPanelDefaults | undefined>(
  headerEnabled ? config : { ...config, top: false },
);
const applied = $derived(
  applyShellLayout(nav, navGroups, config, effectiveLayout),
);
const hasNav = $derived(applied.nav.length > 0 || applied.groups.length > 0);

// Phone tab bar: on only when asked for and there is something to show.
const tabBarBudget = $derived(resolvePhoneTabBar(phoneTabBar)?.items ?? 0);
const tabEntries = $derived(
  phoneTabNavEntries(applied.nav, applied.groups, navMode, sectionHref),
);
const tabBarOn = $derived(
  tabBarBudget > 0 &&
    (tabEntries.length > 0 ||
      dockToggles.length > 0 ||
      Boolean(panel && panelToggle)),
);
const tabDockToggle = $derived(tabBarOn ? dockToggles[0] : undefined);
// Without a dock toggle, a "Tools" tab opens the right edge while it has tools.
const tabToolsTab = $derived(
  !tabDockToggle && shell.isEdgeShown('right') && shell.focusTools.length > 0,
);
// Decided here once: the bar draws it, and its "More" replaces the top strip.
const tabPlan = $derived(
  planPhoneTabs(
    tabEntries,
    tabBarBudget,
    Boolean(tabDockToggle) || tabToolsTab || Boolean(panel && panelToggle),
  ),
);

const slotIds = $derived(resolveShellPlacements(entries, effectiveLayout));
const entriesFor = (name: ShellSlot): PlacedEntry[] => {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return slotIds[name].flatMap((id) =>
    (id === SHELL_ACCOUNT_ITEM_ID && accountInRail) ||
    (id === SHELL_COLOR_SCHEME_ITEM_ID && colorSchemeInSidebar) ||
    (name === 'leftSidebar.footer' && railFooterActive && byId.get(id)?.rail)
      ? []
      : (byId.get(id) ?? []),
  );
};
const slotSnippets: Record<ShellSlot, Snippet> = {
  'header.start': slot_0,
  'header.center': slot_1,
  'header.end': slot_2,
  'footer.start': slot_3,
  'footer.center': slot_4,
  'footer.end': slot_5,
  'leftSidebar.header': slot_6,
  'leftSidebar.footer': slot_7,
  'rightSidebar.header': slot_8,
  'rightSidebar.footer': slot_9,
};
const shellSlots = $derived.by(() => {
  const out: Partial<Record<ShellSlot, Snippet>> = {};
  for (const name of SHELL_SLOTS) {
    if (entriesFor(name).length > 0) out[name] = slotSnippets[name];
  }
  return out;
});

// Starting-state edits made through the layout API, applied once the layout
// carrying them is in force (or dropped if the host answered differently).
const pendingStart = new Map<PanelEdge, 'collapsed' | 'expanded'>();
$effect(() => {
  const panels = effectiveLayout.panels ?? {};
  shell.setLayoutPanels(panels);
  for (const [edge, state] of pendingStart) {
    const initial =
      panels[edge]?.initial ?? resolveShellConfig(config).panels[edge].initial;
    if (initial === state) shell.setPanelStart(edge, state);
  }
  pendingStart.clear();
});

const layoutApi = new ShellLayoutController({
  editable: () => !!layoutEditing,
  nav: () => nav,
  groups: () => navGroups,
  panels: () => panelConfigForLayout,
  layout: () => effectiveLayout,
  defaultNavPresentation: () => navPresentation,
  items: () => entries.map(({ id, label, slot }) => ({ id, label, slot })),
  commit(next) {
    // A changed starting state is an explicit edit: show it now. It waits
    // for the layout to actually change (the host may reject the edit) and
    // is never done for a loaded layout (hydration, a late `layout` prop),
    // so loading cannot erase the user's own open/closed toggle.
    for (const edge of PANEL_EDGES) {
      const before = effectiveLayout.panels?.[edge]?.initial;
      const after = next.panels?.[edge]?.initial;
      if (before === after) continue;
      const state = after ?? resolveShellConfig(config).panels[edge].initial;
      if (state === 'collapsed' || state === 'expanded') {
        pendingStart.set(edge, state);
      }
    }
    if (!controlled) {
      if (onlayoutchange) localLayout = next;
      else shell.setLayout(next);
    }
    onlayoutchange?.(next);
  },
});
setShellLayout(layoutApi);

// ---- In-place layout editing -------------------------------------------
const editing = $derived(layoutApi.editing);
let shellRoot = $state<HTMLElement | undefined>();

// ---- Account menu ------------------------------------------------------
const accountSlot = $derived(
  SHELL_SLOTS.find((name) => slotIds[name].includes(SHELL_ACCOUNT_ITEM_ID)),
);
// The collapsed rail keeps the account at its bottom as the avatar alone,
// instead of letting the sidebar footer slot fall back to another region.
const accountInRail = $derived(
  accountSlot === 'leftSidebar.footer' &&
    !editing &&
    shell.viewport !== 'phone' &&
    shell.isEdgeShown('left') &&
    shell.panels.left === 'collapsed',
);
// Footer items flagged `rail` (the panel toggle, a host's voice toggle) stay
// as icons above the avatar in the collapsed rail.
const railFooterActive = $derived(
  !editing &&
    shell.viewport !== 'phone' &&
    shell.isEdgeShown('left') &&
    shell.panels.left === 'collapsed',
);
const railEntries = $derived(
  railFooterActive
    ? (slotIds['leftSidebar.footer'] ?? []).flatMap((id) => {
        const entry = entries.find((candidate) => candidate.id === id);
        return entry?.rail ? [entry] : [];
      })
    : [],
);
// ---- Docked panel -------------------------------------------------------
// Desktop and tablet use the host's persisted `panelOpen`; a phone has its
// own view state that starts on the content and returns to it on navigation.
let phonePanelOpen = $state(false);
const panelOpenNow = $derived(
  shell.viewport === 'phone' ? phonePanelOpen : panelOpen,
);
function setPanelOpen(open: boolean): void {
  if (shell.viewport === 'phone') phonePanelOpen = open;
  else panelOpen = open;
}

/** Open the panel for the current viewport, as the built-in toggle would. */
export function openPanel(): void {
  setPanelOpen(true);
}

function togglePanel(): void {
  setPanelOpen(!panelOpenNow);
}
let lastHref = untrack(() => currentHref);
$effect(() => {
  if (currentHref === lastHref) return;
  lastHref = currentHref;
  phonePanelOpen = false;
});
const accountCompactProp = $derived(
  typeof accountMenu === 'object' && accountMenu.compact === true,
);
const compactLeftFooter = $derived(
  !editing &&
    shell.viewport !== 'phone' &&
    shell.isEdgeShown('left') &&
    shell.panels.left === 'expanded' &&
    (!headerEnabled || accountCompactProp),
);
// ---- Color scheme ------------------------------------------------------
// Placed in the left sidebar footer (the default) on desktop, the toggle
// renders in the sidebar's utility row beside the chevron, expanded or as
// the rail, rather than in the footer slot or a fallback region — except
// when the sidebar footer renders in compact single-row mode, where the toggle
// stays directly in the horizontal utility icon row while expanded. While the
// layout is edited it stays a movable item in the footer drop zone.
const colorSchemeInSidebar = $derived(
  slotIds['leftSidebar.footer'].includes(SHELL_COLOR_SCHEME_ITEM_ID) &&
    !editing &&
    shell.viewport !== 'phone' &&
    shell.isEdgeShown('left') &&
    !compactLeftFooter,
);
// Full identity only inside an expanded sidebar unless compact is requested.
const accountCompact = $derived.by(() => {
  if (accountCompactProp || shell.viewport === 'phone' || !accountSlot) {
    return true;
  }
  const region = slotRegion(accountSlot);
  return !(
    (region === 'leftSidebar' || region === 'rightSidebar') &&
    shell.isRegionVisible(region)
  );
});
function accountPlacement(
  slot: ShellSlot | undefined,
  rail: boolean,
): 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end' | 'inline-end' {
  if (rail) return 'inline-end';
  if (!slot) return 'bottom-end';
  // Place the menu from the slot the item actually renders in: a hidden
  // region sends it down the fallback chain, and a stored placement may put
  // it in any slot on any viewport. Footers and sidebar footers open upward;
  // everything else opens downward. The menu aligns to the trigger's own
  // edge (start slots and the left sidebar to the start) so it stays inside
  // the viewport on a phone.
  const rendered =
    resolveSlot(slot, (region) => {
      if (region === 'header' && !headerEnabled) return false;
      // Match AdminShell: closed phone drawers still own their slots.
      if (shell.viewport === 'phone' && region === 'leftSidebar')
        return shell.isEdgeShown('left');
      if (shell.viewport === 'phone' && region === 'rightSidebar')
        return shell.isEdgeShown('right');
      return shell.isRegionVisible(region);
    }) ?? slot;
  const region = slotRegion(rendered);
  const opensUp = region === 'footer' || rendered.endsWith('.footer');
  const alignStart = rendered.endsWith('.start') || region === 'leftSidebar';
  if (opensUp) return alignStart ? 'top-start' : 'top-end';
  return alignStart ? 'bottom-start' : 'bottom-end';
}
const accountIdentity = $derived.by(() => {
  const record = (user ?? {}) as {
    name?: unknown;
    email?: unknown;
    avatarUrl?: unknown;
  };
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const email = typeof record.email === 'string' ? record.email.trim() : '';
  const avatarUrl =
    typeof record.avatarUrl === 'string' && record.avatarUrl
      ? record.avatarUrl
      : undefined;
  return { name, email, avatarUrl };
});
// The Provider is typed for the full `User`. The shell hands it exactly the
// object the host passed (no fields added or invented), so a minimal session
// projection reaches it just as it did when the prop was typed as `User`.
const providerUser = $derived(user as unknown as User | null);
// The floating toggle sits over the header's end (header visible), the top of
// the right sidebar (header hidden) or the top of main (neither); reserve that room so it covers no
// control. AdminShell reads these custom properties.
const floatingReserve = $derived.by(() => {
  if (!floatingTriggerShown) return undefined;
  const size = 'calc(2.75rem + var(--smrt-spacing-3))';
  const headerShown = headerEnabled && shell.isRegionVisible('header');
  // Header hidden: the button sits over whichever region is topmost at the
  // right edge: the right sidebar when shown, otherwise the main content.
  const sidebarShown = shell.isEdgeShown('right');
  return {
    inline: headerShown ? size : '0px',
    block: !headerShown && sidebarShown ? size : '0px',
    main: !headerShown && !sidebarShown ? size : '0px',
  };
});
let modeMessage = $state('');
let wasEditing = false;
$effect(() => {
  const now = editing;
  if (now === wasEditing) return;
  wasEditing = now;
  modeMessage = t(
    now ? M['ui.layout_edit.announce_on'] : M['ui.layout_edit.announce_off'],
  );
});

/** Visual (row-major) order of the drop zones, which is also the keyboard order. */
const ZONE_ORDER: readonly ShellSlot[] = [
  'header.start',
  'header.center',
  'header.end',
  'leftSidebar.header',
  'rightSidebar.header',
  'leftSidebar.footer',
  'rightSidebar.footer',
  'footer.start',
  'footer.center',
  'footer.end',
];
const regionVisible = (region: ShellRegion): boolean =>
  (region !== 'header' || headerEnabled) && shell.isRegionVisible(region);
const zones = $derived(
  ZONE_ORDER.filter((slot) => regionVisible(slotRegion(slot))),
);
function zoneLabel(slot: ShellSlot): string {
  return t(M['ui.layout_edit.zone'], {
    region: t(SHELL_REGION_MESSAGES[slotRegion(slot)]),
    slot: t(SHELL_SLOT_SHORT_MESSAGES[slot]),
  });
}
// Items shown in a zone: those placed there, then those that fall back to it
// because their own region is hidden or collapsed.
function zoneEntries(zone: ShellSlot): PlacedEntry[] {
  const own = entriesFor(zone);
  const fallen = SHELL_SLOTS.filter(
    (name) => name !== zone && resolveSlot(name, regionVisible) === zone,
  ).flatMap((name) => entriesFor(name));
  return [...own, ...fallen];
}
const movableIn = (zone: string): PlacedEntry[] =>
  zoneEntries(zone as ShellSlot).filter((entry) => !entry.fixed);

const slotSortable = createSortable({
  root: () => shellRoot,
  selectors: {
    container: '[data-smrt-edit-zone]',
    containerKey: 'smrtEditZone',
    item: '[data-smrt-edit-item]',
    itemKey: 'smrtEditItem',
  },
  containers: () => zones.map((slot) => ({ id: slot, label: zoneLabel(slot) })),
  itemIds: (zone) => movableIn(zone).map((entry) => entry.id),
  itemLabel: (id) =>
    entries.find((entry) => entry.id === id && !entry.fixed)?.label,
  allowSameContainerReorder: () => false,
  enabled: () => editing,
  orientation: () => 'vertical',
  announce: (announcement) => formatSortableAnnouncement(t, announcement),
  focusTarget: (element) =>
    element.querySelector<HTMLElement>('[data-smrt-edit-handle]'),
  commit(move) {
    layoutApi.placeItem(move.itemId, move.target.containerId as ShellSlot);
  },
});

// Native HTML drag has no per-zone listeners (the zones belong to AdminShell):
// delegate from the shell root.
$effect(() => {
  const root = shellRoot;
  if (!root || !editing) return;
  const over = (event: DragEvent) => {
    if (slotSortable.drag) event.preventDefault();
  };
  const drop = (event: DragEvent) => {
    if (!slotSortable.drag || !(event.target instanceof Element)) return;
    const zone = event.target.closest<HTMLElement>('[data-smrt-edit-zone]');
    if (zone?.dataset.smrtEditZone) {
      slotSortable.dropOnContainer(event, zone.dataset.smrtEditZone);
    }
  };
  root.addEventListener('dragover', over);
  root.addEventListener('drop', drop);
  return () => {
    root.removeEventListener('dragover', over);
    root.removeEventListener('drop', drop);
  };
});

const REGION_OF_EDGE: Record<PanelEdge, ShellRegion> = {
  top: 'header',
  bottom: 'footer',
  left: 'leftSidebar',
  right: 'rightSidebar',
};
const hiddenRegions = $derived(
  layoutApi.panels
    .filter((panel) => panel.available && !panel.visible)
    .map((panel) => REGION_OF_EDGE[panel.edge]),
);
const editSurface = $derived({
  active: editing,
  highlight:
    (slotSortable.drag?.target.containerId as ShellSlot | undefined) ?? null,
  zone: editZone,
  hiddenRegions,
  strip: editStrip,
  regionControl: editRegionControl,
});
const visibleRegionCount = $derived(
  layoutApi.panels.filter((panel) => panel.available && panel.visible).length,
);

// Editing reveals every shown sidebar so its header/footer drop zones exist
// (a collapsed one only has a rail); leaving restores what was collapsed.
// A railless edge (`rail: false`) is left as the user has it: closed stays
// closed (AdminShell offers an indicator tab to open it while editing).
let revealedByEdit: ('left' | 'right')[] = [];
$effect(() => {
  if (editing) {
    untrack(() => {
      if (shell.viewport === 'phone') return;
      for (const edge of ['left', 'right'] as const) {
        if (shell.config.panels[edge].rail === false) continue;
        // Opened for now only: nothing is saved, so the user's own panel
        // state survives edit mode, a reload and a page unload.
        if (shell.revealPanelTemporarily(edge)) revealedByEdit.push(edge);
      }
    });
    return;
  }
  untrack(() => {
    for (const edge of revealedByEdit) shell.endTemporaryReveal(edge);
    revealedByEdit = [];
  });
});

// Escape leaves edit mode, unless it is cancelling something first: a section
// toolbar (closed by ShellNavEditor, which marks the event handled) or a
// keyboard move in progress.
$effect(() => {
  if (!editing) return;
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (slotSortable.drag) return;
    if (shellRoot?.querySelector('[data-toolbar-open]')) return;
    layoutApi.setEditing(false);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
});

async function toggleEditing(): Promise<void> {
  // The drop zones morph in/out under a view transition (when supported).
  await runViewTransition(async () => {
    layoutApi.setEditing(!layoutApi.editing);
    await tick();
  });
}
const EDGE_OF_REGION: Record<ShellRegion, PanelEdge> = {
  header: 'top',
  footer: 'bottom',
  leftSidebar: 'left',
  rightSidebar: 'right',
};
</script>

{#snippet slotBody(name: ShellSlot)}
  {#each entriesFor(name) as entry (entry.id)}
    {#if entry.toggle}
      <!-- On phones the tab bar carries this toggle. -->
      {#if !(tabDockToggle?.tool === entry.toggle.tool && shell.viewport === 'phone')}
        <DockToggles toggles={[entry.toggle]} />
      {/if}
    {:else if entry.id === SHELL_PANEL_TOGGLE_ITEM_ID && tabBarOn && shell.viewport === 'phone'}
      <!-- On phones the tab bar carries this toggle. -->
    {:else if entry.render}
      {@render entry.render()}
    {/if}
  {/each}
{/snippet}
{#snippet slot_0()}
  {@render slotBody('header.start')}
{/snippet}
{#snippet slot_1()}
  {@render slotBody('header.center')}
{/snippet}
{#snippet slot_2()}
  {@render slotBody('header.end')}
{/snippet}
{#snippet slot_3()}
  {@render slotBody('footer.start')}
{/snippet}
{#snippet slot_4()}
  {@render slotBody('footer.center')}
{/snippet}
{#snippet slot_5()}
  {@render slotBody('footer.end')}
{/snippet}
{#snippet slot_6()}
  {@render slotBody('leftSidebar.header')}
{/snippet}
{#snippet slot_7()}
  {@render slotBody('leftSidebar.footer')}
{/snippet}
{#snippet slot_8()}
  {@render slotBody('rightSidebar.header')}
{/snippet}
{#snippet slot_9()}
  {@render slotBody('rightSidebar.footer')}
{/snippet}

{#snippet layoutToggle()}
  <span use:target={SHELL_LAYOUT_EDIT_ITEM_ID} class="smrt-layout-toggle" class:smrt-layout-toggle--floating={layoutFloating} data-testid="layout-edit-toggle" data-smrt-part="trigger">
    <ShellIconButton
      icon="edit"
      pressed={editing}
      label={t(M['ui.layout_edit.toggle'])}
      tooltip={t(M['ui.layout_edit.toggle'])}
      onclick={toggleEditing}
    />
  </span>
{/snippet}

{#snippet entryBody(entry: PlacedEntry)}
  {#if entry.toggle}
    <DockToggles toggles={[entry.toggle]} />
  {:else if entry.render}
    {@render entry.render()}
  {/if}
{/snippet}

{#snippet editZone(slot: ShellSlot)}
  <span class="smrt-edit-zone__label" data-smrt-part="label">{zoneLabel(slot)}</span>
  {#each zoneEntries(slot) as entry (entry.id)}
    {#if entry.fixed}
      {@render entryBody(entry)}
    {:else}
      {@const dragging = slotSortable.drag?.itemId === entry.id}
      <span
        class="smrt-edit-item"
        class:smrt-edit-item--dragging={dragging}
        data-smrt-edit-item={entry.id} data-smrt-part="item"
      >
        <!-- raw-primitive-allow: native button owns keyboard pickup and HTML drag/drop -->
        <button
          type="button"
          class="smrt-edit-item__grip"
          data-smrt-edit-handle=""
          draggable={slotSortable.nativeDraggable}
          aria-label={t(SORTABLE_STRINGS['ui.sortable.move'], { item: entry.label })}
          title={t(SORTABLE_STRINGS['ui.sortable.move'], { item: entry.label })}
          aria-pressed={dragging}
          onclick={() => slotSortable.consumeClick(entry.id)}
          onkeydown={(event) => slotSortable.keydown(event, entry.id)}
          onblur={(event) => slotSortable.blur(event, entry.id)}
          onpointerdown={(event) => slotSortable.pointerDown(event, entry.id)}
          onpointermove={(event) => slotSortable.pointerMove(event)}
          onpointerup={(event) => slotSortable.pointerUp(event)}
          onpointercancel={(event) => slotSortable.pointerCancel(event)}
          ondragstart={(event) => slotSortable.dragStart(event, entry.id)}
          ondragend={() => slotSortable.dragEnd()} data-smrt-part="handle"
        ><span aria-hidden="true">⠿</span></button>
        <span class="smrt-edit-item__body" inert data-smrt-part="body">{@render entryBody(entry)}</span>
      </span>
    {/if}
  {/each}
{/snippet}

{#snippet accountMenuBody(compact: boolean, rail: boolean)}
  <ShellAccountMenu
    hostItems={typeof accountMenu === 'object' ? accountMenu.items : undefined}
    themeItem={typeof accountMenu === 'object' && accountMenu.theme === true}
    userName={accountIdentity.name || accountIdentity.email}
    email={accountIdentity.email}
    avatarUrl={accountIdentity.avatarUrl}
    {compact}
    {tenantLabel}
    {onSignOut}
    {signOutHref}
    {settingsHref}
    placement={accountPlacement(accountSlot, rail)}
  />
{/snippet}

{#snippet accountItem()}
  {@render accountMenuBody(accountCompact, false)}
{/snippet}

{#snippet railAccount()}
  {#each railEntries as entry (entry.id)}
    {@render entryBody(entry)}
  {/each}
  {#if accountInRail}{@render accountMenuBody(true, true)}{/if}
{/snippet}

{#snippet shellVoiceButton(control: Omit<AppShellVoiceToggle, 'slot' | 'playback'>, playback: boolean)}
  {@const unavailable = control.state === 'unavailable'}
  {@const name = unavailable ? (control.unavailableLabel ?? control.label) : control.label}
  <span class="smrt-app-shell-voice" data-state={control.state}>
    <ShellIconButton
      icon={playback
        ? (control.state === 'on' ? 'volumeUp' : 'volumeOff')
        : (control.state === 'on' ? 'mic' : 'micOff')}
      pressed={unavailable ? undefined : control.state === 'on'}
      label={name}
      tooltip={name}
      aria-disabled={unavailable ? 'true' : undefined}
      onclick={(event: MouseEvent) => {
        if (unavailable) event.preventDefault();
        else control.onpress?.();
      }}
    />
  </span>
{/snippet}

{#snippet voiceItem()}
  {#if voiceToggle}
    <span use:target={SHELL_VOICE_ITEM_ID} class="smrt-app-shell-voice-group">
      {@render shellVoiceButton(voiceToggle, false)}
      {#if voiceToggle.playback}
        {@render shellVoiceButton(voiceToggle.playback, true)}
      {/if}
    </span>
  {/if}
{/snippet}

{#snippet panelToggleItem()}
  {#if panelToggle}
    <span use:target={SHELL_PANEL_TOGGLE_ITEM_ID} class="smrt-app-shell-panel-toggle">
      <ShellIconButton
        icon={panelToggle.icon ?? 'chat'}
        pressed={panelOpenNow}
        label={panelToggle.label}
        tooltip={panelToggle.label}
        aria-controls="smrt-admin-shell-panel-panel"
        onclick={togglePanel}
      />
    </span>
  {/if}
{/snippet}

{#snippet colorSchemeItem()}
  <ShellColorSchemeToggle />
{/snippet}

{#snippet commandPaletteItem()}
  {#if commandPalette}
    <span
      class="smrt-app-shell-palette"
      data-search={shell.viewport === 'phone' ? undefined : ''} data-smrt-part="search"
    >
      <CommandPalette
        providers={commandPalette.providers}
        placeholder={commandPalette.placeholder}
        compact={shell.viewport === 'phone'}
      />
    </span>
  {/if}
{/snippet}

{#snippet brandItem()}
  <ShellBrand {title} {subtitle} {logoSrc} {logoAlt} {homeHref} />
{/snippet}

{#snippet editRegionControl(region: ShellRegion)}
  {@const label = t(SHELL_REGION_MESSAGES[region])}
  {@const last = visibleRegionCount <= 1}
  <ShellIconButton
    icon="eyeOff"
    size={16}
    disabled={last}
    label={t(M['ui.layout_edit.hide_region'], { region: label })}
    tooltip={last
      ? t(M['ui.layout_edit.hide_last_region'], { region: label })
      : t(M['ui.layout_edit.hide_region'], { region: label })}
    onclick={() => layoutApi.setPanel(EDGE_OF_REGION[region], { visible: false })}
  />
{/snippet}

{#snippet editStrip(region: ShellRegion)}
  {@const label = t(SHELL_REGION_MESSAGES[region])}
  <span>{t(M['ui.layout_edit.region_hidden'], { region: label })}</span>
  <ShellIconButton
    icon="eye"
    size={16}
    label={t(M['ui.layout_edit.show_region'], { region: label })}
    onclick={() => layoutApi.setPanel(EDGE_OF_REGION[region], { visible: true })}
  />
{/snippet}

{#snippet phoneTabs()}
  <PhoneTabBar
    entries={tabEntries}
    {currentHref}
    plan={tabPlan}
    toolsTab={tabToolsTab}
    dockToggle={tabDockToggle}
    panelTab={panel && panelToggle ? { label: panelToggle.label, icon: panelToggle.icon ?? 'chat', open: panelOpenNow, toggle: togglePanel } : undefined}
    {iconComponent}
  />
{/snippet}

<Provider {i18n} {webmcp} user={providerUser} {permissions}>
  <RuntimeDiagnosticsWebMcp enabled={runtimeDiagnostics} />
  <ThemeProvider
    {preset}
    {colorScheme}
    {palette}
    {initialAppearance}
    {borderRadius}
    {density}
    {contrast}
    {inlineVariables}
    persist={true}
  >
    <ThemeFonts load={loadThemeFontStylesheet} />
    {#if !chrome}
      {@render children()}
    {:else}
    <AdminShell
      {title}
      {subtitle}
      {logoSrc}
      {logoAlt}
      {homeHref}
      state={shell}
      path={currentHref}
      slots={shellSlots}
      layoutEdit={editSurface}
      {edgeToggles}
      {sidebarFooterDivider}
      {compactLeftFooter}
      header={headerEnabled ? undefined : false}
      {hotkeys}
      brandInSlot
      phoneDockOpener={dockToggles.length === 0 && !tabBarOn}
      phoneBottomBar={tabBarOn ? phoneTabs : undefined}
      phoneMenuOpener={!(tabBarOn && tabPlan.more)}
      {phoneTopBar}
      tenantRailFooter={accountInRail || railEntries.length > 0 ? railAccount : undefined}
      tenantUtilities={colorSchemeInSidebar ? colorSchemeItem : undefined}
      bind:rootElement={shellRoot}
      {floatingReserve}
      {panel}
      panelOpen={panelOpenNow}
      {panelLabel}
      {panelResize}
      {panelSize}
      {panelSide}
    >
      {#snippet appPanel()}
        <AppScopePanel
          appName={title}
          tenantName={tenantLabel}
          {environment}
          showSettings={false}
        >
          {#snippet docs()}
            {@render appPanelDocs?.()}
            {#if settingsHref}
              <a href={settingsHref}>{t(M['ui.app_shell.settings_link'])}</a>
            {/if}
          {/snippet}
        </AppScopePanel>
      {/snippet}

      {#snippet tenantRail()}
        {#if !editing && hasNav}
          <TenantNav
            collapsed
            items={applied.nav}
            groups={applied.groups}
            {currentHref}
            {navMode}
            navPresentation={layoutApi.navPresentation}
            {sectionHref}
            {iconComponent}
            aria-label={t(M['ui.app_shell.navigation'])}
          />
        {/if}
      {/snippet}

      {#snippet tenantPanel()}
        {#if editing}
          <ShellNavEditor
            aria-label={t(M['ui.app_shell.navigation'])}
            {sectionActions}
            {navMode}
            {iconComponent}
          />
        {:else if hasNav}
          <TenantNav
            items={applied.nav}
            groups={applied.groups}
            {currentHref}
            {navMode}
            navPresentation={layoutApi.navPresentation}
            {sectionHref}
            {iconComponent}
            aria-label={t(M['ui.app_shell.navigation'])}
          />
        {/if}
      {/snippet}

      <div class="smrt-layout-live" role="status" aria-live="polite" data-smrt-part="status">{modeMessage}</div>
      {#if editing}
        <div class="smrt-layout-live" aria-live="assertive" aria-atomic="true" data-smrt-part="status">{slotSortable.announcement}</div>
      {/if}
      {#if floatingTriggerShown}
        {@render layoutToggle()}
      {/if}
      {#if dock}
        <DockSlot {dock} />
      {/if}
      {@render children()}
    </AdminShell>
    {/if}
  </ThemeProvider>
</Provider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-layout-toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
  }
  .smrt-layout-toggle--floating {
    position: fixed;
    z-index: 45;
    inset-block-start: max(var(--smrt-spacing-3), env(safe-area-inset-top));
    inset-inline-end: max(var(--smrt-spacing-3), env(safe-area-inset-right));
  }
  .smrt-app-shell-palette {
    display: inline-flex;
    min-inline-size: 0;
  }
  .smrt-app-shell-palette[data-search] :global(.smrt-command-palette-trigger) {
    inline-size: min(28rem, 40vw);
    justify-content: flex-start;
  }
  .smrt-app-shell-palette[data-search] :global(.smrt-command-palette-trigger__hint) {
    margin-inline-start: auto;
  }
  .smrt-layout-live {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .smrt-edit-zone__label {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .smrt-edit-item {
    display: inline-flex;
    align-items: center;
    min-inline-size: 0;
  }
  .smrt-edit-item__body {
    display: inline-flex;
    align-items: center;
    min-inline-size: 0;
    pointer-events: none;
  }
  .smrt-edit-item__grip {
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    inline-size: 1.5rem;
    block-size: 2rem;
    padding: 0;
    cursor: grab;
    touch-action: none;
  }
}

@layer smrt.theme {
  a {
    color: var(--smrt-color-primary);
  }
  .smrt-layout-toggle:global([data-smrt-highlighted='true']) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-color-primary);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-layout-toggle--floating {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-surface-raised);
    box-shadow: var(--smrt-elevation-3), var(--smrt-inset-highlight);
  }
  .smrt-layout-toggle--floating :global(.smrt-shell-icon-button) {
    border-radius: var(--smrt-radius-full);
  }
  .smrt-layout-toggle :global(.smrt-shell-icon-button[aria-pressed='true']) {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-app-shell-palette[data-search] :global(.smrt-command-palette-trigger) {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-surface-control);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-edit-zone__label {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-edit-item {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-control-radius);
    background: var(--smrt-surface-raised);
  }
  .smrt-edit-item--dragging {
    opacity: var(--smrt-state-disabled);
  }
  @media (prefers-reduced-motion: no-preference) {
    .smrt-edit-item {
      animation: smrt-edit-item-in var(--smrt-duration-short2) var(--smrt-easing-standard) backwards;
    }
  }
  @keyframes smrt-edit-item-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
  .smrt-edit-item__grip {
    border: 0;
    border-radius: var(--smrt-radius-sm);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-edit-item__grip:hover {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
  }
  .smrt-edit-item__grip:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-edit-item__grip[aria-pressed='true'] {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  /* Forced colors (#3908): selected and open states keep a non-colour indicator. */
  @media (forced-colors: active) {
    .smrt-layout-toggle :global(.smrt-shell-icon-button[aria-pressed='true']) {
      background: Highlight;
      color: HighlightText;
    }
    .smrt-edit-item__grip[aria-pressed='true'] {
      background: Highlight;
      color: HighlightText;
    }
  }
}

@layer smrt.structure {
  .smrt-app-shell-voice-group {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-xs, 0.25rem);
  }
  :global(.smrt-admin-shell__tenant-rail-footer) .smrt-app-shell-voice-group {
    flex-direction: column;
  }
  .smrt-app-shell-panel-toggle, .smrt-app-shell-voice {
    display: inline-flex;
    align-items: center;
  }
  .smrt-app-shell-voice[data-state='unavailable'] :global(.smrt-shell-icon-button) {
    cursor: not-allowed;
  }
}

@layer smrt.theme {
  .smrt-app-shell-voice[data-state='unavailable'] {
    opacity: var(--smrt-state-disabled);
  }
  .smrt-app-shell-voice :global(.smrt-shell-icon-button[aria-pressed='true']) {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-app-shell-panel-toggle :global(.smrt-shell-icon-button[aria-pressed='true']) {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  @media (forced-colors: active) {
    .smrt-app-shell-panel-toggle :global(.smrt-shell-icon-button[aria-pressed='true']), .smrt-app-shell-voice :global(.smrt-shell-icon-button[aria-pressed='true']) {
      background: Highlight;
      color: HighlightText;
    }
    .smrt-app-shell-voice[data-state='unavailable'] {
      opacity: 1;
      color: GrayText;
    }
  }
}
</style>
