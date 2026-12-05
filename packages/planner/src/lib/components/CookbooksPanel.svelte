<script lang="ts">
import { parseCookbook } from '../cookbook/validate.js';
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';
import { resolveLibraryCookbook } from '../library/document.js';

const i18n = usePlannerI18n();

import { tryUseAdminShell } from '@happyvertical/smrt-svelte/workspace';
import { Button } from '@happyvertical/smrt-ui';
import { Alert, ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { onMount, tick } from 'svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { useDataSource } from '../data/context.ts';
import {
  applyLibraryCookbook,
  holdsCookbook,
  needsConfirm,
} from '../library/apply.ts';
import {
  COOKBOOK_ICONS,
  type LibraryCookbook,
  libraryCookbooks,
  libraryRecipeLabels,
} from '../library/index.ts';
import { previewMenu } from '../library/menu.ts';
import { libraryState } from '../library/state.svelte.ts';
import { cookbookView } from '../library/view.svelte.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import {
  type AppSettings as Settings,
  settingsOfCookbook,
} from '../settings/app-settings.ts';
import AppSettings from './AppSettings.svelte';

const dataSource = useDataSource();
const shell = tryUseAdminShell();
let confirming = $state(false);
let error = $state<PlannerDisplayMessage>('');
let notice = $state<PlannerDisplayMessage>('');

onMount(() => {
  libraryState.load();
});

// The grid, or one cookbook's detail in its place (`cookbookView`; the host
// keeps it in the address, so Back returns to the grid).
const selected = $derived(
  libraryCookbooks.find((c) => c.id === cookbookView.open),
);

// Focus follows the swap: the detail's heading on the way in, the card the
// visitor came from on the way out, each scrolled into view. Not on the first
// render, so a link that opens a cookbook does not take focus from the page.
let grid = $state<HTMLElement | null>(null);
let detailHeading = $state<HTMLElement | null>(null);
let shownId: string | null | undefined;
$effect(() => {
  const id = selected?.id ?? null;
  const first = shownId === undefined;
  const changed = shownId !== id;
  shownId = id;
  if (first || !changed) return;
  void tick().then(() => {
    if (id) {
      detailHeading?.scrollIntoView({ block: 'nearest' });
      detailHeading?.focus({ preventScroll: true });
      return;
    }
    const card = grid?.querySelector<HTMLElement>(
      `[data-cookbook="${cookbookView.returnTo ?? ''}"]`,
    );
    card?.scrollIntoView({ block: 'nearest' });
    card?.focus({ preventScroll: true });
  });
});

function open(cookbook: LibraryCookbook) {
  notice = '';
  error = '';
  cookbookView.show(cookbook.id);
}

function back() {
  cookbookView.back();
}

// Escape leaves the detail, unless a dialog or a control is using it.
function onDetailKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || confirming) return;
  event.preventDefault();
  back();
}

// The preview's editable copy of the cookbook's settings; choosing a cookbook
// (again) resets it to the cookbook's own values. The cookbook is never changed.
let settings = $state<Settings>(settingsOfCookbook(undefined));
$effect(() => {
  settings = settingsOfCookbook(selected?.settings);
});
const isActive = (cookbook: LibraryCookbook) =>
  libraryState.active === cookbook.id &&
  holdsCookbook(cookbook, {
    recipes: recipeState.ids,
    features: recipeState.features,
  });

function use() {
  if (!selected) return;
  if (needsConfirm(cookbookStore)) confirming = true;
  else commit();
}

function commit() {
  confirming = false;
  if (!selected) return;
  const result = applyLibraryCookbook(
    selected,
    cookbookStore,
    $state.snapshot(settings),
  );
  if (result.ok) {
    // Sample records are regenerated from the cookbook's own sample data.
    dataSource.reset?.();
    error = '';
    const count = previewMenu(selected.document).length;
    notice = {
      key: M[
        'planner.copy.value1_added_value2_menu_sections_explore_them_in_the_l_cc9f81'
      ],
      vars: { value1: selected.name, value2: count },
    };
    shell?.setPanelState('left', 'expanded');
  } else {
    const cookbook = selected;
    error = {
      present: (t) => {
        const parsed = resolveLibraryCookbook(
          cookbook,
          (input) => parseCookbook(input, { translate: t }),
          settingsOfCookbook(cookbook.settings),
        );
        return parsed.ok ? result.error : parsed.error;
      },
    };
    notice = '';
  }
}
</script>

