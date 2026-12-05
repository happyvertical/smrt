<script lang="ts">
import { foundationMessages as F } from '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

import { getThemeContext } from '../context.svelte.js';
import type { ColorScheme } from '../types.js';

interface Props {
  /** Show labels with icons */
  showLabels?: boolean;
  /** Button variant: 'switch' | 'buttons' | 'segmented' */
  variant?: 'switch' | 'buttons' | 'segmented';
  /** Additional CSS class */
  class?: string;
  /** Accessible label */
  ariaLabel?: string;
}

let {
  showLabels = true,
  variant = 'switch',
  class: className = '',
  ariaLabel: suppliedAriaLabel,
}: Props = $props();

const ariaLabel = $derived(
  suppliedAriaLabel ?? i18n.t(F['ui.color_scheme_toggle.label']),
);
const context = getThemeContext();

function setScheme(scheme: ColorScheme) {
  context.setColorScheme(scheme);
}

function toggle() {
  context.toggleColorScheme();
}

// Icons
const icons = {
  light: '☀️',
  dark: '🌙',
  system: '💻',
};

const labels = $derived({
  light: i18n.t(F['ui.color_scheme_toggle.light']),
  dark: i18n.t(F['ui.color_scheme_toggle.dark']),
  system: i18n.t(F['ui.color_scheme_toggle.system']),
});
</script>

<div class="smrt-color-scheme-toggle__root smrt-color-scheme-toggle__variant-{variant} {className}" data-smrt-component="ColorSchemeToggle">
  {#if variant === 'switch'}
    <button
      class="smrt-color-scheme-toggle__switch" data-smrt-part="trigger"
      onclick={toggle}
      type="button"
      aria-label={ariaLabel}
      title={labels[context.state.resolvedScheme]}
    >
      {#if context.state.isDark}
        <span class="smrt-color-scheme-toggle__icon" data-smrt-part="icon">{icons.dark}</span>
      {:else}
        <span class="smrt-color-scheme-toggle__icon" data-smrt-part="icon">{icons.light}</span>
      {/if}
      {#if showLabels}
        <span class="smrt-color-scheme-toggle__label" data-smrt-part="label">
          {labels[context.state.resolvedScheme]}
        </span>
      {/if}
    </button>

  {:else if variant === 'buttons'}
    <div class="smrt-color-scheme-toggle__buttons" data-smrt-part="list">
      {#each ['light', 'dark', 'system'] as scheme}
        <button
          class="smrt-color-scheme-toggle__button" data-smrt-part="trigger"
          class:smrt-color-scheme-toggle__active={context.state.colorScheme === scheme}
          aria-label={labels[scheme as keyof typeof labels]}
          onclick={() => setScheme(scheme as ColorScheme)}
          type="button"
        >
          <span class="smrt-color-scheme-toggle__icon" data-smrt-part="icon">{icons[scheme as keyof typeof icons]}</span>
          {#if showLabels}
            <span class="smrt-color-scheme-toggle__label" data-smrt-part="label">
              {labels[scheme as keyof typeof labels]}
            </span>
          {/if}
        </button>
      {/each}
    </div>

  {:else if variant === 'segmented'}
    <div class="smrt-color-scheme-toggle__segmented" data-smrt-part="list" role="radiogroup" aria-label={ariaLabel}>
      {#each ['light', 'dark', 'system'] as scheme}
        <button
          class="smrt-color-scheme-toggle__segment" data-smrt-part="trigger"
          class:smrt-color-scheme-toggle__active={context.state.colorScheme === scheme}
          aria-label={labels[scheme as keyof typeof labels]}
          onclick={() => setScheme(scheme as ColorScheme)}
          type="button"
          role="radio"
          aria-checked={context.state.colorScheme === scheme}
        >
          <span class="smrt-color-scheme-toggle__icon" data-smrt-part="icon">
            {icons[scheme as keyof typeof icons]}
          </span>
          {#if showLabels}
            <span class="smrt-color-scheme-toggle__label" data-smrt-part="label">
              {labels[scheme as keyof typeof labels]}
            </span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-color-scheme-toggle__root {
    display: inline-flex;
    align-items: center;
  }
  .smrt-color-scheme-toggle__switch {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2, 0.5rem);
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
    cursor: pointer;
  }
  .smrt-color-scheme-toggle__buttons {
    display: flex;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-color-scheme-toggle__button {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    padding: var(--smrt-spacing-1_5, 0.375rem) var(--smrt-spacing-3, 0.75rem);
    cursor: pointer;
  }
  .smrt-color-scheme-toggle__segmented {
    display: inline-flex;
    padding: var(--smrt-spacing-0_5, 0.125rem);
  }
  .smrt-color-scheme-toggle__segment {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    padding: var(--smrt-spacing-1_5, 0.375rem) var(--smrt-spacing-3, 0.75rem);
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-color-scheme-toggle__switch {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface, inherit);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    transition: all 200ms ease;
  }
  .smrt-color-scheme-toggle__switch:hover {
    background: var(--smrt-color-surface-container);
  }
  .smrt-color-scheme-toggle__button {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-md, 0.5rem);
    background: var(--smrt-color-surface-container-low);
    color: var(--smrt-color-on-surface, inherit);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    transition: all 200ms ease;
  }
  .smrt-color-scheme-toggle__button:hover {
    background: var(--smrt-color-surface-container);
  }
  .smrt-color-scheme-toggle__button.smrt-color-scheme-toggle__active {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    border-color: var(--smrt-color-primary);
  }
  .smrt-color-scheme-toggle__segmented {
    background: var(--smrt-color-surface-container-lowest);
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-lg, 0.75rem);
  }
  .smrt-color-scheme-toggle__segment {
    border: none;
    border-radius: var(--smrt-radius-md, 0.5rem);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    transition: all 200ms ease;
  }
  .smrt-color-scheme-toggle__segment:hover {
    color: var(--smrt-color-on-surface, inherit);
  }
  .smrt-color-scheme-toggle__segment.smrt-color-scheme-toggle__active {
    background: var(--smrt-color-surface, white);
    color: var(--smrt-color-on-surface, inherit);
    box-shadow: var(--smrt-elevation-1, 0 1px 2px rgba(0,0,0,0.1));
  }
  .smrt-color-scheme-toggle__icon {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    line-height: 1;
  }
  .smrt-color-scheme-toggle__label {
    font-size: inherit;
  }
}

</style>
