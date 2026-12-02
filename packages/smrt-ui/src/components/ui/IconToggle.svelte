<script lang="ts">
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

/**
 * IconToggle — an icon-only toggle button for dense filter and view-switcher
 * rows. The icon is the `children` snippet (any icon set); `label` is both the
 * accessible name and the tooltip text. `pressed` is reflected with
 * `aria-pressed`, so a row of them is a one-of-many (or a many) toggle group;
 * the owner decides what pressing means (this component keeps no state). An
 * optional `count` shows as a small badge and is part of the accessible name
 * and tooltip. The hit area is at least 44px square.
 */
import type { Snippet } from 'svelte';
import type { HTMLButtonAttributes } from 'svelte/elements';
import type { TooltipPlacement } from '../../types-generic';
import Tooltip from './Tooltip.svelte';

export interface Props
  extends Omit<
    HTMLButtonAttributes,
    'class' | 'children' | 'aria-label' | 'aria-pressed' | 'title'
  > {
  /** Accessible name and tooltip text (what the button does or filters). */
  label: string;
  /** Whether the toggle is on (`aria-pressed`). */
  pressed?: boolean;
  /** Optional count badge; included in the accessible name and tooltip. */
  count?: number;
  /** A CSS colour (a token such as `var(--smrt-color-primary)` or a value) shown when the toggle is pressed. */
  tone?: string;
  /** The icon. Decorative: it is hidden from assistive technology. */
  children: Snippet;
  /** Where the tooltip opens. */
  tooltipPlacement?: TooltipPlacement;
  /** Additional CSS class names. */
  class?: string;
}

const {
  label,
  pressed = false,
  count,
  tone,
  children,
  tooltipPlacement = 'top',
  disabled = false,
  type = 'button',
  class: className = '',
  ...rest
}: Props = $props();

const formattedCount = $derived(
  count === undefined
    ? undefined
    : new Intl.NumberFormat(i18n.locale).format(count),
);
const name = $derived(
  count === undefined ? label : `${label} (${formattedCount})`,
);
</script>

<Tooltip text={name} placement={tooltipPlacement}>
  <button
    {...rest}
    {type}
    {disabled}
    class="smrt-icon-toggle__root {className}"
    class:smrt-icon-toggle__pressed={pressed}
    class:smrt-icon-toggle__toned={tone !== undefined}
    style:--smrt-icon-toggle-tone={tone}
    aria-pressed={pressed}
    aria-label={name}
    data-smrt-component="IconToggle"
  >
    <span class="smrt-icon-toggle__icon" data-smrt-part="icon" aria-hidden="true">{@render children()}</span>
    {#if count !== undefined}<span class="smrt-icon-toggle__count" data-smrt-part="count" aria-hidden="true">{formattedCount}</span>{/if}
  </button>
</Tooltip>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-icon-toggle__root {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0;
    cursor: pointer;
  }
  .smrt-icon-toggle__root:disabled {
    cursor: not-allowed;
  }
  .smrt-icon-toggle__icon {
    display: inline-flex;
  }
  .smrt-icon-toggle__count {
    position: absolute;
    z-index: 2;
    top: -0.3rem;
    right: -0.3rem;
    box-sizing: border-box;
    min-width: 1.15rem;
    padding: 0 0.3rem;
  }
}

@layer smrt.theme {
  .smrt-icon-toggle__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container, var(--smrt-color-surface));
    color: var(--smrt-color-on-surface);
    font: inherit;
  }
  .smrt-icon-toggle__root:hover:not(:disabled) {
    background: var(--smrt-color-surface-container-high, var(--smrt-color-surface-container));
  }
  /* Pressed is not told by colour alone (WCAG 1.4.1): it also draws a 2px ring
  in its text colour, where unpressed has a 1px outline. */
  .smrt-icon-toggle__root.smrt-icon-toggle__pressed {
    border-color: transparent;
    background: var(--smrt-color-primary-container, var(--smrt-color-secondary-container));
    color: var(--smrt-color-on-primary-container, var(--smrt-color-on-secondary-container));
    box-shadow: inset 0 0 0 2px currentColor;
  }
  /* A toned toggle is neutral until pressed, then wears its tone. */
  .smrt-icon-toggle__root.smrt-icon-toggle__toned {
    color: var(--smrt-color-on-surface-variant, var(--smrt-color-on-surface));
  }
  .smrt-icon-toggle__root.smrt-icon-toggle__toned.smrt-icon-toggle__pressed {
    background: color-mix(in srgb, var(--smrt-icon-toggle-tone) 16%, var(--smrt-color-surface));
    color: var(--smrt-icon-toggle-tone);
    box-shadow: inset 0 0 0 2px var(--smrt-icon-toggle-tone);
  }
  .smrt-icon-toggle__root:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-icon-toggle__root:disabled {
    opacity: 0.5;
  }
  .smrt-icon-toggle__count {
    border-radius: var(--smrt-radius-full);
    /* Outlined, not filled: a surface-coloured face (so the button's edge does
    not show through where the badge overlaps it), a 1px theme outline and
    neutral text, readable on light and dark themes alike. */
    border: var(--smrt-hairline-strong);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface-variant);
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1.15rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  /* Forced colors (#3908): system colours where colour alone carries meaning. */
  @media (forced-colors: active) {
    .smrt-icon-toggle__root.smrt-icon-toggle__pressed {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
    .smrt-icon-toggle__root.smrt-icon-toggle__pressed:not(:focus-visible) {
      outline: var(--smrt-focus-ring-width) solid CanvasText;
      outline-offset: calc(-2 * var(--smrt-focus-ring-width));
    }
    .smrt-icon-toggle__root:disabled, .smrt-icon-toggle__root.smrt-icon-toggle__pressed:disabled {
      opacity: 1;
      background: Canvas;
      color: GrayText;
      border-color: GrayText;
    }
  }
}

</style>
