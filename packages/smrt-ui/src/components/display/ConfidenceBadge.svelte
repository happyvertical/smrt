<script lang="ts">
import { foundationMessages as F } from '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();
/**
 * ConfidenceBadge - Displays AI confidence level indicator
 *
 * Shows a visual indicator for confidence scores (0-100).
 * Useful for OCR results, AI predictions, etc.
 *
 * Accessibility: Uses role="meter" with aria-valuenow for screen readers
 */

/** Props for ConfidenceBadge component */
export interface Props {
  /** Confidence value (0-100) */
  confidence: number;
  /** Show percentage value */
  showPercent?: boolean;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Optional CSS class */
  class?: string;
  /** Accessible label */
  'aria-label'?: string;
}

const {
  confidence,
  showPercent = true,
  size = 'md',
  class: className = '',
  'aria-label': ariaLabel,
}: Props = $props();

// Clamp confidence to valid range
const clampedConfidence = $derived(Math.max(0, Math.min(100, confidence)));

// Determine level based on confidence
const level = $derived.by(() => {
  if (clampedConfidence >= 80) return 'high';
  if (clampedConfidence >= 50) return 'medium';
  return 'low';
});

// Color scheme based on level, referencing the canonical `--smrt-color-*`
// tokens directly. Literal hex fallbacks are intentionally omitted: smrt-ui owns
// the theme system so the tokens are always defined, and the old hardcoded
// fallbacks were the wrong colors (e.g. high → green #dcfce7, real material
// primary-container light is the blue #d3e3fd) — see #1586.
const colors = $derived.by(() => {
  switch (level) {
    case 'high':
      return {
        bg: 'var(--smrt-color-primary-container)',
        text: 'var(--smrt-color-on-primary-container)',
        bar: 'var(--smrt-color-primary)',
      };
    case 'medium':
      return {
        bg: 'var(--smrt-color-secondary-container)',
        text: 'var(--smrt-color-on-secondary-container)',
        bar: 'var(--smrt-color-secondary)',
      };
    case 'low':
      return {
        bg: 'var(--smrt-color-error-container)',
        text: 'var(--smrt-color-on-error-container)',
        bar: 'var(--smrt-color-error)',
      };
  }
});

// Format percentage
const percentText = $derived(
  new Intl.NumberFormat(i18n.locale, { style: 'percent' }).format(
    Math.round(clampedConfidence) / 100,
  ),
);

// Accessible label
const defaultLabel = $derived(
  i18n.t(F['ui.confidence.label'], { value: percentText }),
);

// Human-readable value text for screen readers
const valueText = $derived(
  i18n.t(F[`ui.confidence.${level}`], { value: percentText }),
);
</script>

<span
  class="smrt-confidence-badge__root {className}"
  class:smrt-confidence-badge__sm={size === 'sm'}
  class:smrt-confidence-badge__lg={size === 'lg'}
  style:--smrt-badge-bg={colors.bg}
  style:--smrt-badge-text={colors.text}
  style:--smrt-confidence-badge-bar-color={colors.bar}
  role="meter"
  aria-valuenow={clampedConfidence}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuetext={valueText}
  aria-label={ariaLabel ?? defaultLabel} data-smrt-component="ConfidenceBadge"
>
  <span class="smrt-confidence-badge__bar" data-smrt-part="indicator" style:width="{clampedConfidence}%"></span>
  {#if showPercent}
    <span class="smrt-confidence-badge__value" data-smrt-part="value" aria-hidden="true">{percentText}</span>
  {/if}
</span>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-confidence-badge__root {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.5rem;
    position: relative;
    overflow: hidden;
    min-width: 60px;
  }
  .smrt-confidence-badge__root.smrt-confidence-badge__sm {
    padding: 0.125rem 0.375rem;
    min-width: 48px;
  }
  .smrt-confidence-badge__root.smrt-confidence-badge__lg {
    padding: 0.375rem 0.75rem;
    min-width: 80px;
  }
  .smrt-confidence-badge__bar {
    position: absolute;
    inset-inline-start: 0;
    top: 0;
    bottom: 0;
  }
  .smrt-confidence-badge__value {
    position: relative;
    z-index: 1;
  }
}

@layer smrt.theme {
  .smrt-confidence-badge__root {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    font-weight: var(--smrt-typography-weight-medium, 500);
    border-radius: var(--smrt-radius-sm);
    background-color: var(--smrt-badge-bg);
    color: var(--smrt-badge-text);
  }
  .smrt-confidence-badge__root.smrt-confidence-badge__sm {
    font-size: var(--smrt-typography-label-small-size, 0.625rem);
  }
  .smrt-confidence-badge__root.smrt-confidence-badge__lg {
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
  }
  .smrt-confidence-badge__bar {
    background-color: var(--smrt-confidence-badge-bar-color);
    opacity: 0.3;
    transition: width var(--smrt-duration-short4, 300ms) var(--smrt-easing-standard, ease);
  }
  .smrt-confidence-badge__value {
    font-variant-numeric: tabular-nums;
  }
}

</style>
