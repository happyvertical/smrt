<script lang="ts">
/**
 * Phone bottom bar: 56px plus the safe-area inset, an icon and a short
 * label per item. Items are data: a link (`href`) or a button (`onclick`),
 * with an active state, an optional count badge, and an optional dot.
 * Render it in AdminShell's `phoneBottomBar` snippet: the shell hides it
 * while a form's action bar is on screen or the keyboard is open.
 */
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Component } from 'svelte';
import { M } from '../../../i18n/strings.workspace.js';
import type { PhoneBottomBarItem } from './mobile-shell.js';
import ShellSectionIcon from './ShellSectionIcon.svelte';
import { SHELL_PLACEHOLDER_ICON } from './shell-icons.js';
import type { PhoneBottomBarEntry } from './types.js';

interface Props {
  /** Bar entries, left to right. */
  items: (PhoneBottomBarItem | PhoneBottomBarEntry)[];
  /**
   * Renders icon names (`icon` as a string, or `iconName`) that are not
   * built-in shell icons, the same contract as `TenantNav`'s `iconComponent`:
   * built-in names draw as shell icons, any other name goes to it with `size`.
   */
  iconComponent?: Component<{ name: string; size?: number }>;
  /** Accessible name of the nav landmark (default "Main"). */
  label?: string;
}

let { items, label, iconComponent }: Props = $props();

const i18n = useI18n();
const { t } = i18n;

function accessibleName(item: PhoneBottomBarEntry): string {
  const parts = [item.label];
  if (item.badge) {
    parts.push(
      t(M['ui.phone_bottom_bar.unread'], { count: String(item.badge) }),
    );
  }
  if (item.dot) parts.push(item.dotLabel ?? t(M['ui.phone_bottom_bar.new']));
  return parts.join(', ');
}
</script>

