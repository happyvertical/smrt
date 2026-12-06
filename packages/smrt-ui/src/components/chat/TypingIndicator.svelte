<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();
/**
 * TypingIndicator — animated "…is typing" affordance.
 *
 * Renders a visible label plus decorative animated dots (`aria-hidden`) inside a
 * polite `role="status"` live region, so both sighted users and screen readers
 * learn who is typing. Honors reduced-motion.
 *
 * Pass `names` to announce one or more typists ("Ada is typing", "Ada and Bob
 * are typing", "Ada and 2 others are typing") — an empty list renders nothing.
 * Or pass a single `name` / a full `label` override. The animated dots stand in
 * for the trailing ellipsis, so the label text omits it.
 */
export interface Props {
  /** Who is typing (single). */
  name?: string;
  /** Names of everyone currently typing — aggregated into the label. */
  names?: string[];
  /** Full label override; defaults to an aggregation of `names`/`name`. */
  label?: string;
}

const { name, names, label }: Props = $props();

// Names-mode (an explicit list) renders nothing when nobody is typing; the
// single-`name`/`label` form always renders.
const inNamesMode = $derived(names !== undefined);
const show = $derived(!inNamesMode || (names?.length ?? 0) > 0);

const text = $derived.by(() => {
  if (label) return label;
  if (names && names.length > 0) {
    if (names.length === 1)
      return t('ui.typing_indicator.named', { name: names[0] });
    if (names.length === 2)
      return t('ui.typing_indicator.two', {
        first: names[0],
        second: names[1],
      });
    return t('ui.typing_indicator.others', {
      name: names[0],
      count: names.length - 1,
    });
  }
  return name
    ? t('ui.typing_indicator.named', { name })
    : t('ui.typing_indicator.typing');
});
</script>

{#if show}
  <div class="smrt-typing-indicator__root" role="status" aria-live="polite" data-smrt-component="TypingIndicator">
    <span class="smrt-typing-indicator__text" data-smrt-part="label">{text}</span>
    <span class="smrt-typing-indicator__dots" data-smrt-part="indicator" aria-hidden="true">
      <span class="smrt-typing-indicator__dot" data-smrt-part="marker"></span>
      <span class="smrt-typing-indicator__dot" data-smrt-part="marker"></span>
      <span class="smrt-typing-indicator__dot" data-smrt-part="marker"></span>
    </span>
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-typing-indicator__root {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    width: fit-content;
  }
  .smrt-typing-indicator__text {
    white-space: nowrap;
  }
  .smrt-typing-indicator__dots {
    display: inline-flex;
    gap: var(--smrt-spacing-1);
  }
  .smrt-typing-indicator__dot {
    width: 0.5rem;
    height: 0.5rem;
  }
}

@layer smrt.theme {
  .smrt-typing-indicator__root {
    border-radius: var(--smrt-radius-large);
    background: var(--smrt-color-surface-container);
  }
  .smrt-typing-indicator__text {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-typing-indicator__dot {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-on-surface-variant);
    opacity: 0.5;
    animation: smrt-typing-bounce 1.2s ease-in-out infinite;
  }
  .smrt-typing-indicator__dot:nth-child(2) {
    animation-delay: 0.2s;
  }
  .smrt-typing-indicator__dot:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes smrt-typing-bounce {
    0%,
    60%,
    100% {
      transform: translateY(0);
      opacity: 0.5;
    }
    30% {
      transform: translateY(-3px);
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-typing-indicator__dot {
      animation: none;
    }
  }
}

</style>
