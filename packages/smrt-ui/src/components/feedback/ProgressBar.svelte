<script lang="ts">
import '../../i18n/strings.foundation.js';
/**
 * ProgressBar - Visual progress indicator
 * refactored for Material 3
 *
 * Shows progress with optional status-based coloring.
 * Useful for budget tracking, task completion, etc.
 */

import { formatLocalizedNumber } from '../../i18n/format.js';
import { M } from '../../i18n/strings.ui.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();
const { t } = i18n;

/** Props for ProgressBar component */
export interface Props {
  /** Current value (0-100 or custom range) */
  value: number;
  /** Maximum value (default 100) */
  max?: number;
  /** Status determines color */
  status?: 'default' | 'healthy' | 'warning' | 'critical' | 'over';
  /** Show percentage label */
  showLabel?: boolean;
  /** Custom label text */
  label?: string;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Show value over max (e.g., "75/100") */
  showValue?: boolean;
}

const {
  value,
  max = 100,
  status = 'default',
  showLabel = false,
  label,
  size = 'md',
  showValue = false,
}: Props = $props();

// Calculate percentage (capped at 100 for display)
const percentage = $derived(Math.min((value / max) * 100, 100));

// Auto-determine status if not provided
const autoStatus = $derived.by(() => {
  if (status !== 'default') return status;
  const pct = (value / max) * 100;
  if (pct > 100) return 'over';
  if (pct >= 90) return 'critical';
  if (pct >= 75) return 'warning';
  return 'healthy';
});

// Map status to M3 colors
const barColorClass = $derived.by(() => {
  switch (autoStatus) {
    case 'healthy':
      return 'smrt-progress-bar__primary';
    case 'warning':
      return 'smrt-progress-bar__tertiary';
    case 'critical':
    case 'over':
      return 'smrt-progress-bar__error';
    default:
      return 'smrt-progress-bar__primary';
  }
});

// Format display label
const displayLabel = $derived.by(() => {
  if (label) return label;
  if (showValue)
    return `${value.toLocaleString(i18n.locale)} / ${max.toLocaleString(i18n.locale)}`;
  const rounded = Math.round(percentage);
  return formatLocalizedNumber(rounded === 0 ? 0 : rounded / 100, {
    locale: i18n.locale,
    options: { style: 'percent' },
  });
});
</script>

<div class="smrt-progress-bar__root" class:smrt-progress-bar__sm={size === 'sm'} class:smrt-progress-bar__lg={size === 'lg'} data-smrt-component="ProgressBar">
  {#if showLabel || showValue}
    <div class="smrt-progress-bar__header" data-smrt-part="header">
      <span class="smrt-progress-bar__label" data-smrt-part="label">{displayLabel}</span>
      {#if value > max}
        <span class="smrt-progress-bar__over" data-smrt-part="meta">{t(M['ui.progress_bar.over_by'], { amount: Math.round(value - max).toLocaleString(i18n.locale) })}</span>
      {/if}
    </div>
  {/if}

  <div
    class="smrt-progress-bar__track"
    data-smrt-part="track"
    role="progressbar"
    aria-label={label?.trim() ? label : t(M['ui.progress_bar.label'])}
    aria-valuenow={value}
    aria-valuemin={0}
    aria-valuemax={max}
  >
    <div
      class="smrt-progress-bar__indicator {barColorClass}"
      data-smrt-part="indicator"
      style:width="{percentage}%"
    ></div>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-progress-bar__root {
    width: 100%;
  }
  .smrt-progress-bar__header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: var(--smrt-spacing-2);
  }
  .smrt-progress-bar__track {
    width: 100%;
    height: 4px;
    overflow: hidden;
  }
  .smrt-progress-bar__sm .smrt-progress-bar__track {
    height: 2px;
  }
  .smrt-progress-bar__lg .smrt-progress-bar__track {
    height: 8px;
  }
  .smrt-progress-bar__indicator {
    height: 100%;
  }
}

@layer smrt.theme {
  .smrt-progress-bar__label {
    font: var(--smrt-typography-label-large-font);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-progress-bar__sm .smrt-progress-bar__label {
    font: var(--smrt-typography-label-medium-font);
  }
  .smrt-progress-bar__over {
    font: var(--smrt-typography-label-small-font);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-error);
  }
  .smrt-progress-bar__track {
    background-color: var(--smrt-color-surface-container-highest);
    border-radius: var(--smrt-radius-sm);
  }
  .smrt-progress-bar__lg .smrt-progress-bar__track {
    border-radius: var(--smrt-radius-sm);
  }
  .smrt-progress-bar__indicator {
    transition: width var(--smrt-duration-medium2, 300ms) var(--smrt-easing-standard, cubic-bezier(0.4, 0, 0.2, 1));
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-progress-bar__indicator {
      transition: none;
    }
  }
  .smrt-progress-bar__primary {
    background-color: var(--smrt-color-primary);
  }
  .smrt-progress-bar__tertiary {
    background-color: var(--smrt-color-tertiary);
  }
  .smrt-progress-bar__error {
    background-color: var(--smrt-color-error);
  }
}

</style>