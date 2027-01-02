<script lang="ts" module>
import type { ShellState as ModuleShellState } from './state.svelte.js';
import type { PanelEdge as ModulePanelEdge } from './types.js';

function expandedSize(shell: ModuleShellState, edge: ModulePanelEdge): string {
  const resized = shell.panelSize(edge);
  return resized !== null
    ? `${resized}px`
    : shell.config.panels[edge].expandedSize;
}

function trackFor(shell: ModuleShellState, edge: ModulePanelEdge): string {
  const state = shell.panels[edge];
  if (state === 'hidden') return '0rem';
  if (state === 'collapsed') return collapsedSize(shell, edge);
  if (shell.presentationFor(edge) === 'overlay')
    return collapsedSize(shell, edge);
  return expandedSize(shell, edge);
}

function collapsedSize(shell: ModuleShellState, edge: ModulePanelEdge): string {
  if (shell.panels[edge] === 'hidden') return '0rem';
  const config = shell.config.panels[edge];
  // A railless edge has nothing to show while closed.
  if (config.rail === false) return '0rem';
  return config.collapsedSize;
}

function buildLayoutStyle(shell: ModuleShellState): string {
  return [
    `--smrt-admin-shell-left-track: ${trackFor(shell, 'left')}`,
    `--smrt-admin-shell-right-track: ${trackFor(shell, 'right')}`,
    `--smrt-admin-shell-top-track: ${trackFor(shell, 'top')}`,
    `--smrt-admin-shell-bottom-track: ${trackFor(shell, 'bottom')}`,
    `--smrt-admin-shell-left-collapsed: ${collapsedSize(shell, 'left')}`,
    `--smrt-admin-shell-right-collapsed: ${collapsedSize(shell, 'right')}`,
    `--smrt-admin-shell-left-expanded: ${expandedSize(shell, 'left')}`,
    `--smrt-admin-shell-right-expanded: ${expandedSize(shell, 'right')}`,
    `--smrt-admin-shell-top-expanded: ${expandedSize(shell, 'top')}`,
    `--smrt-admin-shell-bottom-expanded: ${expandedSize(shell, 'bottom')}`,
  ].join('; ');
}
</script>

