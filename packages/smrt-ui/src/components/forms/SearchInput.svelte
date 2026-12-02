<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

/**
 * SearchInput — the search box of a list's filter bar.
 *
 * It searches as you type (`debounceMs` after the last key; Enter searches at
 * once) and reports the trimmed, single-line text through `onsearch`. The page
 * keeps the applied search (a `?q=` URL parameter, say) and passes it back as
 * `value`; the box follows it, so Back, a filter link or an agent's search
 * update the text, and a search the box itself sent never undoes newer typing.
 * The × clears it. The label ("Search") is read by screen readers; the
 * placeholder says what the search matches. The field is a 44px target and
 * 16px on phones so iOS does not zoom when it gets focus.
 */
import { onDestroy } from 'svelte';
import Input from './Input.svelte';

export interface Props {
  /** The search the list is showing (from the URL or the page's state). */
  value: string;
  /** Called with the trimmed, single-line text (`''` to clear). */
  onsearch: (query: string) => void | Promise<void>;
  /** Placeholder text: what the search matches. */
  placeholder?: string;
  /** Accessible name of the field. */
  label?: string;
  /** Accessible name of the clear button. */
  clearLabel?: string;
  /** Pause after the last key before searching, in milliseconds. */
  debounceMs?: number;
  /** Form field name. */
  name?: string;
  /** Additional CSS class names on the wrapper. */
  class?: string;
}

const {
  value,
  onsearch,
  placeholder: providedPlaceholder,
  label: providedLabel,
  clearLabel: providedClearLabel,
  debounceMs = 300,
  name = 'q',
  class: className = '',
}: Props = $props();

const placeholder = $derived(
  providedPlaceholder ?? t('ui.search_input.placeholder'),
);
const label = $derived(providedLabel ?? t('ui.search_input.label'));
const clearLabel = $derived(
  providedClearLabel ?? t('ui.search_input.clear_label'),
);

const instanceId = $props.id();
const inputId = `smrt-search-${instanceId}`;
let text = $state('');
let timer: ReturnType<typeof setTimeout> | null = null;
/** The search this box last sent; its own round trip must not undo newer typing. */
let sent: string | null = null;

// Follow the applied search (back/forward, a filter link, an agent's search).
$effect(() => {
  const next = value;
  if (sent !== null && next === sent) {
    sent = null;
    return;
  }
  // Any other applied value supersedes what this box last sent (the host may
  // have normalized it, or the search failed): never let a stale `sent`
  // swallow a later value.
  sent = null;
  text = next;
});

function normalized(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function cancel() {
  if (timer) clearTimeout(timer);
  timer = null;
}

function search(raw: string) {
  cancel();
  const query = normalized(raw);
  if (query === normalized(value)) return;
  sent = query;
  // A failed search is not the applied one.
  const forget = () => {
    if (sent === query) sent = null;
  };
  try {
    void Promise.resolve(onsearch(query)).catch(forget);
  } catch {
    forget();
  }
}

function handleInput() {
  cancel();
  timer = setTimeout(() => search(text), debounceMs);
}

// Enter searches at once. The box is not a <form>: inside a host form a
// nested form is invalid and Enter would submit the outer one.
function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  search(text);
}

function clear() {
  text = '';
  search('');
  document.getElementById(inputId)?.focus();
}

onDestroy(cancel);
</script>

<div class="smrt-search-input__root {className}" role="search" data-smrt-component="SearchInput">
  <label class="smrt-search-input__label" data-smrt-part="label" for={inputId}>{label}</label>
  <span class="smrt-search-input__icon" data-smrt-part="icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
  </span>
  <Input
    id={inputId}
    type="search"
    {name}
    {placeholder}
    enterkeyhint="search"
    autocomplete="off"
    class="smrt-search-input__field"
    bind:value={text}
    oninput={handleInput}
    onkeydown={handleKeydown}
  />
  {#if text}
    <button type="button" class="smrt-search-input__clear" data-smrt-part="clear" aria-label={clearLabel} onclick={clear}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
    </button>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-search-input__root {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1 1 16rem;
    max-inline-size: 28rem;
    min-inline-size: 0;
  }
  .smrt-search-input__label {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .smrt-search-input__root :global(.smrt-search-input__field) {
    inline-size: 100%;
    min-block-size: 2.75rem;
    padding-inline: 2.4rem 2.75rem;
  }
  .smrt-search-input__icon {
    position: absolute;
    inset-inline-start: 0.8rem;
    z-index: 1;
    display: inline-flex;
    pointer-events: none;
  }
  .smrt-search-input__clear {
    position: absolute;
    inset-inline-end: 0;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.75rem;
    block-size: 2.75rem;
    padding: 0;
    cursor: pointer;
  }
  /* Phones: full width. */
  @media (max-width: 48rem) {
    .smrt-search-input__root {
      flex-basis: 100%;
      max-inline-size: none;
    }
  }
}

@layer smrt.theme {
  .smrt-search-input__label {
    border: 0;
  }
  /* The browser's own clear button would sit on top of ours. */
  .smrt-search-input__root :global(.smrt-search-input__field::-webkit-search-cancel-button) {
    -webkit-appearance: none;
    appearance: none;
  }
  .smrt-search-input__icon {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-search-input__clear {
    border: none;
    border-radius: var(--smrt-radius-full);
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-search-input__clear:hover {
    color: var(--smrt-color-on-surface);
  }
  .smrt-search-input__clear:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
}

</style>
