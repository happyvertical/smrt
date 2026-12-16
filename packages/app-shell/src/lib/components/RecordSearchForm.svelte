<script lang="ts">
import { Icon } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { type Snippet, untrack } from 'svelte';
import { RECORD_SEARCH_QUERY_LENGTH } from '../../engine/record-search-contract.ts';
import { M } from '../../i18n/messages.js';
import type { recordSearchOptions } from '../ui/record-search.ts';

let {
  action,
  options,
  field,
  query,
  sort,
  persistent,
  clearHref,
  fields,
}: {
  action: string;
  options: ReturnType<typeof recordSearchOptions>;
  field: string;
  query: string;
  sort: string;
  persistent: Record<string, string>;
  clearHref: string;
  fields: Snippet;
} = $props();

const { t } = useI18n();
let selected = $state(untrack(() => field));
let value = $state(untrack(() => query));
let disclosure: HTMLDetailsElement;
let queryControl: HTMLInputElement | HTMLSelectElement | undefined = $state();
const selectedField = $derived(
  options.find((option) => option.name === selected),
);
const queryLabel = $derived(
  selectedField?.label ?? t(M['app_shell.record_search.query']),
);

function closeFields(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !disclosure.open) return;
  event.preventDefault();
  disclosure.open = false;
  queryControl?.focus();
}
</script>

<form
  method="GET"
  {action}
  class="smrt-app-shell__record-search"
  onsubmit={(event) => {
    if (!value.trim()) event.preventDefault();
  }}
>
  {#each Object.entries(persistent) as [name, setting] (name)}
    <input type="hidden" {name} value={setting} />
  {/each}
  {#if sort}
    <input type="hidden" name="sort" value={sort} />
  {/if}

  <div class="smrt-record-search__entry">
    <div class="smrt-record-search__group" class:smrt-record-search__group--choice={selectedField?.def.type === 'choice'}>
      {#key selected}
        {#if selectedField?.def.type === 'choice'}
          <select class="smrt-app-shell__input smrt-record-search__query" aria-label={queryLabel} name="q" required bind:value bind:this={queryControl}>
            <option value="">{t(M['app_shell.record_search.choose'])}</option>
            {#each selectedField.def.choices ?? [] as choice (choice)}
              <option value={choice}>{choice}</option>
            {/each}
          </select>
        {:else}
          <input
            class="smrt-app-shell__input smrt-record-search__query"
            aria-label={queryLabel}
            placeholder={queryLabel}
            title={queryLabel}
            type="search"
            name="q"
            maxlength={RECORD_SEARCH_QUERY_LENGTH}
            inputmode={selectedField?.def.type === 'integer' ? 'numeric' : 'search'}
            bind:value
            bind:this={queryControl}
            required
          />
        {/if}
      {/key}
      <button
        class="smrt-app-shell__btn smrt-record-search__icon smrt-record-search__submit"
        type="submit"
        disabled={!value.trim()}
        aria-label={t(M['app_shell.record_search.submit'])}
        title={t(M['app_shell.record_search.submit'])}
      >
        <Icon name="search" size={18} />
      </button>
    </div>
    {#if query}
      <a
        class="smrt-app-shell__btn smrt-record-search__icon"
        href={clearHref}
        aria-label={t(M['app_shell.record_search.clear'])}
        title={t(M['app_shell.record_search.clear'])}
      >
        <Icon name="close" size={18} />
      </a>
    {/if}
  </div>

  <details bind:this={disclosure}>
    <summary class="smrt-app-shell__btn" onkeydown={closeFields}>
      {t(M['app_shell.page.fields'])}
      <Icon name="chevron-down" size={16} />
    </summary>
    <div class="smrt-app-shell__card smrt-record-search__fields">
      {#if options.length > 1}
        <label>
          {t(M['app_shell.record_search.field'])}
          <select
            class="smrt-app-shell__input"
            name="searchField"
            value={selected}
            onkeydown={closeFields}
            onchange={(event) => {
              selected = event.currentTarget.value;
              value = selected === field ? query : '';
            }}
          >
            {#each options as option (option.name)}
              <option value={option.name}>{option.label}</option>
            {/each}
          </select>
        </label>
      {:else}
        <input type="hidden" name="searchField" value={selected} />
      {/if}
      {@render fields()}
    </div>
  </details>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__record-search {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: var(--smrt-spacing-sm);
    margin-block: var(--smrt-spacing-md);
  }

  .smrt-record-search__entry,
  .smrt-record-search__group {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-xs);
    min-inline-size: 0;
  }

  .smrt-record-search__entry {
    flex: 1 1 10rem;
  }

  .smrt-record-search__group {
    position: relative;
    flex: 1;
  }

  .smrt-record-search__query {
    min-inline-size: 0;
  }

  .smrt-record-search__group:not(.smrt-record-search__group--choice) .smrt-record-search__query {
    /* Keep the input and icon in separate hit areas as the toolbar narrows. */
    padding-inline-end: max(2.75rem, var(--smrt-control-height), var(--smrt-control-target-min));
    text-overflow: ellipsis;
  }

  .smrt-record-search__group:not(.smrt-record-search__group--choice) .smrt-record-search__submit {
    position: absolute;
    inset-inline-end: 0;
  }

  .smrt-record-search__icon {
    min-inline-size: max(2.75rem, var(--smrt-control-height), var(--smrt-control-target-min));
    padding-inline: var(--smrt-spacing-xs);
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .smrt-record-search__fields {
    position: absolute;
    z-index: 1;
    inset-inline-end: 0;
    box-sizing: border-box;
    inline-size: min(100%, 25rem);
    max-block-size: min(25rem, 50vh);
    overflow: auto;
    overflow-wrap: anywhere;
    margin-block-start: var(--smrt-spacing-xs);
  }

  .smrt-record-search__fields label {
    display: grid;
    gap: var(--smrt-spacing-xs);
  }
}

@layer smrt.theme {
  .smrt-record-search__group:not(.smrt-record-search__group--choice) .smrt-record-search__submit {
    border-color: transparent;
    background: transparent;
  }
}
</style>
