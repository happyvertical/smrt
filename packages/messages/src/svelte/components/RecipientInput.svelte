<script lang="ts" module>
import type { RecipientEntry } from '../types.js';

export interface Props {
  /** Field label such as To, Cc, or Bcc. */
  label?: string;
  /** Array of email recipients or addresses. */
  recipients: RecipientEntry[];
  /** Called when user adds or removes a recipient. */
  onchange?: (recipients: RecipientEntry[]) => void;
  /** Placeholder text for the recipient input field. */
  placeholder?: string;
  /**
   * Autocomplete source, usually backed by the host's
   * `CorrespondentService.suggest()` for the signed-in user. Called with the
   * text typed so far; omit it for a plain input.
   */
  suggest?: (prefix: string) => Promise<RecipientEntry[]> | RecipientEntry[];
}
</script>

<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
const i18n = useI18n();
const { t } = i18n;
import { L } from '../strings.js';
  import { Input } from '@happyvertical/smrt-ui/forms';
  import { Button } from '@happyvertical/smrt-ui/ui';

  let {
    label,
    recipients = [],
    onchange,
    placeholder,
    suggest,
  }: Props = $props();

  let inputValue = $state('');
  let suggestions = $state<RecipientEntry[]>([]);
  let suggestSeq = 0;

  async function refreshSuggestions(prefix: string) {
    if (!suggest || prefix.trim().length < 1) {
      suggestions = [];
      return;
    }
    const seq = ++suggestSeq;
    try {
      const found = await suggest(prefix);
      if (seq === suggestSeq) suggestions = found.slice(0, 8);
    } catch {
      if (seq === suggestSeq) suggestions = [];
    }
  }

  $effect(() => {
    void refreshSuggestions(inputValue);
  });

  function pick(entry: RecipientEntry) {
    suggestSeq++;
    suggestions = [];
    inputValue = '';
    onchange?.([...recipients, { ...entry, isValid: true }]);
  }
  const inputId = $props.id();

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function addRecipient() {
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    const isValid = emailRegex.test(trimmed);
    const entry: RecipientEntry = {
      address: trimmed,
      isValid,
    };

    const updated = [...recipients, entry];
    onchange?.(updated);
    inputValue = '';
  }

  function removeRecipient(index: number) {
    const updated = recipients.filter((_, i) => i !== index);
    onchange?.(updated);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addRecipient();
    }
    if (event.key === 'Backspace' && !inputValue && recipients.length > 0) {
      removeRecipient(recipients.length - 1);
    }
  }
</script>

<div class="smrt-recipient-input__root" data-smrt-component="RecipientInput">
  <label class="smrt-recipient-input__label" data-smrt-part="label" for={inputId}>{label ?? t(L['messages.recipientinput.to'])}</label>
  <div class="smrt-recipient-input__body" data-smrt-part="body">
    {#each recipients as recipient, i}
      <span class="smrt-recipient-input__chip" class:smrt-recipient-input__invalid={!recipient.isValid} data-smrt-part="badge">
        <span class="smrt-recipient-input__chip-title" data-smrt-part="label">{recipient.name || recipient.address}</span>
        <Button
          variant="ghost"
          size="sm"
          class="chip-remove" aria-label={t(L['messages.recipient_input.remove'], { name: recipient.name || recipient.address })}
          onclick={() => removeRecipient(i)}
        >×</Button>
      </span>
    {/each}
    <Input
      id={inputId}
      type="text"
      class="recipient-field"
      bind:value={inputValue}
      placeholder={placeholder ?? t(L['messages.recipientinput.add_recipient'])}
      onkeydown={handleKeydown}
      onblur={addRecipient}
    />
    {#if suggestions.length}
      <ul class="smrt-recipient-input__suggestions" data-smrt-part="suggestions" role="listbox" aria-label={label ?? t(L['messages.recipientinput.to'])}>
        {#each suggestions as entry}
          <li role="option" aria-selected="false">
            <Button
              variant="ghost"
              size="sm"
              onmousedown={(e: MouseEvent) => e.preventDefault()}
              onclick={() => pick(entry)}
            >{entry.name ? `${entry.name} <${entry.address}>` : entry.address}</Button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-recipient-input__suggestions {
    flex-basis: 100%;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .smrt-recipient-input__root {
    display: flex;
    align-items: flex-start;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-1) 0;
  }
  .smrt-recipient-input__label {
    padding-top: var(--smrt-spacing-2);
    min-width: 32px;
  }
  .smrt-recipient-input__body {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1);
    flex: 1;
    align-items: center;
  }
  .smrt-recipient-input__chip {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-1) var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  /*
  * The chip remove button now renders through smrt-ui's <Button variant="ghost">.
  * `.smrt-recipient-input__body :global(.chip-remove)` anchors on the real `.smrt-recipient-input__body`
  * element and pierces the Button child scope to keep the compact icon styling.
  * `color: inherit` keeps it matching the chip text color (including the invalid
  * chip's error color) — issue #1589.
  */
  .smrt-recipient-input__body :global(.chip-remove) {
    padding: 0 var(--smrt-spacing-1);
  }
  /*
  * The chip-bar field now renders through smrt-ui's <Input>. This is a naked,
  * borderless inline field that sits among the recipient chips, so
  * `.smrt-recipient-input__body :global(.recipient-field)` pierces the Input child scope to
  * strip the primitive's border / background / block padding / focus box-shadow
  * and restore the flush inline look (issue #1589).
  */
  .smrt-recipient-input__body :global(.recipient-field) {
    flex: 1;
    min-width: 120px;
    padding: var(--smrt-spacing-1) 0;
  }
}

@layer smrt.theme {
  .smrt-recipient-input__root {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-recipient-input__label {
    font-family: var(--smrt-font-family, system-ui);
    font-size: var(--smrt-typography-label-large-size);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-recipient-input__chip {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
    font-size: var(--smrt-typography-label-large-size);
    font-family: var(--smrt-font-family, system-ui);
  }
  .smrt-recipient-input__chip.smrt-recipient-input__invalid {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  /*
  * The chip remove button now renders through smrt-ui's <Button variant="ghost">.
  * `.smrt-recipient-input__body :global(.chip-remove)` anchors on the real `.smrt-recipient-input__body`
  * element and pierces the Button child scope to keep the compact icon styling.
  * `color: inherit` keeps it matching the chip text color (including the invalid
  * chip's error color) — issue #1589.
  */
  .smrt-recipient-input__body :global(.chip-remove) {
    background: none;
    border: none;
    font-size: var(--smrt-typography-label-large-size);
    color: inherit;
    opacity: 0.7;
  }
  .smrt-recipient-input__body :global(.chip-remove):hover {
    opacity: 1;
  }
  /*
  * The chip-bar field now renders through smrt-ui's <Input>. This is a naked,
  * borderless inline field that sits among the recipient chips, so
  * `.smrt-recipient-input__body :global(.recipient-field)` pierces the Input child scope to
  * strip the primitive's border / background / block padding / focus box-shadow
  * and restore the flush inline look (issue #1589).
  */
  .smrt-recipient-input__body :global(.recipient-field) {
    border: none;
    outline: none;
    box-shadow: none;
    font-family: var(--smrt-font-family, system-ui);
    font-size: var(--smrt-typography-body-medium-size);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
  .smrt-recipient-input__body :global(.recipient-field):focus {
    border: none;
    box-shadow: none;
  }
}

</style>
