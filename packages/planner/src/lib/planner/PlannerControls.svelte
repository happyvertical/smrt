<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { Provider, tryGetAppStateContext } from '@happyvertical/smrt-svelte';
import {
  ShellLayoutController,
  ShellLayoutEditor,
  useShellLayout,
} from '@happyvertical/smrt-svelte/workspace';
import { Tabs } from '@happyvertical/smrt-ui';
import { onMount, tick, untrack } from 'svelte';
import type { BrowserAssistantTransport } from '../assistant/transport.ts';
import CookbooksPanel from '../components/CookbooksPanel.svelte';
import ExportPanel from '../components/ExportPanel.svelte';
import FeaturesPanel from '../components/FeaturesPanel.svelte';
import RecipeCards from '../components/RecipeCards.svelte';
import SettingsPanel from '../components/SettingsPanel.svelte';
import SpecsPanel from '../components/SpecsPanel.svelte';
import ThemeSection from '../components/ThemeSection.svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { provideDataSource, tryUseDataSource } from '../data/context.ts';
import { createPlannerDataSource } from '../data/planner-source.ts';
import { cookbookNavGroups } from '../library/menu.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import { PLANNER_TAB_IDS, type PlannerTabId } from './commands/index.ts';
import { NAV_GROUP_TABS, navGroupOf } from './header-nav.ts';
import { plannerController } from './instance.ts';
import PlannerLifecycle from './PlannerLifecycle.svelte';
import { plannerTab } from './tab.svelte.ts';
import type { PlannerProps } from './types.ts';
import { workspacePersistence } from './workspace.svelte.ts';

/**
 * The planner's customization controls alone (Cookbooks, Recipes, Theme,
 * Settings, Export as tabs), for a host that owns the surrounding shell; the
 * complete `Planner` mounts the same inside its own shell.
 */
interface PlannerControlsProps extends PlannerProps {
  /**
   * `true` when the complete `Planner` renders these: its own lifecycle
   * already configured the controller, persistence and inference, so the
   * controls do not mount a second one.
   */
  managedByParent?: boolean;
  nativeAssistant?: BrowserAssistantTransport;
}

const DEFAULT_TABS: PlannerTabId[] = [
  'cookbooks',
  'recipes',
  'theme',
  'settings',
  'export',
];
const UNLISTED_TABS: PlannerTabId[] = ['specs', 'features', 'layout'];
// `headerNav: 'labelled'`: Specs and Features join the strip, which then shows
// only the group of the header button that opened it.
const LABELLED_TABS: PlannerTabId[] = [
  'specs',
  'cookbooks',
  'recipes',
  'features',
  'theme',
  'settings',
  'export',
];

let {
  controller = plannerController,
  basePath,
  inference,
  layout = 'own',
  persistence = 'self',
  projectPersistence,
  themeControls = false,
  headerNav = 'icons',
  advancedStylesHref,
  tabs = DEFAULT_TABS,
  onready,
  exportAction,
  nativeAssistant,
  onreset,
  resetDisabledReason,
  managedByParent = false,
}: PlannerControlsProps = $props();

const projectStorage = $derived(
  projectPersistence === undefined
    ? persistence === 'self'
      ? workspacePersistence
      : null
    : projectPersistence,
);

// Generated views and the Cookbooks tab read sample records from a data
// source: use the host's, else make the planner's own.
if (!tryUseDataSource()) provideDataSource(createPlannerDataSource());

// smrt-svelte's inputs read the app state. Inside a host's own provider (or
// the static app's AppShell) use that; otherwise the planner brings one.
const hasAppState = tryGetAppStateContext() !== null;

