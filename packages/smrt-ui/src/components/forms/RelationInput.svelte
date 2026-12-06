<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import { untrack } from 'svelte';
import Button from '../ui/Button.svelte';
import Combobox from './Combobox.svelte';
import { emitControlChange } from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import {
  recordControlUserEdit,
  tryGetControlInteractionContext,
} from './control-interaction-context.js';
import type { RelationOption } from './types.js';

/**
 * RelationInput - searchable single-select for relation (foreign key) fields.
 *
 * Presentation only: the caller supplies `search` (and optionally `resolve`),
 * so the same lookup an assistant uses to turn "Acme" into a record id backs
 * the picker. Built on the smrt-ui `Combobox`, which supplies the ARIA 1.2
 * combobox pattern (arrow keys, Enter, Escape, `aria-activedescendant`) and
 * registers with the rich Form's control registry. The form posts the
 * committed id under `name`, never the visible label.
 *
 * @example
 * ```svelte
 * <RelationInput
 *   name="customerId"
 *   label="Customer"
 *   bind:value={customerId}
 *   search={(q) => customers.search(q)}
 *   resolve={(id) => customers.byId(id)}
 * />
 * ```
 */
export interface Props {
  /** Field name; the selected id posts under it. */
  name: string;
  /** Visible label. */
  label: string;
  /** Selected record id (bindable). Empty string means no selection. */
  value?: string;
  /** Required field: hides the clear button and flags an empty value. */
  required?: boolean;
  /** Disabled state. */
  disabled?: boolean;
  /** Validation error message, shown below the field. */
  error?: string;
  /** Placeholder shown when nothing is selected. */
  placeholder?: string;
  /** Hint announced with the field. */
  description?: string;
  /** Look up records matching the text; called with '' when the list opens. */
  search: (query: string) => Promise<RelationOption[]>;
  /** Optional next page for the current query; appended without losing focus or selection. */
  loadMore?: () => Promise<RelationOption[]>;
  /** Whether another page of matches exists for the current query. */
  hasMore?: boolean;
  /** Text on the button that loads the next page of matches. */
  moreLabel?: string;
  /** Look up the current value's label when it has not been searched yet. */
  resolve?: (id: string) => Promise<{ id: string; label: string } | null>;
  /**
   * "New ..." action. Receives the text most recently searched for. May
   * return the created record, which is then selected.
   */
  onCreate?: (
    query: string,
  ) => void | RelationOption | Promise<void | RelationOption>;
  /** Milliseconds to wait after typing before searching. */
  debounceMs?: number;
  /** Combobox interaction options (stable id, subject) for agents. */
  interaction?: ControlInteractionOptions | false;
  /** Text for the "New ..." button. */
  createLabel?: string;
  /** Accessible name for the clear button. */
  clearLabel?: string;
  /** Status text while searching. */
  loadingText?: string;
  /** Status text when nothing matches. */
  emptyText?: string;
  /** Status text when the search fails. */
  errorText?: string;
  /** Status text announcing how many results are listed. */
  resultsText?: (count: number) => string;
  /** Called when the selected id changes ('' when cleared). */
  onchange?: (value: string) => void;
}

let {
  name,
  label,
  value = $bindable(''),
  required = false,
  disabled = false,
  error,
  placeholder,
  description,
  search,
  loadMore,
  hasMore = false,
  moreLabel: providedMoreLabel,
  resolve,
  onCreate,
  debounceMs = 250,
  interaction,
  createLabel,
  clearLabel,
  loadingText: providedLoadingText,
  emptyText: providedEmptyText,
  errorText: providedErrorText,
  resultsText: providedResultsText,
  onchange,
}: Props = $props();

const moreLabel = $derived(
  providedMoreLabel ?? t('ui.relation_input.more_label'),
);
const loadingText = $derived(
  providedLoadingText ?? t('ui.relation_input.loading_text'),
);
const emptyText = $derived(
  providedEmptyText ?? t('ui.relation_input.empty_text'),
);
const errorText = $derived(
  providedErrorText ?? t('ui.relation_input.error_text'),
);

