<script lang="ts">
/**
 * `CookbookApp` (#3749): `AppShell` driven by a cookbook. A generated app
 * needs a layout that renders this with `smrt.cookbook.json` (validated) and
 * the catalog the server helper loads, plus one route that renders
 * `CookbookSectionPage`.
 *
 * It builds the navigation, layout, theme and section overviews with
 * `buildCookbookShell`, keeps layout and overview edits in memory, and hands
 * each edit to `oncookbookchange` for the host to persist.
 */

import { localizeRecipeDefinition } from '@happyvertical/smrt-core/cookbook/engine';
import { resolveCookbookFieldPolicy } from '@happyvertical/smrt-fields/policy';
import {
  createI18nContext,
  tryGetI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { createRawSnippet, mount, unmount, untrack } from 'svelte';
import { M } from '../../i18n/strings.workspace.js';
import AppShell from '../app/AppShell.svelte';
import type { ShellSlotItem } from '../app/slot-item.js';
import { parseRecipeExportRef } from '../overview/recipe-widgets.js';
import {
  resolveWidgetComponents,
  type WidgetComponents,
  type WidgetRegistry,
} from '../overview/registry.js';
import type { OverviewOverride } from '../overview/types.js';
import {
  isShellLayoutEmpty,
  type ShellLayout,
} from '../workspace/admin-shell/layout.js';
import type { CookbookAppProps } from './app-props.js';
import { applyNavBadges, navBadgeIds } from './badges.js';
import { applyCookbookTheme } from './brand-theme.js';
import { buildCookbookShell, cookbookScreenDefinition } from './build.js';
import { type CookbookContext, setCookbookContext } from './context.js';
import {
  createCookbookRegistry,
  resolveInstalledRecipeExport,
} from './registry.js';

let {
  cookbook,
  catalog,
  fieldPolicies,
  assistant,
  embed = false,
  loaders,
  badges,
  widgetContext,
  resolveExport: suppliedResolveExport,
  oncookbookchange,
  recipeOrder,
  shellComponent,
  entryPath,
  sectionPath,
  href,
  title,
  navMode = 'sections-with-items',
  slotItems = [],
  children,
  panel,
  panelEnabled,
  panelToggle,
  panelLabel,
  ...shellProps
}: CookbookAppProps = $props();
// The public prop hides Svelte's branded internal parameter. Svelte supplies
// it when rendering the component, including across linked app checkouts.
const Shell = $derived((shellComponent ?? AppShell) as typeof AppShell);
const parentI18n = tryGetI18nContext();
const ownI18n = untrack(() => createI18nContext(shellProps.i18n, parentI18n));
$effect(() => {
  ownI18n.snapshot = shellProps.i18n;
});
const t = ownI18n.t;
const localizedCatalog = $derived({
  ...catalog,
  recipes: catalog.recipes.map((recipe) => localizeRecipeDefinition(recipe, t)),
});
// A host may rebuild `assistant` whenever its page data reloads. The dock
// starts over for a new transport or registry, so pass each on only when it is
// a different one, or the composer would lose its focus and attachments.
const assistantTransport = $derived(assistant?.transport);
const assistantRegistry = $derived(assistant?.registry);
const assistantLabel = $derived(
  assistant?.label ?? t(M['ui.cookbook.assistant']),
);

const resolveExport = $derived(
  suppliedResolveExport ??
    ((specifier: string, exportName: string) =>
      resolveInstalledRecipeExport(specifier, exportName, {
        recipes: cookbook.recipes,
      })),
);

const shell = $derived(
  buildCookbookShell({
    cookbook,
    catalog: localizedCatalog,
    sourceCatalog: catalog,
    translate: t,
    hasMessage: ownI18n.hasMessage,
    ...(title ? { title } : {}),
    ...(recipeOrder ? { recipeOrder } : {}),
    ...(entryPath ? { entryPath } : {}),
    ...(sectionPath ? { sectionPath } : {}),
    ...(href ? { href } : {}),
    dataWidgets: Boolean(loaders?.metric && loaders?.records),
  }),
);

// Badge counts: asked for the ids on screen, again when the page or the host
// says so. A failed query draws no badge rather than a stale one.
let counts = $state.raw<Readonly<Record<string, number>>>({});
let badgeTick = $state(0);
const badgeKey = $derived(navBadgeIds(shell.entries).join(' '));

$effect(() => badges?.subscribe?.(() => untrack(() => badgeTick++)));

$effect(() => {
  const source = badges;
  const ids = badgeKey ? badgeKey.split(' ') : [];
  void badgeTick;
  void shellProps.currentHref;
  if (!source || ids.length === 0) {
    counts = {};
    return;
  }
  const abort = new AbortController();
  void (async () => {
    try {
      const next = await source.load(ids, { signal: abort.signal });
      if (!abort.signal.aborted) counts = next ?? {};
    } catch {
      if (!abort.signal.aborted) counts = {};
    }
  })();
  return () => abort.abort();
});

// Local copies the user edits; they follow the cookbook whenever it changes.
let layout = $state.raw<ShellLayout | null>(untrack(() => shell.layout));
let overrides = $state.raw<Record<string, unknown>>(
  untrack(() => storedOverrides()),
);

function storedOverrides(): Record<string, unknown> {
  return { ...(cookbook.overviews ?? {}) };
}

let previousCookbook = untrack(() => cookbook);
$effect(() => {
  const current = cookbook;
  // Structural catalog arrivals may expose stored pages. Locale-only presentation
  // never resets local edits, and absent/loading pages retain their raw overrides.
  void catalog;
  void recipeOrder;
  untrack(() => {
    if (current !== previousCookbook) {
      previousCookbook = current;
      layout = shell.layout;
      overrides = storedOverrides();
    } else {
      overrides = { ...storedOverrides(), ...overrides };
    }
  });
});

function emit() {
  if (!oncookbookchange) return;
  const next = { ...cookbook };
  if (isShellLayoutEmpty(layout)) delete next.layout;
  else next.layout = layout as ShellLayout;
  if (Object.keys(overrides).length > 0) {
    next.overviews = overrides as NonNullable<typeof next.overviews>;
  } else delete next.overviews;
  oncookbookchange(next);
}

const preset = $derived(applyCookbookTheme(shell.theme));

// Widget registry: core widgets plus the recipes' `widget` surfaces.
let registry = $state.raw<WidgetRegistry | null>(null);
let components = $state.raw<WidgetComponents>(new Map());

// Keyed by content: an edit rebuilds `shell` but must not rebuild the registry.
const widgetsKey = $derived(JSON.stringify(shell.widgets));
const shellWidgetsKey = $derived(JSON.stringify(shell.shellWidgets));

$effect(() => {
  void widgetsKey;
  const widgets = untrack(() => shell.widgets);
  const resolve = resolveExport;
  const dataLoaders = loaders;
  let cancelled = false;
  void (async () => {
    const created = await createCookbookRegistry({
      ...(dataLoaders ? { loaders: dataLoaders } : {}),
      widgets,
      ...(resolve ? { resolveExport: resolve } : {}),
    });
    const resolved = await resolveWidgetComponents(
      created.registry.list().map((def) => def.type),
      created.registry,
    );
    if (cancelled) return;
    components = resolved;
    registry = created.registry;
  })();
  return () => {
    cancelled = true;
  };
});

// Recipe `shell-widget` surfaces become movable slot items.
let recipeSlotItems = $state.raw<ShellSlotItem[]>([]);

$effect(() => {
  void shellWidgetsKey;
  const widgets = untrack(() => shell.shellWidgets);
  const resolve = resolveExport;
  if (!resolve || widgets.length === 0) {
    recipeSlotItems = [];
    return;
  }
  let cancelled = false;
  void (async () => {
    const items: ShellSlotItem[] = [];
    for (const widget of widgets) {
      // This recipe needs authenticated transport/registry bindings supplied by the host panel.
      if (widget.recipeId === 'chat.assistant') continue;
      const ref = parseRecipeExportRef(widget.export);
      if (!ref) continue;
      try {
        const loaded = (await resolve(ref.specifier, ref.exportName)) as
          | { default?: unknown }
          | ((...args: never[]) => unknown)
          | undefined;
        const component =
          loaded && typeof loaded === 'object' && 'default' in loaded
            ? loaded.default
            : loaded;
        if (typeof component !== 'function') continue;
        items.push({
          id: `recipe:${widget.recipeId}:${ref.exportName}`,
          label: widget.label,
          slot: widget.slot,
          render: createRawSnippet(() => ({
            render: () => '<span data-cookbook-slot-widget></span>',
            setup: (node: Element) => {
              const instance = mount(component as never, {
                target: node as HTMLElement,
              });
              return () => {
                void unmount(instance);
              };
            },
          })),
        });
      } catch {
        // A widget that cannot load is left out; the shell still renders.
      }
    }
    if (!cancelled) recipeSlotItems = items;
  })();
  return () => {
    cancelled = true;
  };
});

const models = $derived.by(() => {
  const seen = new Set<string>();
  const choices: { value: string; label: string }[] = [];
  for (const entry of shell.entries.values()) {
    if (seen.has(entry.model.id)) continue;
    seen.add(entry.model.id);
    choices.push({
      value: entry.model.id,
      label: entry.label,
    });
  }
  return choices;
});

setCookbookContext({
  get resolveExport() {
    return resolveExport;
  },
  fieldPolicy(definition) {
    return (
      fieldPolicies?.[definition.objectRef] ??
      resolveCookbookFieldPolicy(definition, cookbook, localizedCatalog.recipes)
    );
  },
  get fieldPolicies() {
    return fieldPolicies;
  },
  screenDefinition(definition, entryId) {
    return cookbookScreenDefinition(
      shell,
      definition,
      entryId,
      t,
      ownI18n.hasMessage,
    );
  },
  get shell() {
    return shell;
  },
  get registry() {
    return registry;
  },
  get components() {
    return components;
  },
  get models() {
    return models;
  },
  overrideFor: (id) => overrides[id] ?? null,
  setOverride: (id, override: OverviewOverride | null) => {
    const next = { ...overrides };
    if (override === null) delete next[id];
    else next[id] = override;
    overrides = next;
    emit();
  },
  widgetContext: () => widgetContext?.() ?? {},
} satisfies CookbookContext);
</script>

<Shell
  {...shellProps}
  panel={assistant && !embed ? assistantPanel : panel}
  panelEnabled={assistant ? !embed : panelEnabled}
  panelToggle={assistant ? (embed ? false : { label: assistantLabel }) : panelToggle}
  panelLabel={assistant ? assistantLabel : panelLabel}
  webmcp={assistant && shellProps.webmcp !== false &&
    !(typeof shellProps.webmcp === 'object' && shellProps.webmcp.ui === false) ? {
    ...(typeof shellProps.webmcp === 'object' ? shellProps.webmcp : {}),
    ui: {
      ...(typeof shellProps.webmcp === 'object' && typeof shellProps.webmcp.ui === 'object' ? shellProps.webmcp.ui : {}),
      dataSurfaceRegistry: assistant.registry,
    },
  } : shellProps.webmcp}
  title={shell.title}
  {navMode}
  navGroups={applyNavBadges(shell.navGroups, shell.entries, counts)}
  {layout}
  onlayoutchange={(next) => {
    layout = next;
    emit();
  }}
  {preset}
  palette={shell.theme.palette ?? shellProps.palette}
  colorScheme={shell.theme.colorScheme}
  borderRadius={shell.theme.borderRadius}
  density={shell.theme.density}
  contrast={shell.theme.contrast}
  sectionHref={(id) => shell.sectionPath(id)}
  slotItems={[...slotItems, ...recipeSlotItems]}
>
  {@render children()}
</Shell>

{#snippet assistantPanel({ open }: { open: boolean })}
  {#if assistant && !embed}
    {@const Dock = assistant.component}
    <section class="smrt-cookbook-app__cookbook-assistant" aria-label={assistantLabel} hidden={!open}>
      <Dock transport={assistantTransport!} registry={assistantRegistry!} contextMode="server" visible={open} currentHref={shellProps.currentHref} messageFormat="markdown" toolPresentation={assistant.toolPresentation} introduction={assistant.introduction} dictation={assistant.dictation ?? null} transcribe={assistant.transcribe ?? null} dictationSetup={assistant.dictationSetup ?? null} speakReplies={assistant.speakReplies} />
    </section>
  {/if}
{/snippet}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-cookbook-app__cookbook-assistant {
    height: 100%;
    min-height: 0;
  }
}

@layer smrt.theme {
  .smrt-cookbook-app__cookbook-assistant {
    color: var(--smrt-color-on-surface);
  }
}
</style>
