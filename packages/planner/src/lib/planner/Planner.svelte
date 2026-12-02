<script lang="ts">
import {
  modelDescriptionMessageKey,
  modelLabelMessageKey,
} from '@happyvertical/smrt-core/ui-metadata';
import { presentModelLabel } from '../i18n/models.js';
import {
  presentPackageDescription,
  presentPackageLabel,
} from '../i18n/packages.js';
import { localizePlannerRecipe } from '../i18n/recipes.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
const recipes = $derived(
  authoredRecipes.map((recipe) => localizePlannerRecipe(recipe, i18n.t)),
);
const recipesById = $derived(
  new Map(
    [...authoredRecipesById].map(([id, recipe]) => [
      id,
      localizePlannerRecipe(recipe, i18n.t),
    ]),
  ),
);

import type { ShellSlotItem } from '@happyvertical/smrt-svelte/app';
import {
  applyCookbookTheme,
  buildCookbookShell,
  CookbookApp,
  type CookbookSectionHeadingInfo,
  CookbookSectionPage,
} from '@happyvertical/smrt-svelte/cookbook';
import { ShellDockTool } from '@happyvertical/smrt-svelte/workspace';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { tryGetThemeContext } from '@happyvertical/smrt-ui/themes';
import { type ComponentProps, onMount, tick, untrack } from 'svelte';
import { aiState } from '../ai/instance.ts';
import smrtMark from '../assets/smrt-mark.svg';
import { catalog, getModel } from '../catalog/index.ts';
import AdvancedStyles from '../components/AdvancedStyles.svelte';
import AiModelsPage from '../components/AiModelsPage.svelte';
import BrowserAssistant from '../components/BrowserAssistant.svelte';
import HeaderIconLink from '../components/HeaderIconLink.svelte';
import ModelWorkspace from '../components/ModelWorkspace.svelte';
import PackagePage from '../components/PackagePage.svelte';
import PlannerReports from '../components/PlannerReports.svelte';
import RecordView from '../components/RecordView.svelte';
import SectionHeading from '../components/SectionHeading.svelte';
import ThemeBridge from '../components/ThemeBridge.svelte';
import { cookbookStore, SHELL_STORAGE_KEY } from '../cookbook/store.svelte.ts';
import type { Cookbook } from '../cookbook/types.ts';
import { provideDataSource, tryUseDataSource } from '../data/context.ts';
import { humanize } from '../data/format.ts';
import { createPlannerDataSource } from '../data/planner-source.ts';
import { activeForms } from '../forms/active.ts';
import { cookbookView } from '../library/view.svelte.ts';
import { runViewTransition } from '../motion/view-transition.ts';
import { plannerLoaders, resolveRecipeExport } from '../overviews/registry.ts';
import {
  recipes as authoredRecipes,
  recipesById as authoredRecipesById,
  hasNavKey,
  recipeNav,
} from '../recipes/index.ts';
import { menuEntryWords, pageScope, scopePreset } from '../recipes/scope.ts';
import { navItemId } from '../recipes/sections.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import { RUNTIME_REPORT_MODEL } from '../reports/sources.ts';
import { entryIndex } from '../sections/entries.ts';
import { sectionInfo, sectionTitle } from '../sections/info.ts';
import { sectionIdFromSlug } from '../sections/path.ts';
import { provideHostedTheme } from '../theme/host.ts';
import { DEFAULT_PRESET } from '../theme/theme.ts';
import { appHref, setBasePath } from './app.svelte.ts';
import { PLANNER_TAB_IDS } from './commands/index.ts';
import {
  CHEF_HAT_ICON,
  EXPORT_ICON,
  FEATURES_ICON,
  SPECS_ICON,
  STYLES_ICON,
} from './header-icons.ts';
import {
  NAV_GROUP_HREF,
  type NavGroup,
  navEntryTab,
  navGroupOf,
} from './header-nav.ts';
import { plannerRuntime } from './instance.ts';
import PlannerControls from './PlannerControls.svelte';
import PlannerHostAction from './PlannerHostAction.svelte';
import PlannerLifecycle from './PlannerLifecycle.svelte';
import { parseModelRoute, recordFilter, splitRoute } from './routes.ts';
import { plannerAssistantToggle, plannerShellProps } from './shell.ts';
import { plannerTab } from './tab.svelte.ts';
import { currentPlannerTitle } from './title.svelte.ts';

import type { PlannerProps } from './types.ts';

