<script lang="ts">
import { M } from '#lib/i18n/strings.js';
import { usePlannerI18n } from '#lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import ConnectTools from '#lib/components/ConnectTools.svelte';
import RecipeHelp from '#lib/components/RecipeHelp.svelte';
import SectionIcons from '#lib/components/SectionIcons.svelte';
import { appHref } from '#lib/planner/app.svelte.ts';
import { getSection, recipeModels } from '#lib/recipes/index.ts';
import { recipeState } from '#lib/recipes/state.svelte.ts';
import type { PageProps } from './$types';

// `id` is the section id: a recipe id, or the group id of several recipes.
let { data }: PageProps = $props();

const section = $derived(getSection(data.id, i18n.t));
// Surfaces the app's options narrowed off are not listed; a model two recipes
// share (Product) is listed once.
const connect = $derived.by(() => {
  const seen = new Set<string>();
  return (section?.recipes ?? []).flatMap((recipe) =>
    recipeModels(recipe).flatMap(({ model }) => {
      if (seen.has(model.id)) return [];
      seen.add(model.id);
      return [recipeState.apply(model).model];
    }),
  );
});
</script>

<svelte:head>
  <title>{i18n.t(M["planner.route.recipe_help_title"], { section: section?.label ?? data.id })}</title>
</svelte:head>

{#if section}
  <main>
    <header>
      <div class="smrt-recipe-help-page__bar" data-smrt-part="actions">
        <p class="smrt-recipe-help-page__meta" data-smrt-part="meta">
          <a href={appHref('/')}>{i18n.t(M["planner.copy.planner_38581d"])}</a> /
          <a href={appHref(`/recipes/${section.id}/`)}>{i18n.t(M["planner.route.recipe_options"], { section: section.label })}</a> /
          <span aria-current="page">{i18n.t(M["planner.route.recipe_help"], { section: section.label })}</span>
        </p>
        <SectionIcons section={section.id} label={section.label} current="help" />
      </div>
      <h1>{i18n.t(M["planner.route.recipe_help"], { section: section.label })}</h1>
    </header>

    {#each section.recipes as recipe (recipe.id)}
      <RecipeHelp {recipe} titled={section.recipes.length > 1} />
    {/each}

    <ConnectTools models={connect} />
  </main>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main {
    display: grid;
    gap: var(--smrt-spacing-6);
    width: min(100%, 72rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6);
  }
  header {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  .smrt-recipe-help-page__bar {
    display: flex;
    align-items: center;
  }
  h1,
  p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-recipe-help-page__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
