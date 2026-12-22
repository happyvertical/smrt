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
 * The collection segment of a model's slugs: core's `operationPermissionOf`
 * reads a runtime model's registered collection, which is its table (a
 * subclass of a shipped model takes its parent's, which `tableFor` resolves).
 * `principal.test.ts` asserts this against core's own function.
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
 * The `<collection>.read` slugs core requires of a generated read, for a caller
 * holding `slugs`. The app's own vocabulary splits a read into `.list` and
 * `.get`, which `authorize.ts` requires of the operation itself; either one
 * makes the model readable to core (a member row, a linked label), as it does
 * for a reference (`limitedCaller` in `app-runtime.ts`).
 */
export function coreReadSlugs(
  def: AppDefinition,
  slugs: readonly string[],
): string[] {
  const held = new Set(slugs);
  return Object.entries(def.models).flatMap(([m, md]) => {
    const collection = collectionOf(m, md);
    return held.has(`${collection}.list`) || held.has(`${collection}.get`)
      ? [`${collection}.read`]
      : [];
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