let {
  controller,
  basePath,
  inference,
  persistence,
  projectPersistence,
  themeControls = true,
  defaultTitle,
  tabs,
  backLink,
  onready,
  entryMode = 'browse',
  exportAction,
  exportLabel,
  headerNav = 'icons',
  headerAction,
  initialConversation,
  cookbookOffers,
  conversationalAction,
  onreset,
  resetDisabledReason,
}: PlannerProps = $props();

// A host's ThemeProvider above the planner makes its own provider a follower:
// on Auto it tracks the host's scheme rather than the device's (#5030).
provideHostedTheme(tryGetThemeContext() !== null);

const nativeExportLabel = $derived(
  exportLabel?.trim() || i18n.t(M['planner.copy.export_the_app_c995b9']),
);
const showExportLabel = $derived(Boolean(exportLabel?.trim()));
const labelledNav = $derived(headerNav === 'labelled');
const buildLabel = $derived(
  exportLabel?.trim() || i18n.t(M['planner.copy.build_bdd254']),
);

/** The mount's links: its pages are fragment routes, so no host router. */
const hashHref = (path: string) => `#${path}`;
// Before anything below renders a link: the planner-wide `appHref` writes
// fragments too (`PlannerLifecycle` follows `basePath` when it changes).
setBasePath(untrack(() => basePath) ?? '', 'hash');
/** The assistant exists only when the host gave the planner a model. */
const assistant = $derived(inference !== undefined);
function resetProject() {
  // A hidden session has no public export capability, but still belongs to
  // this project and must not reappear when inference is enabled later.
  if (!assistant) aiState.session.transport.reset();
  onreset?.();
}

const shellCatalog: ComponentProps<typeof CookbookApp>['catalog'] = $derived({
  recipes: recipes.map(({ id, label, nav, models, group, section }) => ({
    id,
    label,
    nav,
    models,
    group,
    section,
  })),
  models: catalog.packages.flatMap((pkg) =>
    pkg.models.map((model) => ({
      id: model.id,
      name: model.name,
      labelKey: modelLabelMessageKey(model.id),
      ...(model.description
        ? { descriptionKey: modelDescriptionMessageKey(model.id) }
        : {}),
      packageId: pkg.id,
      description: model.description,
      exposed: model.exposed,
    })),
  ),
});
// The shell falls back to its own default preset; give it the Planner's so the
// shell provider and ThemeBridge agree when a cookbook names no theme.
const cookbook = $derived.by(() => {
  const value = cookbookStore.snapshot();
  return value.theme?.preset || value.theme?.custom
    ? value
    : { ...value, theme: { ...value.theme, preset: DEFAULT_PRESET } };
});
const fallbackTitle = $derived(
  defaultTitle ?? i18n.t(M['planner.copy.planner_38581d']),
);
const title = $derived(currentPlannerTitle(fallbackTitle));
const shell = $derived(
  buildCookbookShell({
    cookbook: cookbook as ComponentProps<typeof CookbookApp>['cookbook'],
    catalog: shellCatalog,
  }),
);
const defaultRoute = $derived.by(() => {
  const orderedId = cookbook.layout?.sectionOrder?.find(
    (id) =>
      !cookbook.layout?.hidden?.includes(id) &&
      Object.hasOwn(shell.overviews, id),
  );
  const firstId = orderedId ?? shell.sections[0]?.id;
  return firstId ? shell.sectionPath(firstId) : '/configure/';
});
const source =
  tryUseDataSource() ?? provideDataSource(createPlannerDataSource());
// The app's menu entries with the model and scope each lists, for the
// shortcuts' record counts.
const sectionEntries = $derived(
  entryIndex(
    recipeState.ids.flatMap((id) => {
      const recipe = recipesById.get(id);
      return recipe ? [recipe] : [];
    }),
    recipeState.features,
  ),
);
// What the overview widgets' loaders read when they run in this browser: the
// sample source, the mount's links and the entry index. The shell adds the
// resolved sections and its own entries for its shortcuts.
const widgetContext = () => ({
  source,
  href: hashHref,
  entryIndex: sectionEntries,
  locale: i18n.locale,
  presentation: i18n,
});
// A reset (a cookbook applied, the app reset) swaps the rows underneath the
// section page; remounting it reloads its widgets.
let dataGeneration = $state(0);
$effect(() =>
  source.onReset?.(() => {
    dataGeneration += 1;
  }),
);
let route = $state('');
// The mount's own hash router. Each change morphs through a view transition
// (the chrome named below stays put, the content crossfades); the first read
// paints plainly. `tick` keeps the DOM update inside the transition's
// callback, where the browser snapshots the new state.
onMount(() => {
  // One hash change fires both `hashchange` and `popstate`, and `route` is
  // only assigned inside the transition callback (after the old frame is
  // captured), so the target is tracked synchronously to transition once.
  let target = location.hash.slice(1);
  route = target;
  const read = () => {
    const next = location.hash.slice(1);
    if (next === target) return;
    target = next;
    void runViewTransition(async () => {
      route = next;
      await tick();
    });
  };
  window.addEventListener('hashchange', read);
  window.addEventListener('popstate', read);
  return () => {
    window.removeEventListener('hashchange', read);
    window.removeEventListener('popstate', read);
  };
});

