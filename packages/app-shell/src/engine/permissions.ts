// The permission slugs of an app's definition (#5188): the `<collection>.<action>`
// names core's `operationPermissionOf` reads for the app's runtime models.
// Kept apart from principal.ts, which the worker handle imports on the main
// thread and so must not pull in the definition (and with it the reports package).

import {
  type AppDefinition,
  CRUD_ACTIONS,
  type ModelDef,
  tableFor,
  toolNamesFor,
} from './definition.ts';

/**
 * The collection segment of a model's slugs in the app: its table (a shipped
 * model's own, which `tableFor` resolves). Core reads the registered collection
 * instead, which a package may name otherwise: see {@link coreSlugs}.
 */
export const collectionOf = (model: string, md: ModelDef) =>
  tableFor(model, md);

/** `<collection>.<action>` of one model. */
export const slugFor = (def: AppDefinition, model: string, action: string) =>
  `${collectionOf(model, def.models[model])}.${action}`;

/** Every slug of the app: list/get/create/update/delete and each method, per model. */
export function appPermissionSlugs(def: AppDefinition): string[] {
  const out: string[] = [];
  for (const [m, md] of Object.entries(def.models))
    for (const a of [...CRUD_ACTIONS, ...Object.keys(md.methods ?? {})])
      out.push(`${collectionOf(m, md)}.${a}`);
  return out;
}

/**
 * What `slugs` amount to in core's own checks. Two things differ there:
 *
 * - The app's vocabulary splits a read into `.list` and `.get`, which
 *   `authorize.ts` requires of the operation itself; either one makes the model
 *   readable to core (a member row, a linked label), as it does for a reference
 *   (`limitedCaller` in `app-runtime.ts`).
 * - Core names a package's model by the package's collection (`stocklevels`),
 *   the app by its table (`inventory_stock_levels`). `coreSlug` is core's own
 *   answer for a model.
 */
export function coreSlugs(
  def: AppDefinition,
  slugs: readonly string[],
  coreSlug: (model: string, action: string) => string,
): string[] {
  const held = new Set(slugs);
  return Object.entries(def.models).flatMap(([m, md]) => {
    const collection = collectionOf(m, md);
    const actions = [...CRUD_ACTIONS, ...Object.keys(md.methods ?? {})].filter(
      (action) => held.has(`${collection}.${action}`),
    );
    if (actions.includes('list') || actions.includes('get'))
      actions.push('read');
    return actions.map((action) => coreSlug(m, action));
  });
}

/** The model and action a generated tool name stands for. */
export function toolTarget(
  def: AppDefinition,
  name: string,
): { model: string; action: string } | null {
  for (const [m, md] of Object.entries(def.models)) {
    const names = toolNamesFor(m, md);
    const i = names.indexOf(name);
    if (i < 0) continue;
    const actions = [...CRUD_ACTIONS, ...Object.keys(md.methods ?? {})];
    return { model: m, action: actions[i] };
  }
  return null;
}

/** The model whose table is `table`, if the app owns one. */
export function modelOfTable(def: AppDefinition, table: string): string | null {
  for (const [m, md] of Object.entries(def.models))
    if (tableFor(m, md) === table) return m;
  return null;
}
