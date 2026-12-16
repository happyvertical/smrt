import { cookbookModelCatalog } from '@happyvertical/smrt-core/app-models';
import { cookbookApiModelRefs } from '@happyvertical/smrt-core/cookbook';
import { adopt } from '@happyvertical/smrt-core/cookbook/engine';
import {
  CookbookToolError,
  type CookbookToolOptions,
} from '@happyvertical/smrt-core/cookbook/tools';
import { buildCookbookShell } from '@happyvertical/smrt-svelte/cookbook/server';
import {
  applyShellLayout,
  shellNavGroupId,
} from '@happyvertical/smrt-svelte/workspace/layout';
import type { Cookbook } from '@happyvertical/smrt-types';

/** One compiled-coverage check for tool drafts and the durable editor. */
export function createCompositionAdmission(
  catalog: CookbookToolOptions['catalog'],
  hostedModels: readonly string[] | undefined,
) {
  if (hostedModels === undefined) return undefined;
  const hosted = new Set(hostedModels);
  const recipes = new Map(catalog.recipes.map((recipe) => [recipe.id, recipe]));

  function collectionNavigation(cookbook: Cookbook) {
    const shell = buildCookbookShell({
      cookbook,
      catalog: cookbookModelCatalog(catalog, cookbook.models),
    });
    const bindings = new Map<string, string>();
    const capture = (
      id: string,
      kind: 'route' | 'suggested' | 'visible',
      section: string | null,
      href?: string,
    ) => {
      const entry = shell.entries.get(id);
      if (!entry) return;
      const key = JSON.stringify([
        kind,
        section,
        id,
        entry.recipeId,
        entry.path,
        href ?? entry.href,
        entry.model.id,
      ]);
      bindings.set(key, entry.model.id);
    };
    // A hidden collection page remains addressable by its canonical link.
    for (const id of shell.entries.keys()) capture(id, 'route', null);

    const layouts = [
      ['suggested', { nav: [], groups: shell.navGroups }],
      [
        'visible',
        applyShellLayout([], shell.navGroups, undefined, shell.layout),
      ],
    ] as const;
    for (const [kind, layout] of layouts) {
      // Saved tenant and personal layouts can selectively hide each suggested
      // section. Moving an item between them can disclose a formerly hidden link.
      for (const item of layout.nav)
        if (item.id) capture(item.id, kind, null, item.href);
      for (const group of layout.groups) {
        const section = shellNavGroupId(group);
        for (const item of group.items)
          if (item.id) capture(item.id, kind, section, item.href);
      }
    }
    return bindings;
  }

  return (before: Cookbook, after: Cookbook) => {
    // Host publication also adopts the document and expands its dependencies.
    const current = adopt(catalog, before);
    const staged = adopt(catalog, after);
    const existingApi = new Set(cookbookApiModelRefs(current, recipes));
    const previousNavigation = collectionNavigation(current);
    const nextNavigation = collectionNavigation(staged);
    const introduced = new Set([
      ...cookbookApiModelRefs(staged, recipes).filter(
        (ref) => !existingApi.has(ref),
      ),
      ...[...nextNavigation]
        .filter(([binding]) => !previousNavigation.has(binding))
        .map(([, ref]) => ref),
    ]);
    const missing = [...introduced].filter((ref) => {
      if (hosted.has(ref)) return false;
      const models = after.models;
      const boundary = ref.lastIndexOf(':');
      // Authored runtime lists already have dynamic REST and WebMCP definitions.
      return !(
        models?.packageName === ref.slice(0, boundary) &&
        Object.hasOwn(models.lists, ref.slice(boundary + 1))
      );
    });
    if (missing.length > 0)
      throw new CookbookToolError(
        'unavailable',
        `These models are not compiled into the starter: ${missing.sort().join(', ')}. Add them to hostedModels in smrt.application.json and rebuild before applying this recipe change.`,
      );
  };
}
