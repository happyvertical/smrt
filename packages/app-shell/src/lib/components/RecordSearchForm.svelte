<script lang="ts">
import { Button, Icon } from '@happyvertical/smrt-ui';
import { Input, Select } from '@happyvertical/smrt-ui/forms';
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
  tools,
  compact = false,
}: {
  action: string;
  options: ReturnType<typeof recordSearchOptions>;
  field: string;
  query: string;
  sort: string;
  persistent: Record<string, string>;
  clearHref: string;
  tools?: Snippet<[Snippet?]>;
  compact?: boolean;
} = $props();

const { t } = useI18n();
let selected = $state(untrack(() => field));
const selectedField = $derived(
  options.find((option) => option.name === selected),
);
</script>

{#snippet fieldPicker()}
  <Select
    class="record-search__field"
    aria-label={t(M['app_shell.record_search.field'])}
    name={compact ? undefined : 'searchField'}
    bind:value={selected}
  >
    {#each options as option (option.name)}
      <option value={option.name}>{option.label}</option>
    {/each}
  </Select>
{/snippet}

<form method="GET" {action} class="smrt-app-shell__record-search" class:smrt-app-shell__record-search--compact={compact}>
  {#each Object.entries(persistent) as [name, value] (name)}
    <input type="hidden" {name} {value} />
  {/each}
  {#if sort}
    <input type="hidden" name="sort" value={sort} />
  {/if}
  {#if compact}
    <input type="hidden" name="searchField" value={selected} />
  {:else}
    {@render fieldPicker()}
  {/if}
  <div class="smrt-app-shell__record-search__entry">
    <div class="smrt-app-shell__record-search__input-group" data-integrated={compact && selectedField?.def.type !== 'choice' || undefined}>
      {#key selected}
        {#if selectedField?.def.type === 'choice'}
          <Select
            class="record-search__query"
            aria-label={t(M['app_shell.record_search.query'])}
            name="q"
            required
            value={selected === field ? query : ''}
          >
            <option value="">{t(M['app_shell.record_search.choose'])}</option>
            {#each selectedField.def.choices ?? [] as choice (choice)}
              <option value={choice}>{choice}</option>
            {/each}
          </Select>
        {:else}
          <Input
            class="record-search__query"
            aria-label={compact && selectedField
              ? t(M['app_shell.record_search.by_field'], { field: selectedField.label })
              : t(M['app_shell.record_search.query'])}
            placeholder={compact && selectedField
              ? t(M['app_shell.record_search.by_field'], { field: selectedField.label })
              : t(M['app_shell.record_search.query'])}
            type="search"
            name="q"
            maxlength={RECORD_SEARCH_QUERY_LENGTH}
            inputmode={selectedField?.def.type === 'integer' ? 'numeric' : 'search'}
            value={selected === field ? query : ''}
            required
          />
        {/if}
      {/key}
      <Button
        type="submit"
        variant={compact ? 'ghost' : 'primary'}
        aria-label={t(M['app_shell.record_search.submit'])}
        title={t(M['app_shell.record_search.submit'])}
        class="smrt-app-shell__record-search__submit"
      >
        <Icon name="search" size={18} />
        {#if !compact}{t(M['app_shell.record_search.submit'])}{/if}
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
  {@render tools?.(compact && options.length > 1 ? fieldPicker : undefined)}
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
    flex: 3 1 13rem;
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
    min-inline-size: 2.5rem;
  }

  .smrt-app-shell__record-search__input-group[data-integrated] :global(.record-search__query) {
    padding-inline-end: 2.75rem;
  }

  .smrt-app-shell__record-search :global(.record-search__query) {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .smrt-app-shell__record-search--compact .smrt-app-shell__record-search__entry {
    flex-basis: 11rem;
  }
}
</style>