const labels: Record<PlannerTabId, string> = $derived({
  specs: i18n.t(M['planner.copy.specs_e1f443']),
  cookbooks: i18n.t(M['planner.copy.cookbooks_9a0d9d']),
  recipes: i18n.t(M['planner.copy.recipes_d66428']),
  features: i18n.t(M['planner.copy.features_5697d0']),
  layout: i18n.t(M['planner.copy.layout_a51190']),
  theme: i18n.t(M['planner.copy.theme_efb52e']),
  settings: i18n.t(M['planner.copy.settings_74a883']),
  export: i18n.t(M['planner.copy.export_366489']),
});
const labelled = $derived(headerNav === 'labelled');
const defaulted = $derived(tabs === DEFAULT_TABS);
const listed = $derived(
  (labelled && defaulted ? LABELLED_TABS : tabs).filter((id) =>
    PLANNER_TAB_IDS.includes(id),
  ),
);
// Labelled: only the clicked button's group (all of them if the host's own
// `tabs` leave that group empty).
const shown = $derived.by(() => {
  if (!labelled) return listed;
  const group = NAV_GROUP_TABS[navGroupOf(plannerTab.active)];
  const grouped = listed.filter((id) => group.includes(id));
  return grouped.length > 0 ? grouped : listed;
});
// Features and Layout left the default tab strip but stay reachable from
// their links, the command palette and focus commands.
const reachable = $derived<readonly PlannerTabId[]>(
  defaulted ? [...new Set([...listed, ...UNLISTED_TABS])] : listed,
);
const items = $derived(shown.map((id) => ({ id, label: labels[id] })));
const active = $derived(
  reachable.includes(plannerTab.active)
    ? plannerTab.active
    : (shown[0] ?? 'recipes'),
);

// The headless layout controller: the menu the cookbook generates, edited
// through the cookbook store, with no AppShell around.
// Fixed at mount: the two editors are different objects.
const layoutMode = untrack(() => layout);
const ownLayout =
  layoutMode === 'own'
    ? new ShellLayoutController({
        nav: () => [],
        groups: () =>
          cookbookNavGroups(
            {
              recipes: recipeState.ids,
              features: recipeState.features,
            },
            i18n,
          ),
        panels: () => undefined,
        layout: () => cookbookStore.layout,
        editable: () => true,
        commit: (next) => cookbookStore.setLayout(next),
      })
    : null;
const shellLayout = layoutMode === 'shell' ? useShellLayout() : null;

const select = (id: string) => {
  const tab = PLANNER_TAB_IDS.find((t) => t === id);
  if (tab) plannerTab.active = tab;
};

// The controller's focus -> the tab on screen, and back, each only on a
// difference, so a foreign controller and the app's own both stay in step.
onMount(() => {
  const stop = controller.subscribe((snapshot) => {
    const tab = snapshot.focus.tab;
    if (tab && tab !== plannerTab.active) plannerTab.active = tab;
  });
  return stop;
});
// A tab opened while the page is scrolled down (from the header's links, the
// palette, a focus command, or a long Recipes list) would show the new panel
// at the old offset, with the tab strip out of sight. Bring the strip back
// into view on a change; nothing moves when it is already visible.
let root = $state<HTMLElement | null>(null);
let shownTab: string | undefined;
$effect(() => {
  const tab = active;
  if (shownTab === undefined || shownTab === tab) {
    shownTab = tab;
    return;
  }
  shownTab = tab;
  void tick().then(() => {
    root
      ?.querySelector<HTMLElement>('[role="tablist"]')
      ?.scrollIntoView({ block: 'nearest' });
  });
});
$effect(() => {
  const tab = plannerTab.active;
  untrack(() => {
    if (controller.snapshot().focus.tab !== tab) {
      controller.run({ name: 'focus', input: { tab } });
    }
  });
});
</script>

