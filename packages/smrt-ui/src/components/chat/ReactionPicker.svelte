<script lang="ts">
import '../../i18n/strings.foundation.js';
/**
 * ReactionPicker — a labelled group of emoji reaction buttons.
 *
 * Each button carries a text accessible name (so the emoji isn't announced as
 * raw glyphs) and the group carries an `aria-label`. Fires `onpick(emoji)` on
 * activation. The group label and the fallback name for unrecognised emoji
 * default to translated `ui.reaction_picker.*` strings; the common reactions use
 * built-in English names unless a caller supplies `emojiLabel` (e.g. to route
 * every label through a domain i18n catalog). Wraps gracefully for larger emoji
 * sets.
 */
import { M } from '../../i18n/strings.ui.js';
import { useI18n } from '../../i18n/use-i18n.js';

export interface Props {
  /** Emoji set to offer. */
  emojis?: string[];
  /** Accessible label for the group. Defaults to a translated "Add reaction". */
  label?: string;
  /**
   * Accessible name for each emoji button. Defaults to a built-in name for the
   * common reactions, else a translated "React with {emoji}".
   */
  emojiLabel?: (emoji: string) => string;
  /** Whether the picker is shown. */
  isOpen?: boolean;
  /** Fired with the chosen emoji. */
  onpick?: (emoji: string) => void;
}

const DEFAULT_EMOJIS = ['👍', '❤️', '😂', '🎉', '😮', '😢'];
const EMOJI_LABELS: Record<string, string> = {
  '👍': 'ui.reaction_picker.thumbs_up',
  '❤️': 'ui.reaction_picker.heart',
  '😂': 'ui.reaction_picker.laugh',
  '🎉': 'ui.reaction_picker.celebrate',
  '😮': 'ui.reaction_picker.surprised',
  '😢': 'ui.reaction_picker.sad',
};

const {
  emojis = DEFAULT_EMOJIS,
  label,
  emojiLabel,
  isOpen = true,
  onpick,
}: Props = $props();

const { t } = useI18n();

const groupLabel = $derived(label ?? t(M['ui.reaction_picker.label']));

function nameFor(emoji: string): string {
  return (
    emojiLabel?.(emoji) ??
    (EMOJI_LABELS[emoji] ? t(EMOJI_LABELS[emoji]) : undefined) ??
    t(M['ui.reaction_picker.react_with'], { emoji })
  );
}
</script>

{#if isOpen}
  <div class="smrt-reaction-picker__root" role="group" aria-label={groupLabel} data-smrt-component="ReactionPicker">
    {#each emojis as emoji (emoji)}
      <button
        type="button"
        class="smrt-reaction-picker__btn"
        data-smrt-part="option"
        aria-label={nameFor(emoji)}
        onclick={() => onpick?.(emoji)}
      >
        <span aria-hidden="true">{emoji}</span>
      </button>
    {/each}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-reaction-picker__root {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-1);
    max-width: 16rem;
  }
  .smrt-reaction-picker__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-reaction-picker__root {
    border-radius: var(--smrt-radius-large);
    background: var(--smrt-color-surface-container);
  }
  .smrt-reaction-picker__btn {
    appearance: none;
    border: none;
    border-radius: var(--smrt-radius-full);
    background: none;
    font-size: var(--smrt-typography-title-medium-size, 1.1rem);
    line-height: 1;
    transition: transform 0.1s ease, background 0.1s ease;
  }
  .smrt-reaction-picker__btn:hover {
    background: var(--smrt-color-surface-container-highest);
    transform: scale(1.15);
  }
  .smrt-reaction-picker__btn:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-reaction-picker__btn {
      transition: none;
    }
    .smrt-reaction-picker__btn:hover {
      transform: none;
    }
  }
}

</style>