<div class="smrt-cookbooks-panel__root" data-smrt-component="CookbooksPanel">
  {#if notice}
    <Alert variant="success" title={i18n.t(M["planner.copy.cookbook_applied_586502"])}>{i18n.message(notice)}</Alert>
  {/if}
  <p class="smrt-cookbooks-panel__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.a_cookbook_is_a_ready_made_starting_point_the_recipes_m_1a5811"])}
  </p>

  <div class="smrt-cookbooks-panel__swap" data-smrt-part="body">
  {#if !selected}
  <ul class="smrt-cookbooks-panel__grid" data-smrt-part="grid" aria-label={i18n.t(M["planner.copy.cookbooks_9a0d9d"])} bind:this={grid}>
    {#each libraryCookbooks as cookbook (cookbook.id)}
      {@const active = isActive(cookbook)}
      <li>
        <button
          type="button"
          class="smrt-cookbooks-panel__card" data-smrt-part="option"
          data-cookbook={cookbook.id}
          onclick={() => open(cookbook)}
        >
          <span class="smrt-cookbooks-panel__heading" data-smrt-part="header">
            <svg
              class="smrt-cookbooks-panel__icon" data-smrt-part="icon"
              viewBox="0 0 24 24"
              width="28"
              height="28"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              {#each COOKBOOK_ICONS[cookbook.icon] ?? [] as d (d)}
                <path {d} />
              {/each}
            </svg>
            <span class="smrt-cookbooks-panel__name" data-smrt-part="title">{cookbook.name}</span>
          </span>
          <span class="smrt-cookbooks-panel__summary" data-smrt-part="summary">{cookbook.summary}</span>
          {#if active}<span class="smrt-cookbooks-panel__badge" data-smrt-part="badge">{i18n.t(M["planner.copy.in_use_750af7"])}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>

  {:else}
    {@const menu = previewMenu(selected.document, i18n)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <section
      class="smrt-cookbooks-panel__preview" data-smrt-part="panel"
      aria-labelledby="preview-heading"
      data-cookbook-detail={selected.id}
      onkeydown={onDetailKeydown}
    >
      <div class="smrt-cookbooks-panel__back" data-smrt-part="nav">
        <Button variant="ghost" onclick={back}>
          <span aria-hidden="true">←</span> {i18n.t(M["planner.copy.back_to_cookbooks_ccc118"])}
        </Button>
      </div>
      <h2 id="preview-heading" tabindex="-1" bind:this={detailHeading}>{selected.name}</h2>
      <p class="smrt-cookbooks-panel__summary" data-smrt-part="summary">{selected.summary}</p>
      <div class="smrt-cookbooks-panel__block" data-smrt-part="group">
        <h3>{i18n.t(M["planner.copy.recipes_d66428"])}</h3>
        <ul class="smrt-cookbooks-panel__chips" data-smrt-part="list" aria-label={i18n.t(M["planner.copy.recipes_d66428"])}>
          {#each libraryRecipeLabels(selected, i18n.t) as label, index (selected.document.recipes[index])}
            <li>{label}</li>
          {/each}
        </ul>
      </div>
      <div class="smrt-cookbooks-panel__block" data-smrt-part="group">
        <h3>{i18n.t(M["planner.copy.menu_99af66"])}</h3>
        <div class="smrt-cookbooks-panel__menu" data-smrt-part="list">
          {#each menu as section (section.id)}
            <div>
              <h4>{section.label}</h4>
              <ul>
                {#each section.entries as entry (entry.id)}
                  <li>{entry.label}</li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      </div>
      <div class="smrt-cookbooks-panel__block" data-smrt-part="group">
        <h3>{i18n.t(M["planner.copy.settings_74a883"])}</h3>
        <AppSettings
          value={settings}
          onchange={(next) => (settings = next)}
          idPrefix="cookbook-settings"
        />
      </div>
      <div class="smrt-cookbooks-panel__actions" data-smrt-part="actions">
        <Button onclick={use}>{i18n.t(M["planner.copy.use_this_cookbook_c313b5"])}</Button>
        <span class="smrt-cookbooks-panel__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.replaces_your_current_recipes_menu_and_sample_records_73910f"])}</span>
      </div>
    </section>
  {/if}
  </div>

  {#if error}
    <Alert variant="error" title={i18n.t(M["planner.copy.could_not_use_this_cookbook_576ea8"])}>{i18n.message(error)}</Alert>
  {/if}
</div>

<ConfirmDialog
  open={confirming}
  title={selected ? i18n.t(M["planner.copy.use_the_value1_cookbook_c85aab"], { value1: selected.name }) : i18n.t(M["planner.copy.use_this_cookbook_d43d4e"])}
  message={i18n.t(M["planner.copy.replaces_your_current_recipes_menu_and_sample_records_73910f"])}
  confirmLabel={i18n.t(M["planner.copy.replace_95e154"])}
  destructive
  onconfirm={commit}
  oncancel={() => (confirming = false)}
/>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-cookbooks-panel__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  h2,
  h3,
  h4,
  p {
    margin: 0;
  }
  .smrt-cookbooks-panel__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-cookbooks-panel__card {
    position: relative;
    display: grid;
    gap: var(--smrt-spacing-2);
    justify-items: start;
    width: 100%;
    height: 100%;
    padding: var(--smrt-spacing-4);
    cursor: pointer;
  }
  .smrt-cookbooks-panel__icon {
    flex: 0 0 auto;
  }
  .smrt-cookbooks-panel__heading {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-inline-size: 0;
    padding-inline-end: 4rem;
  }
  .smrt-cookbooks-panel__badge {
    position: absolute;
    top: var(--smrt-spacing-3);
    right: var(--smrt-spacing-3);
    padding: 0 var(--smrt-spacing-2);
  }
  .smrt-cookbooks-panel__preview {
    display: grid;
    gap: var(--smrt-spacing-4);
    padding: var(--smrt-spacing-4);
  }
  .smrt-cookbooks-panel__block {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-cookbooks-panel__chips,
  .smrt-cookbooks-panel__menu ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-cookbooks-panel__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-cookbooks-panel__chips li {
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-cookbooks-panel__menu {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: var(--smrt-spacing-3);
  }
  .smrt-cookbooks-panel__menu ul {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-cookbooks-panel__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
  .smrt-cookbooks-panel__back {
    justify-self: start;
    margin-inline-start: calc(-1 * var(--smrt-spacing-2));
  }
}

@layer smrt.theme {
  h3,
  h4 {
    font: var(--smrt-typography-title-medium-font);
    letter-spacing: var(--smrt-typography-title-medium-tracking);
  }
  .smrt-cookbooks-panel__meta,
  .smrt-cookbooks-panel__summary {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-cookbooks-panel__card {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-lg, 0.75rem);
    background: var(--smrt-surface-panel);
    color: inherit;
    font: inherit;
    text-align: start;
  }
  .smrt-cookbooks-panel__card:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-cookbooks-panel__icon {
    color: var(--smrt-color-primary);
  }
  .smrt-cookbooks-panel__name {
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-cookbooks-panel__badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    font-size: 0.75rem;
  }
  .smrt-cookbooks-panel__preview {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-lg, 0.75rem);
  }
  .smrt-cookbooks-panel__chips li {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container);
  }
  .smrt-cookbooks-panel__preview h2:focus {
    outline: none;
  }
  .smrt-cookbooks-panel__preview h2:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  /* The grid and the detail swap in one place: while a view transition runs
  (`runViewTransition` marks the root) they share a name, so the swap is a
  short crossfade there rather than the whole page's. Reduced motion skips
  the transition outright. */
  :global([data-smrt-view-transition]) .smrt-cookbooks-panel__swap {
    view-transition-name: planner-cookbooks;
  }
  :global(::view-transition-group(planner-cookbooks)),
  :global(::view-transition-old(planner-cookbooks)),
  :global(::view-transition-new(planner-cookbooks)) {
    animation-duration: var(--smrt-duration-short4);
    animation-timing-function: var(--smrt-easing-standard);
  }
}

</style>
