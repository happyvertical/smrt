<script lang="ts">
import { localizePlannerRecipe } from '../i18n/recipes.js';
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
const recipes = $derived(
  authoredRecipes.map((recipe) => localizePlannerRecipe(recipe, i18n.t)),
);
const recipesById = $derived(
  new Map(recipes.map((recipe) => [recipe.id, recipe])),
);

import { Disclosure } from '@happyvertical/smrt-ui';
import { SearchInput, ToggleButton } from '@happyvertical/smrt-ui/forms';
import { catalog } from '../catalog/index.ts';
import {
  alsoAdds,
  buildFeatureCards,
  cardsByGroup,
  featureGroups,
  filterFeatureCards,
} from '../features/catalogue.ts';
import { plannerCount } from '../i18n/count.js';
import { recipes as authoredRecipes, getRecipe } from '../recipes/index.ts';
import { removalBlockers } from '../recipes/resolve.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import FeatureCard from './FeatureCard.svelte';
import RecordFeatures from './RecordFeatures.svelte';

const all = $derived(
  buildFeatureCards(
    recipes,
    catalog.packages,
    i18n.t,
    i18n.locale,
    i18n.hasMessage,
  ),
);
const groups = $derived(featureGroups(all));

let query = $state('');
let groupId = $state<string | null>(null);
let notice = $state<PlannerDisplayMessage>('');

const results = $derived(filterFeatureCards(all, query, groupId, i18n.stock));
const sections = $derived(cardsByGroup(results));

const label = (id: string) => recipesById.get(id)?.label ?? id;

// Switching never navigates: the feature joins the cookbook whenever the
// visitor likes, with what it requires, and the status line says what changed.
function toggle(id: string, on: boolean) {
  const before = new Set(recipeState.ids);
  if (on) recipeState.add(id);
  else recipeState.remove(id);
  const after = new Set(recipeState.ids);
  const added = recipeState.ids.filter((other) => !before.has(other));
  const removed = [...before].filter((other) => !after.has(other));
  notice = {
    present: (t) => {
      const captions = (ids: string[]) =>
        ids.map((id) => getRecipe(id, t)?.label ?? id).join(', ');
      return [
        added.length
          ? t(M['planner.copy.added_value1_069f3d'], {
              value1: captions(added),
            })
          : '',
        removed.length
          ? t(M['planner.copy.removed_value1_fa1912'], {
              value1: captions(removed),
            })
          : '',
      ]
        .filter(Boolean)
        .join(' ');
    },
  };
}
</script>

<div class="smrt-features-panel__root" data-smrt-component="FeaturesPanel">
  <p class="smrt-features-panel__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.everything_s_m_r_t_can_add_to_your_app_switch_a_feature_fdb623"])}
  </p>

  <SearchInput
    value={query}
    onsearch={(next) => {
      query = next;
    }}
    label={i18n.t(M["planner.copy.search_features_553524"])}
    placeholder={i18n.t(M["planner.copy.search_features_553524"])}
    debounceMs={0}
  />

  {#if groups.length > 1}
    <div class="smrt-features-panel__chips" data-smrt-part="list" role="group" aria-label={i18n.t(M["planner.copy.browse_by_group_45aa89"])}>
      <ToggleButton pressed={groupId === null} onclick={() => (groupId = null)}>
        {i18n.t(M["planner.copy.all_a52ace"])}
      </ToggleButton>
      {#each groups as group (group.id)}
        <ToggleButton
          pressed={groupId === group.id}
          onclick={() => (groupId = groupId === group.id ? null : group.id)}
        >
          {group.label}
        </ToggleButton>
      {/each}
    </div>
  {/if}

  <p class="smrt-features-panel__count" data-smrt-part="count" aria-live="polite">
    {plannerCount(results.length, 'features', i18n.locale, i18n.t)}
  </p>

  {#each sections as section (section.group.id)}
    <section aria-labelledby={`group-${section.group.id}`}>
      <h2 id={`group-${section.group.id}`}>{section.group.label}</h2>
      {#if section.group.summary}
        <p class="smrt-features-panel__meta" data-smrt-part="meta">{section.group.summary}</p>
      {/if}
      <ul class="smrt-features-panel__cards" data-smrt-part="list" aria-label={i18n.t(M["planner.copy.value1_features_3043eb"], { value1: section.group.label })}>
        {#each section.cards as card (card.id)}
          <FeatureCard
            {card}
            on={recipeState.has(card.id)}
            lockedBy={removalBlockers([card.id], recipeState.ids, recipesById).map(label)}
            alsoAdds={alsoAdds(card.id, recipeState.ids, recipesById).map(label)}
            onchange={(on) => toggle(card.id, on)}
          />
        {/each}
      </ul>
    </section>
  {:else}
    <p class="smrt-features-panel__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.no_features_match_query_a92b3d"], { query })}</p>
  {/each}
  <p class="smrt-features-panel__notice smrt-features-panel__meta" data-smrt-part="status" role="status" aria-live="polite">{i18n.message(notice)}</p>

  <Disclosure title={i18n.t(M["planner.copy.single_records_f9f60b"])}>
    <RecordFeatures />
  </Disclosure>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-features-panel__root {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  h2,
  p {
    margin: 0;
  }
  section {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-features-panel__notice:empty {
    display: none;
  }
  .smrt-features-panel__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-features-panel__cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
}

@layer smrt.theme {
  .smrt-features-panel__meta,
  .smrt-features-panel__count {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-features-panel__count {
    font-size: var(--smrt-typography-body-medium-size);
  }
}

</style>
