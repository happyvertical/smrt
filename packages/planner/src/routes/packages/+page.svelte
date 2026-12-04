<script lang="ts">
import {
  presentPackageDescription,
  presentPackageLabel,
} from '#lib/i18n/packages.js';
import type { PlannerDisplayMessage } from '../../lib/i18n/stock.js';
import { M } from '../../lib/i18n/strings.js';
import { usePlannerI18n } from '../../lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { Switch } from '@happyvertical/smrt-ui/forms';
import { flip } from 'svelte/animate';
import {
  catalog,
  exposedModels,
  searchPackages,
  surfaceCount,
} from '#lib/catalog/index.ts';
import { motionDuration } from '#lib/motion/tokens.ts';
import { appHref } from '#lib/planner/app.svelte.ts';
import { selection } from '#lib/planner/selection.svelte.ts';

let query = $state('');
let notice = $state<PlannerDisplayMessage>('');

const results = $derived(searchPackages(catalog.packages, query));

function toggle(id: string) {
  const before = new Set(selection.ids);
  const wasSelected = before.has(id);
  selection.toggle(id);
  const pulled = selection.ids.filter((x) => !before.has(x) && x !== id);
  notice = {
    present: (t) => {
      const captions = { t, hasMessage: i18n.hasMessage };
      const value1 = presentPackageLabel(id, captions);
      if (wasSelected)
        return t(M['planner.copy.removed_value1_fa1912'], { value1 });
      return pulled.length
        ? t(
            M[
              'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d'
            ],
            {
              value1,
              value2: pulled
                .map((key) => presentPackageLabel(key, captions))
                .join(', '),
            },
          )
        : t(M['planner.copy.added_value1_069f3d'], { value1 });
    },
  };
}
</script>

<svelte:head>
  <title>{i18n.t(M["planner.copy.all_packages_smrt_planner_7f43c5"])}</title>
</svelte:head>

