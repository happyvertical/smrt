<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

/**
 * Tabs - Tab navigation component
 * refactored for Material 3
 *
 * Provides tabbed navigation with optional counts and content slots.
 *
 * Accessibility:
 * - Supports keyboard navigation with Arrow keys
 * - Proper ARIA roles: tablist, tab, tabpanel
 * - aria-selected indicates active tab
 * - aria-controls links tab to panel
 *
 * Link tabs: give every tab an `href` and the row renders as navigation — a
 * `<nav>` of links with `aria-current="page"` on the active one, each tab its
 * own URL (a content item's Article / Images / Review pages). With
 * `maxVisible`, extra link tabs move to a "More" menu while the active tab
 * always stays in the row; `badge` marks a tab needing attention (and puts a
 * dot on "More" when a hidden tab has one). The row scrolls sideways on
 * phones and keeps the active tab scrolled into view. It carries
 * `data-shell-tabs`, so AdminShell keeps it sticky under its phone top bar.
 */
import type { Snippet } from 'svelte';
import { ripple } from '../../actions/ripple.js';
import { splitTabs } from './tabs-overflow.js';
import type { Tab } from './types.js';

export interface Props {
  /** Available tabs */
  tabs: Tab[];
  /** Currently active tab id */
  active: string;
  /** Called when tab changes */
  onchange?: (id: string) => void;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Visual variant */
  variant?: 'primary' | 'secondary';
  /** Tab content slot */
  children?: Snippet;
  /** Accessible label for the tablist */
  'aria-label'?: string;
  /** Link tabs only: most tabs shown in the row; the rest go under "More". */
  maxVisible?: number;
  /** Link tabs only: label of the overflow menu (default "More"). */
  moreLabel?: string;
  /** Link tabs only: screen-reader text for the "More" attention dot. */
  moreBadgeLabel?: string;
}

const {
  tabs,
  active,
  onchange,
  size = 'md',
  variant = 'primary',
  children,
  'aria-label': ariaLabel,
  maxVisible,
  moreLabel: providedMoreLabel,
  moreBadgeLabel: providedMoreBadgeLabel,
}: Props = $props();

const moreLabel = $derived(providedMoreLabel ?? t('ui.tabs.more_label'));
const moreBadgeLabel = $derived(
  providedMoreBadgeLabel ?? t('ui.tabs.more_badge_label'),
);

/** Link tabs: every tab has an href, so the row is navigation, not a tablist. */
const linkMode = $derived(tabs.length > 0 && tabs.every((tab) => !!tab.href));
const split = $derived(
  linkMode
    ? splitTabs(tabs, active, maxVisible)
    : { visible: tabs, overflow: [] as Tab[] },
);
// Same rule as the tab's own badge, so an empty badge dots neither.
const overflowHasBadge = $derived(split.overflow.some((tab) => hasBadge(tab)));
let moreMenu = $state<HTMLDetailsElement | null>(null);
let linkRow = $state<HTMLElement | null>(null);

// Keep the active link tab scrolled into view in a sideways-scrolling row,
// and close "More" once the active tab changes (a link was followed).
$effect(() => {
  const current = active;
  if (!linkMode || !linkRow) return;
  if (moreMenu) moreMenu.open = false;
  const activeLink = linkRow.querySelector<HTMLElement>(
    `[data-tab-id="${CSS.escape(current)}"]`,
  );
  activeLink?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
});

function hasBadge(tab: Tab): boolean {
  return tab.badge !== undefined && tab.badge !== null && tab.badge !== '';
}

/** Get enabled tabs only */
const enabledTabs = $derived(tabs.filter((t) => !t.disabled));

let tablistEl: HTMLElement | null = $state(null);

// Generate unique ID for this tabs instance
const instanceId = $props.id();

function handleClick(id: string) {
  // A disabled tab (a link one has no href but is still clickable) never
  // changes the active tab.
  if (tabs.find((tab) => tab.id === id)?.disabled) return;
  if (id !== active) {
    onchange?.(id);
  }
}

/**
 * Handle keyboard navigation for accessibility
 * ArrowRight/ArrowLeft: Move between tabs
 * Home: Go to first tab
 * End: Go to last tab
 */