{#if !managedByParent}
  <PlannerLifecycle {controller} {basePath} {inference} {persistence} {onready} />
{/if}

{#snippet view()}
<div class="smrt-planner-controls__root" bind:this={root} data-smrt-component="PlannerControls">
  <Tabs tabs={items} {active} onchange={select} aria-label={i18n.t(M["planner.copy.planner_38581d"])}>
    {#if reachable.includes('specs')}
      <div hidden={active !== 'specs'}><SpecsPanel /></div>
    {/if}
    {#if reachable.includes('cookbooks')}
      <div hidden={active !== 'cookbooks'}><CookbooksPanel /></div>
    {/if}
    {#if reachable.includes('recipes')}
      <div hidden={active !== 'recipes'}><RecipeCards /></div>
    {/if}
    {#if reachable.includes('features')}
      <div hidden={active !== 'features'}><FeaturesPanel /></div>
    {/if}
    {#if reachable.includes('layout')}
      <div hidden={active !== 'layout'} class="smrt-planner-controls__pane" data-smrt-part="panel">
        <p class="smrt-planner-controls__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.reorder_move_or_hide_navigation_entries_and_choose_whic_2efcdb"])}
        </p>
        <ShellLayoutEditor controller={ownLayout ?? shellLayout ?? undefined} />
      </div>
    {/if}
    {#if reachable.includes('theme')}
      <div hidden={active !== 'theme'}><ThemeSection provider={themeControls} {advancedStylesHref} /></div>
    {/if}
    {#if reachable.includes('settings')}
      <div hidden={active !== 'settings'}><SettingsPanel projectPersistence={projectStorage} {controller} {nativeAssistant} {onreset} {resetDisabledReason} /></div>
    {/if}
    {#if reachable.includes('export')}
      <div hidden={active !== 'export'}><ExportPanel {exportAction} {controller} {nativeAssistant} {onreset} {resetDisabledReason} /></div>
    {/if}
  </Tabs>
</div>
{/snippet}

{#if hasAppState}
  {@render view()}
{:else}
  <Provider>{@render view()}</Provider>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="panel"]) {
    padding-top: var(--smrt-spacing-4);
  }
  /* Phones: smrt-ui's Tabs strip scrolls sideways but shows no sign of it,
  so the last tab (Export) is easy to miss. Tabs snap into place, and where
  scroll-driven animations exist a fade at the trailing edge says more
  follow, lifting as the strip reaches its end (an inactive timeline, a
  strip that fits, leaves the fade at its initial 0). The real home for
  this is smrt-ui's Tabs. */
  .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="list"]:where([role="tablist"])) {
    overscroll-behavior-x: contain;
  }
  .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="list"]:where([role="tablist"])) {
    scroll-snap-type: x proximity;
  }
  .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) [data-smrt-part="tab"]:where(button)) {
    scroll-snap-align: start;
  }
  .smrt-planner-controls__pane {
    display: grid;
    gap: var(--smrt-spacing-3);
  }
  /* `display: grid` would otherwise override the inactive pane's `hidden`. */
  .smrt-planner-controls__pane[hidden] {
    display: none;
  }
  .smrt-planner-controls__meta {
    margin: 0;
  }
}

@layer smrt.theme {
  /* The strip persists across configure-page route changes; the panel below
  crossfades with the content. Tabs exposes the list hook in both button
  and link mode (one strip per Tabs). Named
  only while a transition runs, as in Planner.svelte. */
  :global([data-smrt-view-transition]) .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="list"]:where([role="tablist"])),
  :global([data-smrt-view-transition]) .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="list"]:where(nav)) {
    view-transition-name: planner-tabs;
  }
  /* The length below feeds only the mask gradient (a paint edge), so it is
  theme with the animation that drives it. */
  @property --smrt-planner-controls-tabs-fade {
    syntax: '<length>';
    inherits: false;
    initial-value: 0rem;
  }
  @supports (animation-timeline: scroll()) {
    .smrt-planner-controls__root :global(:where([data-smrt-component="Tabs"]) > [data-smrt-part="list"]:where([role="tablist"])) {
      mask-image: linear-gradient(
        to right,
        black calc(100% - var(--smrt-planner-controls-tabs-fade)),
        transparent
      );
      animation: planner-tabs-fade linear both;
      animation-timeline: scroll(self inline);
    }
    /* Stays with the `animation` above; keyframes values are exempt. */
    @keyframes planner-tabs-fade {
      from {
        --smrt-planner-controls-tabs-fade: 3rem;
      }
      to {
        --smrt-planner-controls-tabs-fade: 0rem;
      }
    }
  }
  .smrt-planner-controls__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
