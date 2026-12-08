<script lang="ts" generics="T">
import type { Snippet } from 'svelte';
import type { AttentionItem } from '../index.js';

let { item, children }: { item: AttentionItem<T>; children?: Snippet } =
  $props();
</script>

<article data-smrt-component="AttentionItemCard">
  <h3>
    {#if item.href}
      <a href={item.href}>{item.title}</a>
    {:else}
      {item.title}
    {/if}
  </h3>
  {@render children?.()}
</article>
