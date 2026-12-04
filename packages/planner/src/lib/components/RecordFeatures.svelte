<script lang="ts">
import { presentModelLabel } from '../i18n/models.js';
import { presentPackageLabel } from '../i18n/packages.js';
import { localizePlannerRecipe } from '../i18n/recipes.js';
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { captionMessages } from '../i18n/strings.captions.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
const recipes = $derived(
  authoredRecipes.map((recipe) => localizePlannerRecipe(recipe, i18n.t)),
);

// Material Design Icons "storage" (Apache-2.0,
// https://github.com/google/material-design-icons); smrt-ui's Icon fills its path.
import { Icon } from '@happyvertical/smrt-ui';
import {
  SearchInput,
  Switch,
  ToggleButton,
} from '@happyvertical/smrt-ui/forms';
import { flip } from 'svelte/animate';
import { catalog, getModelByQualifiedName } from '../catalog/index.ts';
import { plannerCount } from '../i18n/count.js';
import { motionDuration } from '../motion/tokens.ts';
import { appHref } from '../planner/app.svelte.ts';
import {
  type FeatureEntry,
  featureEntries,
  featurePackages,
  featureSummary,
  filterFeatures,
  visibleFeatures,
} from '../recipes/features.ts';
import { recipes as authoredRecipes } from '../recipes/index.ts';
import { recipeState } from '../recipes/state.svelte.ts';

const DATABASE =
  'M12 3C7.58 3 4 4.79 4 7v10c0 2.21 3.59 4 8 4s8-1.79 8-4V7c0-2.21-3.58-4-8-4zm6 14c0 .5-2.13 2-6 2s-6-1.5-6-2v-2.23c1.61.78 3.72 1.23 6 1.23s4.39-.45 6-1.23V17zm0-4.55c-1.3.95-3.58 1.55-6 1.55s-4.7-.6-6-1.55V9.64c1.47.83 3.61 1.36 6 1.36s4.53-.53 6-1.36v2.81zM12 9C8.13 9 6 7.5 6 7s2.13-2 6-2 6 1.5 6 2-2.13 2-6 2z';

const all = $derived(featureEntries(catalog, recipes, i18n));

let query = $state('');
let packageId = $state<string | null>(null);
let showAll = $state(false);
let notice = $state<PlannerDisplayMessage>('');

// Chips offer only packages that have a result for the current search.
const pool = $derived(visibleFeatures(all, showAll));
const chips = $derived(featurePackages(filterFeatures(pool, query)));
const active = $derived(
  packageId && chips.includes(packageId) ? packageId : null,
);
const results = $derived(filterFeatures(pool, query, active));
// Plumbing the current search and package filter would match, now hidden.
const hidden = $derived(
  showAll ? 0 : filterFeatures(all, query, active).length - results.length,
);

// Switching never navigates: the feature joins the menu whenever the visitor
// likes, and the status line announces what changed.
function toggle(entry: FeatureEntry, on: boolean) {
  if (on) recipeState.addFeature(entry.id);
  else recipeState.removeFeature(entry.id);
  const id = entry.id;
  const key = on
    ? M['planner.copy.added_value1_to_the_menu_3a9dd1']
    : M['planner.copy.removed_value1_from_the_menu_bdc79b'];
  notice = {
    present: (t) => {
      const model = getModelByQualifiedName(id)?.model;
      return t(key, { value1: model ? presentModelLabel(model, i18n) : id });
    },
  };
}
</script>