const resultsText = (count: number) =>
  providedResultsText?.(count) ??
  t(
    count === 1
      ? 'ui.relation_input.results_one'
      : 'ui.relation_input.results_other',
    { count },
  );
const instanceId = $props.id();
const errorId = `${instanceId}-error`;
const hintId = `${instanceId}-hint`;
const interactionContext = tryGetControlInteractionContext();

let rootEl = $state<HTMLDivElement | null>(null);
let results = $state<RelationOption[]>([]);
let loading = $state(false);
let failed = $state(false);
let selectedLabel = $state('');
let creating = $state(false);
let loadingMore = $state(false);

// Plain bookkeeping, deliberately not reactive.
let labelledId = '';
let resolvingId = '';
let searchSeq = 0;
let lastQuery = '';
let timer: ReturnType<typeof setTimeout> | undefined;

const options = $derived(
  results.map((item) => ({ value: item.id, label: item.label })),
);
const detailById = $derived(
  new Map(results.map((item) => [item.id, item.detail])),
);
const status = $derived(
  loading
    ? loadingText
    : failed
      ? errorText
      : results.length === 0
        ? emptyText
        : resultsText(results.length),
);
const describedby = $derived(
  [error ? errorId : '', description ? hintId : ''].filter(Boolean).join(' ') ||
    undefined,
);
const controlId = $derived(
  interaction === false ? undefined : (interaction?.id ?? name),
);
const canClear = $derived(!required && !disabled && value !== '');
const newLabel = $derived(createLabel ?? t('ui.relation_input.new', { label }));

async function runSearch(query: string) {
  const seq = ++searchSeq;
  loading = true;
  failed = false;
  try {
    const found = await search(query);
    if (seq !== searchSeq) return;
    results = found;
  } catch (err) {
    if (seq !== searchSeq) return;
    results = [];
    failed = true;
    console.warn('[smrt-ui] RelationInput search failed', {
      error: String(err),
    });
  } finally {
    if (seq === searchSeq) loading = false;
  }
}

async function more() {
  if (!loadMore || loading || loadingMore || disabled || !hasMore) return;
  const seq = searchSeq;
  loadingMore = true;
  failed = false;
  try {
    const found = await loadMore();
    if (seq !== searchSeq) return;
    const ids = new Set(results.map((item) => item.id));
    results = [...results, ...found.filter((item) => !ids.has(item.id))];
    if (rootEl?.contains(rootEl.ownerDocument.activeElement)) focusInput();
  } catch {
    if (seq === searchSeq) failed = true;
  } finally {
    if (seq === searchSeq) loadingMore = false;
  }
}

function handleQuery(query: string) {
  loadingMore = false;
  clearTimeout(timer);
  lastQuery = query;
  if (query === '') {
    // Opening the list: no typing to wait for.
    void runSearch('');
    return;
  }
  // Show "Searching" straight away and drop any in-flight older request. The
  // listed options answered an older query, so none stay selectable (Enter or
  // a click would otherwise pick a record that no longer matches the text).
  searchSeq++;
  loading = true;
  failed = false;
  results = [];
  timer = setTimeout(() => void runSearch(query), debounceMs);
}

function handleValueChange(next: string) {
  lastQuery = '';
  const hit = results.find((item) => item.id === next);
  if (hit) {
    selectedLabel = hit.label;
    labelledId = next;
  }
  onchange?.(next);
}

function focusInput() {
  rootEl?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
}

function clear() {
  if (!canClear) return;
  value = '';
  selectedLabel = '';
  labelledId = '';
  lastQuery = '';
  onchange?.('');
  recordControlUserEdit(
    interactionContext,
    controlId,
    interaction === false ? undefined : interaction?.subject,
  );
  if (rootEl) emitControlChange(rootEl);
  focusInput();
}

