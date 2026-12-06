<script lang="ts">
/**
 * First-child sticky section bar for `#smrt-admin-shell-main` pages: optional
 * context breadcrumbs or custom prefix, optional status pill, longest-prefix /
 * `exact` accessible navigation tabs (`aria-current="page"`), and trailing actions.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Component, Snippet } from 'svelte';
import { M } from '../../i18n/strings.workspace.js';
import {
  isShellIconName,
  SHELL_ICON_PATHS,
} from '../workspace/admin-shell/shell-icons.js';
import {
  isSectionBarItemCurrent,
  resolveSectionBarActiveHref,
  type SectionBarBreadcrumb,
  type SectionBarItem,
  type SectionBarStatus,
} from './section-bar.js';

interface Props {
  /** Compact ancestor trail shown at the inline start (e.g. `Projects / jobgeni.us`). */
  breadcrumbs?: SectionBarBreadcrumb[];
  /** Custom inline-start prefix snippet (overrides `breadcrumbs` when supplied). */
  prefix?: Snippet;
  /** Optional status pill rendered beside the breadcrumbs or prefix. */
  status?: SectionBarStatus;
  /** Horizontal navigation tabs matched against `currentHref`. */
  tabs?: SectionBarItem[];
  /** Current path used to highlight the active tab (`aria-current="page"`). */
  currentHref?: string;
  /** Accessible name for the tabs `<nav>` landmark. */
  ariaLabel?: string;
  /** Optional renderer for non-built-in tab icon names. */
  iconComponent?: Component<{ name: string; size?: number }>;
  /** Inline-end actions (e.g. primary CTA or review button). */
  actions?: Snippet;
}

let {
  breadcrumbs = [],
  prefix,
  status,
  tabs = [],
  currentHref = '',
  ariaLabel,
  iconComponent,
  actions,
}: Props = $props();

const { t } = useI18n();
const hasContext = $derived(
  Boolean(prefix) || breadcrumbs.length > 0 || Boolean(status),
);
const bestMatchHref = $derived(resolveSectionBarActiveHref(tabs, currentHref));
</script>

