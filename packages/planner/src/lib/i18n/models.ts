import { modelLabelMessageKey } from '@happyvertical/smrt-core/ui-metadata';
import type { Catalog, CatalogModel } from '../catalog/types.ts';
import { humanize, pluralize } from '../data/format.ts';
import { childTitle, lineageNames } from '../recipes/plumbing.ts';
import type { PlannerFieldTranslator } from './fields.js';

const resolve = (
  key: string | undefined,
  fallback: string,
  i18n?: PlannerFieldTranslator,
) => (key && i18n?.hasMessage(key) ? i18n.t(key) : fallback);

/** Explicit caller text wins, including an empty string. Inflection uses raw English only. */
export function presentModelLabel(
  model: Pick<CatalogModel, 'id' | 'name' | 'labelKey' | 'pluralLabelKey'>,
  i18n?: PlannerFieldTranslator,
  override?: string,
  plural = false,
): string {
  if (override !== undefined) return override;
  const fallback = humanize(model.name);
  return resolve(
    plural ? model.pluralLabelKey : model.labelKey,
    plural ? pluralize(fallback) : fallback,
    i18n,
  );
}

/** Creation-only description hints survive normal UI projection copies. */
export function presentModelDescription(
  model: CatalogModel,
  i18n?: PlannerFieldTranslator,
): string | undefined {
  return model.description == null || model.description === ''
    ? model.description
    : resolve(model.descriptionKey, model.description, i18n);
}

/** Child-owned context keys include both qualified identities, never translated words. */
export function childCaptionMessageKey(
  childId: string,
  parentId: string,
  plural = false,
): string | undefined {
  const child = modelLabelMessageKey(childId)?.replace(/\.label$/, '');
  const parent = modelLabelMessageKey(parentId)?.replace(/\.label$/, '');
  return child && parent
    ? `${child}.contexts.${parent}.${plural ? 'plural_label' : 'label'}`
    : undefined;
}

/** Carry a separate singular; translated plurals must never be stripped or inflected. */
export function presentChildCaptions(
  catalog: Catalog,
  child: CatalogModel,
  parentId: string,
  i18n?: PlannerFieldTranslator,
): { title: string; noun: string } {
  const parents = lineageNames(catalog, parentId);
  const prefix = parents.find(
    (parent) =>
      child.name.length > parent.length && child.name.startsWith(parent),
  );
  if (!prefix)
    return {
      title: presentModelLabel(child, i18n, undefined, true),
      noun: presentModelLabel(child, i18n).toLowerCase(),
    };
  return {
    title: resolve(
      child.labelKey
        ? childCaptionMessageKey(child.id, parentId, true)
        : undefined,
      childTitle(child.name, parents),
      i18n,
    ),
    noun: resolve(
      child.labelKey ? childCaptionMessageKey(child.id, parentId) : undefined,
      humanize(child.name.slice(prefix.length)),
      i18n,
    ).toLowerCase(),
  };
}
