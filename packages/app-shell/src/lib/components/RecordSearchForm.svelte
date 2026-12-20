<script lang="ts">
import { Button, Icon } from '@happyvertical/smrt-ui';
import { Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { type Snippet, untrack } from 'svelte';
import { goto } from '$app/navigation';
import {
  hasRecordSearchQuery,
  RECORD_SEARCH_QUERY_LENGTH,
} from '../../engine/record-search-contract.ts';
import { M } from '../../i18n/messages.js';
import {
  recordSearchHref,
  type recordSearchOptions,
} from '../ui/record-search.ts';

let {
  action,
  options,
  field,
  query,
  sort,
  persistent,
  clearHref,
  tools,
  fieldMenu = false,
}: {
  action: string;
  options: ReturnType<typeof recordSearchOptions>;
  field: string;
  query: string;
  sort: string;
  persistent: Record<string, string>;
  clearHref: string;
  tools?: Snippet<[Snippet?]>;
  fieldMenu?: boolean;
} = $props();

const { t } = useI18n();
let selected = $state(untrack(() => field));
let value = $state(untrack(() => query));
let inputWidth = $state(0);
const selectedField = $derived(
  options.find((option) => option.name === selected),
);
const searchLabel = $derived(
  selectedField
    ? t(M['app_shell.record_search.by_field'], { field: selectedField.label })
    : t(M['app_shell.record_search.query']),
);

function submitChoice(event: SubmitEvent) {
  if (selectedField?.def.type !== 'choice') return;
  // Native GET forms normalize line endings. A declared choice must keep its
  // exact value, including a lone LF or CR, when encoded into the URL.
  event.preventDefault();
  void goto(
    recordSearchHref(action, persistent, {
      searchField: selected,
      q: value,
      sort: sort || null,
    }),
  );
}

function measureInputWidth(node: HTMLElement) {
  const measure = () => {
    inputWidth = node.clientWidth;
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return { destroy: () => observer.disconnect() };
}
</script>

{#snippet fieldPicker()}
  <Select
    class="record-search__field"
    aria-label={t(M['app_shell.record_search.field'])}
    name={fieldMenu ? undefined : 'searchField'}
    value={selected}
    onchange={(event) => {
      selected = event.currentTarget.value;
      value = selected === field ? query : '';
    }}
  >
    {#each options as option (option.name)}
      <option value={option.name}>{option.label}</option>
    {/each}
  </Select>
{/snippet}

<form method="GET" {action} onsubmit={submitChoice} class="smrt-app-shell__record-search">
  {#each Object.entries(persistent) as [name, value] (name)}
    <input type="hidden" {name} {value} />
  {/each}
  {#if sort}
    <input type="hidden" name="sort" value={sort} />
  {/if}
  {#if fieldMenu}
    <input type="hidden" name="searchField" value={selected} />
  {:else}
    {@render fieldPicker()}
  {/if}
  <div class="smrt-app-shell__record-search__entry">
    <div class="smrt-app-shell__record-search__input-group" use:measureInputWidth data-integrated={selectedField?.def.type !== 'choice' || undefined}>
      {#key selected}
        {#if selectedField?.def.type === 'choice'}
          <Select
            class="record-search__query"
            aria-label={t(M['app_shell.record_search.query'])}
            name="q"
            required
            bind:value
          >
            <option value="">{t(M['app_shell.record_search.choose'])}</option>
            {#each selectedField.def.choices ?? [] as choice (choice)}
              <option value={choice}>{choice}</option>
            {/each}
          </Select>
        {:else}
          <Input
            class="record-search__query"
            aria-label={searchLabel}
            placeholder={inputWidth < 280 ? (selectedField?.label ?? searchLabel) : searchLabel}
            title={searchLabel}
            type="search"
            name="q"
            maxlength={RECORD_SEARCH_QUERY_LENGTH}
            inputmode={selectedField?.def.type === 'integer' ? 'numeric' : 'search'}
            bind:value
            required
          />
        {/if}
      {/key}
      <Button
        type="submit"
        variant="ghost"
        disabled={!hasRecordSearchQuery(selectedField?.def, value)}
        aria-label={t(M['app_shell.record_search.submit'])}
        title={t(M['app_shell.record_search.submit'])}
        class="smrt-app-shell__record-search__submit"
      >
        <Icon name="search" size={18} />
      </Button>
    </div>
    {#if query}
      <Button
        href={clearHref}
        variant="secondary"
        aria-label={t(M['app_shell.record_search.clear'])}
        title={t(M['app_shell.record_search.clear'])}
      >
        <Icon name="close" size={18} />
      </Button>
    {/if}
  </div>
  {@render tools?.(fieldMenu && options.length > 1 ? fieldPicker : undefined)}
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__record-search {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm);
    min-inline-size: 0;
  }

  .smrt-app-shell__record-search :global(.record-search__field) {
    flex: 1 1 8rem;
    inline-size: auto;
    min-inline-size: min(8rem, 100%);
    max-inline-size: 100%;
  }

  .smrt-app-shell__record-search__entry {
    display: flex;
    align-items: center;
    flex: 3 1 10rem;
    gap: var(--smrt-spacing-xs);
    min-inline-size: 0;
  }

  .smrt-app-shell__record-search__input-group {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1 1 auto;
    gap: var(--smrt-spacing-xs);
    min-inline-size: 0;
  }

  .smrt-app-shell__record-search__input-group[data-integrated] :global(.smrt-app-shell__record-search__submit) {
    position: absolute;
    inset-inline-end: 0;
    min-inline-size: max(var(--smrt-control-height), var(--smrt-control-target-min));
    padding-inline: var(--smrt-spacing-xs);
  }

  .smrt-app-shell__record-search__input-group[data-integrated] :global(.record-search__query) {
    padding-inline-end: calc(max(var(--smrt-control-height), var(--smrt-control-target-min)) + var(--smrt-spacing-xs));
  }

  .smrt-app-shell__record-search :global(.record-search__query) {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

}
@layer smrt.theme {
  .smrt-app-shell__record-search :global(.smrt-app-shell__record-search__submit:disabled) {
    opacity: 1;
    color: var(--smrt-color-on-surface-variant);
  }
}
</style>