{#snippet content(item: PhoneBottomBarEntry)}
  {@const name = typeof item.icon === 'string' ? item.icon : item.iconName}
  <span class="smrt-phone-bottom-bar__icon" aria-hidden="true" data-smrt-part="icon">
    {#if item.icon && typeof item.icon !== 'string'}
      <item.icon size={22} />
    {:else}
      <ShellSectionIcon name={name ?? SHELL_PLACEHOLDER_ICON} size={22} {iconComponent} />
    {/if}
    {#if item.badge}
      <span class="smrt-phone-bottom-bar__badge" data-smrt-part="badge">
        {formatLocalizedNumber(Math.min(9, item.badge), { locale: i18n.locale })}{item.badge > 9 ? '+' : ''}
      </span>
    {:else if item.dot}
      <span class="smrt-phone-bottom-bar__dot" data-smrt-part="indicator"></span>
    {/if}
  </span>
  <span class="smrt-phone-bottom-bar__label" aria-hidden="true" data-smrt-part="label">{item.label}</span>
{/snippet}

<nav
  class="smrt-phone-bottom-bar"
  aria-label={label ?? t(M['ui.phone_bottom_bar.label'])}
  data-testid="phone-bottom-bar" data-smrt-component="PhoneBottomBar"
>
  {#each items as item (item.id)}
    {#if item.href}
      <a
        class="smrt-phone-bottom-bar__item"
        class:smrt-phone-bottom-bar__active={item.active}
        href={item.href}
        aria-label={accessibleName(item)}
        aria-current={item.active ? 'page' : undefined}
        data-item={item.id}
        onclick={item.onclick} data-smrt-part="item"
      >
        {@render content(item)}
      </a>
    {:else}
      <!-- raw-primitive-allow: shell chrome toggle, not a content button -->
      <button
        type="button"
        class="smrt-phone-bottom-bar__item"
        class:smrt-phone-bottom-bar__active={item.active}
        aria-label={accessibleName(item)}
        aria-expanded={item.expanded}
        aria-controls={item.controls}
        data-item={item.id}
        onclick={item.onclick} data-smrt-part="item"
      >
        {@render content(item)}
      </button>
    {/if}
  {/each}
</nav>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-phone-bottom-bar {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: var(--smrt-spacing-2);
    box-sizing: content-box;
    block-size: 3.5rem;
    padding: 0 var(--smrt-spacing-2) env(safe-area-inset-bottom);
  }
  .smrt-phone-bottom-bar__item {
    display: grid;
    place-items: center;
    align-content: center;
    gap: 0.125rem;
    min-inline-size: var(--smrt-touch-target-min);
    min-block-size: var(--smrt-touch-target-min);
    padding: 0;
    cursor: pointer;
  }
  .smrt-phone-bottom-bar__item {
    position: relative;
  }
  /* State layer over the whole tab; the selected indicator pill keeps its
  container fill. */
  .smrt-phone-bottom-bar__item::after {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .smrt-phone-bottom-bar__icon {
    position: relative;
    display: grid;
    place-items: center;
    inline-size: 3.5rem;
    block-size: 1.75rem;
  }
  /* One line for every tab, so a long name never pushes its icon up. The full
  name is the tab's accessible name. */
  .smrt-phone-bottom-bar__label {
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-phone-bottom-bar__badge {
    position: absolute;
    inset-block-start: -0.2rem;
    inset-inline-end: 0.6rem;
    box-sizing: border-box;
    min-inline-size: 1.1rem;
    block-size: 1.1rem;
    padding: 0 var(--smrt-spacing-1);
  }
  .smrt-phone-bottom-bar__dot {
    position: absolute;
    inset-block-start: 0.1rem;
    inset-inline-end: 1rem;
    inline-size: 0.6rem;
    block-size: 0.6rem;
  }
}

@layer smrt.theme {
  .smrt-phone-bottom-bar {
    border-block-start: var(--smrt-hairline);
    border-radius: var(--smrt-chrome-radius);
    box-shadow: var(--smrt-chrome-rim);
    background: var(--smrt-fallback-panel-fill, var(--smrt-chrome-fill));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-chrome-backdrop-filter));
  }
  .smrt-phone-bottom-bar__item {
    border: 0;
    border-radius: var(--smrt-control-radius);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font: inherit;
    text-decoration: none;
    -webkit-tap-highlight-color: transparent;
  }
  /* State layer over the whole tab; the selected indicator pill keeps its
  container fill. */
  .smrt-phone-bottom-bar__item::after {
    content: '';
    border-radius: inherit;
    background: currentColor;
    opacity: 0;
  }
  .smrt-phone-bottom-bar__item:hover::after {
    opacity: var(--smrt-state-hover);
  }
  .smrt-phone-bottom-bar__item:active::after {
    opacity: var(--smrt-state-pressed);
  }
  .smrt-phone-bottom-bar__item:disabled,
  .smrt-phone-bottom-bar__item[aria-disabled='true'] {
    opacity: var(--smrt-state-disabled);
  }
  .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active {
    color: var(--smrt-color-primary);
  }
  .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active .smrt-phone-bottom-bar__icon {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-phone-bottom-bar__item:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(-1 * var(--smrt-focus-ring-width));
  }
  .smrt-phone-bottom-bar__icon {
    border-radius: var(--smrt-radius-full);
  }
  .smrt-phone-bottom-bar__label {
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-phone-bottom-bar__badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
    font: var(--smrt-typography-label-small-font);
    line-height: 1.1rem;
    text-align: center;
  }
  .smrt-phone-bottom-bar__dot {
    border: var(--smrt-focus-ring-width) solid var(--smrt-surface-panel);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
  }
  /* Forced colors (#3908): selected and open states keep a non-colour indicator. */
  @media (forced-colors: active) {
    .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active {
      color: CanvasText;
      font-weight: var(--smrt-typography-weight-bold);
    }
    .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active .smrt-phone-bottom-bar__icon {
      background: Highlight;
      color: HighlightText;
    }
    .smrt-phone-bottom-bar__badge {
      background: CanvasText;
      color: Canvas;
    }
    .smrt-phone-bottom-bar__dot {
      background: Highlight;
      border-color: Canvas;
    }
    .smrt-phone-bottom-bar__item:disabled, .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active:disabled {
      opacity: 1;
      color: GrayText;
      font-weight: inherit;
    }
    .smrt-phone-bottom-bar__item.smrt-phone-bottom-bar__active:disabled .smrt-phone-bottom-bar__icon {
      background: Canvas;
      color: GrayText;
    }
  }
}
</style>
