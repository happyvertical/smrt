<script lang="ts" generics="T">
import type { Snippet } from 'svelte';
import type { AttentionItem } from '../index.js';
import { isLocalHref } from '../local-href.js';

let { item, children }: { item: AttentionItem<T>; children?: Snippet } =
  $props();
let href = $derived.by(() => {
  const value = item.href;
  return isLocalHref(value) ? value : undefined;
});
</script>

<article data-smrt-component="AttentionItemCard">
  <h3>
    {#if href}
      <a href={href}>{item.title}</a>
    {:else}
      {item.title}
    {/if}
  </h3>
  {@render children?.()}
</article>