<script lang="ts">
import { L } from "../../../i18n/strings.localization.js";
import { resolveShellPanelLabel } from "./settings.js";
  import {
    ASSISTANT_REQUEST_EVENT,
    type AssistantRequestDetail,
    requestAssistant,
  } from '@happyvertical/smrt-ui/chat';
  import { swipeDismiss } from '@happyvertical/smrt-ui/feedback';
  import {
    focusWhenReady,
    SHELL_NAVIGATED_EVENT,
    SHELL_PAGE_HEADING,
    type ShellNavigatedDetail,
  } from './navigation.js';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { Button } from '@happyvertical/smrt-ui/ui';
  import { onMount, tick, untrack } from 'svelte';
  import type { Snippet } from 'svelte';
  import { M } from '../../../i18n/strings.workspace.js';
  import ActivityBadge from './ActivityBadge.svelte';
  import ShellBrand from './ShellBrand.svelte';
  import { SHELL_DEFAULT_TOOL_ICON, SHELL_ICON_PATHS } from './shell-icons.js';
  import { setAdminShell } from './context.js';
  import {
    formatHotkeyBinding,
    shellActionFromKeyboardEvent,
  } from './hotkeys.js';
  import { type BottomBarMode, bottomBarMode } from './mobile-shell.js';
  import {
    installKeyboardWatcher,
    installScrollChrome,
    installShellOverlayMedia,
    installShellViewport,
    watchFormActionBar,
  } from './mobile-shell-dom.js';
  import { tokenDuration } from './motion.js';
  import {
    clampPanelSize,
    DEFAULT_PANEL_CONFIG,
    resolveDockedPanelResize,
    resolveHotkey,
  } from './settings.js';
  import { createShellState, type ShellState } from './state.svelte.js';
  import {
    resolveSlot,
    type ShellRegion,
    type ShellSlot,
    slotRegion,
  } from './slots.js';
  import type {
    AdminShellPhoneOptions,
    AdminShellProps,
    PanelEdge,
    ShellLayoutEditSurface,
    ShellFocusTool,
    ShellPanelResize,
    ShellViewport,
  } from './types.js';

  interface Props extends AdminShellProps {
    /** Pre-configured shell state. Creates one from config if omitted. */
    state?: ShellState;
    /** Content for the top app bar. */
    appBar?: Snippet;
    /** Account content kept in the app bar in every left-panel state. */
    account?: Snippet;
    /** Content for the main app panel. */
    appPanel?: Snippet;
    /** Content for the left tenant rail. */
    tenantRail?: Snippet;
    /** Content pinned below the collapsed tenant rail. */
    tenantRailFooter?: Snippet;
    /**
     * Icon controls in the left sidebar's utility row: with the collapse
     * chevron at the end of the nav region, above the sidebar footer, in the
     * expanded sidebar (start of the row; the chevron keeps the inner edge)
     * and in the collapsed rail (stacked above the chevron). Desktop only;
     * `AppShell` puts its color-scheme item here.
     */
    tenantUtilities?: Snippet;
    /** Content for the left tenant panel. */
    tenantPanel?: Snippet;
    /**
     * Host content for the region slots (`header.start|center|end`,
     * `footer.start|center|end`, `leftSidebar.header|footer`,
     * `rightSidebar.header|footer`). A slot whose region is not visible moves
     * along its documented fallback chain (see `slotFallbackChain`).
     */
    slots?: Partial<Record<ShellSlot, Snippet>>;
    /**
     * In-place layout editing (`AppShell` supplies it): while `active`,
     * slots render as drop zones and hidden regions as strips.
     */
    layoutEdit?: ShellLayoutEditSurface;
    /** The shell's root element (bindable), e.g. to confine drag hit-testing. */
    rootElement?: HTMLElement;
    /**
     * Room kept clear for a floating control (AppShell's floating layout
     * toggle): CSS lengths for the header's end, the right sidebar's top and
     * main's top. Part of the root's style so re-renders never drop it.
     */
    floatingReserve?: { inline?: string; block?: string; main?: string };
    /** Content for the tenant panel footer. */
    tenantFooter?: Snippet;
    /** Content for the right focus rail. */
    focusRail?: Snippet;
    /** Content for the right focus panel, receives the active tool. */
    focusPanel?: Snippet<[{ tool: ShellFocusTool | null }]>;
    /**
     * Content for the system bar. When supplied without a `systemPanel` it owns
     * the bottom band: there is nothing to open, so no bottom toggle is drawn.
     */
    systemBar?: Snippet;
    /** Content for the system panel. */
    systemPanel?: Snippet;
    /** Content for the top-left corner. */
    topLeftCorner?: Snippet;
    /** Content for the top-right corner. */
    topRightCorner?: Snippet;
    /** Content for the bottom-left corner. */
    bottomLeftCorner?: Snippet;
    /** Content for the bottom-right corner. */
    bottomRightCorner?: Snippet;
    /** Content for the keyboard shortcuts overlay. */
    shortcutsOverlay?: Snippet;
    /**
     * A full-width header row above every edge (`#smrt-admin-shell-header`,
     * 3.5rem; override `--smrt-admin-shell-header-size`). Shown at every
     * width except on phones when `phoneTopBar` is given.
     * Passing `false` suppresses both `#smrt-admin-shell-header` and the top
     * band on tablet/desktop viewports (`#smrt-admin-shell-main` starts flush at `y = 0`).
     */
    header?: boolean | Snippet<[{ viewport: ShellViewport }]>;
    /**
     * Phone-only context bar over the top of the main region. Hides while
     * scrolling down and returns on the first scroll up (see
     * `phone.hideOnScroll`); pinned while `pinChrome` or a drawer is open.
     * Mark an actual replacement title with `data-shell-page-title-replacement`
     * to visually hide the corresponding PageHeader title. Action-only or
     * workspace-name bars leave the page heading visible. Mark replacement
     * back navigation with `data-shell-page-navigation-replacement` to hide
     * PageHeader breadcrumbs; a title alone does not replace navigation.
     */
    phoneTopBar?: Snippet<[{ hidden: boolean }]>;
    /**
     * Phone-only bottom bar row. Replaced by a form's action bar
     * (`[data-form-action-bar]` inside main) and hidden while the on-screen
     * keyboard is open.
     */
    phoneBottomBar?: Snippet;
    /**
     * Host surfaces laid over the shell above the phone bottom bar (phone
     * sheets, status strips). The layer ignores pointer events; its direct
     * children receive them.
     */
    overlays?: Snippet<[{ viewport: ShellViewport; bottomBar: BottomBarMode }]>;
    /** Phone behavior switches (scrim and swipe to close default on; hide on scroll). */
    phone?: AdminShellPhoneOptions;
    /**
     * Show the built-in "Tools" opener on phones while the right edge has
     * focus tools (default true). `AppShell` turns it off when dock toggles
     * already open the dock from the header.
     */
    phoneDockOpener?: boolean;
    /**
     * Show the built-in "Menu" button in the default phone top strip. Set false
     * when `phoneBottomBar` already opens the left drawer: a strip with nothing
     * else in it is then not rendered. It returns while a form's action bar
     * replaces the bottom bar. While the keyboard merely hides the tabs, the
     * strip stays out.
     */
    phoneMenuOpener?: boolean;
    /** Keep the phone top bar shown (e.g. while a banner is visible). */
    pinChrome?: boolean;
    /**
     * Current location. When it changes on a phone, open side drawers and
     * sheets close and the phone top bar comes back.
     */
    path?: string;
    /**
     * A docked panel between the left sidebar and the main area (the order is
     * sidebar, panel, content). Only rendered when given, so existing shells
     * are unchanged. The panel stays mounted while closed (`panelOpen`
     * false hides it), so its state survives a toggle. Off phones it sits
     * beside main with a draggable, keyboard-operable separator; on phones it
     * is a full-size view over main.
     */
    panel?: Snippet<[{ viewport: ShellViewport; open: boolean }]>;
    /** Whether the docked panel is shown (default true). Host-owned. */
    panelOpen?: boolean;
    /** Accessible name of the panel (default "Panel"). */
    panelLabel?: string;
    /**
     * Resizing of the docked panel: `true` (default) uses the docked-panel
     * limits (280-800 px, 16 px step), an object overrides them, `false`
     * keeps the panel at `panelSize`. The width persists through the shell
     * settings adapter (`ShellSettingsDelta.sizes.panel`).
     */
    panelResize?: boolean | ShellPanelResize;
    /** The panel's width in px until the user resizes it (default 400). */
    panelSize?: number;
    /**
     * Which side of the content the docked panel sits on: `start` (default,
     * between the left sidebar and the content) or `end` (after the content,
     * at the inline end). Its resize handle, arrow keys and border follow.
     */
    panelSide?: 'start' | 'end';
    children: Snippet;
  }

  let {
    title = 'SMRT',
    homeHref,
    showTenantToggle,
    edgeToggles = false,
    sidebarFooterDivider = true,
    compactLeftFooter = false,
    hotkeys,
    brandInSlot = false,
    logoSrc,
    logoAlt = '',
    brand,
    brandEnd,
    subtitle = '',
    config,
    settings,
    settingsAdapter,
    storageKey = 'smrt-admin-shell',
    state: providedState,
    appBar,
    account,
    appPanel,
    tenantRail,
    tenantRailFooter,
    tenantUtilities,
    tenantPanel,
    tenantFooter,
    slots,
    layoutEdit,
    rootElement = $bindable(),
    floatingReserve,
    focusRail,
    focusPanel,
    systemBar,
    systemPanel,
    topLeftCorner,
    topRightCorner,
    bottomLeftCorner,
    bottomRightCorner,
    shortcutsOverlay,
    header = true,
    phoneTopBar,
    phoneBottomBar,
    overlays,
    phone,
    phoneDockOpener = true,
    phoneMenuOpener = true,
    pinChrome = false,
    path,
    panel,
    panelOpen = true,
    panelLabel,
    panelResize = true,
    panelSize = 400,
    panelSide = 'start',
    children,
  }: Props = $props();

  const { t } = useI18n();
  const shell = untrack(
    () =>
      providedState ??
      createShellState({
        config,
        settings,
        settingsAdapter,
        storageKey,
      }),
  );
  setAdminShell(shell);
  // The docked panel's resize limits live on the shell state, beside the
  // edges', so the one set of size helpers (`clampPanelSize`, `panelSize`,
  // `setPanelSize`) serves it.
  untrack(() => {
    shell.dockedPanelLimits = panel ? resolveDockedPanelResize(panelResize) : null;
  });
  $effect(() => {
    const limits = panel ? resolveDockedPanelResize(panelResize) : null;
    untrack(() => {
      shell.dockedPanelLimits = limits;
    });
  });
  const panelShown = $derived(Boolean(panel) && panelOpen);

  let shortcutsOpen = $state(false);
  function resolveActiveFocusTool(): ShellFocusTool | null {
    return (
      shell.focusTools.find((tool) => tool.id === shell.activeFocusToolId) ??
      shell.focusTools[0] ??
      null
    );
  }
  const shortcutEdges: PanelEdge[] = ['top', 'left', 'bottom', 'right'];

  const SIDE_EDGES = ['left', 'right'] as const;
  type SideEdge = (typeof SIDE_EDGES)[number];

  let mainElement: HTMLElement | undefined = $state();
  let keyboardOpen = $state(false);
  let formActions = $state(false);
  let chromeHidden = $state(false);
  let resizing = $state<SideEdge | 'panel' | null>(null);
  /** Set after hydration and two frames, so first paint never animates. */
  let motionReady = $state(false);
  const sideElements = $state<Partial<Record<SideEdge, HTMLElement>>>({});
  let scrollChrome: ReturnType<typeof installScrollChrome> | null = null;

  const viewport = $derived(shell.viewport);
  const isPhone = $derived(viewport === 'phone');
  const narrow = $derived(shell.viewport === 'phone');
  $effect(() => {
    const panel = sideElements.left;
    if (!narrow || !edgeExpanded('left') || !panel) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let cancelled = false;
    void tick().then(async () => {
      // Inherited visibility also transitions on primitive buttons; wait for
      // the drawer and its controls to be focusable before moving focus.
      const animations = panel.getAnimations?.({ subtree: true }) ?? [];
      await Promise.all(animations
        .filter((animation) => animation.playState !== 'paused' && Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0))
        .map((animation) => animation.finished.catch(() => {})));
      if (cancelled || !narrow || !edgeExpanded('left') || !panel.isConnected) return;
      panel.querySelector<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')?.focus();
    });
    return () => { cancelled = true; queueMicrotask(() => { if (opener?.isConnected) opener.focus(); }); };
  });
  const phoneScrim = $derived(phone?.scrim !== false);
  const phoneSwipeToClose = $derived(phone?.swipeToClose !== false);
  /** The right edge has tools a phone user must be able to open. */
  const rightOpenerShown = $derived(
    isPhone &&
      phoneDockOpener &&
      shell.isEdgeShown('right') &&
      (shell.focusTools.length > 0 || Boolean(focusRail)),
  );
  const leftOpenerShown = $derived(
    isPhone &&
      shell.isEdgeShown('left') &&
      shell.phonePresentation('left') !== 'hidden',
  );
  const headerEnabled = $derived(header !== false);
  const headerSnippet = $derived(
    typeof header === 'function' ? header : undefined,
  );
  const showHeader = $derived(
    Boolean(headerSnippet) && !(isPhone && Boolean(phoneTopBar)),
  );
  const bottomBar = $derived<BottomBarMode>(
    isPhone && phoneBottomBar
      ? bottomBarMode({ formActions, keyboardOpen })
      : 'none',
  );
  const phoneSurfaceOpen = $derived(
    isPhone &&
      SIDE_EDGES.some(
        (edge) => panelState(edge) === 'expanded' && shell.isEdgeShown(edge),
      ),
  );
  // Starting to edit the layout on a phone puts any open drawer or sheet away,
  // so the editor and a drawer never overlap.
  let wasEditingLayout = false;
  $effect(() => {
    const now = Boolean(layoutEdit?.active);
    untrack(() => {
      if (now && !wasEditingLayout && shell.viewport === 'phone') {
        collapsePhoneSurfaces();
      }
      wasEditingLayout = now;
    });
  });
  const reserveStyle = $derived(
    [
      `--smrt-shell-floating-reserve-inline: ${floatingReserve?.inline ?? '0px'}`,
      `--smrt-shell-floating-reserve-block: ${floatingReserve?.block ?? '0px'}`,
      `--smrt-shell-floating-reserve-main: ${floatingReserve?.main ?? '0px'}`,
    ].join('; '),
  );
  const chromeStyle = $derived(
    [
      `--smrt-admin-shell-header-track: ${showHeader ? 'var(--smrt-admin-shell-header-size)' : '0rem'}`,
      `--smrt-admin-shell-phone-bar-track: ${bottomBar === 'nav' ? 'var(--smrt-admin-shell-phone-bar-size)' : '0rem'}`,
    ].join('; '),
  );

  /**
   * Tablet/desktop: the side edge that is open as an overlay (its
   * `overlayMedia` matches), laid over the page above a scrim.
   */
  /**
   * A dock card navigated the page (`announceShellNavigation`, #4100): close
   * the dock only while it is laid over the page (an overlay, a phone sheet),
   * never one sitting beside it, then focus the opened page's heading.
   */
  function onShellNavigated(event: Event) {
    const root = rootElement;
    if (!root || !(event.target instanceof Node) || !root.contains(event.target)) {
      return;
    }
    const detail = (event as CustomEvent<ShellNavigatedDetail>).detail ?? {};
    const dock = sideElements.right;
    const overlaying =
      edgeExpanded('right') &&
      (isPhone || shell.presentationFor('right') === 'overlay');
    if (
      dock?.contains(event.target) &&
      overlaying &&
      shell.config.panels.right.closeOnNavigate !== false
    ) {
      // The page is where focus goes, not back to the dock's toggle.
      shell.dockReturnFocus = null;
      overlayReturnFocus = null;
      shell.collapsePanel('right');
    }
    const main = root.querySelector('.smrt-admin-shell__main') ?? root;
    cancelNavigationFocus?.();
    // A named destination is focused as soon as it matches (it may be the
    // page already open); the generic heading must be a new one.
    cancelNavigationFocus = focusWhenReady(
      main,
      detail.focus ?? SHELL_PAGE_HEADING,
      3000,
      { skipExisting: !detail.focus },
    );
  }
  let cancelNavigationFocus: (() => void) | null = null;
  $effect(() => {
    if (typeof document === 'undefined') return;
    document.addEventListener(SHELL_NAVIGATED_EVENT, onShellNavigated);
    return () => {
      document.removeEventListener(SHELL_NAVIGATED_EVENT, onShellNavigated);
      cancelNavigationFocus?.();
    };
  });

  /**
   * The page asks the assistant (smrt-ui `requestAssistant`) from outside the
   * dock: open the dock's assistant tool (`assistant`, else the active or
   * first tool, else the host's `focusPanel`), then hand the request on from
   * inside the dock, which mounts
   * its content only once open. Focus returns to the requester when the dock
   * closes.
   */
  async function onAssistantRequest(event: Event) {
    const root = rootElement;
    const target = event.target;
    if (
      event.defaultPrevented ||
      !root ||
      !(target instanceof Element) ||
      sideElements.right?.contains(target) ||
      !shell.dockAvailable
    ) {
      return;
    }
    const tools = shell.focusTools;
    const tool =
      tools.find((candidate) => candidate.id === 'assistant') ??
      tools.find((candidate) => candidate.id === shell.activeFocusToolId) ??
      tools[0];
    // A dock with no tools is its host's `focusPanel`.
    if (!tool && !focusPanel) return;
    const detail = (event as CustomEvent<AssistantRequestDetail>).detail;
    if (typeof detail?.prompt !== 'string') return;
    event.preventDefault();
    event.stopPropagation();
    const returnFocus = target instanceof HTMLElement ? target : null;
    if (tool) shell.openDockTool(tool.id, { focus: false, returnFocus });
    else {
      shell.expandPanel('right');
      shell.dockReturnFocus = returnFocus;
    }
    // The dock's content mounts (and starts listening) after this update.
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const dock = sideElements.right;
    if (dock?.isConnected) requestAssistant(dock, { prompt: detail.prompt });
  }
  $effect(() => {
    const root = rootElement;
    if (!root) return;
    const listener = (event: Event) => void onAssistantRequest(event);
    root.addEventListener(ASSISTANT_REQUEST_EVENT, listener);
    return () => root.removeEventListener(ASSISTANT_REQUEST_EVENT, listener);
  });

  const overlayEdge = $derived<SideEdge | null>(
    isPhone
      ? null
      : (SIDE_EDGES.find(
          (edge) =>
            panelState(edge) === 'expanded' &&
            shell.isEdgeShown(edge) &&
            shell.presentationFor(edge) === 'overlay',
        ) ?? null),
  );

  // An overlay takes focus when it opens (unless something inside already
  // has it) and hands it back to whatever opened it when it closes.
  let overlayReturnFocus: HTMLElement | null = null;
  let lastOverlayEdge: SideEdge | null = null;
  /**
   * An overlay that was just closed and is sliding back out: it keeps its
   * expanded look (inert, above a fading scrim) until the animation ends.
   */
  let closingEdge = $state<SideEdge | null>(null);
  let closingTimer: ReturnType<typeof setTimeout> | null = null;

  function endClosing(): void {
    if (closingTimer) clearTimeout(closingTimer);
    closingTimer = null;
    closingEdge = null;
  }

  function prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /** An edge shown open: expanded, or an overlay still sliding out. */
  function shownOpen(edge: PanelEdge): boolean {
    return edgeExpanded(edge) || closingEdge === edge;
  }

  $effect(() => {
    const edge = overlayEdge;
    untrack(() => {
      if (edge === lastOverlayEdge) return;
      const previous = lastOverlayEdge;
      lastOverlayEdge = edge;
      if (typeof document === 'undefined') return;
      if (edge) {
        endClosing();
        const active = document.activeElement;
        overlayReturnFocus =
          active instanceof HTMLElement && active !== document.body
            ? active
            : null;
        // Effects run after the DOM update, so the panel is already shown.
        const panel = sideElements[edge];
        if (panel && !panel.contains(document.activeElement)) {
          panel.focus({ preventScroll: true });
        }
        return;
      }
      const panel = previous ? sideElements[previous] : undefined;
      const active = document.activeElement;
      const lost =
        !active || active === document.body || Boolean(panel?.contains(active));
      if (lost && overlayReturnFocus?.isConnected) {
        overlayReturnFocus.focus({ preventScroll: true });
      }
      overlayReturnFocus = null;
      // Closed (not just docked by a wider window): slide back out.
      if (
        previous &&
        panelState(previous) !== 'expanded' &&
        shell.presentationFor(previous) === 'overlay' &&
        !isPhone &&
        !prefersReducedMotion()
      ) {
        endClosing();
        closingEdge = previous;
        // Fallback when animationend never fires (hidden tab, no CSS).
        closingTimer = setTimeout(endClosing, 600);
      }
    });
  });

  // Dock opened from code (`useShellDock`, header dock toggles): focus moves
  // into the dock once it is shown.
  let lastDockFocusRequest = 0;
  $effect(() => {
    const request = shell.dockFocusRequest;
    untrack(() => {
      if (request === lastDockFocusRequest) return;
      lastDockFocusRequest = request;
      void tick().then(focusDock);
    });
  });

  function focusDock(): void {
    const aside = sideElements.right;
    const panel = aside?.querySelector<HTMLElement>(
      '.smrt-admin-shell__panel--right',
    );
    if (!panel || panel.hidden || !edgeExpanded('right')) return;
    if (panel.contains(document.activeElement)) return;
    const target =
      panel.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      ) ?? panel;
    target.focus({ preventScroll: true });
  }

  // When the dock closes (Escape, a toggle, or code), focus goes back to
  // where it was opened from if it was left inside the dock or lost.
  let dockWasOpen = false;
  $effect(() => {
    const open = edgeExpanded('right');
    untrack(() => {
      const wasOpen = dockWasOpen;
      dockWasOpen = open;
      if (!wasOpen || open) return;
      const target = shell.dockReturnFocus;
      shell.dockReturnFocus = null;
      if (!target?.isConnected || typeof document === 'undefined') return;
      const active = document.activeElement;
      const lost =
        !active ||
        active === document.body ||
        Boolean(sideElements.right?.contains(active));
      if (lost) target.focus({ preventScroll: true });
    });
  });

  function onEdgeAnimationEnd(event: AnimationEvent, edge: SideEdge): void {
    if (closingEdge === edge && event.target === event.currentTarget) {
      endClosing();
    }
  }

  function collapsePhoneSurfaces(): void {
    for (const edge of SIDE_EDGES) {
      if (panelState(edge) === 'expanded' && shell.isEdgeShown(edge)) {
        shell.collapsePanel(edge);
      }
    }
  }

  onMount(() => {
    const offViewport = installShellViewport(shell);
    const offOverlayMedia = installShellOverlayMedia(shell);
    const hydrated = shell
      .hydrate()
      .then(() => shell.closeOverlaidEdges());
    let disposed = false;
    let frame = 0;
    let themeObserver: MutationObserver | null = null;
    let themeTimer: ReturnType<typeof setTimeout> | null = null;
    // Colour-scheme crossfade: flag the root for one transition when the
    // theme root's scheme changes. The flag is set from the observer
    // microtask, i.e. before the style recalc that applies the new tokens.
    function watchColorScheme(): void {
      const root = rootElement;
      if (!root || typeof MutationObserver === 'undefined') return;
      const host =
        root.closest<HTMLElement>('[data-color-scheme]') ??
        document.documentElement;
      themeObserver = new MutationObserver(() => {
        if (prefersReducedMotion()) return;
        root.setAttribute('data-smrt-theme-changing', '');
        if (themeTimer) clearTimeout(themeTimer);
        themeTimer = setTimeout(
          () => root.removeAttribute('data-smrt-theme-changing'),
          tokenDuration('--smrt-duration-medium1', root) + 100,
        );
      });
      themeObserver.observe(host, {
        attributes: true,
        attributeFilter: ['data-color-scheme', 'class'],
      });
    }
    void hydrated.then(() => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (disposed) return;
          motionReady = true;
          watchColorScheme();
        });
      });
    });
    const offKeyboard = phoneBottomBar
      ? installKeyboardWatcher((open) => (keyboardOpen = open))
      : () => {};
    const offFormActions =
      phoneBottomBar && mainElement
        ? watchFormActionBar(mainElement, (present) => (formActions = present))
        : () => {};
    scrollChrome =
      phoneTopBar && phone?.hideOnScroll !== false && mainElement
        ? installScrollChrome(mainElement, {
            onChange: (hidden) => (chromeHidden = hidden),
            isPinned: () =>
              pinChrome || phoneSurfaceOpen || shell.viewport !== 'phone',
          })
        : null;

    function handleKeydown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (shortcutsOpen) {
          shortcutsOpen = false;
          event.preventDefault();
          return;
        }
        // While editing the layout, Escape belongs to the editor (cancel a
        // move, close a toolbar, then leave edit mode), not to the panels.
        if (layoutEdit?.active) return;
        if (shell.closeTopmostExpanded()) event.preventDefault();
        return;
      }

      const action = shellActionFromKeyboardEvent(
        event,
        shell.config.panels,
        shell.settings,
      );
      if (!action) return;
      if (action.type === 'show-shortcuts') {
        if (!shortcutEdges.some(hotkeyActive)) return;
        event.preventDefault();
        shortcutsOpen = true;
      } else {
        if (!hotkeyActive(action.edge)) return;
        event.preventDefault();
        shell.togglePanel(action.edge);
      }
    }

    window.addEventListener('keydown', handleKeydown);
    return () => {
      window.removeEventListener('keydown', handleKeydown);
      disposed = true;
      cancelAnimationFrame(frame);
      themeObserver?.disconnect();
      if (themeTimer) clearTimeout(themeTimer);
      offViewport();
      offOverlayMedia();
      if (closingTimer) clearTimeout(closingTimer);
      offKeyboard();
      offFormActions();
      scrollChrome?.destroy();
      scrollChrome = null;
    };
  });

  // Pinning (a banner appears, a drawer opens, leaving phone) shows the bar.
  $effect(() => {
    if (pinChrome || phoneSurfaceOpen || !isPhone) chromeHidden = false;
  });

  // Navigating on a phone closes drawers/sheets and brings the top bar back.
  let lastPath: string | undefined;
  $effect(() => {
    const current = path;
    untrack(() => {
      if (lastPath !== undefined && current !== lastPath) {
        if (shell.viewport === 'phone') collapsePhoneSurfaces();
        scrollChrome?.reset();
        chromeHidden = false;
      }
      lastPath = current;
    });
  });

  // ---- Resizable side edges ------------------------------------------------

  function remInPx(): number {
    if (typeof window === 'undefined') return 16;
    const size = Number.parseFloat(
      window.getComputedStyle(document.documentElement).fontSize,
    );
    return Number.isFinite(size) && size > 0 ? size : 16;
  }

  function cssLengthToPx(length: string): number | null {
    const match = /^\s*(-?\d*\.?\d+)(px|rem|em)?\s*$/.exec(length);
    if (!match) return null;
    const value = Number.parseFloat(match[1]);
    return match[2] === 'rem' || match[2] === 'em' ? value * remInPx() : value;
  }

  /**
   * The edge's expanded width in px: the resized width, else the configured
   * `expandedSize` (measured when it is not a plain px/rem length).
   */
  function currentSize(edge: SideEdge | 'panel'): number {
    const limits = shell.resizeLimits(edge);
    const resized = shell.panelSize(edge);
    if (resized !== null) return resized;
    if (edge === 'panel') {
      return limits ? clampPanelSize(panelSize, limits) : Math.round(panelSize);
    }
    const width =
      cssLengthToPx(shell.config.panels[edge].expandedSize) ??
      sideElements[edge]?.getBoundingClientRect().width ??
      0;
    return limits ? clampPanelSize(width, limits) : Math.round(width);
  }

  function canResize(edge: SideEdge | 'panel'): boolean {
    if (edge === 'panel') {
      return !isPhone && panelShown && shell.resizeLimits('panel') !== null;
    }
    return (
      !isPhone &&
      edgeExpanded(edge) &&
      shell.presentationFor(edge) === 'push' &&
      shell.resizeLimits(edge) !== null
    );
  }

  function onResizeKeydown(
    event: KeyboardEvent,
    edge: SideEdge | 'panel',
  ): void {
    const limits = shell.resizeLimits(edge);
    if (!limits) return;
    const step = limits.step * (event.shiftKey ? 4 : 1);
    // The left sidebar and a start-side docked panel grow toward the inline
    // end; the right sidebar and an end-side panel grow toward the start.
    const growsStart = edge === 'right' || (edge === 'panel' && panelSide === 'end');
    const grow = growsStart ? 'ArrowLeft' : 'ArrowRight';
    const shrink = growsStart ? 'ArrowRight' : 'ArrowLeft';
    let next: number | null;
    if (event.key === grow) next = currentSize(edge) + step;
    else if (event.key === shrink) next = currentSize(edge) - step;
    else if (event.key === 'Home') next = limits.min;
    else if (event.key === 'End') next = limits.max;
    else if (event.key === 'Enter') next = null;
    else return;
    event.preventDefault();
    shell.setPanelSize(edge, next);
  }

  /** Tears down the drag in progress, if any (see onResizePointerdown). */
  let stopActiveResize: ((commit: boolean) => void) | null = null;

  // Unmounting mid-drag must not leave the handle's listeners driving a shell
  // state that outlives this component, nor a stale `resizing` flag.
  $effect(() => () => stopActiveResize?.(false));

  function onResizePointerdown(
    event: PointerEvent,
    edge: SideEdge | 'panel',
  ): void {
    if (event.button !== 0 || !shell.resizeLimits(edge)) return;
    event.preventDefault();
    stopActiveResize?.(true);
    const handle = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    if (pointerId !== undefined) handle.setPointerCapture?.(pointerId);
    const startX = event.clientX;
    const startSize = currentSize(edge);
    let latest = startSize;
    resizing = edge;

    function onMove(move: PointerEvent): void {
      const dx = move.clientX - startX;
      const growsStart = edge === 'right' || (edge === 'panel' && panelSide === 'end');
      latest = startSize + (growsStart ? -dx : dx);
      shell.setPanelSize(edge, latest, { persist: false });
    }

    function stop(commit: boolean): void {
      if (stopActiveResize !== stop) return;
      stopActiveResize = null;
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      handle.removeEventListener('lostpointercapture', onEnd);
      if (pointerId !== undefined && handle.hasPointerCapture?.(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
      resizing = null;
      if (commit && latest !== startSize) shell.setPanelSize(edge, latest);
    }

    // pointerup/pointercancel end a drag normally; losing the capture (a
    // system gesture, the element leaving the DOM) ends it too, or the shell
    // would stay in its resizing state with nothing to release it.
    function onEnd(): void {
      stop(true);
    }

    stopActiveResize = stop;
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
    handle.addEventListener('lostpointercapture', onEnd);
  }

  const footerInHeader = $derived(
    !account &&
      !!tenantFooter &&
      (!shell.isEdgeShown('left') ||
        (!edgeExpanded('left') && !tenantRailFooter)),
  );

  function regionVisible(region: ShellRegion): boolean {
    if (region === 'header' && !headerEnabled) return false;
    return shell.isRegionVisible(region);
  }
  function slotRegionAvailable(region: ShellRegion): boolean {
    if (region === 'header' && !headerEnabled) return false;
    // A closed phone drawer still owns its slots; the drawer itself is inert.
    if (isPhone && region === 'leftSidebar') return shell.isEdgeShown('left');
    if (isPhone && region === 'rightSidebar') return shell.isEdgeShown('right');
    return regionVisible(region);
  }

  /**
   * Whether a region shows its hide control in edit mode: a sidebar has one as
   * soon as its rail is rendered, even while collapsed (its slots then fall
   * back, but the region itself is still there to hide).
   */
  function regionControllable(region: ShellRegion): boolean {
    if (region === 'header' && !headerEnabled) return false;
    if (region === 'leftSidebar') return shell.isEdgeShown('left');
    if (region === 'rightSidebar') return shell.isEdgeShown('right');
    return regionVisible(region);
  }

  /** Slots whose content lands at `target` (own content plus fallbacks). */
  const slotContent = $derived.by(() => {
    const placed: Partial<Record<ShellSlot, Snippet[]>> = {};
    for (const [name, snippet] of Object.entries(slots ?? {}) as [
      ShellSlot,
      Snippet | undefined,
    ][]) {
      if (!snippet) continue;
      const target = resolveSlot(name, slotRegionAvailable);
      if (target) (placed[target] ??= []).push(snippet);
    }
    return placed;
  });

  const STRIP_TRACK = '1.75rem';
  const REGION_TRACK: Record<ShellRegion, string> = {
    header: 'top',
    footer: 'bottom',
    leftSidebar: 'left',
    rightSidebar: 'right',
  };
  const stripRegions = $derived(
    layoutEdit?.active && layoutEdit.strip ? (layoutEdit.hiddenRegions ?? []) : [],
  );
  function slotHas(...names: ShellSlot[]): boolean {
    return names.some((name) => (slotContent[name]?.length ?? 0) > 0);
  }
  const layoutEditing = $derived(Boolean(layoutEdit?.active));
  const menuOpenerCounts = $derived(
    !(layoutEditing && !isPhone) &&
      shell.config.panels.left.initial !== 'hidden' &&
      shell.layoutPanels.left?.visible !== false &&
      (!isPhone || shell.phonePresentation('left') !== 'hidden') &&
      (isPhone || panelState('left') === 'hidden'),
  );
  // A band or edge with nothing to show is not rendered and its grid track
  // collapses to 0 (the five-row grid itself never changes).
  const topRendered = $derived(
    headerEnabled &&
      panelState('top') !== 'hidden' &&
      (layoutEditing ||
        Boolean(appBar) ||
        !brandInSlot ||
        showToggle('top') ||
        menuOpenerCounts ||
        rightOpenerShown ||
        Boolean(account) ||
        footerInHeader ||
        Boolean(topLeftCorner) ||
        Boolean(topRightCorner) ||
        slotHas('header.start', 'header.center', 'header.end') ||
        panelMounted('top')),
  );
  const bottomRendered = $derived(
    panelState('bottom') !== 'hidden' &&
      (layoutEditing ||
        Boolean(systemBar) ||
        Boolean(bottomLeftCorner) ||
        Boolean(bottomRightCorner) ||
        (showToggle('bottom') && Boolean(systemPanel || !systemBar)) ||
        slotHas('footer.start', 'footer.center', 'footer.end') ||
        panelMounted('bottom')),
  );
  const rightRendered = $derived(
    shell.isEdgeShown('right') &&
      (layoutEditing ||
        shell.focusTools.length > 0 ||
        Boolean(focusRail) ||
        Boolean(focusPanel) ||
        showToggle('right') ||
        slotHas('rightSidebar.header', 'rightSidebar.footer') ||
        panelMounted('right')),
  );
  const showPhoneMenuOpener = $derived(
    leftOpenerShown && (phoneMenuOpener || formActions),
  );
  const showDefaultPhoneTenantOpener = $derived(
    isPhone &&
      !phoneTopBar &&
      !topRendered &&
      (showPhoneMenuOpener || rightOpenerShown),
  );
  const showPhoneTop = $derived(
    isPhone && (Boolean(phoneTopBar) || showDefaultPhoneTenantOpener),
  );
  const layoutStyle = $derived(
    [
      buildLayoutStyle(shell),
      ...(topRendered ? [] : ['--smrt-admin-shell-top-track: 0rem']),
      ...(bottomRendered ? [] : ['--smrt-admin-shell-bottom-track: 0rem']),
      ...(rightRendered ? [] : ['--smrt-admin-shell-right-track: 0rem']),
      ...stripRegions.map(
        (region) => `--smrt-admin-shell-${REGION_TRACK[region]}-track: ${STRIP_TRACK}`,
      ),
    ].join('; '),
  );

  // Top/bottom edges reserve grid tracks for corner snippets. When a corner
  // isn't mounted its track must collapse, otherwise the band is squeezed
  // between phantom tracks sized by the collapsed panel widths.
  function edgeColumns(left: unknown, right: unknown): string {
    const l = 'var(--smrt-admin-shell-left-collapsed)';
    const r = 'var(--smrt-admin-shell-right-collapsed)';
    return `${left ? l : '0px'} minmax(0, 1fr) ${right ? r : '0px'}`;
  }

  const topEdgeColumns = $derived(edgeColumns(topLeftCorner, topRightCorner));
  const bottomEdgeColumns = $derived(
    edgeColumns(bottomLeftCorner, bottomRightCorner),
  );

  function panelState(edge: PanelEdge) {
    return shell.panels[edge];
  }

  function edgeExpanded(edge: PanelEdge): boolean {
    return panelState(edge) === 'expanded';
  }

  /** Collapsed edge whose panel content stays mounted (`keepMounted`). */
  function keepsContent(edge: PanelEdge): boolean {
    return (
      panelState(edge) === 'collapsed' &&
      shell.config.panels[edge].keepMounted === true &&
      !((edge === 'top' || edge === 'bottom') && shell.isInline(edge))
    );
  }

  // While editing, a closed railless right edge that has focus tools gets a
  // slim indicator tab so its content stays reachable; the host's header
  // toggle covers normal use.
  const editIndicator = $derived(
    !!layoutEdit?.active &&
      !isPhone &&
      shell.config.panels.right.rail === false &&
      shell.isEdgeShown('right') &&
      panelState('right') === 'collapsed' &&
      shell.focusTools.length > 0
      ? shell.focusTools
      : null,
  );
  let openedByIndicator = false;
  function openFromIndicator(): void {
    const tools = shell.focusTools;
    if (tools.length === 0) return;
    const tool = tools.find((candidate) => candidate.id === shell.activeFocusToolId) ?? tools[0];
    shell.openFocusTool(tool.id);
    openedByIndicator = true;
  }
  $effect(() => {
    if (layoutEdit?.active) return;
    untrack(() => {
      if (openedByIndicator && shell.panels.right === 'expanded') {
        shell.collapsePanel('right');
      }
      openedByIndicator = false;
    });
  });

  function panelMounted(edge: PanelEdge): boolean {
    return shownOpen(edge) || keepsContent(edge);
  }

  const panelName = $derived(panelLabel ?? t(M['ui.admin_shell.panel']));

  function labelFor(edge: PanelEdge): string {
    return resolveShellPanelLabel(shell.config.panels[edge], t);
  }

  /**
   * Accessible name of the left chevron. A host-configured panel label
   * ("Packages") names the panel; the default region name ("Left sidebar")
   * is a developer term, so the name is then just "Collapse sidebar".
   */
  function leftEdgeToggleName(): string {
    const label = labelFor('left');
    const expanded = edgeExpanded('left');
    if (label && shell.config.panels.left.labelKey !== DEFAULT_PANEL_CONFIG.left.labelKey) {
      return t(
        M[expanded ? 'ui.admin_shell.collapse_panel' : 'ui.admin_shell.expand_panel'],
        { panel: label },
      );
    }
    return t(
      M[expanded ? 'ui.admin_shell.collapse_sidebar' : 'ui.admin_shell.expand_sidebar'],
    );
  }

  function toggleMenu(): void {
    shell.setPanelState('left', edgeExpanded('left') ? 'collapsed' : 'expanded');
  }

  function toggleTools(): void {
    if (edgeExpanded('right')) {
      shell.collapsePanel('right');
      return;
    }
    const tool = resolveActiveFocusTool();
    if (tool) shell.openFocusTool(tool.id);
    else shell.expandPanel('right');
  }

  function hotkeyFor(edge: PanelEdge): string {
    return formatHotkeyBinding(
      resolveHotkey(edge, shell.config.panels[edge], shell.settings),
      t(L['ui.hotkey_input.off']),
    );
  }

  function toggleOn(edge: PanelEdge): boolean {
    return typeof edgeToggles === 'boolean'
      ? edgeToggles
      : edgeToggles[edge] === true;
  }

  /** The edge draws its toggle button (phones always get one in the left drawer). */
  function showToggle(edge: PanelEdge): boolean {
    let on = toggleOn(edge);
    if (edge === 'left') {
      if (showTenantToggle === false) on = false;
      else if (showTenantToggle === true) on = true;
    }
    return on;
  }

  const dropdownEdges = $derived({
    top: showToggle('top') || toggleOn('top') || hotkeys === true,
    left: showToggle('left') || toggleOn('left') || hotkeys === true,
    right: showToggle('right') || toggleOn('right') || hotkeys === true,
    bottom: showToggle('bottom') || toggleOn('bottom') || hotkeys === true,
  });
  // Edges without a drop-down are laid out inline (see `ShellState.isInline`).
  shell.setInlineEdges(
    untrack(() => ({
      top: !dropdownEdges.top,
      left: !dropdownEdges.left,
      right: !dropdownEdges.right,
      bottom: !dropdownEdges.bottom,
    })),
  );
  $effect(() => {
    const next = dropdownEdges;
    shell.setInlineEdges({
      top: !next.top,
      left: !next.left,
      right: !next.right,
      bottom: !next.bottom,
    });
  });

  function hotkeyActive(edge: PanelEdge): boolean {
    if (hotkeys !== undefined) return hotkeys;
    return toggleOn(edge) || showToggle(edge);
  }

  $effect(() => {
    const next = {
      top: topRendered,
      left: shell.isEdgeShown('left'),
      right: rightRendered,
      bottom: bottomRendered,
    };
    const prev = untrack(() => shell.regionsRendered);
    if ((Object.keys(next) as PanelEdge[]).some((e) => next[e] !== prev[e])) {
      shell.regionsRendered = next;
    }
  });

  $effect(() => {
    shell.hotkeysAvailable = (['top', 'left', 'right', 'bottom'] as const).some(
      hotkeyActive,
    );
  });

  function showsHotkeyFor(edge: PanelEdge): boolean {
    return (
      hotkeyActive(edge) &&
      shell.settings.hotkeysEnabled !== false &&
      resolveHotkey(edge, shell.config.panels[edge], shell.settings) !== null
    );
  }

  // Focus containment for the modal shortcuts dialog. Runs on mount of the
  // dialog node and tears down when it unmounts (Escape / close), restoring
  // focus to whatever opened it. Keeps `aria-modal="true"` honest.
  function focusTrap(node: HTMLElement) {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = (): HTMLElement[] =>
      Array.from(node.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null,
      );
    (focusable()[0] ?? node).focus();

    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        node.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    node.addEventListener('keydown', onKeydown);
    return {
      destroy(): void {
        node.removeEventListener('keydown', onKeydown);
        previouslyFocused?.focus();
      },
    };
  }
</script>

{#snippet edgeToggle(edge: PanelEdge)}
  {#if edge === 'left'}
    <!-- The left toggle is an icon-only chevron: it points the way the panel
         will move (left to collapse, right to expand). Its accessible name
         carries the action and the hotkey rides in the tooltip. -->
    {@const name = leftEdgeToggleName()}
    <Button
      variant="ghost"
      size="sm"
      class="smrt-admin-shell__edge-toggle smrt-admin-shell__edge-toggle--left"
      aria-label={name}
      title={showsHotkeyFor('left') ? `${name} (${hotkeyFor('left')})` : name}
      aria-expanded={edgeExpanded('left')}
      aria-controls="smrt-admin-shell-left-panel"
      onclick={() => shell.togglePanel('left')}
    >
      <svg
        class="smrt-admin-shell__edge-toggle-chevron"
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="currentColor"
        aria-hidden="true"
        focusable="false" data-smrt-part="icon"
      ><path d={SHELL_ICON_PATHS.chevronRight} /></svg>
      <ActivityBadge edge="left" />
    </Button>
  {:else}
    <Button
      variant="ghost"
      size="sm"
      class="smrt-admin-shell__edge-toggle"
      aria-expanded={edgeExpanded(edge)}
      aria-controls={`smrt-admin-shell-${edge}-panel`}
      onclick={() => shell.togglePanel(edge)}
    >
      <span>{labelFor(edge)}</span>
      {#if showsHotkeyFor(edge)}
        <kbd class="smrt-admin-shell__edge-toggle-kbd" data-smrt-part="hint">{hotkeyFor(edge)}</kbd>
      {/if}
      <ActivityBadge {edge} />
    </Button>
  {/if}
{/snippet}

<!-- The left sidebar's utility row: host icon controls (the color scheme)
     then the chevron, closing the nav region above the footer slot. -->
{#snippet tenantUtilityRow()}
  <div class="smrt-admin-shell__tenant-utilities" data-smrt-part="utilities">
    {#if tenantUtilities}{@render tenantUtilities()}{/if}
    {#if showToggle('left')}{@render edgeToggle('left')}{/if}
  </div>
{/snippet}

{#snippet menuOpener()}
  <!-- raw-primitive-allow: shell chrome control, not a content button -->
  <button
    type="button"
    class="smrt-admin-shell__chrome-button"
    data-smrt-part="trigger"
    aria-label={t(M['ui.admin_shell.menu'])}
    title={t(M['ui.admin_shell.menu'])}
    aria-expanded={edgeExpanded('left')}
    aria-controls="smrt-admin-shell-left-panel"
    onclick={toggleMenu}
  >
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d={SHELL_ICON_PATHS.menu} /></svg>
  </button>
{/snippet}

{#snippet toolsOpener()}
  <!-- raw-primitive-allow: shell chrome control, not a content button -->
  <button
    type="button"
    class="smrt-admin-shell__chrome-button smrt-admin-shell__tools-opener"
    data-smrt-part="trigger"
    aria-label={t(M['ui.admin_shell.tools'])}
    title={t(M['ui.admin_shell.tools'])}
    aria-expanded={edgeExpanded('right')}
    aria-controls="smrt-admin-shell-right-panel"
    onclick={toggleTools}
  >
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d={SHELL_ICON_PATHS[SHELL_DEFAULT_TOOL_ICON]} /></svg>
  </button>
{/snippet}

{#snippet mainRegion()}
  <main
    id="smrt-admin-shell-main"
    class="smrt-admin-shell__main"
    bind:this={mainElement}
    inert={overlayEdge !== null || (isPhone && panelShown)}
    data-smrt-part="body"
  >
    {@render children()}
  </main>
{/snippet}

{#snippet dockPanel()}
  {#if panel}
    <aside
      id="smrt-admin-shell-panel-panel"
      class="smrt-admin-shell__dock-panel"
      aria-label={panelName}
      data-testid="admin-shell-panel"
      hidden={!panelShown}
      inert={!panelShown || overlayEdge !== null}
      style={`--smrt-admin-shell-panel-width: ${currentSize('panel')}px`}
    >
      <div class="smrt-admin-shell__dock-panel-body" data-smrt-part="body">
        {@render panel({ viewport, open: panelShown })}
      </div>
      {@render resizer('panel')}
    </aside>
  {/if}
{/snippet}

{#snippet resizer(edge: SideEdge | 'panel')}
  {#if canResize(edge)}
    {@const limits = shell.resizeLimits(edge)}
    <!-- A focusable separator is the WAI-ARIA window-splitter widget; Svelte's
         role table lists `separator` as non-interactive only in its static form. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="smrt-admin-shell__resizer smrt-admin-shell__resizer--{edge}"
      role="separator"
      aria-orientation="vertical"
      aria-controls={`smrt-admin-shell-${edge}-panel`}
      aria-label={t(M['ui.admin_shell.resize_panel'], {
        label: edge === 'panel' ? panelName : labelFor(edge),
      })}
      aria-valuemin={limits?.min}
      aria-valuemax={limits?.max}
      aria-valuenow={currentSize(edge)}
      tabindex="0"
      data-testid={`admin-shell-resizer-${edge}`}
      onpointerdown={(event) => onResizePointerdown(event, edge)}
      onkeydown={(event) => onResizeKeydown(event, edge)}
      ondblclick={() => shell.setPanelSize(edge, null)} data-smrt-part="separator"
    ></div>
  {/if}
{/snippet}

{#snippet focusContent(tool: ShellFocusTool | null)}
  {#if focusPanel}
    {@render focusPanel({ tool })}
  {:else if tool?.render}
    {@render tool.render({ tool })}
  {:else if tool?.component}
    {@const FocusComponent = tool.component}
    <FocusComponent {tool} {shell} />
  {:else}
    <p class="smrt-admin-shell__empty" data-smrt-part="empty">
      {t(M['ui.admin_shell.no_focus_tools'])}
    </p>
  {/if}
{/snippet}

{#snippet shellBrand(compact = false)}
  <ShellBrand {title} {subtitle} {homeHref} {logoSrc} {logoAlt} {brand} {brandEnd} {compact} />
{/snippet}

{#snippet slotGroup(name: ShellSlot)}
  {#if layoutEdit?.active}
    {#if regionVisible(slotRegion(name))}
      <div
        class="smrt-admin-shell__slot smrt-admin-shell__slot--{name.replace('.', '-')} smrt-admin-shell__slot--editing"
        data-slot={name}
        data-smrt-edit-zone={name}
        data-drop-target={layoutEdit.highlight === name ? '' : undefined} data-smrt-part={name.endsWith(".header") ? "header" : name.endsWith(".footer") ? "footer" : name.endsWith(".start") ? "left" : name.endsWith(".center") ? "middle" : "right"}
      >
        {@render layoutEdit.zone(name)}
      </div>
    {/if}
  {:else if slotContent[name]?.length || (name === 'leftSidebar.footer' && compactLeftFooter && !isPhone && shownOpen('left') && showToggle('left'))}
    <div
      class="smrt-admin-shell__slot smrt-admin-shell__slot--{name.replace('.', '-')}"
      class:smrt-admin-shell__slot--compact-row={name === 'leftSidebar.footer' && compactLeftFooter}
      data-slot={name} data-smrt-part={name.endsWith(".header") ? "header" : name.endsWith(".footer") ? "footer" : name.endsWith(".start") ? "left" : name.endsWith(".center") ? "middle" : "right"}
    >
      {#each slotContent[name] ?? [] as content}{@render content()}{/each}
      {#if name === 'leftSidebar.footer' && compactLeftFooter && !isPhone && shownOpen('left') && showToggle('left')}
        {@render edgeToggle('left')}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet regionEdit(region: ShellRegion)}
  {#if layoutEdit?.active && layoutEdit.regionControl && regionControllable(region)}
    <div class="smrt-admin-shell__region-edit" data-region-edit={region} data-smrt-part="actions">
      {@render layoutEdit.regionControl(region)}
    </div>
  {/if}
{/snippet}

{#snippet regionStrip(region: ShellRegion)}
  {#if stripRegions.includes(region)}
    <div
      class="smrt-admin-shell__strip smrt-admin-shell__strip--{region}"
      data-region-strip={region} data-smrt-part="toolbar"
    >
      {@render layoutEdit?.strip?.(region)}
    </div>
  {/if}
{/snippet}

<div
  bind:this={rootElement}
  class="smrt-admin-shell"
  data-top-state={panelState('top')}
  data-left-state={panelState('left')}
  data-right-state={panelState('right')}
  data-bottom-state={panelState('bottom')}
  data-viewport={viewport}
  data-footer-divider={sidebarFooterDivider ? undefined : 'off'}
  data-bottom-bar={bottomBar}
  data-phone-top={showPhoneTop ? '' : undefined}
  data-chrome-hidden={chromeHidden ? '' : undefined}
  data-resizing={resizing ?? undefined}
  data-motion={motionReady ? '' : undefined}
  style={`${layoutStyle}; ${chromeStyle}; ${reserveStyle}`} data-smrt-component="AdminShell"
>
  {#if showHeader}
    <div
      id="smrt-admin-shell-header"
      class="smrt-admin-shell__header"
      data-testid="admin-shell-header" data-smrt-part="header"
    >
      {@render headerSnippet?.({ viewport })}
    </div>
  {/if}

  {@render regionStrip('header')}
  {#if topRendered}
    <header
      id="smrt-admin-shell-top-panel"
      class="smrt-admin-shell__edge smrt-admin-shell__edge--top"
      data-state={panelState('top')}
      data-presentation={shell.config.panels.top.presentation}
      style:--smrt-admin-shell-edge-columns={topEdgeColumns} data-smrt-part="header"
    >
      {#if topLeftCorner}
        <div class="smrt-admin-shell__corner smrt-admin-shell__corner--top-left" data-smrt-part="left">
          {@render topLeftCorner()}
        </div>
      {/if}
      <div
        class="smrt-admin-shell__band smrt-admin-shell__band--top"
        style:--smrt-admin-shell-band-column={2} data-smrt-part="middle"
      >
        {#if appBar}
          {@render appBar()}
        {:else}
          {#if !brandInSlot}{@render shellBrand()}{/if}
          {#if showToggle('top')}{@render edgeToggle('top')}{/if}
        {/if}
        {#if !(layoutEdit?.active && !isPhone) && shell.config.panels.left.initial !== 'hidden' && shell.layoutPanels.left?.visible !== false && (!isPhone || shell.phonePresentation('left') !== 'hidden')}
          <div class="smrt-admin-shell__tenant-opener" class:smrt-admin-shell__restore-hidden={panelState('left') === 'hidden'} data-smrt-part="trigger">
            {@render menuOpener()}
          </div>
        {/if}
        {@render slotGroup('header.start')}
        {@render slotGroup('header.center')}
        {#if account || footerInHeader}
          <div class="smrt-admin-shell__account" data-smrt-part="account">
            {#if account}{@render account()}{:else if tenantFooter}{@render tenantFooter()}{/if}
          </div>
        {/if}
        {@render slotGroup('header.end')}
        {#if rightOpenerShown}{@render toolsOpener()}{/if}
        {@render regionEdit('header')}
      </div>
      {#if topRightCorner}
        <div class="smrt-admin-shell__corner smrt-admin-shell__corner--top-right" data-smrt-part="right">
          {@render topRightCorner()}
        </div>
      {/if}
      {#if panelMounted('top')}
        <section
          class="smrt-admin-shell__drawer smrt-admin-shell__drawer--top"
          aria-label={labelFor('top')}
          hidden={!edgeExpanded('top')} data-smrt-part="panel"
        >
          {#if appPanel}
            {@render appPanel()}
          {:else}
            <p class="smrt-admin-shell__empty" data-smrt-part="empty">
              {t(M['ui.admin_shell.no_app_panel'])}
            </p>
          {/if}
        </section>
      {/if}
    </header>
  {/if}

  {@render regionStrip('leftSidebar')}
  {#if shell.isEdgeShown('left')}
    <!-- tabindex -1 only while overlaid, so the panel can take focus on open -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <aside
      id="smrt-admin-shell-left-panel"
      class="smrt-admin-shell__edge smrt-admin-shell__edge--left"
      data-state={closingEdge === 'left' ? 'expanded' : panelState('left')}
      data-closing={closingEdge === 'left' ? '' : undefined}
      data-presentation={shell.presentationFor('left')}
      aria-label={labelFor('left')}
      tabindex={overlayEdge === 'left' ? -1 : undefined}
      inert={(isPhone && !edgeExpanded('left')) ||
        overlayEdge === 'right' ||
        closingEdge === 'left'}
      onanimationend={(event) => onEdgeAnimationEnd(event, 'left')}
      bind:this={sideElements.left}
      use:swipeDismiss={{
        direction: 'left',
        onDismiss: () => shell.collapsePanel('left'),
        enabled: isPhone && phoneSwipeToClose && edgeExpanded('left'),
      }} data-smrt-part="left-sidebar"
    >
      {@render resizer('left')}
      <div class="smrt-admin-shell__rail" data-smrt-part="rail">
        {@render regionEdit('leftSidebar')}
        {#if isPhone}
          <!-- Phone drawer: the app title and an icon-only close control. -->
          <div class="smrt-admin-shell__drawer-head" data-smrt-part="header">
            <div class="smrt-admin-shell__drawer-title" data-smrt-part="title">{@render shellBrand()}</div>
            <!-- raw-primitive-allow: shell chrome control, not a content button -->
            <button
              type="button"
              class="smrt-admin-shell__chrome-button"
              data-smrt-part="close"
              aria-label={t(M['ui.admin_shell.close_menu'])}
              title={t(M['ui.admin_shell.close_menu'])}
              onclick={() => shell.collapsePanel('left')}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d={SHELL_ICON_PATHS.close} /></svg>
            </button>
          </div>
        {:else if !topRendered && (homeHref || logoSrc || brand) && (!brandInSlot || !edgeExpanded('left'))}{@render shellBrand(!edgeExpanded('left'))}{/if}
        {#if shownOpen('left') || (tenantPanel && keepsContent('left')) || (isPhone && slotHas('leftSidebar.header', 'leftSidebar.footer'))}
          <div
            class="smrt-admin-shell__tenant-stack"
            hidden={!shownOpen('left')} data-smrt-part="body"
          >
            {@render slotGroup('leftSidebar.header')}
            <div class="smrt-admin-shell__tenant-content" data-smrt-part="body">
              {#if tenantPanel}
                {@render tenantPanel()}
              {:else if tenantRail}
                {@render tenantRail()}
              {/if}
            </div>
            {#if shownOpen('left') && !isPhone && (!compactLeftFooter || Boolean(tenantUtilities)) && (tenantUtilities || (showToggle('left') && !compactLeftFooter))}{@render tenantUtilityRow()}{/if}
            {#if tenantFooter && !footerInHeader}
              <div class="smrt-admin-shell__tenant-footer" data-smrt-part="footer">
                {@render tenantFooter()}
              </div>
            {/if}
            {@render slotGroup('leftSidebar.footer')}
          </div>
        {/if}
        {#if !shownOpen('left') && (tenantRail || tenantRailFooter || tenantUtilities)}
          <div class="smrt-admin-shell__tenant-rail-stack" data-smrt-part="body">
            <div class="smrt-admin-shell__tenant-rail-content" data-smrt-part="body">
              {#if tenantRail}{@render tenantRail()}{/if}
            </div>
            {#if !isPhone && (tenantUtilities || showToggle('left'))}{@render tenantUtilityRow()}{/if}
            {#if tenantRailFooter}
              <div class="smrt-admin-shell__tenant-rail-footer" data-smrt-part="footer">
                {@render tenantRailFooter()}
              </div>
            {/if}
          </div>
        {/if}
        <!-- The chevron closes the nav region, above the footer slot: inside
             the expanded stack or the collapsed rail stack. Only when neither
             is rendered does it stand alone at the bottom of the rail. -->
        {#if showToggle('left') && !isPhone && !shownOpen('left') && !(tenantRail || tenantRailFooter || tenantUtilities)}{@render edgeToggle('left')}{/if}
      </div>
    </aside>
  {/if}

  {#if panel}
    <div class="smrt-admin-shell__body" data-panel-open={panelShown ? '' : undefined} data-panel-side={panelSide}>
      {#if panelSide === 'start'}{@render dockPanel()}{/if}
      {@render mainRegion()}
      {#if panelSide === 'end'}{@render dockPanel()}{/if}
    </div>
  {:else}
    {@render mainRegion()}
  {/if}

  {#if showPhoneTop}
    <div class="smrt-admin-shell__phone-top" data-testid="admin-shell-phone-top" data-smrt-part="header">
      {#if phoneTopBar}
        {@render phoneTopBar({ hidden: chromeHidden })}
      {:else if showDefaultPhoneTenantOpener}
        <div class="smrt-admin-shell__phone-default-top" data-smrt-part="header">
          {#if showPhoneMenuOpener}{@render menuOpener()}{/if}
          {#if rightOpenerShown}
            <span class="smrt-admin-shell__phone-default-end" data-smrt-part="right">{@render toolsOpener()}</span>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if isPhone && phoneScrim && phoneSurfaceOpen}
    <!-- raw-primitive-allow: click-catching backdrop behind a phone drawer -->
    <button
      type="button"
      class="smrt-admin-shell__scrim"
      tabindex="-1"
      aria-label={t(
        M[
          edgeExpanded('left') && shell.isEdgeShown('left')
            ? 'ui.admin_shell.close_menu'
            : 'ui.admin_shell.close_tools'
        ],
      )}
      data-testid="admin-shell-scrim"
      onclick={collapsePhoneSurfaces} data-smrt-part="scrim"
    ></button>
  {/if}

  {#if overlayEdge || closingEdge}
    {@const scrimEdge = (overlayEdge ?? closingEdge) as SideEdge}
    <!-- raw-primitive-allow: click-catching backdrop behind an overlaid side panel -->
    <button
      type="button"
      class="smrt-admin-shell__overlay-scrim"
      tabindex="-1"
      aria-label={t(
        M[
          scrimEdge === 'left'
            ? 'ui.admin_shell.close_sidebar'
            : 'ui.admin_shell.close_tools'
        ],
      )}
      data-testid="admin-shell-overlay-scrim"
      data-closing={overlayEdge ? undefined : ''}
      onclick={() => {
        if (overlayEdge) shell.collapsePanel(scrimEdge);
      }} data-smrt-part="scrim"
    ></button>
  {/if}

  {@render regionStrip('rightSidebar')}
  {#if rightRendered}
    {@const rightPhone = isPhone ? shell.phonePresentation('right') : undefined}
    <!-- tabindex -1 only while overlaid, so the panel can take focus on open -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <aside
      id="smrt-admin-shell-right-panel"
      class="smrt-admin-shell__edge smrt-admin-shell__edge--right"
      data-state={closingEdge === 'right' ? 'expanded' : panelState('right')}
      data-closing={closingEdge === 'right' ? '' : undefined}
      data-presentation={shell.presentationFor('right')}
      data-phone={rightPhone}
      aria-label={labelFor('right')}
      tabindex={overlayEdge === 'right' ? -1 : undefined}
      inert={(isPhone && !edgeExpanded('right')) ||
        overlayEdge === 'left' ||
        closingEdge === 'right'}
      onanimationend={(event) => onEdgeAnimationEnd(event, 'right')}
      bind:this={sideElements.right}
      use:swipeDismiss={{
        direction: 'right',
        onDismiss: () => shell.collapsePanel('right'),
        enabled:
          rightPhone === 'drawer' &&
          phoneSwipeToClose &&
          edgeExpanded('right'),
      }} data-smrt-part="right-sidebar"
    >
      {@render resizer('right')}
      {#if rightPhone === 'sheet'}
        <div
          class="smrt-admin-shell__sheet-grabber"
          aria-hidden="true"
          use:swipeDismiss={{
            direction: 'down',
            onDismiss: () => shell.collapsePanel('right'),
            enabled: edgeExpanded('right'),
          }} data-smrt-part="handle"
        >
          <span></span>
        </div>
      {/if}
      <div class="smrt-admin-shell__rail" data-smrt-part="rail">
        {@render regionEdit('rightSidebar')}
        {#if rightPhone === 'drawer'}
          <!-- raw-primitive-allow: shell chrome control, not a content button -->
          <button
            type="button"
            class="smrt-admin-shell__chrome-button smrt-admin-shell__rail-close"
            data-smrt-part="close"
            aria-label={t(M['ui.admin_shell.close_tools'])}
            title={t(M['ui.admin_shell.close_tools'])}
            onclick={() => shell.collapsePanel('right')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d={SHELL_ICON_PATHS.close} /></svg>
          </button>
        {/if}
        {#if shell.config.panels.right.rail === false}
          <!-- Railless: no tool buttons; the host's toggle opens and closes it. -->
        {:else if focusRail}
          {@render focusRail()}
        {:else if shell.focusTools.length > 0}
          <nav class="smrt-admin-shell__focus-rail" aria-label={t(M['ui.admin_shell.focus_tools'])} data-smrt-part="list">
            {#each shell.focusTools as tool (tool.id)}
              <!-- raw-primitive-allow: shell chrome toggle, not a content button -->
              <button
                type="button"
                class="smrt-admin-shell__focus-tool"
                class:smrt-admin-shell__active={shell.activeFocusToolId ===
                  tool.id && edgeExpanded('right')}
                aria-pressed={shell.activeFocusToolId ===
                  tool.id && edgeExpanded('right')}
                aria-label={tool.label}
                title={tool.label}
                onclick={() => shell.toggleFocusTool(tool.id)} data-smrt-part="trigger"
              >
                {#if tool.icon}
                  <tool.icon />
                {:else}
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d={SHELL_ICON_PATHS[SHELL_DEFAULT_TOOL_ICON]} /></svg>
                {/if}
                {#if tool.badge != null}
                  <span class="smrt-admin-shell__focus-tool-badge" data-smrt-part="badge">
                    {tool.badge}
                  </span>
                {/if}
              </button>
            {/each}
          </nav>
        {:else if showToggle('right')}
          {@render edgeToggle('right')}
        {/if}
      </div>
      {#if panelMounted('right') || (isPhone && slotHas('rightSidebar.header', 'rightSidebar.footer'))}
        <div
          class="smrt-admin-shell__panel smrt-admin-shell__panel--right"
          tabindex="-1"
          hidden={!shownOpen('right')} data-smrt-part="body"
        >
          {@render slotGroup('rightSidebar.header')}
          {#key shell.activeFocusToolId}
            {@render focusContent(resolveActiveFocusTool())}
          {/key}
          {@render slotGroup('rightSidebar.footer')}
        </div>
      {/if}
    </aside>
  {/if}

  {#if editIndicator}
    <!-- raw-primitive-allow: shell chrome toggle, not a content button -->
    <button
      type="button"
      class="smrt-admin-shell__edit-indicator"
      data-edit-indicator="right"
      aria-expanded="false"
      aria-controls="smrt-admin-shell-right-panel"
      aria-label={t(M['ui.admin_shell.open_panel'], {
        label: editIndicator.map((tool) => tool.label).join(', '),
      })}
      onclick={openFromIndicator} data-smrt-part="trigger"
    >
      {#if editIndicator[0].icon}
        {@const Icon = editIndicator[0].icon}
        <Icon />
      {/if}
      <span class="smrt-admin-shell__edit-indicator-label" data-smrt-part="label">
        {editIndicator.map((tool) => tool.label).join(', ')}
      </span>
    </button>
  {/if}

  {@render regionStrip('footer')}
  {#if bottomRendered}
    <footer
      id="smrt-admin-shell-bottom-panel"
      class="smrt-admin-shell__edge smrt-admin-shell__edge--bottom"
      data-state={panelState('bottom')}
      data-presentation={shell.config.panels.bottom.presentation}
      style:--smrt-admin-shell-edge-columns={bottomEdgeColumns} data-smrt-part="footer"
    >
      {#if bottomLeftCorner}
        <div class="smrt-admin-shell__corner smrt-admin-shell__corner--bottom-left" data-smrt-part="left">
          {@render bottomLeftCorner()}
        </div>
      {/if}
      <div
        class="smrt-admin-shell__band smrt-admin-shell__band--bottom"
        style:--smrt-admin-shell-band-column={2} data-smrt-part="middle"
      >
        {@render slotGroup('footer.start')}
        {@render slotGroup('footer.center')}
        {#if systemBar}{@render systemBar()}{/if}
        {@render slotGroup('footer.end')}
        {@render regionEdit('footer')}
        {#if showToggle('bottom') && (systemPanel || !systemBar)}{@render edgeToggle('bottom')}{/if}
      </div>
      {#if bottomRightCorner}
        <div class="smrt-admin-shell__corner smrt-admin-shell__corner--bottom-right" data-smrt-part="right">
          {@render bottomRightCorner()}
        </div>
      {/if}
      {#if panelMounted('bottom')}
        <section
          class="smrt-admin-shell__drawer smrt-admin-shell__drawer--bottom"
          aria-label={labelFor('bottom')}
          hidden={!edgeExpanded('bottom')} data-smrt-part="panel"
        >
          {#if systemPanel}
            {@render systemPanel()}
          {:else}
            <p class="smrt-admin-shell__empty" data-smrt-part="empty">
              {t(M['ui.admin_shell.no_system_panel'])}
            </p>
          {/if}
        </section>
      {/if}
    </footer>
  {/if}

  {#if overlays}
    <div class="smrt-admin-shell__overlays" data-smrt-part="overlays">
      {@render overlays({ viewport, bottomBar })}
    </div>
  {/if}

  {#if bottomBar === 'nav'}
    <div class="smrt-admin-shell__phone-bar" data-testid="admin-shell-phone-bar" data-smrt-part="footer">
      {@render phoneBottomBar?.()}
    </div>
  {/if}

  {#if shortcutsOpen}
    <div
      class="smrt-admin-shell__shortcuts"
      role="dialog"
      aria-modal="true"
      aria-label={t(M['ui.admin_shell.shell_shortcuts'])}
      tabindex="-1"
      use:focusTrap data-smrt-part="overlay"
    >
      <div class="smrt-admin-shell__shortcuts-panel" data-smrt-part="panel">
        {#if shortcutsOverlay}
          {@render shortcutsOverlay()}
        {:else}
          <header>
            <h2>{t(M['ui.admin_shell.shell_shortcuts'])}</h2>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t(M['ui.admin_shell.close_shortcuts'])}
              onclick={() => (shortcutsOpen = false)}
            >
              {t(M['ui.admin_shell.close'])}
            </Button>
          </header>
          <dl>
            {#each shortcutEdges as edge}
              <div>
                <dt>{labelFor(edge)}</dt>
                <dd>{hotkeyFor(edge)}</dd>
              </div>
            {/each}
            <div>
              <dt>{t(M['ui.admin_shell.shortcuts'])}</dt>
              <dd>?</dd>
            </div>
          </dl>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  /* Spacing hooks, all optional (set on the shell or an ancestor); defaults
  are the current theme tokens:
  --smrt-admin-shell-band-padding-inline          top/bottom band side padding (--smrt-spacing-4)
  --smrt-admin-shell-left-rail-padding            expanded left rail padding (--smrt-spacing-3)
  --smrt-admin-shell-left-rail-padding-collapsed  collapsed left rail inline padding (--smrt-spacing-2)
  --smrt-admin-shell-tenant-gap                   gap between tenant panel rows (--smrt-spacing-3)
  The tenant panel only spaces rows it renders: no tenantFooter, no gap. */
  .smrt-admin-shell {
    --smrt-shell-floating-reserve-inline: 0px;
    --smrt-shell-floating-reserve-block: 0px;
    --smrt-shell-floating-reserve-main: 0px;
    --smrt-admin-shell-left-track: 0rem;
    --smrt-admin-shell-right-track: 0rem;
    --smrt-admin-shell-top-track: 0rem;
    --smrt-admin-shell-bottom-track: 0rem;
    --smrt-admin-shell-left-collapsed: var(--smrt-shell-rail-size);
    --smrt-admin-shell-right-collapsed: var(--smrt-shell-rail-size);
    --smrt-admin-shell-left-expanded: var(--smrt-shell-sidebar-size);
    --smrt-admin-shell-right-expanded: 20rem;
    --smrt-admin-shell-header-size: var(--smrt-shell-header-size);
    --smrt-admin-shell-header-track: 0rem;
    --smrt-admin-shell-phone-top-size: 3.5rem;
    --smrt-admin-shell-phone-bar-size: calc(3.5rem + env(safe-area-inset-bottom));
    --smrt-admin-shell-phone-bar-track: 0rem;
    position: relative;
    display: grid;
    grid-template-columns:
      var(--smrt-admin-shell-left-track) minmax(0, 1fr)
      var(--smrt-admin-shell-right-track);
    /* header · top edge · body · bottom edge · phone bottom bar. The extra
    rows are 0 unless the header / phone bar render. */
    grid-template-rows:
      var(--smrt-admin-shell-header-track)
      var(--smrt-admin-shell-top-track) minmax(0, 1fr)
      var(--smrt-admin-shell-bottom-track)
      var(--smrt-admin-shell-phone-bar-track);
    /* Host-sizable: a host that places the shell in a container of its own
    height sets the public `--smrt-admin-shell-block-size` on the container
    or the shell (inherited, so it crosses the planner's theme provider).
    Unset, the shell is the viewport. */
    min-block-size: var(--smrt-admin-shell-block-size, 100svh);
    block-size: var(--smrt-admin-shell-block-size, 100svh);
    /* `clip`, not `hidden`: a hidden box is still programmatically scrollable
    (focus / scrollIntoView on a grid-track child shifts the whole shell
    and its sidebars); a clipped box can never scroll. Only main and the
    sidebars scroll. */
    overflow: hidden;
    overflow: clip;
  }
  .smrt-admin-shell :global(*)::-webkit-scrollbar {
    width: 0.7rem;
    height: 0.7rem;
  }
  .smrt-admin-shell__edge {
    min-width: 0;
    min-height: 0;
  }
  .smrt-admin-shell__header {
    grid-column: 1 / -1;
    grid-row: 1;
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    box-sizing: border-box;
    min-inline-size: 0;
    min-block-size: 0;
    padding: 0 calc(var(--smrt-spacing-3) + var(--smrt-shell-floating-reserve-inline)) 0 var(--smrt-spacing-2);
    /* Clip long titles sideways only: menus and popovers opened from the
    header's actions (a notifications bell, an account menu) must be able
    to drop below it. `clip` (unlike `hidden`) allows a visible block axis. */
    overflow-x: clip;
    overflow-y: visible;
    z-index: 30;
  }
  .smrt-admin-shell__edge--top {
    grid-column: 1 / -1;
    grid-row: 2;
    display: grid;
    grid-template-columns: var(
      --smrt-admin-shell-edge-columns,
      var(--smrt-admin-shell-left-collapsed) minmax(0, 1fr)
        var(--smrt-admin-shell-right-collapsed)
    );
    z-index: 30;
  }
  .smrt-admin-shell__edge--left {
    position: relative;
    grid-column: 1;
    grid-row: 3;
    z-index: 20;
  }
  .smrt-admin-shell__edge--right {
    position: relative;
    grid-column: 3;
    grid-row: 3;
    z-index: 20;
  }
  .smrt-admin-shell__edge--right[data-state='expanded'] {
    display: grid;
    grid-template-columns:
      minmax(0, 1fr)
      min(var(--smrt-admin-shell-right-collapsed), 100%);
  }
  .smrt-admin-shell__edge--bottom {
    grid-column: 1 / -1;
    grid-row: 4;
    display: grid;
    grid-template-columns: var(
      --smrt-admin-shell-edge-columns,
      var(--smrt-admin-shell-left-collapsed) minmax(0, 1fr)
        var(--smrt-admin-shell-right-collapsed)
    );
    z-index: 30;
  }
  .smrt-admin-shell__main {
    grid-column: 2;
    grid-row: 3;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    isolation: isolate;
    padding-block-start: var(--smrt-shell-floating-reserve-main);
  }
  .smrt-admin-shell__band {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
    min-width: 0;
    min-block-size: 0;
    padding: 0 var(--smrt-admin-shell-band-padding-inline, var(--smrt-spacing-4));
  }
  .smrt-admin-shell__band--top,
  .smrt-admin-shell__band--bottom {
    grid-column: var(--smrt-admin-shell-band-column, 2);
  }
  /* The header's slots can render in the top band too: keep the floating
  layout toggle's corner clear there as well. */
  .smrt-admin-shell__band--top {
    padding-inline-end: calc(var(--smrt-admin-shell-band-padding-inline, var(--smrt-spacing-4)) + var(--smrt-shell-floating-reserve-inline));
  }
  .smrt-admin-shell__rail {
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    block-size: 100%;
    overflow: auto;
    padding: var(--smrt-spacing-3);
  }
  /* A right rail never pads wider than its own track: a rail collapsed to 0
  (an app that shows nothing there) paints no padding. */
  .smrt-admin-shell__edge--right .smrt-admin-shell__rail {
    padding-inline: min(
      var(--smrt-spacing-3),
      calc(var(--smrt-admin-shell-right-collapsed) / 4)
    );
  }
  .smrt-admin-shell__focus-rail {
    display: grid;
    /* Center tracks, not just items: buttons may be wider than the
    collapsed strip's content box (see ToolsDock). */
    justify-content: center;
    justify-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-admin-shell__focus-tool {
    position: relative;
    display: grid;
    place-items: center;
    width: var(--smrt-control-height-small);
    height: var(--smrt-control-height-small);
    cursor: pointer;
  }
  /* One state layer per control: a currentColor veil whose opacity is the
  theme's hover / pressed / selected token. */
  .smrt-admin-shell__focus-tool::after,
  .smrt-admin-shell__edit-indicator::after {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .smrt-admin-shell__focus-tool:disabled {
    cursor: default;
  }
  /* Edit-mode tab for a closed railless right edge: pinned to the shell's
  right edge, vertically centred, over the page without taking space. */
  .smrt-admin-shell__edit-indicator {
    grid-column: 1 / -1;
    grid-row: 3;
    justify-self: end;
    align-self: center;
    z-index: 21;
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    position: relative;
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-2, 0.5rem);
    cursor: pointer;
  }
  .smrt-admin-shell__edit-indicator :global(svg) {
    inline-size: 1rem;
    block-size: 1rem;
  }
  .smrt-admin-shell__focus-tool-badge {
    position: absolute;
    inset-block-start: -0.25rem;
    inset-inline-end: -0.25rem;
    min-width: 1rem;
  }
  .smrt-admin-shell__edge--left[data-state='expanded']
  .smrt-admin-shell__rail {
    overflow: hidden;
  }
  .smrt-admin-shell__account {
    min-inline-size: 0;
    max-inline-size: min(20rem, 45vw);
    flex: 1 1 12rem;
  }
  .smrt-admin-shell__account :global(.smrt-workspace-account-menu__popover) {
    top: 100%;
    bottom: auto;
    right: 0;
    left: auto;
    inline-size: max-content;
    max-inline-size: calc(100vw - 2 * var(--smrt-spacing-4));
  }
  .smrt-admin-shell__chrome-button {
    flex: 0 0 auto;
    display: inline-grid;
    place-items: center;
    box-sizing: border-box;
    inline-size: var(--smrt-control-height);
    block-size: var(--smrt-control-height);
    padding: 0;
    cursor: pointer;
  }
  .smrt-admin-shell__chrome-button:disabled {
    cursor: default;
  }
  .smrt-admin-shell__drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
    min-inline-size: 0;
  }
  .smrt-admin-shell__drawer-title {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .smrt-admin-shell__rail-close {
    justify-self: center;
  }
  .smrt-admin-shell__tenant-opener {
    display: none;
    flex-shrink: 0;
  }
  .smrt-admin-shell__tenant-opener.smrt-admin-shell__restore-hidden {
    display: block;
  }
  .smrt-admin-shell__edge--left[data-state='collapsed'] .smrt-admin-shell__rail {
    padding-inline: var(--smrt-admin-shell-left-rail-padding-collapsed, var(--smrt-spacing-2));
  }
  .smrt-admin-shell__edge--left .smrt-admin-shell__rail {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-admin-shell-left-rail-padding, var(--smrt-spacing-3));
    overflow: visible;
  }
  /* A collapsed `keepMounted` edge keeps its panel in the DOM but hidden;
  the panel classes set `display`, which would otherwise win over the
  `hidden` attribute. */
  .smrt-admin-shell__tenant-stack[hidden],
  .smrt-admin-shell__panel[hidden],
  .smrt-admin-shell__drawer[hidden] {
    display: none;
  }
  .smrt-admin-shell__tenant-stack {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-admin-shell-tenant-gap, var(--smrt-spacing-3));
    min-width: 0;
    min-height: 0;
  }
  /* Only the navigation/content area grows; the sidebar header and footer
  slots (and the legacy tenant footer) keep their natural height. */
  .smrt-admin-shell__tenant-content {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
  }
  .smrt-admin-shell__region-edit {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: flex-end;
  }
  .smrt-admin-shell__edge--top .smrt-admin-shell__region-edit,
  .smrt-admin-shell__edge--bottom .smrt-admin-shell__region-edit {
    margin-inline-start: auto;
  }
  .smrt-admin-shell__slot {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    min-width: 0;
  }
  .smrt-admin-shell__slot--header-center,
  .smrt-admin-shell__slot--footer-center {
    flex: 1 1 auto;
    justify-content: center;
  }
  .smrt-admin-shell__slot--header-end,
  .smrt-admin-shell__slot--footer-end {
    margin-inline-start: auto;
  }
  .smrt-admin-shell__slot--leftSidebar-header,
  .smrt-admin-shell__slot--rightSidebar-header {
    padding-block-end: var(--smrt-spacing-3);
  }
  .smrt-admin-shell__slot--leftSidebar-footer,
  .smrt-admin-shell__slot--rightSidebar-footer {
    padding-block-start: var(--smrt-spacing-3);
  }
  .smrt-admin-shell__slot--rightSidebar-header {
    position: sticky;
    inset-block-start: 0;
  }
  .smrt-admin-shell__slot--rightSidebar-footer {
    position: sticky;
    inset-block-end: 0;
  }
  /* Layout editing: slots as dashed drop zones, hidden regions as strips. */
  .smrt-admin-shell__slot--editing {
    flex-wrap: wrap;
    box-sizing: border-box;
    min-inline-size: 4rem;
    min-block-size: 2.25rem;
    padding: var(--smrt-spacing-1);
  }
  .smrt-admin-shell__slot--editing.smrt-admin-shell__slot--header-center,
  .smrt-admin-shell__slot--editing.smrt-admin-shell__slot--footer-center {
    justify-content: flex-start;
  }
  .smrt-admin-shell__strip {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-2);
    box-sizing: border-box;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: hidden;
    z-index: 25;
  }
  .smrt-admin-shell__strip--header {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .smrt-admin-shell__strip--footer {
    grid-column: 1 / -1;
    grid-row: 4;
  }
  .smrt-admin-shell__strip--leftSidebar {
    grid-column: 1;
    grid-row: 3;
    writing-mode: vertical-rl;
    flex-direction: row;
  }
  .smrt-admin-shell__strip--rightSidebar {
    grid-column: 3;
    grid-row: 3;
    writing-mode: vertical-rl;
    flex-direction: row;
  }
  .smrt-admin-shell[data-viewport='phone'] .smrt-admin-shell__strip--leftSidebar,
  .smrt-admin-shell[data-viewport='phone'] .smrt-admin-shell__strip--rightSidebar {
    display: none;
  }
  .smrt-admin-shell__tenant-footer {
    min-width: 0;
    padding-block-start: var(--smrt-spacing-3);
  }
  .smrt-admin-shell__tenant-rail-stack {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto auto;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .smrt-admin-shell__tenant-rail-content {
    min-width: 0;
    min-height: 0;
    overflow: auto;
  }
  .smrt-admin-shell__tenant-rail-footer {
    position: relative;
    z-index: 1;
    grid-row: 3;
    min-width: 0;
    padding-block-start: var(--smrt-spacing-2);
    overflow: visible;
    /* One column on one centre line: mic, chat and account icons (inline
    wrappers of different widths) must not sit on their own baselines. */
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--smrt-spacing-1);
  }
  .smrt-admin-shell__edge--right[data-state='expanded']
  .smrt-admin-shell__rail {
    grid-column: 2;
  }
  .smrt-admin-shell__panel {
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    block-size: 100%;
    overflow: auto;
    padding: var(--smrt-spacing-3);
  }
  .smrt-admin-shell__panel--right {
    grid-column: 1;
    grid-row: 1;
    padding-block-start: var(--smrt-shell-floating-reserve-block);
  }
  /* The left chevron closes the navigation region: after the navigation and
  above the sidebar footer slot (the account menu), never below it.
  `margin-block-start: auto` pins it to the end of the nav region even when
  nothing above it grows. Expanded it hugs the inner edge and points left;
  collapsed it is centred in the narrow rail and points right. */
  .smrt-admin-shell__tenant-utilities {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: var(--smrt-spacing-1);
    min-width: 0;
    margin-block-start: auto;
  }
  .smrt-admin-shell__edge--left[data-state='collapsed'] .smrt-admin-shell__tenant-utilities {
    flex-direction: column;
    grid-row: 2;
  }
  .smrt-admin-shell__edge--left :global(.smrt-admin-shell__edge-toggle--left) {
    flex: 0 0 auto;
    margin-block-start: auto;
    align-self: flex-end;
    inline-size: max(2rem, var(--smrt-control-target-min));
    block-size: max(2rem, var(--smrt-control-target-min));
    padding: 0;
  }
  .smrt-admin-shell__edge--left[data-state='collapsed'] :global(.smrt-admin-shell__edge-toggle--left) {
    align-self: center;
    justify-self: center;
  }
  .smrt-admin-shell__tenant-rail-stack > :global(.smrt-admin-shell__edge-toggle--left) {
    grid-row: 2;
  }
  /* In the row the chevron keeps the inner edge (expanded) or the centre
  (rail); the row itself is what is pinned to the end of the nav region. */
  .smrt-admin-shell__tenant-utilities > :global(.smrt-admin-shell__edge-toggle--left) {
    align-self: center;
    margin-block-start: 0;
    margin-inline-start: auto;
  }
  .smrt-admin-shell__edge--left[data-state='collapsed'] .smrt-admin-shell__tenant-utilities > :global(.smrt-admin-shell__edge-toggle--left) {
    margin-inline-start: 0;
  }
  .smrt-admin-shell__edge-toggle-kbd {
    padding: 0 var(--smrt-spacing-1);
  }
  :global(.smrt-admin-shell__edge-toggle--left[data-smrt-component="Button"]) {
    flex: 0 0 auto;
    inline-size: max(2.75rem, var(--smrt-control-target-min));
    block-size: max(2.75rem, var(--smrt-control-target-min));
    padding: 0;
  }
  .smrt-admin-shell__drawer {
    position: absolute;
    z-index: 40;
    overflow: auto;
    padding: var(--smrt-spacing-5);
  }
  .smrt-admin-shell__drawer--top {
    inset-block-start: calc(
      var(--smrt-admin-shell-header-track) + var(--smrt-admin-shell-top-track)
    );
    inset-inline: var(--smrt-admin-shell-left-track)
      var(--smrt-admin-shell-right-track);
    max-block-size: var(--smrt-admin-shell-top-expanded);
  }
  .smrt-admin-shell__drawer--bottom {
    inset-block-end: calc(
      var(--smrt-admin-shell-bottom-track) +
        var(--smrt-admin-shell-phone-bar-track)
    );
    /* The system scope is the application footer. Its expanded drawer must
    remain footer-wide while it rises above every desktop pane. */
    inset-inline: 0;
    max-block-size: var(--smrt-admin-shell-bottom-expanded);
  }
  .smrt-admin-shell__corner {
    display: grid;
    align-items: center;
    min-width: 0;
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-admin-shell__corner--top-left,
  .smrt-admin-shell__corner--bottom-left {
    grid-column: 1;
  }
  .smrt-admin-shell__corner--top-right,
  .smrt-admin-shell__corner--bottom-right {
    grid-column: 3;
  }
  .smrt-admin-shell__shortcuts {
    position: fixed;
    inset: 0;
    z-index: var(--smrt-z-index-dialog, 1300);
    display: grid;
    place-items: center;
    padding: var(--smrt-spacing-5);
  }
  .smrt-admin-shell__shortcuts-panel {
    inline-size: min(32rem, 100%);
    max-block-size: min(36rem, 100%);
    overflow: auto;
    padding: var(--smrt-spacing-5);
  }
  .smrt-admin-shell__shortcuts-panel header,
  .smrt-admin-shell__shortcuts-panel div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
  }
  .smrt-admin-shell__shortcuts-panel h2,
  .smrt-admin-shell__shortcuts-panel dl {
    margin: 0;
  }
  .smrt-admin-shell__shortcuts-panel dl {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin-block-start: var(--smrt-spacing-4);
  }
  .smrt-admin-shell__shortcuts-panel dd {
    margin: 0;
  }
  /* ---- Resizable side edges ------------------------------------------ */
  .smrt-admin-shell__resizer {
    position: absolute;
    inset-block: 0;
    z-index: 2;
    inline-size: 0.75rem;
    cursor: col-resize;
    touch-action: none;
  }
  .smrt-admin-shell__resizer--left {
    inset-inline-end: -0.375rem;
  }
  .smrt-admin-shell__resizer--right {
    inset-inline-start: -0.375rem;
  }
  .smrt-admin-shell__resizer::after {
    position: absolute;
    inset-block: 0;
    inset-inline-start: calc(50% - 1px);
    inline-size: 2px;
  }
  .smrt-admin-shell[data-resizing] {
    cursor: col-resize;
    user-select: none;
  }
  /* ---- Phone chrome ----------------------------------------------------- */
  .smrt-admin-shell__phone-top {
    grid-column: 1 / -1;
    grid-row: 3;
    align-self: start;
    z-index: 10;
    min-inline-size: 0;
  }
  .smrt-admin-shell__phone-default-end {
    margin-inline-start: auto;
  }
  .smrt-admin-shell__phone-default-top {
    display: flex;
    align-items: center;
    min-block-size: var(--smrt-admin-shell-phone-top-size);
    padding-inline: var(--smrt-spacing-3);
  }
  .smrt-admin-shell[data-chrome-hidden] .smrt-admin-shell__phone-top {
    transform: translateY(-100%);
  }
  .smrt-admin-shell[data-phone-top] .smrt-admin-shell__main {
    padding-block-start: var(--smrt-admin-shell-phone-top-size);
    scroll-padding-block-start: var(--smrt-admin-shell-phone-top-size);
  }
  .smrt-admin-shell__phone-bar {
    grid-column: 1 / -1;
    grid-row: 5;
    z-index: 30;
    min-inline-size: 0;
  }
  .smrt-admin-shell__overlays {
    position: relative;
    grid-column: 1 / -1;
    grid-row: 1 / 5;
    z-index: 35;
    min-inline-size: 0;
    min-block-size: 0;
    pointer-events: none;
  }
  .smrt-admin-shell__overlays > :global(*) {
    pointer-events: auto;
  }
  .smrt-admin-shell__scrim {
    grid-column: 1 / -1;
    grid-row: 1 / 5;
    z-index: 19;
    margin: 0;
    padding: 0;
    opacity: 0.36;
    cursor: pointer;
  }
  /* Tablet/desktop overlay: an expanded side edge whose `overlayMedia`
  matches slides over the page instead of taking a grid track. */
  .smrt-admin-shell__edge--left[data-presentation='overlay'][data-state='expanded'],
  .smrt-admin-shell__edge--right[data-presentation='overlay'][data-state='expanded'] {
    grid-column: 1 / -1;
    z-index: 25;
  }
  .smrt-admin-shell__edge--left[data-presentation='overlay'][data-state='expanded'] {
    justify-self: start;
    inline-size: min(var(--smrt-admin-shell-left-expanded), 100%);
  }
  .smrt-admin-shell__edge--right[data-presentation='overlay'][data-state='expanded'] {
    justify-self: end;
    inline-size: min(var(--smrt-admin-shell-right-expanded), 100%);
  }
  .smrt-admin-shell__overlay-scrim {
    grid-column: 1 / -1;
    grid-row: 3;
    z-index: 22;
    margin: 0;
    padding: 0;
    opacity: 0.24;
    cursor: pointer;
  }
  .smrt-admin-shell__overlay-scrim[data-closing] {
    pointer-events: none;
  }
  .smrt-admin-shell__sheet-grabber {
    display: grid;
    place-items: center;
    block-size: 1.5rem;
    touch-action: pan-x;
  }
  .smrt-admin-shell__sheet-grabber span {
    inline-size: 2.5rem;
    block-size: 0.25rem;
  }
  /* Phone page contracts: breadcrumbs give way to the top bar, and so does
  the page title (visually hidden: screen readers and the outline keep
  it); page tabs stick under it and slide away with it; a form's action
  row is fixed to the bottom and replaces the bottom bar. */
  .smrt-admin-shell[data-phone-top]:has(
  > .smrt-admin-shell__phone-top :global([data-shell-page-navigation-replacement])
  ) :global([data-shell-breadcrumbs]) {
    display: none;
  }
  .smrt-admin-shell[data-phone-top]:has(
  > .smrt-admin-shell__phone-top :global([data-shell-page-title-replacement])
  ) :global([data-shell-page-title]) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Tabs inside a page header (a content item's tabs under its title) stick
  like any page tabs: the header's boxes step aside on phones so the tabs'
  sticky range is the page, not the header. */
  .smrt-admin-shell[data-phone-top]
  :global([data-page-header]:has([data-shell-tabs])),
  .smrt-admin-shell[data-phone-top]
  :global([data-page-header-extra]:has([data-shell-tabs])) {
    display: contents;
  }
  .smrt-admin-shell[data-phone-top] :global([data-shell-tabs]) {
    position: sticky;
    inset-block-start: var(--smrt-admin-shell-phone-top-size);
    z-index: 6;
  }
  .smrt-admin-shell[data-phone-top][data-chrome-hidden]
  :global([data-shell-tabs]) {
    transform: translateY(
      calc(-100% - var(--smrt-admin-shell-phone-top-size))
    );
  }
  .smrt-admin-shell[data-viewport='phone'] :global([data-form-action-bar]) {
    position: fixed;
    inset: auto 0 0;
    z-index: 12;
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4)
      calc(var(--smrt-spacing-2) + env(safe-area-inset-bottom));
  }
  .smrt-admin-shell[data-viewport='phone'] :global([data-form-action-bar] > *) {
    flex: 1 1 0;
    min-block-size: 2.75rem;
  }
  :global(:root[data-keyboard-open])
  .smrt-admin-shell[data-viewport='phone']
  :global([data-form-action-bar]) {
    display: none;
  }
  .smrt-admin-shell[data-bottom-bar='form'] .smrt-admin-shell__main {
    padding-block-end: calc(5rem + env(safe-area-inset-bottom));
  }
  /* The phone bottom bar sits at the bottom of the dynamic viewport so the
  browser's collapsing toolbar never hides it. */
  .smrt-admin-shell[data-bottom-bar='nav'],
  .smrt-admin-shell[data-bottom-bar='form'] {
    min-block-size: var(--smrt-admin-shell-block-size, 100dvh);
    block-size: var(--smrt-admin-shell-block-size, 100dvh);
  }
  @media (max-width: 48rem) {
    .smrt-admin-shell__band--top :global(.smrt-admin-shell__brand.smrt-shell-brand__compact) {
      margin-block-end: 0;
    }
    .smrt-admin-shell__band--top {
      gap: var(--smrt-spacing-1);
      padding-inline-start: var(--smrt-spacing-2);
      padding-inline-end: calc(var(--smrt-spacing-2) + var(--smrt-shell-floating-reserve-inline));
    }
    .smrt-admin-shell {
      grid-template-columns: 0 minmax(0, 1fr) 0;
      grid-template-rows:
        var(--smrt-admin-shell-header-track)
        var(--smrt-admin-shell-top-track) minmax(0, 1fr)
        var(--smrt-admin-shell-bottom-track)
        var(--smrt-admin-shell-phone-bar-track);
    }
    .smrt-admin-shell__resizer {
      display: none;
    }
    .smrt-admin-shell__tenant-opener {
      display: block;
    }
    /* Touch rows: every phone chrome control meets the touch target. */
    .smrt-admin-shell__chrome-button,
    .smrt-admin-shell__focus-tool {
      min-inline-size: var(--smrt-touch-target-min);
      min-block-size: var(--smrt-touch-target-min);
    }
    .smrt-admin-shell__edge--left:not([data-state='expanded']),
    .smrt-admin-shell__edge--right:not([data-state='expanded']) {
      visibility: hidden;
    }
    .smrt-admin-shell__edge--left,
    .smrt-admin-shell__edge--right {
      position: absolute;
      grid-area: auto;
      inset-block: calc(
          var(--smrt-admin-shell-header-track) +
            var(--smrt-admin-shell-top-track)
        )
        calc(
          var(--smrt-admin-shell-bottom-track) +
            var(--smrt-admin-shell-phone-bar-track)
        );
      inline-size: min(22rem, 86vw);
      transform: translateX(-100%);
    }
    .smrt-admin-shell__edge--left {
      inset-inline-start: 0;
    }
    .smrt-admin-shell__edge--right {
      inset-inline-end: 0;
      transform: translateX(100%);
    }
    .smrt-admin-shell__edge--left[data-state='expanded'],
    .smrt-admin-shell__edge--right[data-state='expanded'] {
      transform: translateX(0);
    }
    /* Right edge as a bottom sheet. */
    .smrt-admin-shell__edge--right[data-phone='sheet'] {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      inset-inline: 0;
      inset-block-start: calc(
        var(--smrt-admin-shell-header-track) +
          var(--smrt-admin-shell-top-track) + var(--smrt-spacing-8)
      );
      inline-size: auto;
      transform: translateY(100%);
      visibility: hidden;
    }
    .smrt-admin-shell__edge--right[data-phone='sheet'][data-state='expanded'] {
      grid-template-columns: minmax(0, 1fr);
      transform: none;
      visibility: visible;
    }
    .smrt-admin-shell__edge--right[data-phone='sheet'] .smrt-admin-shell__rail {
      display: none;
    }
    .smrt-admin-shell__edge--right[data-phone='sheet'] .smrt-admin-shell__panel--right {
      grid-column: 1;
      grid-row: 2;
    }
    .smrt-admin-shell__edge--top,
    .smrt-admin-shell__edge--bottom {
      grid-template-columns: minmax(0, 1fr);
    }
    .smrt-admin-shell__band--top,
    .smrt-admin-shell__band--bottom {
      grid-column: 1;
    }
    .smrt-admin-shell__corner {
      display: none;
    }
    .smrt-admin-shell__drawer {
      box-sizing: border-box;
      inset-inline: 0;
    }
    .smrt-admin-shell__drawer--top {
      max-block-size: min(
        var(--smrt-admin-shell-top-expanded),
        calc(100% - var(--smrt-admin-shell-top-track) - var(--smrt-admin-shell-bottom-track))
      );
    }
    .smrt-admin-shell__drawer--bottom {
      max-block-size: min(
        var(--smrt-admin-shell-bottom-expanded),
        calc(100% - var(--smrt-admin-shell-top-track) - var(--smrt-admin-shell-bottom-track))
      );
    }
  }
}

@layer smrt.theme {
  /* Spacing hooks, all optional (set on the shell or an ancestor); defaults
  are the current theme tokens:
  --smrt-admin-shell-band-padding-inline          top/bottom band side padding (--smrt-spacing-4)
  --smrt-admin-shell-left-rail-padding            expanded left rail padding (--smrt-spacing-3)
  --smrt-admin-shell-left-rail-padding-collapsed  collapsed left rail inline padding (--smrt-spacing-2)
  --smrt-admin-shell-tenant-gap                   gap between tenant panel rows (--smrt-spacing-3)
  The tenant panel only spaces rows it renders: no tenantFooter, no gap. */
  .smrt-admin-shell {
    --smrt-admin-shell-chrome-duration: var(--smrt-duration-short4, 200ms);
    /* Themeable: an app sets --smrt-admin-shell-background on the shell or an
    ancestor (a tinted page behind cards, for instance). */
    background: var(--smrt-fallback-panel-fill, var(--smrt-admin-shell-background, var(--smrt-ground-image) center / cover no-repeat var(--smrt-surface-ground)));
    color: var(--smrt-color-on-surface);
    /* Themed, thin scrollbars for every scroller inside the shell. Override
    --smrt-admin-shell-scrollbar-track / -thumb / -thumb-hover to retint. */
    scrollbar-color: var(--smrt-admin-shell-scrollbar-thumb, var(--smrt-scrollbar-thumb))
      var(--smrt-admin-shell-scrollbar-track, var(--smrt-scrollbar-track));
  }
  .smrt-admin-shell :global(*) {
    scrollbar-width: thin;
  }
  .smrt-admin-shell :global(*)::-webkit-scrollbar-track {
    background: var(--smrt-admin-shell-scrollbar-track, var(--smrt-scrollbar-track));
  }
  .smrt-admin-shell :global(*)::-webkit-scrollbar-thumb {
    background-color: var(--smrt-admin-shell-scrollbar-thumb, var(--smrt-scrollbar-thumb));
    background-clip: padding-box;
    border: 2px solid transparent;
    border-radius: var(--smrt-radius-full);
  }
  .smrt-admin-shell :global(*)::-webkit-scrollbar-thumb:hover {
    background-color: var(--smrt-admin-shell-scrollbar-thumb-hover, color-mix(in srgb, var(--smrt-color-on-surface) 38%, transparent));
  }
  .smrt-admin-shell :global(*)::-webkit-scrollbar-corner {
    background: transparent;
  }
  .smrt-admin-shell__edge {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-panel));
    color: var(--smrt-color-on-surface);
    border-color: var(--smrt-hairline-color);
  }
  .smrt-admin-shell__header {
    border-block-end: var(--smrt-hairline);
    /* Glass chrome: translucent with blur in the Glass preset, the opaque
    panel surface (blur 0) everywhere else. */
    background: var(--smrt-fallback-panel-fill, var(--smrt-chrome-fill));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-backdrop-filter));
    border-radius: var(--smrt-chrome-radius);
    box-shadow: var(--smrt-chrome-rim);
    color: var(--smrt-color-on-surface);
  }
  .smrt-admin-shell__edge--top {
    border-block-end: var(--smrt-hairline);
  }
  .smrt-admin-shell__edge--left {
    background: var(--smrt-fallback-panel-fill, var(--smrt-chrome-sidebar-fill));
    border-radius: var(--smrt-chrome-radius);
    box-shadow: var(--smrt-chrome-rim);
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-sidebar-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-sidebar-backdrop-filter));
    border-inline-end: var(--smrt-hairline);
  }
  .smrt-admin-shell__edge--right {
    border-inline-start: var(--smrt-hairline);
    /* The dock is the raised glass region of the shell. */
    border-radius: var(--smrt-panel-radius, var(--smrt-radius-none));
    background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-panel-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-panel-backdrop-filter));
    box-shadow: var(--smrt-elevation-3), var(--smrt-panel-rim, var(--smrt-inset-highlight));
  }
  .smrt-admin-shell__edge--bottom {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-admin-shell__main {
    background: var(--smrt-ground-content-fill);
  }
  :global(html[data-window-material]) .smrt-admin-shell {
    background: var(--smrt-fallback-panel-fill, var(--smrt-admin-shell-background, var(--smrt-window-ground-fill)));
  }
  :global(html[data-window-material]) .smrt-admin-shell__main {
    background: var(--smrt-window-ground-fill);
  }
  .smrt-admin-shell__empty {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-admin-shell__focus-tool {
    border: 1px solid transparent;
    border-radius: var(--smrt-control-radius);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font: inherit;
  }
  /* One state layer per control: a currentColor veil whose opacity is the
  theme's hover / pressed / selected token. */
  .smrt-admin-shell__focus-tool::after,
  .smrt-admin-shell__edit-indicator::after {
    content: '';
    border-radius: inherit;
    background: currentColor;
    opacity: 0;
  }
  .smrt-admin-shell__focus-tool:hover::after,
  .smrt-admin-shell__edit-indicator:hover::after {
    opacity: var(--smrt-state-hover);
  }
  .smrt-admin-shell__focus-tool:hover {
    color: var(--smrt-color-on-surface);
  }
  .smrt-admin-shell__focus-tool.smrt-admin-shell__active {
    color: var(--smrt-color-primary);
  }
  .smrt-admin-shell__focus-tool.smrt-admin-shell__active::after {
    opacity: var(--smrt-state-selected);
  }
  .smrt-admin-shell__focus-tool:active::after,
  .smrt-admin-shell__edit-indicator:active::after {
    opacity: var(--smrt-state-pressed);
  }
  .smrt-admin-shell__focus-tool:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-admin-shell__focus-tool:disabled {
    opacity: var(--smrt-state-disabled);
  }
  /* Edit-mode tab for a closed railless right edge: pinned to the shell's
  right edge, vertically centred, over the page without taking space. */
  .smrt-admin-shell__edit-indicator {
    border: var(--smrt-hairline);
    border-inline-end: 0;
    border-start-start-radius: var(--smrt-control-radius);
    border-end-start-radius: var(--smrt-control-radius);
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-raised));
    box-shadow: var(--smrt-elevation-2), var(--smrt-inset-highlight);
    color: var(--smrt-color-on-surface-variant);
    font: inherit;
    font-size: var(--smrt-typography-label-small-size, 0.75rem);
  }
  .smrt-admin-shell__edit-indicator:hover {
    color: var(--smrt-color-primary);
  }
  .smrt-admin-shell__edit-indicator:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-admin-shell__focus-tool-badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
    font-size: var(--smrt-typography-label-small-size, 0.625rem);
    line-height: 1rem;
    text-align: center;
  }
  .smrt-admin-shell__chrome-button {
    border: 0;
    border-radius: var(--smrt-control-radius);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-admin-shell__chrome-button:hover {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
    color: var(--smrt-color-on-surface);
  }
  .smrt-admin-shell__chrome-button:active {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-pressed) * 100%), transparent);
  }
  .smrt-admin-shell__chrome-button:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-admin-shell__chrome-button:disabled {
    opacity: var(--smrt-state-disabled);
  }
  .smrt-admin-shell__slot--leftSidebar-header,
  .smrt-admin-shell__slot--rightSidebar-header {
    border-block-end: var(--smrt-hairline);
  }
  .smrt-admin-shell__slot--leftSidebar-footer,
  .smrt-admin-shell__slot--rightSidebar-footer {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-admin-shell__slot--rightSidebar-header {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-raised));
  }
  .smrt-admin-shell__slot--rightSidebar-footer {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-raised));
  }
  /* Layout editing: slots as dashed drop zones, hidden regions as strips. */
  .smrt-admin-shell__slot--editing {
    border: var(--smrt-hairline);
    border-style: dashed;
    border-radius: var(--smrt-control-radius);
    background: color-mix(in srgb, var(--smrt-color-primary) calc(var(--smrt-state-hover) * 50%), transparent);
  }
  .smrt-admin-shell__slot--editing[data-drop-target] {
    border-style: solid;
    border-color: var(--smrt-color-primary);
    background: color-mix(in srgb, var(--smrt-color-primary) calc(var(--smrt-state-dragged) * 100%), transparent);
  }
  .smrt-admin-shell__strip {
    border: var(--smrt-hairline);
    border-style: dashed;
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-sunken));
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-admin-shell__tenant-footer {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-admin-shell__tenant-rail-footer {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-admin-shell__edge--right[data-state='expanded']
  .smrt-admin-shell__rail {
    border-inline-start: var(--smrt-hairline);
  }
  .smrt-admin-shell__edge--left :global(.smrt-admin-shell__edge-toggle--left) {
    border-radius: var(--smrt-control-radius);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-admin-shell__edge--left[data-state='expanded'] :global(.smrt-admin-shell__edge-toggle-chevron) {
    transform: scaleX(-1);
  }
  .smrt-admin-shell__edge-toggle-kbd {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-sunken));
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  :global(.smrt-admin-shell__edge-toggle--left[data-smrt-component="Button"]) {
    color: var(--smrt-color-on-surface-variant);
  }
  :global(.smrt-admin-shell__edge-toggle--left[data-smrt-component="Button"]) {
    border-radius: var(--smrt-control-radius);
  }
  :global(.smrt-admin-shell__edge-toggle--left[data-smrt-component="Button"]:hover) {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
    color: var(--smrt-color-on-surface);
  }
  :global(.smrt-admin-shell__edge-toggle--left[data-smrt-component="Button"]:active) {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-pressed) * 100%), transparent);
  }
  .smrt-admin-shell__drawer {
    border: var(--smrt-hairline);
    background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    color: var(--smrt-color-on-surface);
    box-shadow: var(--smrt-elevation-4), var(--smrt-inset-highlight);
  }
  .smrt-admin-shell__drawer--bottom {
    animation: smrt-admin-shell-bottom-drawer-in var(--smrt-duration-short2)
      var(--smrt-easing-standard);
  }
  @keyframes smrt-admin-shell-bottom-drawer-in {
    from {
      clip-path: inset(100% 0 0);
    }
  }
  .smrt-admin-shell__corner {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-panel));
  }
  .smrt-admin-shell__shortcuts {
    background: var(--smrt-surface-overlay);
  }
  .smrt-admin-shell__shortcuts-panel {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
    background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    box-shadow: var(--smrt-elevation-4), var(--smrt-inset-highlight);
  }
  .smrt-admin-shell__shortcuts-panel dd {
    font-family: var(--smrt-font-family-mono);
  }
  .smrt-admin-shell__resizer::after {
    content: '';
    background: var(--smrt-color-primary);
    opacity: 0;
    transition: opacity var(--smrt-duration-short2, 100ms)
      var(--smrt-easing-standard, ease);
  }
  .smrt-admin-shell__resizer:hover::after,
  .smrt-admin-shell__resizer:focus-visible::after,
  .smrt-admin-shell[data-resizing] .smrt-admin-shell__resizer::after {
    opacity: 1;
  }
  .smrt-admin-shell__resizer:focus-visible {
    outline: none;
  }
  /* ---- Phone chrome ----------------------------------------------------- */
  .smrt-admin-shell__phone-top {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-ground));
    transition: transform var(--smrt-admin-shell-chrome-duration)
      var(--smrt-easing-standard, ease);
  }
  .smrt-admin-shell__scrim {
    border: 0;
    background: var(--smrt-surface-overlay);
  }
  /* Tablet/desktop overlay: an expanded side edge whose `overlayMedia`
  matches slides over the page instead of taking a grid track. */
  .smrt-admin-shell__edge--left[data-presentation='overlay'][data-state='expanded'],
  .smrt-admin-shell__edge--right[data-presentation='overlay'][data-state='expanded'] {
    background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    box-shadow: var(--smrt-elevation-4), var(--smrt-inset-highlight);
    outline: none;
  }
  .smrt-admin-shell__edge--left[data-presentation='overlay'][data-state='expanded'] {
    animation: smrt-admin-shell-slide-from-left
      var(--smrt-admin-shell-chrome-duration) ease-out;
  }
  .smrt-admin-shell__edge--right[data-presentation='overlay'][data-state='expanded'] {
    animation: smrt-admin-shell-slide-from-right
      var(--smrt-admin-shell-chrome-duration) ease-out;
  }
  .smrt-admin-shell__overlay-scrim {
    border: 0;
    background: var(--smrt-surface-overlay);
    animation: smrt-admin-shell-scrim-in var(--smrt-admin-shell-chrome-duration)
      ease-out;
  }
  .smrt-admin-shell__edge--left[data-presentation='overlay'][data-closing] {
    animation: smrt-admin-shell-slide-to-left
      var(--smrt-admin-shell-chrome-duration) ease-in forwards;
  }
  .smrt-admin-shell__edge--right[data-presentation='overlay'][data-closing] {
    animation: smrt-admin-shell-slide-to-right
      var(--smrt-admin-shell-chrome-duration) ease-in forwards;
  }
  .smrt-admin-shell__overlay-scrim[data-closing] {
    animation: smrt-admin-shell-scrim-out
      var(--smrt-admin-shell-chrome-duration) ease-in forwards;
  }
  @keyframes smrt-admin-shell-slide-to-right {
    to {
      transform: translateX(100%);
    }
  }
  @keyframes smrt-admin-shell-slide-to-left {
    to {
      transform: translateX(-100%);
    }
  }
  @keyframes smrt-admin-shell-scrim-out {
    to {
      opacity: 0;
    }
  }
  @keyframes smrt-admin-shell-slide-from-right {
    from {
      transform: translateX(100%);
    }
  }
  @keyframes smrt-admin-shell-slide-from-left {
    from {
      transform: translateX(-100%);
    }
  }
  @keyframes smrt-admin-shell-scrim-in {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-admin-shell__edge--left[data-presentation='overlay'][data-state='expanded'],
    .smrt-admin-shell__edge--right[data-presentation='overlay'][data-state='expanded'],
    .smrt-admin-shell__edge[data-presentation='overlay'][data-closing],
    .smrt-admin-shell__overlay-scrim {
      animation: none;
    }
  }
  .smrt-admin-shell__sheet-grabber span {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-hairline-strong-color);
  }
  .smrt-admin-shell[data-phone-top]:has(
  > .smrt-admin-shell__phone-top :global([data-shell-page-title-replacement])
  ) :global([data-shell-page-title]) {
    border: 0;
  }
  .smrt-admin-shell[data-phone-top] :global([data-shell-tabs]) {
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-ground));
    transition: transform var(--smrt-admin-shell-chrome-duration)
      var(--smrt-easing-standard, ease);
  }
  .smrt-admin-shell[data-viewport='phone'] :global([data-form-action-bar]) {
    border-block-start: var(--smrt-hairline);
    background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
  }
  @media (max-width: 48rem) {
    .smrt-admin-shell__edge--left,
    .smrt-admin-shell__edge--right {
      background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
      -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
      backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
      box-shadow: var(--smrt-elevation-4), var(--smrt-inset-highlight);
      transition: transform var(--smrt-duration-short2)
        var(--smrt-easing-standard);
    }
    /* Right edge as a bottom sheet. */
    .smrt-admin-shell__edge--right[data-phone='sheet'] {
      border-inline-start: 0;
      border-start-start-radius: var(--smrt-radius-lg);
      border-start-end-radius: var(--smrt-radius-lg);
      border-block-start: var(--smrt-hairline);
      background: var(--smrt-fallback-panel-fill, var(--smrt-glass-surface-strong));
      -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
      backdrop-filter: var(--smrt-backdrop-filter-disabled, blur(var(--smrt-glass-blur)) saturate(var(--smrt-glass-saturation)));
      box-shadow: var(--smrt-elevation-4), var(--smrt-inset-highlight);
      transition:
        transform var(--smrt-duration-short2) var(--smrt-easing-standard),
        visibility 0s linear var(--smrt-duration-short2);
    }
    .smrt-admin-shell__edge--right[data-phone='sheet'][data-state='expanded'] {
      transition: transform var(--smrt-duration-short2)
        var(--smrt-easing-standard);
    }
  }
  /* ---- Motion --------------------------------------------------------- */
  /* `data-motion` is set after hydration and two frames, so first paint,
  SSR and a persisted layout restoring never animate. The pointer-drag
  resize stays immediate (`data-resizing`). Phone drawers keep their own
  animation handshake (onEdgeAnimationEnd / waitForPanelAnimations).
  Every rule below sits in `no-preference`, so reduced motion is off by
  construction, matching the reduced-motion block at the end. */
  @media (prefers-reduced-motion: no-preference) {
    .smrt-admin-shell[data-motion]:not([data-viewport='phone']) {
      transition: grid-template-columns var(--smrt-duration-short4)
        var(--smrt-easing-emphasized);
    }
    .smrt-admin-shell[data-motion][data-resizing]:not([data-viewport='phone']) {
      transition: none;
    }
    /* One colour-scheme crossfade, flagged by the scheme observer. */
    .smrt-admin-shell[data-smrt-theme-changing]:not([data-viewport='phone']) {
      transition:
        grid-template-columns var(--smrt-duration-short4)
          var(--smrt-easing-emphasized),
        background-color var(--smrt-duration-medium1) var(--smrt-easing-standard),
        color var(--smrt-duration-medium1) var(--smrt-easing-standard);
    }
    .smrt-admin-shell[data-smrt-theme-changing]:not([data-viewport='phone']) .smrt-admin-shell__edge,
    .smrt-admin-shell[data-smrt-theme-changing]:not([data-viewport='phone']) .smrt-admin-shell__header,
    .smrt-admin-shell[data-smrt-theme-changing]:not([data-viewport='phone']) .smrt-admin-shell__main {
      transition:
        background-color var(--smrt-duration-medium1) var(--smrt-easing-standard),
        border-color var(--smrt-duration-medium1) var(--smrt-easing-standard),
        color var(--smrt-duration-medium1) var(--smrt-easing-standard);
    }
    /* Newly revealed sidebar / dock content fades in. The animation is
    declared from first paint with a zero duration and only gains its
    duration under `data-motion`: matching the rule only once `data-motion`
    lands would start a fade-from-transparent on content that is already
    on screen, dimming the sidebar (and its first click) at hydration. */
    .smrt-admin-shell:not([data-viewport='phone']) .smrt-admin-shell__edge[data-presentation='push'] .smrt-admin-shell__tenant-stack:not([hidden]),
    .smrt-admin-shell:not([data-viewport='phone']) .smrt-admin-shell__edge[data-presentation='push'] .smrt-admin-shell__panel--right:not([hidden]) {
      animation: smrt-admin-shell-content-in 0s var(--smrt-easing-standard)
        backwards;
    }
    .smrt-admin-shell[data-motion]:not([data-viewport='phone']) .smrt-admin-shell__edge[data-presentation='push'] .smrt-admin-shell__tenant-stack:not([hidden]),
    .smrt-admin-shell[data-motion]:not([data-viewport='phone']) .smrt-admin-shell__edge[data-presentation='push'] .smrt-admin-shell__panel--right:not([hidden]) {
      animation-duration: var(--smrt-duration-short2);
    }
    /* Layout edit mode: zones, strips and region controls fade / scale in. */
    .smrt-admin-shell__slot--editing,
    .smrt-admin-shell__strip,
    .smrt-admin-shell__region-edit {
      animation: smrt-admin-shell-edit-in var(--smrt-duration-short2)
        var(--smrt-easing-standard) backwards;
    }
  }
  @keyframes smrt-admin-shell-content-in {
    from {
      opacity: 0;
    }
  }
  @keyframes smrt-admin-shell-edit-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
  /* View transitions: the names exist only while runViewTransition runs
  (html[data-smrt-view-transition]); they must be unique per document, so
  hosts must not reuse them. */
  :global([data-smrt-view-transition]) .smrt-admin-shell:not([data-viewport='phone']) :global(.smrt-admin-shell__brand) {
    view-transition-name: smrt-shell-brand;
  }
  :global([data-smrt-view-transition]) .smrt-admin-shell:not([data-viewport='phone']) .smrt-admin-shell__tenant-content,
  :global([data-smrt-view-transition]) .smrt-admin-shell:not([data-viewport='phone']) .smrt-admin-shell__tenant-rail-content {
    view-transition-name: smrt-shell-nav;
  }
  :global([data-smrt-view-transition]) .smrt-admin-shell:not([data-viewport='phone']) .smrt-admin-shell__edge--right {
    view-transition-name: smrt-shell-dock;
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-admin-shell {
      --smrt-admin-shell-chrome-duration: 0ms;
    }
    .smrt-admin-shell__edge--left,
    .smrt-admin-shell__edge--right,
    .smrt-admin-shell__edge--right[data-phone='sheet'],
    .smrt-admin-shell__edge--right[data-phone='sheet'][data-state='expanded'] {
      transition: none;
    }
    .smrt-admin-shell__drawer--bottom {
      animation: none;
    }
  }
  /* Forced colors (#3908): selected and open states keep a non-colour indicator. */
  @media (forced-colors: active) {
    .smrt-admin-shell__focus-tool.smrt-admin-shell__active {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
    .smrt-admin-shell__focus-tool:disabled, .smrt-admin-shell__focus-tool.smrt-admin-shell__active:disabled {
      opacity: 1;
      background: Canvas;
      color: GrayText;
      border-color: GrayText;
    }
  }
}

@layer smrt.structure {
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__slot--leftSidebar-footer,
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__slot--rightSidebar-footer,
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__tenant-rail-footer {
    padding-block-start: 0;
  }
  .smrt-admin-shell__slot--leftSidebar-footer {
    flex-wrap: wrap;
  }
  .smrt-admin-shell__slot--leftSidebar-footer.smrt-admin-shell__slot--compact-row {
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-1);
  }
  .smrt-admin-shell__slot--leftSidebar-footer.smrt-admin-shell__slot--compact-row > :global(.smrt-admin-shell__edge-toggle--left) {
    margin-block-start: 0;
    margin-inline-start: auto;
    align-self: center;
  }
  .smrt-admin-shell__slot--leftSidebar-footer.smrt-admin-shell__slot--compact-row > :global(.smrt-workspace-account-menu:not([data-compact])) {
    flex: 1 0 100%;
  }
  .smrt-admin-shell__body {
    grid-column: 2;
    grid-row: 3;
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 0;
  }
  .smrt-admin-shell__body > .smrt-admin-shell__main {
    flex: 1 1 0;
  }
  .smrt-admin-shell__dock-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    box-sizing: border-box;
    inline-size: var(--smrt-admin-shell-panel-width, 25rem);
    max-inline-size: calc(100% - var(--smrt-admin-shell-panel-main-min));
    min-inline-size: 0;
    min-block-size: 0;
    z-index: 15;
  }
  .smrt-admin-shell__dock-panel-body {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: hidden;
  }
  .smrt-admin-shell__dock-panel[hidden] {
    display: none;
  }
  .smrt-admin-shell__resizer--panel {
    inset-inline-end: -0.375rem;
  }
  .smrt-admin-shell__body[data-panel-side='end'] .smrt-admin-shell__resizer--panel {
    inset-inline-end: auto;
    inset-inline-start: -0.375rem;
  }
  @media (max-width: 48rem) {
    .smrt-admin-shell__dock-panel {
      position: absolute;
      inset: 0;
      inline-size: auto;
      max-inline-size: none;
    }
  }
}

@layer smrt.theme {
  .smrt-admin-shell {
  }
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__slot--leftSidebar-footer,
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__slot--rightSidebar-footer,
  .smrt-admin-shell[data-footer-divider='off'] .smrt-admin-shell__tenant-rail-footer {
    border-block-start: 0;
  }
  .smrt-admin-shell__dock-panel {
    border-inline-end: var(--smrt-hairline);
    background: var(--smrt-fallback-panel-fill, var(--smrt-surface-raised));
    color: var(--smrt-color-on-surface);
  }
  .smrt-admin-shell__body[data-panel-side='end'] .smrt-admin-shell__dock-panel {
    border-inline-end: 0;
    border-inline-start: var(--smrt-hairline);
  }
  @media (max-width: 48rem) {
    .smrt-admin-shell__dock-panel {
      border-inline-end: 0;
    }
  }
}

@layer smrt.structure {
  .smrt-admin-shell {
    --smrt-admin-shell-panel-main-min: 20rem;
  }
}
</style>