<main>
  <header>
    <p class="smrt-packages-page__meta" data-smrt-part="meta"><a href={appHref('/')}>{i18n.t(M["planner.copy.planner_38581d"])}</a> {i18n.t(M["planner.copy.all_packages_a2af96"])}</p>
    <h1>{i18n.t(M["planner.copy.all_packages_2d79dd"])}</h1>
    <p>
      {i18n.t(M["planner.copy.the_whole_catalog_a_package_at_a_time_recipes_on_the_pl_190eff"])}
    </p>
  </header>

  <section aria-label={i18n.t(M["planner.copy.your_selection_7c6640"])} class="smrt-packages-page__selection" data-smrt-part="summary">
    <h2>{i18n.t(M["planner.copy.your_app_9c3728"])}</h2>
    {#if selection.ids.length === 0}
      <p>{i18n.t(M["planner.copy.nothing_selected_yet_choose_a_package_below_62ce62"])}</p>
    {:else}
      <ul class="smrt-packages-page__chips" data-smrt-part="list">
        {#each selection.ids as id (id)}
          <li>
            <a href={appHref(`/packages/${id}/`)}>{presentPackageLabel(id, i18n)}</a>
          </li>
        {/each}
      </ul>
      <button type="button" class="smrt-packages-page__secondary" onclick={() => selection.clear()} data-smrt-part="action">
        {i18n.t(M["planner.copy.clear_selection_cea4d2"])}
      </button>
    {/if}
    <p class="smrt-packages-page__notice" role="status" aria-live="polite" data-smrt-part="status">{i18n.message(notice)}</p>
  </section>

  <section aria-label={i18n.t(M["planner.copy.package_catalog_ac79a6"])}>
    <h2>{i18n.t(M["planner.copy.packages_40a208"])} <small>{results.length} {i18n.t(M["planner.copy.of_28391d"])} {catalog.packages.length}</small></h2>
    <label class="smrt-packages-page__search" data-smrt-part="search">
      <span class="smrt-packages-page__visually-hidden" data-smrt-part="label">{i18n.t(M["planner.copy.search_packages_d700f7"])}</span>
      <input
        type="search"
        placeholder={i18n.t(M["planner.copy.search_packages_models_and_fields_eb9774"])}
        bind:value={query}
      />
    </label>

    <ul class="smrt-packages-page__cards" data-smrt-part="list">
      {#each results as pkg (pkg.id)}
        {@const selected = selection.has(pkg.id)}
        {@const lockedBy = selection.requiredBy(pkg.id)}
        <li class:smrt-packages-page__selected={selected} animate:flip={{ duration: motionDuration('medium2', 300) }} data-smrt-part="item">
          <h3>
            <a href={appHref(`/packages/${pkg.id}/`)}>{presentPackageLabel(pkg.id, i18n)}</a>
          </h3>
          <p class="smrt-packages-page__description" data-smrt-part="description">{presentPackageDescription(pkg, i18n)}</p>
          <p class="smrt-packages-page__meta" data-smrt-part="meta">
            {#if exposedModels(pkg).length}
              {exposedModels(pkg).length} {i18n.t(M["planner.copy.models_8abbab"])} {surfaceCount(pkg)} {i18n.t(M["planner.copy.generated_surfaces_c33bbb"])}
            {:else}
              {pkg.models.length} {i18n.t(M["planner.copy.internal_models_closed_no_generated_surfaces_a396a7"])}
            {/if}
          </p>
          {#if pkg.dependencies.length}
            <p class="smrt-packages-page__meta" data-smrt-part="meta">
              {i18n.t(M["planner.copy.needs_771ff6"])} {pkg.dependencies.map((id) => presentPackageLabel(id, i18n)).join(', ')}
            </p>
          {/if}
          <Switch
            checked={selected}
            disabled={selected && lockedBy.length > 0}
            onchange={() => toggle(pkg.id)}
            aria-label={i18n.t(M["planner.copy.include_value1_in_my_app_4c7f5d"], { value1: presentPackageLabel(pkg.id, i18n) })}
            label={selected && lockedBy.length > 0
              ? i18n.t(M["planner.copy.in_your_app_needed_by_value1_32530d"], { value1: lockedBy.map((id) => presentPackageLabel(id, i18n)).join(', ') })
              : selected
                ? i18n.t(M["planner.copy.in_your_app_4b1c38"])
                : i18n.t(M["planner.copy.add_to_my_app_bc6013"])}
          />
        </li>
      {:else}
        <li class="smrt-packages-page__none" data-smrt-part="empty">{i18n.t(M["planner.copy.no_packages_match_query_a7c84d"], { query })}</li>
      {/each}
    </ul>
  </section>
</main>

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
  h1,
  h2,
  h3,
  p {
    margin: 0;
  }
  header,
  .smrt-packages-page__selection {
    display: grid;
    gap: var(--smrt-spacing-2);
    justify-items: start;
  }
  .smrt-packages-page__chips,
  .smrt-packages-page__cards {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-packages-page__chips a {
    display: inline-block;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-3);
  }
  .smrt-packages-page__cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
  }
  .smrt-packages-page__cards li {
    display: grid;
    align-content: start;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-4);
  }
  .smrt-packages-page__description {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
  }
  .smrt-packages-page__search input {
    width: min(100%, 28rem);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  button.smrt-packages-page__secondary {
    padding: var(--smrt-spacing-1) var(--smrt-spacing-3);
    cursor: pointer;
  }
  .smrt-packages-page__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  header p,
  .smrt-packages-page__meta,
  .smrt-packages-page__description,
  small {
    color: var(--smrt-color-on-surface-variant);
  }
  small {
    font-weight: 400;
  }
  .smrt-packages-page__chips a {
    border-radius: var(--smrt-radius-large);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    text-decoration: none;
  }
  .smrt-packages-page__cards li {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  .smrt-packages-page__cards li.smrt-packages-page__selected {
    border-color: var(--smrt-color-primary);
  }
  .smrt-packages-page__cards li.smrt-packages-page__none {
    border: 0;
  }
  .smrt-packages-page__search input {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-surface-control);
    color: var(--smrt-color-on-surface);
    font: inherit;
  }
  button.smrt-packages-page__secondary {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-medium);
    background: transparent;
    color: var(--smrt-color-on-surface);
    font: inherit;
  }
}

</style>
