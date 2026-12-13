<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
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
}: {
  action: string;
  options: ReturnType<typeof recordSearchOptions>;
  field: string;
  query: string;
  sort: string;
  persistent: Record<string, string>;
  clearHref: string;
} = $props();

const { t } = useI18n();
let selected = $state(untrack(() => field));
const selectedField = $derived(
  options.find((option) => option.name === selected),
);
</script>

<form method="GET" {action} class="smrt-app-shell__record-search">
  {#each Object.entries(persistent) as [name, value] (name)}
    <input type="hidden" {name} {value} />
  {/each}
  {#if sort}
    <input type="hidden" name="sort" value={sort} />
  {/if}
  <label>
    {t(M['app_shell.record_search.field'])}
    <select name="searchField" bind:value={selected}>
      {#each options as option (option.name)}
        <option value={option.name}>{option.label}</option>
      {/each}
    </select>
  </label>
  {#key selected}
    <label>
      {t(M['app_shell.record_search.query'])}
      {#if selectedField?.def.type === 'choice'}
        <select name="q" required value={selected === field ? query : ''}>
          <option value="">{t(M['app_shell.record_search.choose'])}</option>
          {#each selectedField.def.choices ?? [] as choice (choice)}
            <option value={choice}>{choice}</option>
          {/each}
        </select>
      {:else}
        <input
          type="search"
          name="q"
          maxlength={RECORD_SEARCH_QUERY_LENGTH}
          inputmode={selectedField?.def.type === 'integer' ? 'numeric' : 'search'}
          value={selected === field ? query : ''}
          required
        />
      {/if}
    </label>
  {/key}
  <Button type="submit">{t(M['app_shell.record_search.submit'])}</Button>
  {#if query}
    <Button href={clearHref} variant="secondary">{t(M['app_shell.record_search.clear'])}</Button>
  {/if}
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__record-search {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--smrt-spacing-sm);
    margin-block: var(--smrt-spacing-md);
  }
  label {
    display: grid;
    gap: var(--smrt-spacing-xs);
  }
}
</style>