const currentRoute = $derived(route || defaultRoute);
// A fragment route may carry a query (`#/m/commerce/Order/?customerId=x`).
const routeParts = $derived(splitRoute(currentRoute));
const pathParts = $derived(routeParts.path.split('/').filter(Boolean));
const sectionSlug = $derived(pathParts[0] === 's' ? pathParts[1] : undefined);
const packageId = $derived(
  pathParts[0] === 'packages' ? pathParts[1] : undefined,
);
// `/m/<pkg>/<Model>/`, a keyed entry, a record's view or edit page.
const modelRoute = $derived(
  pathParts[0] === 'm'
    ? parseModelRoute(pathParts.slice(1), hasNavKey)
    : undefined,
);
const model = $derived(
  modelRoute ? getModel(modelRoute.packageId, modelRoute.modelName) : undefined,
);
const applied = $derived(model ? recipeState.apply(model) : undefined);
const forms = $derived(
  model ? activeForms(recipeState.ids, recipes, model.id) : [],
);
// The slice a list page shows: a record's "View all" query, else the keyed
// entry's filter (the plain entry gives those rows up).
const scope = $derived.by(() => {
  if (!model || !modelRoute) return undefined;
  return (
    recordFilter(routeParts.search, model) ??
    pageScope(
      model.id,
      modelRoute.view,
      recipeState.ids.flatMap((id) => {
        const recipe = recipes.find((r) => r.id === id);
        return recipe ? recipeNav(recipe, i18n.t, i18n.hasMessage) : [];
      }),
    )
  );
});
const preset = $derived(scopePreset(scope));
// The list's heading and New noun follow its menu entry, as the static app's.
const entryWords = $derived.by(() => {
  if (!model || !modelRoute) return {};
  return menuEntryWords(
    model,
    navItemId(modelRoute.packageId, modelRoute.modelName, modelRoute.view),
    modelRoute.view,
    recipeState.ids.flatMap((id) => {
      const recipe = recipes.find((r) => r.id === id);
      return recipe ? recipeNav(recipe, i18n.t, i18n.hasMessage) : [];
    }),
    cookbookStore.layout,
    humanize,
  );
});
// The document title for every route a section page does not title itself
// (`CookbookSectionPage` sets its own): set as the route changes, so the
// previous page's title never lingers.
const pageTitle = $derived.by(() => {
  if (model)
    return entryWords.label ?? presentModelLabel(model, i18n, undefined, true);
  if (packageId) return presentPackageLabel(packageId, i18n);
  if (pathParts[0] === 'advanced-styles')
    return i18n.t(M['planner.copy.advanced_styles_692f0c']);
  if (pathParts[0] === 'ai') return 'AI models';
  return title;
});
const listNoun = $derived(
  entryWords.noun ??
    (model ? presentModelLabel(model, i18n).toLowerCase() : undefined),
);
// The planner's own pages (`#/configure/`, and any route no page above
// claims) show the customization controls; the header marks them current.
const configuring = $derived(
  !sectionSlug &&
    !packageId &&
    pathParts[0] !== 'advanced-styles' &&
    pathParts[0] !== 'ai' &&
    !(applied && model),
);
// `#/configure/<tab>/` opens that tab (the header's export shortcut is
// `#/configure/export/`); the tabs themselves keep the route as it is.
const routeTab = $derived(
  pathParts[0] === 'configure'
    ? PLANNER_TAB_IDS.find((id) => id === pathParts[1])
    : undefined,
);
$effect(() => {
  if (routeTab) plannerTab.active = routeTab;
});
// `#/configure/cookbooks/<id>/` opens that cookbook's detail on the Cookbooks
// tab; the hash router's own view transition is the swap, so none here.
// Opening one pushes the route, so browser Back returns to the grid.
// Any other configure route (`#/configure/`, where the header's Planner link
// and an empty app land, or another tab's) is the grid.
const routeCookbook = $derived(
  pathParts[0] === 'configure'
    ? pathParts[1] === 'cookbooks'
      ? (pathParts[2] ?? null)
      : null
    : undefined,
);
$effect(() => {
  if (routeCookbook !== undefined) void cookbookView.set(routeCookbook, false);
});
let openedHere = false;
onMount(() => {
  // The controller's `focus` (the assistant's "take me to it") opens a
  // section through this, as the static layout's does with its router.
  const previousOpen = plannerRuntime.openSection;
  const previousOpenPath = plannerRuntime.openPath;
  plannerRuntime.openSection = (id) => {
    location.hash = `#${shell.sectionPath(id)}`;
  };
  plannerRuntime.openPath = (path) => {
    const hash = `#${path}`;
    // The same fragment does not navigate: nothing to wait for.
    if (location.hash === hash) return Promise.resolve();
    const changed = new Promise<void>((resolve) => {
      window.addEventListener('hashchange', () => resolve(), { once: true });
    });
    location.hash = hash;
    return changed;
  };
  const previous = cookbookView.navigator;
  cookbookView.navigator = {
    open(id) {
      openedHere = true;
      location.hash = `#/configure/cookbooks/${encodeURIComponent(id)}/`;
    },
    close() {
      if (openedHere) {
        openedHere = false;
        history.back();
      } else location.replace('#/configure/cookbooks/');
    },
  };
  return () => {
    cookbookView.navigator = previous;
    plannerRuntime.openSection = previousOpen;
    plannerRuntime.openPath = previousOpenPath;
  };
});
const exporting = $derived(configuring && plannerTab.active === 'export');
/** The mount's own way around: a fragment route. */
const navigate = (path: string) => {
  location.hash = path;
};

