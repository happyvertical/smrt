/**
 * The models a section overview's option editor offers: the app's, i.e. the
 * added recipes' models and the features' entries, each once, labelled as the
 * menu would. The standalone section page and the mounted `Planner`'s section
 * view compute the same list from the same inputs.
 */
import type { OverviewModelChoice } from '@happyvertical/smrt-svelte/overview';
import type { CatalogModel } from '../catalog/types.ts';
import type { PlannerFieldTranslator } from '../i18n/fields.js';
import { presentModelLabel } from '../i18n/models.js';
import { recipeModels } from '../recipes/index.ts';
import type { Recipe } from '../recipes/types.ts';
import type { SectionEntry } from '../sections/entries.ts';

export function overviewModelChoices(
  added: readonly Recipe[],
  index: ReadonlyMap<string, SectionEntry>,
  i18n?: PlannerFieldTranslator,
): OverviewModelChoice[] {
  const ids = new Set<string>();
  const choices: OverviewModelChoice[] = [];
  const offer = (model: CatalogModel) => {
    const { id } = model;
    if (ids.has(id)) return;
    ids.add(id);
    choices.push({
      value: id,
      label: presentModelLabel(model, i18n, undefined, true),
    });
  };
  for (const recipe of added) {
    for (const { model } of recipeModels(recipe)) offer(model);
  }
  for (const entry of index.values()) offer(entry.model);
  return choices;
}
