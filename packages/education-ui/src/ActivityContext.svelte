<script lang="ts">
import type { ActivityPaperProps } from './activity-ui-types.js';

let {
  definition,
  renderAsset,
}: Pick<ActivityPaperProps, 'definition' | 'renderAsset'> = $props();
</script>

{#if definition.context?.text}
  <p data-smrt-part="passage">{definition.context.text}</p>
{/if}
{#if definition.context?.figure}
  {@const figure = definition.context.figure}
  {#if renderAsset}
    {@render renderAsset(figure)}
  {:else}
    <p>{figure.alt}</p>
  {/if}
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-part="passage"] {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
</style>