async function create() {
  if (!onCreate || creating || disabled) return;
  // The field has already lost focus (and reset its text) by now, so use the
  // text most recently searched for.
  const typed = lastQuery;
  creating = true;
  try {
    const made = await onCreate(typed);
    if (made && typeof made === 'object') {
      results = [made, ...results.filter((item) => item.id !== made.id)];
      selectedLabel = made.label;
      labelledId = made.id;
      value = made.id;
      onchange?.(made.id);
      recordControlUserEdit(
        interactionContext,
        controlId,
        interaction === false ? undefined : interaction?.subject,
      );
      if (rootEl) emitControlChange(rootEl);
    }
  } catch (err) {
    console.warn('[smrt-ui] RelationInput onCreate failed', {
      error: String(err),
    });
  } finally {
    creating = false;
  }
}

// Keep the visible label in step with `value` however it changed (initial
// value, parent rebind, form reset): known from a search, else resolved.
$effect(() => {
  const id = value;
  const known = results.find((item) => item.id === id);
  untrack(() => {
    if (!id) {
      selectedLabel = '';
      labelledId = '';
      return;
    }
    if (id === labelledId) return;
    if (known) {
      selectedLabel = known.label;
      labelledId = id;
      return;
    }
    // A different id than the one labelled: never keep the previous label.
    selectedLabel = '';
    labelledId = '';
    if (!resolve || resolvingId === id) return;
    resolvingId = id;
    resolve(id)
      .then((record) => {
        if (value === id && record) {
          selectedLabel = record.label;
          labelledId = id;
        }
      })
      .catch((err) => {
        console.warn('[smrt-ui] RelationInput resolve failed', {
          error: String(err),
        });
      })
      .finally(() => {
        if (resolvingId === id) resolvingId = '';
      });
  });
});

$effect(() => () => clearTimeout(timer));
</script>

<div class="smrt-relation-input__root" bind:this={rootEl} data-smrt-component="RelationInput">
  <div class="smrt-relation-input__field" data-smrt-part="field">
    <Combobox
      {name}
      {label}
      {options}
      {placeholder}
      {disabled}
      {required}
      {interaction}
      {status}
      {describedby}
      bind:value
      valueLabel={selectedLabel}
      filter={false}
      busy={loading}
      invalid={!!error}
      onquery={handleQuery}
      onvaluechange={handleValueChange}
    >
      {#snippet optionContent(option)}
        <span class="smrt-relation-input__option-label">{option.label}</span>
        {#if detailById.get(String(option.value))}
          <span class="smrt-relation-input__option-detail">{detailById.get(String(option.value))}</span>
        {/if}
      {/snippet}
      {#snippet footer()}
        {#if loadMore && (hasMore || loadingMore)}
          <Button variant="ghost" size="sm" disabled={disabled || loading || loadingMore}
            loading={loadingMore} onclick={more}>{moreLabel}</Button>
        {/if}
      {/snippet}
    </Combobox>
    {#if canClear}
      <Button
        variant="ghost"
        size="sm"
        class="smrt-relation-input__clear"
        aria-label={clearLabel ?? t('ui.relation_input.clear', {label})}
        onclick={clear}
      >
        &times;
      </Button>
    {/if}
  </div>
  {#if description}<p id={hintId} class="smrt-relation-input__hint" data-smrt-part="description">{description}</p>{/if}
  {#if onCreate}
    <Button
      variant="ghost"
      size="sm"
      class="smrt-relation-input__create"
      aria-label={newLabel}
      disabled={disabled || creating}
      onclick={create}
    >
      + {newLabel}
    </Button>
  {/if}
  {#if error}<p id={errorId} class="smrt-relation-input__error" data-smrt-part="error" role="alert">{error}</p>{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-relation-input__root {
    display: grid;
    gap: var(--smrt-spacing-1);
    min-width: 0;
  }
  .smrt-relation-input__field {
    position: relative;
  }
  .smrt-relation-input__field :global(.smrt-relation-input__clear) {
    position: absolute;
    right: var(--smrt-spacing-1);
    bottom: var(--smrt-spacing-1);
  }
  .smrt-relation-input__option-label,
  .smrt-relation-input__option-detail {
    display: block;
  }
  .smrt-relation-input__hint,
  .smrt-relation-input__error {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-relation-input__option-detail {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-relation-input__hint,
  .smrt-relation-input__error {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-relation-input__hint {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-relation-input__error {
    color: var(--smrt-color-error);
  }
}

</style>