function updateCookbook(next: ComponentProps<typeof CookbookApp>['cookbook']) {
  cookbookStore.apply(next as Cookbook);
}

const slotItems = $derived<ShellSlotItem[]>([
  {
    id: 'planner-project',
    label: i18n.t(M['planner.copy.project_settings_fccd73']),
    slot: 'leftSidebar.footer',
    render: projectSettings,
  },
  ...(headerAction
    ? [
        {
          id: 'planner-host-action',
          label: headerAction.label,
          slot: 'header.end' as const,
          render: hostAction,
        },
      ]
    : []),
  ...(backLink
    ? [
        {
          id: 'planner-back',
          label: backLink.label,
          slot: 'header.start' as const,
          render: back,
        },
      ]
    : []),
  ...(labelledNav
    ? [
        {
          id: 'planner-specs',
          label: i18n.t(M['planner.copy.specs_e1f443']),
          slot: 'header.end' as const,
          render: specsNav,
        },
        {
          id: 'planner-customize',
          label: i18n.t(M['planner.copy.features_5697d0']),
          slot: 'header.end' as const,
          render: featuresNav,
        },
        {
          id: 'planner-styles',
          label: i18n.t(M['planner.copy.styles_3626e7']),
          slot: 'header.end' as const,
          render: stylesNav,
        },
        {
          id: 'planner-export',
          label: buildLabel,
          slot: 'header.end' as const,
          render: buildNav,
        },
      ]
    : [
        {
          id: 'planner-customize',
          label: i18n.t(M['planner.copy.plan_the_app_98e27a']),
          slot: 'header.end' as const,
          render: customize,
        },
        {
          id: 'planner-export',
          label: nativeExportLabel,
          slot: 'header.end' as const,
          render: exportLink,
        },
      ]),
]);
// The shell's own `dock:assistant` button (header end, the dock tab on phones)
// opens the assistant dock; until the assistant can answer it is a link to the
// mount's AI setup page.
const dockToggles = $derived(
  assistant
    ? [plannerAssistantToggle(appHref('/ai/'), aiState.assistantReady, i18n.t)]
    : [],
);
</script>