function handleKeydown(event: KeyboardEvent, tabId: string) {
  const currentIndex = enabledTabs.findIndex((t) => t.id === tabId);
  let nextIndex: number | null = null;

  switch (event.key) {
    case 'ArrowRight':
      event.preventDefault();
      nextIndex = (currentIndex + 1) % enabledTabs.length;
      break;
    case 'ArrowLeft':
      event.preventDefault();
      nextIndex = (currentIndex - 1 + enabledTabs.length) % enabledTabs.length;
      break;
    case 'Home':
      event.preventDefault();
      nextIndex = 0;
      break;
    case 'End':
      event.preventDefault();
      nextIndex = enabledTabs.length - 1;
      break;
  }

  if (nextIndex !== null && nextIndex !== currentIndex) {
    const nextTab = enabledTabs[nextIndex];
    if (nextTab) {
      onchange?.(nextTab.id);
      // Focus the next tab button after the DOM updates
      requestAnimationFrame(() => {
        const tabButton = tablistEl?.querySelector(
          `[data-tab-id="${CSS.escape(nextTab.id)}"]`,
        ) as HTMLElement;
        tabButton?.focus();
      });
    }
  }
}
</script>

{#snippet linkTab(tab: Tab)}
  <a
    class="smrt-tabs__tab-link"
    data-smrt-part="tab"
    class:smrt-tabs__active={tab.id === active}
    href={tab.disabled ? undefined : tab.href}
    aria-current={tab.id === active ? 'page' : undefined}
    aria-disabled={tab.disabled ? 'true' : undefined}
    data-tab-id={tab.id}
    onclick={(event) => {
      if (tab.disabled) {
        event.preventDefault();
        return;
      }
      handleClick(tab.id);
    }}
  >
    <span data-smrt-part="label">{tab.label}</span>
    {#if tab.count !== undefined}
      <span class="smrt-tabs__tab-count" data-smrt-part="count">{tab.count}</span>
    {/if}
    {#if hasBadge(tab)}
      <span class="smrt-tabs__tab-badge" data-smrt-part="badge">{tab.badge}</span>
    {/if}
  </a>
{/snippet}

{#if linkMode}
<div class="smrt-tabs__container" data-smrt-component="Tabs">
  <nav
    class="smrt-tabs__links" data-smrt-part="list"
    class:smrt-tabs__sm={size === 'sm'}
    class:smrt-tabs__lg={size === 'lg'}
    aria-label={ariaLabel}
    data-shell-tabs
  >
    <div class="smrt-tabs__links-row" data-smrt-part="row" bind:this={linkRow}>
      {#each split.visible as tab (tab.id)}
        {@render linkTab(tab)}
      {/each}
    </div>
    {#if split.overflow.length > 0}
      <details class="smrt-tabs__more" data-smrt-part="overflow" bind:this={moreMenu}>
        <summary class="smrt-tabs__tab-link" data-smrt-part="trigger">
          <span data-smrt-part="label">{moreLabel}</span>
          {#if overflowHasBadge}
            <span class="smrt-tabs__tab-dot" data-smrt-part="marker" aria-hidden="true"></span>
            <span class="smrt-tabs__visually-hidden" data-smrt-part="description">({moreBadgeLabel})</span>
          {/if}
        </summary>
        <div class="smrt-tabs__more-menu" data-smrt-part="menu">
          {#each split.overflow as tab (tab.id)}
            {@render linkTab(tab)}
          {/each}
        </div>
      </details>
    {/if}
  </nav>
  {#if children}
    <div class="smrt-tabs__tab-panel" data-smrt-part="panel">
      {@render children()}
    </div>
  {/if}
</div>
{:else}
<div class="smrt-tabs__container" data-smrt-component="Tabs">
  <div
    class="smrt-tabs__nav" data-smrt-part="list"
    class:smrt-tabs__sm={size === 'sm'}
    class:smrt-tabs__lg={size === 'lg'}
    class:smrt-tabs__secondary={variant === 'secondary'}
    role="tablist"
    aria-label={ariaLabel}
    bind:this={tablistEl}
  >
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        class="smrt-tabs__tab-button" data-smrt-part="tab"
        class:smrt-tabs__active={tab.id === active}
        disabled={tab.disabled}
        role="tab"
        id="tab-{instanceId}-{tab.id}"
        aria-selected={tab.id === active}
        aria-controls="tab-panel-{instanceId}"
        tabindex={tab.id === active ? 0 : -1}
        data-tab-id={tab.id}
        onclick={() => handleClick(tab.id)}
        onkeydown={(e) => handleKeydown(e, tab.id)}
        use:ripple
      >
        <span class="smrt-tabs__tab-content-wrapper" data-smrt-part="body">
          <span data-smrt-part="label">{tab.label}</span>
          {#if tab.count !== undefined}
            <span class="smrt-tabs__tab-count" data-smrt-part="count">{tab.count}</span>
          {/if}
          {#if hasBadge(tab)}
            <span class="smrt-tabs__tab-badge" data-smrt-part="badge">{tab.badge}</span>
          {/if}
        </span>
        <div class="smrt-tabs__active-indicator" data-smrt-part="indicator"></div>
      </button>
    {/each}
  </div>

  {#if children}
    <div
      class="smrt-tabs__tab-panel" data-smrt-part="panel"
      role="tabpanel"
      id="tab-panel-{instanceId}"
      aria-labelledby="tab-{instanceId}-{active}"
    >
      {@render children()}
    </div>
  {/if}
</div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-tabs__container {
    display: flex;
    flex-direction: column;
    width: 100%;
  }
  .smrt-tabs__nav {
    display: flex;
    width: 100%;
    /* Tabs keep their minimum width; a row wider than a phone scrolls. */
    overflow-x: auto;
  }
  .smrt-tabs__tab-button {
    flex: 1;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 0 var(--smrt-spacing-4);
    height: 48px;
    cursor: pointer;
    position: relative;
    overflow: hidden;
    min-width: 90px;
  }
  .smrt-tabs__sm .smrt-tabs__tab-button {
    height: 40px;
  }
  .smrt-tabs__lg .smrt-tabs__tab-button {
    height: 56px;
  }
  .smrt-tabs__tab-button::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .smrt-tabs__tab-button:disabled {
    cursor: not-allowed;
  }
  .smrt-tabs__tab-content-wrapper {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    height: 100%;
  }
  .smrt-tabs__active-indicator {
    position: absolute;
    bottom: 0;
    height: 3px;
    width: 0;
  }
  .smrt-tabs__active .smrt-tabs__active-indicator {
    width: 40px;
  }
  .smrt-tabs__secondary .smrt-tabs__active .smrt-tabs__active-indicator {
    width: 100%;
    height: 2px;
  }
  .smrt-tabs__tab-panel {
    padding-top: 1.5rem;
  }
  .smrt-tabs__tab-badge {
    min-width: 1.25rem;
    padding: 0.05rem 0.4rem;
  }
  .smrt-tabs__links {
    display: flex;
    align-items: stretch;
    gap: var(--smrt-spacing-1);
    width: 100%;
  }
  .smrt-tabs__links-row {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    gap: var(--smrt-spacing-1);
    overflow-x: auto;
  }
  .smrt-tabs__tab-link {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-height: var(--smrt-control-height);
    padding: 0 var(--smrt-spacing-4);
    margin-bottom: -1px;
    white-space: nowrap;
    cursor: pointer;
  }
  .smrt-tabs__links.smrt-tabs__sm .smrt-tabs__tab-link {
    min-height: var(--smrt-control-height-small);
  }
  .smrt-tabs__links.smrt-tabs__lg .smrt-tabs__tab-link {
    min-height: 56px;
  }
  .smrt-tabs__tab-link[aria-disabled='true'] {
    cursor: not-allowed;
  }
  .smrt-tabs__tab-dot {
    width: 0.5rem;
    height: 0.5rem;
  }
  .smrt-tabs__more {
    position: relative;
    flex: 0 0 auto;
  }
  .smrt-tabs__more summary {
    list-style: none;
  }
  .smrt-tabs__more summary::-webkit-details-marker {
    display: none;
  }
  .smrt-tabs__more-menu {
    position: absolute;
    inset-inline-end: 0;
    z-index: var(--smrt-z-index-dropdown);
    display: grid;
    min-width: 12rem;
    padding: var(--smrt-spacing-1);
  }
  .smrt-tabs__more-menu .smrt-tabs__tab-link {
    margin: 0;
  }
  .smrt-tabs__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
}
@layer smrt.theme {
  .smrt-tabs__nav {
    scrollbar-width: thin;
    border-bottom: var(--smrt-hairline);
  }
  .smrt-tabs__tab-button {
    font: var(--smrt-typography-title-small-font);
    font-weight: var(--smrt-control-weight);
    color: var(--smrt-color-on-surface-variant);
    background: transparent;
    border: none;
    border-radius: var(--smrt-tab-radius) var(--smrt-tab-radius) 0 0;
    transition: all 200ms cubic-bezier(0.2, 0, 0, 1);
  }
  .smrt-tabs__sm .smrt-tabs__tab-button {
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-tabs__lg .smrt-tabs__tab-button {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-tabs__tab-button::after {
    border-radius: inherit;
    background: transparent;
  }
  .smrt-tabs__tab-button:hover:not(:disabled) {
    color: var(--smrt-color-on-surface);
  }
  .smrt-tabs__tab-button:hover:not(:disabled)::after {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
  }
  .smrt-tabs__tab-button:active:not(:disabled)::after {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-pressed) * 100%), transparent);
  }
  .smrt-tabs__tab-button.smrt-tabs__active::after {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-selected) * 100%), transparent);
  }
  .smrt-tabs__tab-button:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-tabs__tab-button.smrt-tabs__active {
    color: var(--smrt-color-primary);
  }
  .smrt-tabs__tab-button:disabled {
    opacity: var(--smrt-state-disabled);
  }
  .smrt-tabs__tab-count {
    font: var(--smrt-typography-label-small-font);
    opacity: 0.7;
  }
  .smrt-tabs__active-indicator {
    background-color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-sm) var(--smrt-radius-sm) 0 0;
    transition: width 200ms, opacity 200ms;
    opacity: 0;
  }
  .smrt-tabs__active .smrt-tabs__active-indicator {
    opacity: 1;
  }
  .smrt-tabs__tab-badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-fallback-floating-fill, var(--smrt-surface-sunken));
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-label-small-font);
    font-weight: var(--smrt-typography-weight-bold);
    text-align: center;
  }
  .smrt-tabs__links {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-tabs__links-row {
    scrollbar-width: thin;
  }
  .smrt-tabs__tab-link {
    border-radius: var(--smrt-tab-radius) var(--smrt-tab-radius) 0 0;
    border-bottom: 2px solid transparent;
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-title-small-font);
    font-weight: var(--smrt-control-weight);
    text-decoration: none;
  }
  .smrt-tabs__links.smrt-tabs__sm .smrt-tabs__tab-link {
    border-radius: var(--smrt-tab-radius-small) var(--smrt-tab-radius-small) 0 0;
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-tabs__links.smrt-tabs__lg .smrt-tabs__tab-link {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-tabs__tab-link:hover {
    color: var(--smrt-color-on-surface);
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
  }
  .smrt-tabs__tab-link:active {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-pressed) * 100%), transparent);
  }
  .smrt-tabs__tab-link.smrt-tabs__active {
    border-bottom-color: var(--smrt-color-primary);
    color: var(--smrt-color-primary);
  }
  .smrt-tabs__tab-link[aria-disabled='true'] {
    opacity: var(--smrt-state-disabled);
  }
  .smrt-tabs__tab-link:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-tabs__tab-dot {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
  }
  .smrt-tabs__more-menu {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-floating-radius, var(--smrt-radius-small));
    background: var(--smrt-fallback-floating-fill, var(--smrt-glass-surface-strong));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-floating-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-floating-backdrop-filter));
    box-shadow: var(--smrt-inset-highlight), var(--smrt-elevation-3);
  }
  .smrt-tabs__more-menu .smrt-tabs__tab-link {
    border-bottom: 0;
    border-radius: var(--smrt-radius-extra-small);
  }
  /* Forced colors (#3908): system colours where colour alone carries meaning. */
  @media (forced-colors: active) {
    .smrt-tabs__active-indicator { background-color: Highlight; }
    .smrt-tabs__tab-button.smrt-tabs__active, .smrt-tabs__tab-link.smrt-tabs__active { color: Highlight; }
    .smrt-tabs__tab-link { border-bottom-color: Canvas; }
    .smrt-tabs__tab-link.smrt-tabs__active { border-bottom-color: Highlight; }
    .smrt-tabs__tab-dot { background: CanvasText; }
    .smrt-tabs__tab-badge { background: Canvas; border: var(--smrt-hairline-strong); }
    .smrt-tabs__tab-button:disabled, .smrt-tabs__tab-link[aria-disabled='true'] { opacity: 1; color: GrayText; }
  }
}
</style>
