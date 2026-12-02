<script lang="ts">
import {
  presentPackageDescription,
  presentPackageLabel,
} from '../i18n/packages.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { humanize } from '../data/format.ts';
import { appHref } from '../planner/app.svelte.ts';
import {
  getRecipe,
  navPath,
  recipeModels,
  recipeNav,
  recipePackage,
  sectionId,
} from '../recipes/index.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import type { Recipe } from '../recipes/types.ts';
import ModelOptions from './ModelOptions.svelte';

interface RecipeOptionsProps {
  recipe: Recipe;
  /** Show the recipe's own heading: set when the page lists several recipes. */
  titled?: boolean;
}

let { recipe, titled = false }: RecipeOptionsProps = $props();

// Under the page's h1: a titled recipe is an h2 with its parts at h3, an
// untitled one has its parts at h2.
const part = $derived(titled ? 'h3' : 'h2');
const added = $derived(recipeState.has(recipe.id));
const neededBy = $derived(recipeState.requiredBy(recipe.id));
const models = $derived(recipeModels(recipe));
const label = (id: string) => getRecipe(id, i18n.t)?.label ?? id;
const requiredHref = (id: string) => {
  const required = getRecipe(id, i18n.t);
  return appHref(`/recipes/${required ? sectionId(required) : id}/`);
};
</script>

<section class="smrt-recipe-options__root" aria-label={recipe.label} data-smrt-component="RecipeOptions">
  <header>
    {#if titled}<h2>{recipe.label}</h2>{/if}
    <p>{recipe.summary}</p>
    <p class="smrt-recipe-options__meta" data-smrt-part="meta">
      <code>{recipe.id}</code> {i18n.t(M["planner.copy.from_6c534b"])}
      {recipePackage(recipe) ? presentPackageLabel(recipePackage(recipe)?.id ?? '', i18n) : i18n.t(M["planner.copy.unknown_package_0d5a06"])}
    </p>
    {#if recipe.requires.length}
      <p class="smrt-recipe-options__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.needs_771ff6"])}
        {#each recipe.requires as required, i (required)}
          {#if i > 0},
          {/if}<a href={requiredHref(required)}>{label(required)}</a>
        {/each}
      </p>
    {/if}
    <div class="smrt-recipe-options__actions" data-smrt-part="actions">
      <button
        type="button"
        class:smrt-recipe-options__secondary={added}
        data-smrt-part="action"
        disabled={neededBy.length > 0}
        onclick={() =>
          added ? recipeState.remove(recipe.id) : recipeState.add(recipe.id)}
      >
        {neededBy.length
          ? i18n.t(M["planner.copy.remove_value1_needed_by_value2_8a75a4"], { value1: recipe.label, value2: neededBy.map(label).join(', ') })
          : added
            ? i18n.t(M["planner.copy.remove_value1_from_my_app_d7d92b"], { value1: recipe.label })
            : i18n.t(M["planner.copy.add_value1_to_my_app_d200c3"], { value1: recipe.label })}
      </button>
    </div>
  </header>

  <div class="smrt-recipe-options__adds" data-smrt-part="list">
    <svelte:element this={part}>{i18n.t(M["planner.copy.what_it_adds_032f23"])}</svelte:element>
    <ul>
      {#each recipeNav(recipe,i18n.t) as entry (entry.model.id)}
        <li>
          {#if added}
            <a href={appHref(navPath(entry))}>{entry.label}</a>
          {:else}
            {entry.label}
          {/if}
          <span class="smrt-recipe-options__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.list_create_edit_and_delete_views_for_055f7c"])} {entry.model.name}</span>
        </li>
      {/each}
    </ul>
  </div>

  {#if added}
    <div class="smrt-recipe-options__options" data-smrt-part="panel">
      <svelte:element this={part}>{i18n.t(M["planner.copy.options_d0db8b"])}</svelte:element>
      <p class="smrt-recipe-options__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.generated_from_the_parameters_9393b5"])} {recipe.label}{i18n.t(M["planner.copy.s_models_declare_saving_writes_field_policies_held_in_m_bd6f74"])}
      </p>
      {#each models as { model } (model.id)}
        <ModelOptions
          {model}
          hints={recipe.options?.[model.id]}
          headingLevel={titled ? 4 : 3}
        />
      {/each}
    </div>
  {:else}
    <p class="smrt-recipe-options__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.add_this_recipe_to_set_its_options_68c693"])}</p>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-recipe-options__root,
  header,
  .smrt-recipe-options__adds,
  .smrt-recipe-options__options {
    display: grid;
    gap: var(--smrt-spacing-3);
    justify-items: start;
  }
  .smrt-recipe-options__options {
    justify-items: stretch;
  }
  h2,
  h3,
  p,
  .smrt-recipe-options__adds > :first-child,
  .smrt-recipe-options__options > :first-child {
    margin: 0;
  }
  ul {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin: 0;
    padding-left: var(--smrt-spacing-5);
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
  button:disabled {
    cursor: not-allowed;
  }
}

@layer smrt.theme {
  .smrt-recipe-options__meta {
    color: var(--smrt-color-on-surface-variant);
  }
  button {
    border: 0;
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    font: inherit;
  }
  button.smrt-recipe-options__secondary {
    border: var(--smrt-control-border);
    background: transparent;
    color: var(--smrt-color-on-surface);
  }
  /* Decorative dimming of a disabled control; forced colours express it as
  GrayText instead, so the dimming is dropped there. */
  button:disabled {
    opacity: 0.6;
  }
  /* Forced colours: a disabled button reads as GrayText, not by opacity. */
  @media (forced-colors: active) {
    button:disabled {
      border-color: GrayText;
      color: GrayText;
      opacity: 1;
    }
  }
}

</style>
