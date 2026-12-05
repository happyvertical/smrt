<script lang="ts">
/**
 * MentionAutocomplete - @mention suggestions popup
 * Floating dropdown positioned near cursor. Shows matching profile names
 * with optional avatars. Keyboard navigable.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n.js';
import Avatar from './Avatar.svelte';

const { t } = useI18n();

export interface Props {
  /** Current search query (text after @) */
  query: string;
  /** Matching suggestions */
  suggestions: Array<{ id: string; name: string; avatarUrl?: string }>;
  /** Select a suggestion */
  onselect: (id: string) => void;
  /** Whether the popup is visible */
  isVisible: boolean;
  /** Dismiss the popup (e.g. Escape pressed) without selecting */
  oncancel?: () => void;
}

const { query, suggestions, onselect, isVisible, oncancel }: Props = $props();

let activeIndex = $state(0);

// Reset active index when suggestions change
$effect(() => {
  if (suggestions.length) {
    activeIndex = 0;
  }
});

function handleKeydown(event: KeyboardEvent) {
  if (!isVisible || suggestions.length === 0) return;

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      activeIndex = (activeIndex + 1) % suggestions.length;
      break;
    case 'ArrowUp':
      event.preventDefault();
      activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
      break;
    case 'Enter':
    case 'Tab':
      event.preventDefault();
      onselect(suggestions[activeIndex].id);
      break;
    case 'Escape':
      event.preventDefault();
      oncancel?.();
      break;
  }
}

function highlightMatch(
  name: string,
  q: string,
): { before: string; match: string; after: string } {
  if (!q) return { before: name, match: '', after: '' };
  const lower = name.toLowerCase();
  const idx = lower.indexOf(q.toLowerCase());
  if (idx === -1) return { before: name, match: '', after: '' };
  return {
    before: name.slice(0, idx),
    match: name.slice(idx, idx + q.length),
    after: name.slice(idx + q.length),
  };
}
</script>

<svelte:window onkeydown={isVisible ? handleKeydown : undefined} />

{#if isVisible && suggestions.length > 0}
  <div
    class="smrt-mention-autocomplete__root"
    role="listbox"
    aria-label={t(M['chat.mention_autocomplete.suggestions'])} data-smrt-component="MentionAutocomplete"
  >
    {#each suggestions as suggestion, i (suggestion.id)}
      {@const parts = highlightMatch(suggestion.name, query)}
      <!-- raw-primitive-allow: role=option in a hand-rolled autocomplete listbox with roving active-index keyboard navigation (ArrowUp/Down/Enter/Tab) and onpointerenter active sync, wrapping rich content (avatar, highlighted name); no Button primitive owns this structural listbox-option pattern -->
      <button
        class="smrt-mention-autocomplete__item"
        data-smrt-part="option"
        type="button"
        role="option"
        aria-selected={i === activeIndex}
        onclick={() => onselect(suggestion.id)}
  class:smrt-mention-autocomplete__item--active={i === activeIndex}

        onpointerenter={() => activeIndex = i}
      >
        <Avatar
          name={suggestion.name}
          avatarUrl={suggestion.avatarUrl}
          size="sm"
        />
        <span class="smrt-mention-autocomplete__name" data-smrt-part="label">
          {parts.before}<mark class="smrt-mention-autocomplete__highlight" data-smrt-part="message">{parts.match}</mark>{parts.after}
        </span>
      </button>
    {/each}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-mention-autocomplete__root {
    position: absolute;
    bottom: 100%;
    inset-inline-start: 0;
    margin-bottom: var(--smrt-spacing-1);
    min-width: 200px;
    max-width: 320px;
    max-height: 240px;
    overflow-y: auto;
    z-index: var(--smrt-z-index-dropdown, 1000);
    padding: var(--smrt-spacing-1);
    display: flex;
    flex-direction: column;
  }
  .smrt-mention-autocomplete__item {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    width: 100%;
    padding: var(--smrt-spacing-2);
    cursor: pointer;
  }
  .smrt-mention-autocomplete__name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

@layer smrt.theme {
  .smrt-mention-autocomplete__root {
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
    box-shadow: var(--smrt-elevation-2, 0 2px 8px rgba(0, 0, 0, 0.15));
  }
  .smrt-mention-autocomplete__item {
    border: none;
    background: transparent;
    text-align: start;
    color: var(--smrt-color-on-surface);
    border-radius: var(--smrt-radius-small);
    transition: background var(--smrt-duration-short2, 150ms);
  }
  .smrt-mention-autocomplete__item:hover,
  .smrt-mention-autocomplete__item--active {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-mention-autocomplete__item:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: -2px;
  }
  .smrt-mention-autocomplete__name {
    font: var(--smrt-typography-body-medium-font, 0.875rem/1.25 sans-serif);
  }
  .smrt-mention-autocomplete__highlight {
    background: transparent;
    color: var(--smrt-color-primary);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-mention-autocomplete__item {
      transition: none;
    }
  }
}

</style>