<div class="smrt-record-features__root" data-smrt-component="RecordFeatures">
  <p class="smrt-record-features__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.models_no_recipe_covers_add_one_to_give_it_a_list_and_a_a131b9"])}
  </p>

  <SearchInput
    value={query}
    onsearch={(next) => {
      query = next;
    }}
    label={i18n.t(M["planner.copy.search_features_553524"])}
    placeholder={i18n.t(M["planner.copy.search_models_packages_and_fields_64eab2"])}
    debounceMs={0}
  />

  {#if chips.length > 1}
    <div class="smrt-record-features__chips" role="group" aria-label={i18n.t(M["planner.copy.filter_by_package_07316a"])} data-smrt-part="list">
      <ToggleButton pressed={active === null} onclick={() => (packageId = null)}>
        {i18n.t(M["planner.copy.all_a52ace"])}
      </ToggleButton>
      {#each chips as id (id)}
        <ToggleButton
          pressed={active === id}
          onclick={() => (packageId = active === id ? null : id)}
        >
          {presentPackageLabel(id, i18n)}
        </ToggleButton>
      {/each}
    </div>
  {/if}

  <div class="smrt-record-features__bar" data-smrt-part="actions">
    <h2 class="smrt-record-features__count" data-smrt-part="count">
      {plannerCount(results.length, 'features', i18n.locale, i18n.t)}{hidden
        ? hidden === 1
          ? i18n.t(captionMessages["planner.captions.hidden_one"], { count: hidden })
          : i18n.t(M["planner.copy.value1_hidden_7ef88a"], { value1: hidden })
        : ''}
    </h2>
    <Switch
      checked={showAll}
      label={i18n.t(M["planner.copy.show_all_2150d8"])}
      onchange={(event) => {
        showAll = event.currentTarget.checked;
      }}
    />
  </div>

  {#if results.length}
    <ul class="smrt-record-features__rows" aria-label={i18n.t(M["planner.copy.features_5697d0"])} data-smrt-part="list">
      {#each results as entry (entry.id)}
        {@const on = recipeState.hasFeature(entry.id)}
        <li class:smrt-record-features__selected={on} animate:flip={{ duration: motionDuration('medium2', 300) }} data-smrt-part="row">
          <span class="smrt-record-features__icon" aria-hidden="true" data-smrt-part="icon"><Icon path={DATABASE} size={22} /></span>
          <div class="smrt-record-features__text" data-smrt-part="body">
            <span class="smrt-record-features__name" data-smrt-part="title">
              <a href={appHref(`/packages/${entry.packageId}/`)}>{entry.label}</a>
              {#if entry.plumbing}<span class="smrt-record-features__tag" data-smrt-part="badge">{i18n.t(M["planner.copy.plumbing_864b24"])}</span>{/if}
            </span>
            <span class="smrt-record-features__meta" data-smrt-part="meta">{featureSummary(entry, i18n.t, i18n.locale, i18n.hasMessage)}</span>
            {#if entry.includes.length}
              <span class="smrt-record-features__includes" data-smrt-part="meta">+ {entry.includes.join(', ')}</span>
            {/if}
          </div>
          <Switch
            checked={on}
            aria-label={i18n.t(M["planner.copy.value1_value2_feature_25e479"], { value1: on ? i18n.t(M["planner.copy.remove_c3812f"]) : i18n.t(M["planner.copy.add_9fd728"]), value2: entry.label })}
            onchange={(event) => toggle(entry, event.currentTarget.checked)}
          />
        </li>
      {/each}
    </ul>
  {:else}
    <p class="smrt-record-features__empty" data-smrt-part="empty">{i18n.t(M["planner.copy.no_features_match_0558dd"])}{query}".</p>
  {/if}
  <p class="smrt-record-features__notice" role="status" aria-live="polite" data-smrt-part="status">{i18n.message(notice)}</p>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-record-features__root {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  h2,
  p {
    margin: 0;
  }
  .smrt-record-features__notice:empty {
    display: none;
  }
  .smrt-record-features__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-record-features__rows {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: hidden;
  }
  .smrt-record-features__rows li {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
  }
  .smrt-record-features__icon {
    display: inline-flex;
  }
  .smrt-record-features__text {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .smrt-record-features__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
  }
  .smrt-record-features__name {
    display: flex;
    align-items: baseline;
    gap: var(--smrt-spacing-2);
  }
  .smrt-record-features__tag {
    padding: 0 var(--smrt-spacing-2);
  }
  .smrt-record-features__text a {
    width: fit-content;
  }
  .smrt-record-features__text .smrt-record-features__meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-record-features__meta,
  .smrt-record-features__notice,
  .smrt-record-features__empty,
  .smrt-record-features__count {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-record-features__count {
    font-size: var(--smrt-typography-body-medium-size);
    font-weight: 400;
  }
  .smrt-record-features__rows {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  .smrt-record-features__rows li + li {
    border-top: var(--smrt-hairline);
  }
  .smrt-record-features__rows li.smrt-record-features__selected {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-selected) * 100%), transparent);
  }
  .smrt-record-features__includes {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-record-features__icon {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-record-features__tag {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-small-size);
  }
  .smrt-record-features__text a {
    color: var(--smrt-color-on-surface);
    font-weight: 500;
  }
  /* Forced colours: the selected tint is dropped, so a switched-on row gets a
  Highlight frame. */
  @media (forced-colors: active) {
    .smrt-record-features__rows li.smrt-record-features__selected {
      outline: 0.125rem solid Highlight;
      outline-offset: -0.125rem;
    }
  }
}

</style>
