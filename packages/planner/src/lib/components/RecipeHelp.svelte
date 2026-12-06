<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { renderHelp } from '../recipes/help.ts';
import { helpModels } from '../recipes/index.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import type { Recipe } from '../recipes/types.ts';
import HelpView from './HelpView.svelte';

interface RecipeHelpProps {
  recipe: Recipe;
  /** Show the recipe's own heading: set when the page lists several recipes. */
  titled?: boolean;
}

let { recipe, titled = false }: RecipeHelpProps = $props();

const applied = $derived(helpModels(recipe, recipeState.rows, i18n));
// Re-rendered whenever the app's options change.
const rendered = $derived(
  recipe.help ? renderHelp(recipe.help, applied) : undefined,
);
</script>

<section aria-label={recipe.label} data-smrt-component="RecipeHelp">
  {#if titled}
    <h2 id={`help-${recipe.id}`}>{recipe.label}</h2>
    <p class="smrt-recipe-help__meta" data-smrt-part="meta">{recipe.summary}</p>
  {/if}
  {#if rendered}
    <HelpView
      blocks={rendered.blocks}
      glossary={rendered.glossary}
      idPrefix={`${recipe.id}-`}
      startLevel={titled ? 3 : 2}
    />
  {:else}
    <p>{i18n.t(M["planner.copy.there_is_no_help_for_04baf8"])} {recipe.label} {i18n.t(M["planner.copy.yet_f55f49"])}</p>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  section {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  h2,
  p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-recipe-help__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
