<script lang="ts">
import type { AttentionItem } from '../index.js';
import {
  AttentionCount,
  AttentionItemCard,
  AttentionQueue,
} from '../svelte/index.js';

let { items }: { items: AttentionItem<{ prompt: string }>[] } = $props();
</script>

<AttentionCount count={items.length} />
<AttentionQueue {items} label="Questions">
  {#snippet item(entry)}
    <AttentionItemCard item={entry}>
      <p>{entry.data.prompt}</p>
    </AttentionItemCard>
  {/snippet}
  {#snippet empty()}
    <p>No questions.</p>
  {/snippet}
</AttentionQueue>