<div class="smrt-section-bar__root" data-smrt-component="SectionBar">
  {#if tabs.length > 0 || actions}
    <div class="smrt-section-bar__bar" data-smrt-part="bar">
      {#if tabs.length > 0}
        <nav
          class="smrt-section-bar__nav"
          aria-label={ariaLabel ?? t(M['ui.section_bar.navigation'])}
          data-smrt-part="list"
        >
          <ul class="smrt-section-bar__tabs">
            {#each tabs as tab (tab.id ?? tab.href)}
              {@const active = isSectionBarItemCurrent(tab, currentHref, bestMatchHref)}
              <li class="smrt-section-bar__tab-item">
                <a
                  class="smrt-section-bar__tab"
                  href={tab.href}
                  aria-current={active ? 'page' : undefined}
                  data-tab-id={tab.id ?? tab.href}
                  data-smrt-part="item"
                >
                  {#if tab.icon}
                    {#if iconComponent}
                      {@const Icon = iconComponent}
                      <span class="smrt-section-bar__tab-icon" aria-hidden="true">
                        <Icon name={tab.icon} size={16} />
                      </span>
                    {:else if isShellIconName(tab.icon)}
                      <span class="smrt-section-bar__tab-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" focusable="false">
                          <path d={SHELL_ICON_PATHS[tab.icon]} />
                        </svg>
                      </span>
                    {/if}
                  {/if}
                  <span class="smrt-section-bar__tab-label" data-smrt-part="label">{tab.label}</span>
                  {#if tab.badge !== undefined && tab.badge !== null && tab.badge !== ''}
                    <span class="smrt-section-bar__tab-badge" data-smrt-part="badge">{tab.badge}</span>
                  {/if}
                </a>
              </li>
            {/each}
          </ul>
        </nav>
      {/if}

      {#if actions}
        <div class="smrt-section-bar__actions" data-smrt-part="actions">
          {@render actions()}
        </div>
      {/if}
    </div>
  {/if}

  {#if hasContext}
    <div class="smrt-section-bar__context" data-smrt-part="header">
      {#if prefix}
        {@render prefix()}
      {:else if breadcrumbs.length > 0}
        <nav
          class="smrt-section-bar__breadcrumbs"
          aria-label={t(M['ui.section_bar.breadcrumbs'])}
          data-smrt-part="breadcrumbs"
        >
          <ol class="smrt-section-bar__crumbs">
            {#each breadcrumbs as crumb, index (`${index}:${crumb.href ?? crumb.label}`)}
              {@const isLast = index === breadcrumbs.length - 1}
              <li class="smrt-section-bar__crumb">
                {#if index > 0}
                  <span class="smrt-section-bar__crumb-sep" aria-hidden="true">/</span>
                {/if}
                {#if crumb.href && !isLast}
                  <a class="smrt-section-bar__crumb-link" href={crumb.href}>{crumb.label}</a>
                {:else}
                  <span class="smrt-section-bar__crumb-label">{crumb.label}</span>
                {/if}
              </li>
            {/each}
          </ol>
        </nav>
      {/if}
      {#if status}
        <span
          class="smrt-section-bar__status"
          data-tone={status.tone ?? 'neutral'}
          data-smrt-part="status"
        >{status.label}</span>
      {/if}
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-section-bar__root {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    box-sizing: border-box;
    min-inline-size: 0;
  }
  .smrt-section-bar__bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--smrt-spacing-3);
    row-gap: var(--smrt-spacing-1);
    min-inline-size: 0;
    min-block-size: 2.75rem;
    padding: 0 var(--smrt-spacing-5);
  }
  .smrt-section-bar__context {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-inline-size: 0;
    min-block-size: 2rem;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-5);
  }
  .smrt-section-bar__breadcrumbs {
    min-inline-size: 0;
  }
  .smrt-section-bar__crumbs {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1_5);
    list-style: none;
    margin: 0;
    padding: 0;
    min-inline-size: 0;
  }
  .smrt-section-bar__crumb {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1_5);
    min-inline-size: 0;
    white-space: nowrap;
  }
  .smrt-section-bar__crumb-link,
  .smrt-section-bar__crumb-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-section-bar__status {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
    padding: var(--smrt-spacing-0_5) var(--smrt-spacing-2);
    white-space: nowrap;
  }
  .smrt-section-bar__nav {
    min-inline-size: 0;
    flex: 1 1 20rem;
  }
  .smrt-section-bar__tabs {
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: var(--smrt-spacing-0_5);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .smrt-section-bar__tab-item {
    display: flex;
    flex: 0 0 auto;
  }
  .smrt-section-bar__tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1_5);
    box-sizing: border-box;
    min-block-size: 2.5rem;
    padding-inline: var(--smrt-spacing-2_5);
    white-space: nowrap;
  }
  .smrt-section-bar__tab[aria-current='page']::after {
    position: absolute;
    inset-inline: var(--smrt-spacing-2);
    inset-block-end: 0;
    block-size: 0.125rem;
  }
  .smrt-section-bar__tab-icon {
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
  }
  .smrt-section-bar__tab-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 1.25rem;
    padding: 0 var(--smrt-spacing-1_5);
    box-sizing: border-box;
  }
  .smrt-section-bar__actions {
    margin-inline-start: auto;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
  }
  @media (max-width: 48rem) {
    .smrt-section-bar__bar,
    .smrt-section-bar__context {
      padding-inline: var(--smrt-spacing-4);
    }
  }
}

@layer smrt.theme {
  .smrt-section-bar__root {
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    border-block-end: var(--smrt-hairline);
  }
  .smrt-section-bar__bar + .smrt-section-bar__context {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-section-bar__crumb-sep {
    color: var(--smrt-color-outline-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-section-bar__crumb-link {
    color: var(--smrt-color-on-surface-variant);
    text-decoration: none;
    font: var(--smrt-typography-title-small-font);
  }
  .smrt-section-bar__crumb-link:hover {
    color: var(--smrt-color-on-surface);
    text-decoration: underline;
  }
  .smrt-section-bar__crumb-link:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
    border-radius: var(--smrt-radius-small);
  }
  .smrt-section-bar__crumb-label {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-small-font);
    font-weight: var(--smrt-typography-weight-medium);
  }
  .smrt-section-bar__status {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-section-bar__status[data-tone='info'] {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-section-bar__status[data-tone='success'] {
    background: var(--smrt-color-success-container);
    color: var(--smrt-color-on-success-container);
  }
  .smrt-section-bar__status[data-tone='warning'] {
    background: var(--smrt-color-warning-container);
    color: var(--smrt-color-on-warning-container);
  }
  .smrt-section-bar__status[data-tone='danger'] {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-section-bar__tab {
    color: var(--smrt-color-on-surface-variant);
    text-decoration: none;
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-section-bar__tab:hover {
    color: var(--smrt-color-on-surface);
  }
  .smrt-section-bar__tab:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(-1 * var(--smrt-focus-ring-width));
    border-radius: var(--smrt-radius-small);
  }
  .smrt-section-bar__tab[aria-current='page'] {
    color: var(--smrt-color-primary);
  }
  .smrt-section-bar__tab[aria-current='page']::after {
    content: '';
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
  }
  .smrt-section-bar__tab-badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-section-bar__tab[aria-current='page'] .smrt-section-bar__tab-badge {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  @media (forced-colors: active) {
    .smrt-section-bar__tab[aria-current='page'] {
      color: LinkText;
    }
    .smrt-section-bar__tab[aria-current='page']::after {
      background: Highlight;
    }
  }
}
</style>
