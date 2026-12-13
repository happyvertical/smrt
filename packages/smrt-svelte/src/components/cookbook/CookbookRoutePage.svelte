<!--
  The `route` surface of one navigation entry, for entry pages that have no
  record definition to give `RecipeScreens` (a recipe whose models have no
  generated API). Must be inside `CookbookApp`.
-->
<script lang="ts">
import type { Snippet } from 'svelte';
import CookbookSurface from './CookbookSurface.svelte';
import { tryGetCookbookContext } from './context.js';

export interface Props {
  /** Layout item id, `item:<package>:<Model>[:<key>]`. */
  entryId: string;
  /** Props for the surface component. */
  props?: Record<string, unknown>;
  /** Drawn when the entry declares no route surface, or it cannot load. */
  fallback?: Snippet;
}

const { entryId, props, fallback }: Props = $props();
const context = tryGetCookbookContext();
const surface = $derived.by(() => {
  const entry = context?.shell.entries.get(entryId);
  return (
    entry &&
    context?.shell.routes.find(
      (route) => route.recipeId === entry.recipeId && route.path === entry.path,
    )
  );
});
</script>

{#if surface}
  {#key surface.export}
    <CookbookSurface reference={surface.export} {props} {fallback} />
  {/key}
{:else}
  {@render fallback?.()}
{/if}
