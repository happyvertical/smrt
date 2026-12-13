<script lang="ts" generics="T">
import type { Snippet } from 'svelte';
import type { AttentionItem } from '../index.js';

let {
  items,
  item,
  empty,
  label,
}: {
  items: readonly AttentionItem<T>[];
  item: Snippet<[AttentionItem<T>]>;
  empty?: Snippet;
  label?: string;
} = $props();
</script>

{#if items.length > 0}
  <ul data-smrt-component="AttentionQueue" aria-label={label}>
    {#each items as entry (entry.key)}
      <li>{@render item(entry)}</li>
    {/each}
  </ul>
{:else if empty}
  {@render empty()}
{/if}