{#snippet projectSettings()}
  <HeaderIconLink href="#/configure/settings/" label={i18n.t(M["planner.copy.project_settings_fccd73"])} icon="settings" transitionName="planner-project" current={configuring && plannerTab.active === 'settings'} />
{/snippet}
{#snippet hostAction()}
  {#if headerAction}
    <PlannerHostAction action={headerAction} {controller} nativeAssistant={assistant ? aiState.session.transport : undefined} />
  {/if}
{/snippet}

{#snippet back()}
  <a class="smrt-planner__back" href={backLink?.href} data-planner-back data-smrt-part="nav">
    <span aria-hidden="true">←</span>
    <span class="smrt-planner__back-label">{backLink?.label}</span>
  </a>
{/snippet}

{#snippet assistantDock(registry: DataSurfaceRegistry)}
  <ShellDockTool id="assistant" label={i18n.t(M["planner.copy.assistant_391e40"])}>
    {#snippet render()}
      <BrowserAssistant {registry} settingsHref={appHref('/ai/')} />
    {/snippet}
  </ShellDockTool>
{/snippet}

{#snippet sectionHeading({ section }: { section: CookbookSectionHeadingInfo })}
  <SectionHeading
    icon={section.icon}
    title={sectionTitle(section.title, fallbackTitle)}
    description={sectionInfo(section.id, recipes, i18n.t).description ?? section.description}
  />
{/snippet}

<!-- Labelled header navigation (`headerNav: 'labelled'`): one button per tab
     group. The route selects the tab; the click also does, for when the hash
     is already there. -->
{#snippet nav(group: NavGroup, label: string, transitionName: string, icon: { path?: string; name?: string })}
  <HeaderIconLink
    href={NAV_GROUP_HREF[group]}
    {label}
    path={icon.path}
    icon={icon.name}
    tone={group}
    current={configuring && navGroupOf(plannerTab.active) === group}
    {transitionName}
    onclick={() => {
      plannerTab.active = navEntryTab(group, plannerTab.active);
    }}
  />
{/snippet}
{#snippet specsNav()}{@render nav('specs', i18n.t(M["planner.copy.specs_e1f443"]), 'planner-specs', { path: SPECS_ICON })}{/snippet}
{#snippet featuresNav()}{@render nav('features', i18n.t(M["planner.copy.features_5697d0"]), 'planner-customize', { path: FEATURES_ICON })}{/snippet}
{#snippet stylesNav()}{@render nav('styles', i18n.t(M["planner.copy.styles_3626e7"]), 'planner-styles', { path: STYLES_ICON })}{/snippet}
{#snippet buildNav()}{@render nav('build', buildLabel, 'planner-export', { name: EXPORT_ICON })}{/snippet}

<!-- The chef's hat: the planner's own pages (Cookbooks, Recipes, Theme,
     Settings, Export), apart from the shell's pencil, which edits the layout. -->
{#snippet customize()}
  <HeaderIconLink
    href="#/configure/"
    label={i18n.t(M["planner.copy.plan_the_app_98e27a"])}
    path={CHEF_HAT_ICON}
    current={configuring && !exporting}
    transitionName="planner-customize"
    onclick={() => plannerTab.leaveExport()}
  />
{/snippet}

<!-- The export shortcut: the Export tab, where the cookbook is downloaded or
     sent to the kitchen. The route selects the tab; the click also does, for
     when the hash is already there. -->
{#snippet exportLink()}
  <HeaderIconLink
    href="#/configure/export/"
    label={nativeExportLabel}
    showLabel={showExportLabel}
    icon={EXPORT_ICON}
    current={exporting}
    transitionName="planner-export"
    onclick={() => {
      plannerTab.active = 'export';
    }}
  />
{/snippet}

<!--
  The shell's pencil (`layoutEditing`, start of the header) edits the menu
  and every section overview in place; each edit comes back through
  `oncookbookchange` and lands in the cookbook's `layout` / `overviews`, so it
  is saved, exported and imported with the rest of the plan. `loaders`,
  `widgetContext` and `resolveExport` wire the framework's own section pages
  (`CookbookSectionPage`, using existing themed cards with the planner's heading) to the
  sample data; `loaders.shortcuts` adds the record counts.
-->
<svelte:head>
  {#if !sectionSlug}<title>{pageTitle}</title>{/if}
</svelte:head>

<CookbookApp
  cookbook={cookbook as ComponentProps<typeof CookbookApp>['cookbook']}
  catalog={shellCatalog}
  {title}
  href={hashHref}
  currentHref={`#${currentRoute}`}
  homeHref={`#${defaultRoute}`}
  storageKey={SHELL_STORAGE_KEY}
  logoSrc={smrtMark}
  {slotItems}
  {dockToggles}
  dock={assistant ? assistantDock : undefined}
  loaders={plannerLoaders}
  {widgetContext}
  resolveExport={resolveRecipeExport}
  layoutEditing={{ slot: 'header.start' }}
  oncookbookchange={updateCookbook}
  {...plannerShellProps(i18n.t)}
>
  <ThemeBridge deferInitial={persistence === 'host'} presetOverride={applyCookbookTheme(shell.theme)} />
  <PlannerLifecycle {controller} {basePath} {inference} {persistence} {onready} {initialConversation} {cookbookOffers} {conversationalAction} nativeAssistant links="hash" onreset={resetProject} />
  <main class="smrt-planner__content" data-smrt-part="body">
    {#if sectionSlug}
      {#if cookbookStore.loaded}
        {#key `${sectionSlug}:${dataGeneration}`}
          <CookbookSectionPage
            sectionId={sectionIdFromSlug(sectionSlug)}
            heading={sectionHeading}
          />
        {/key}
      {/if}
    {:else if packageId}
      <PackagePage id={packageId} backHref="#/configure/" />
    {:else if pathParts[0] === 'advanced-styles'}
      <AdvancedStyles backHref="#/configure/" />
    {:else if pathParts[0] === 'ai'}
      <AiModelsPage backHref="#/configure/" />
    {:else if model?.id === RUNTIME_REPORT_MODEL}
      <!-- Saved reports: smrt-reports' screens over the plan's sample data. -->
      <PlannerReports recordId={modelRoute?.recordId} />
    {:else if applied && model && modelRoute?.recordId}
      {#key `${model.id}:${modelRoute.recordId}`}
        <RecordView
          packageId={modelRoute.packageId}
          modelName={modelRoute.modelName}
          recordId={modelRoute.recordId}
          mode={modelRoute.mode}
          href={hashHref}
          {navigate}
        />
      {/key}
    {:else if applied && model}
      <ModelWorkspace model={applied.model} fields={applied.fields} {forms} {scope} {preset} title={entryWords.heading} noun={listNoun} href={hashHref} />
    {:else if entryMode === 'planning' && recipeState.ids.length === 0 && recipeState.features.length === 0 && (!route || /^\/configure\/?$/.test(route))}
      <section aria-label={i18n.t(M["planner.copy.app_planning_8a2e56"])} role="status"><h1>{i18n.t(M["planner.copy.your_app_starts_here_0b322d"])}</h1><p>{i18n.t(M["planner.copy.the_planner_will_show_your_app_here_as_we_plan_it_16fdfa"])}</p><a href="#/configure/cookbooks/">{i18n.t(M["planner.copy.browse_cookbooks_365466"])}</a></section>
    {:else}
      <PlannerControls onreset={resetProject} {resetDisabledReason} {exportAction} {projectPersistence} nativeAssistant={assistant ? aiState.session.transport : undefined} {controller} {basePath} {inference} {persistence} {themeControls} {tabs} {headerNav} managedByParent layout="shell" advancedStylesHref="#/advanced-styles/" />
    {/if}
  </main>
</CookbookApp>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  /* `view-transition-name`s: one per surface per screen (a duplicate aborts
  the transition). AppShell names its brand, nav and dock (`smrt-shell-*`,
  reserved); these are the planner's own. Like the shell's, they apply only
  while a transition runs (`html[data-smrt-view-transition]`, set by
  `runViewTransition`): a name makes a stacking context, and a permanent
  one on `.smrt-planner__content` trapped the record page's phone edit sheet
  under the shell's top bar. */
  .smrt-planner__content {
    width: min(100%, 72rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6);
  }
  .smrt-planner__back {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    block-size: 2rem;
    padding-inline: var(--smrt-spacing-2);
    white-space: nowrap;
  }
  /* Phone width: the arrow alone, so the brand and the header's actions keep
  their room (the label stays the link's accessible name). Same breakpoint
  as the shell's phone layout. */
  @media (max-width: 48rem) {
    .smrt-planner__back {
      justify-content: center;
      min-inline-size: 2rem;
    }
    .smrt-planner__back-label {
      position: absolute;
      inline-size: 0.0625rem;
      block-size: 0.0625rem;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
}

@layer smrt.theme {
  :global([data-smrt-view-transition]) .smrt-planner__content {
    view-transition-name: planner-content;
  }
  :global([data-smrt-view-transition]) .smrt-planner__back {
    view-transition-name: planner-back;
  }
  .smrt-planner__back {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
    text-decoration: none;
    border-radius: var(--smrt-radius-medium, 0.5rem);
  }
  .smrt-planner__back:hover {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
    color: var(--smrt-color-on-surface);
  }
  .smrt-planner__back:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
}

</style>
