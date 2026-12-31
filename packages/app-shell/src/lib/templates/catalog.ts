// The template catalog: starting points for an app, listed and applied by the
// shell. One canonical format: a catalog entry wraps the engine's own
// `Template` (`format: 1`, the same document `exportTemplate` writes and
// `importTemplate` reads), so a template applies through the ordinary,
// reviewable change path (one waiting change, then Apply, undoable from
// History). Pure: no host, no filesystem; the server wires the product's own
// templates in (`lib/server/templates.ts`).
//
// Products add templates by id and hide shipped ones; an entry with a shipped
// id replaces it.
//
// A starter (#6694) is a template whose definition names package recipes
// (`definition.recipes`): applying it turns those on first, then adds the
// template's own lists. The lists a recipe brings are the package's, so a
// starter does not spell them out, and it loads before any package is
// installed: whether its recipes are offered is asked when it is listed and
// when it is applied (`lib/server/templates.ts`).

import type { Template } from '../../engine/commands.ts';
import { type AppDefinition, validate } from '../../engine/definition.ts';

export const TEMPLATE_ICONS = [
  'people',
  'receipt',
  'box',
  'calendar',
  'wrench',
  'list',
] as const;
export type TemplateIconName = (typeof TEMPLATE_ICONS)[number];

export interface TemplateEntry {
  /** Stable id: lowercase letters, digits and hyphens. */
  id: string;
  name: string;
  /** One short line. */
  description: string;
  icon: TemplateIconName;
  /** The engine template that is imported (a definition; records optional). */
  template: Template;
}

/** What the picker shows: no method code, no records, nothing to execute. */
export interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  icon: TemplateIconName;
  source: 'shipped' | 'product';
  /**
   * The package recipes applying turns on (a starter), by id with words to
   * show. Absent for a template of plain lists.
   */
  recipes?: { id: string; label: string }[];
  /** What applying creates: models, visible fields and resolved relationships. */
  models: {
    name: string;
    label: string;
    fields: string[];
    /** Display labels for visible reference fields and their destination models. */
    relationships?: { field: string; target: string }[];
  }[];
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
// A recipe id as packages write them (`products.simple`): the rule the
// package scanner holds a manifest to (`scanner/src/recipes.ts`).
const RECIPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z0-9][a-z0-9_-]*)+$/;
const MAX_RECIPE_LENGTH = 128;
const MAX_RECIPES = 40;

/** The package recipes a template turns on, in the order it wrote them. */
export function templateRecipes(entry: TemplateEntry): string[] {
  return [...new Set(entry.template.definition.recipes ?? [])];
}

/**
 * The template's own lists: a model that extends a recipe's is brought by the
 * recipe, not defined by the template.
 */
export function ownModels(definition: AppDefinition): AppDefinition['models'] {
  // Only a starter has recipe lists to leave out, and only a model that
  // names what it extends is one: anything else is the template's own and
  // is checked as written.
  if (!definition.recipes?.length) return definition.models;
  return Object.fromEntries(
    Object.entries(definition.models).filter(
      ([, model]) => !(typeof model?.extends === 'string' && model.extends),
    ),
  );
}

const words = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());

/** Why an entry cannot be listed, or null. */
export function entryProblem(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object') return 'not an object';
  const e = entry as Partial<TemplateEntry>;
  if (typeof e.id !== 'string' || !ID.test(e.id)) return 'invalid id';
  if (typeof e.name !== 'string' || !e.name.trim()) return 'missing name';
  if (typeof e.description !== 'string') return 'missing description';
  if (!TEMPLATE_ICONS.includes(e.icon as TemplateIconName))
    return `icon is one of ${TEMPLATE_ICONS.join(', ')}`;
  const t = e.template;
  if (!t || t.format !== 1 || !t.definition) return 'not a format 1 template';
  const models: unknown = t.definition.models;
  if (!models || typeof models !== 'object' || Array.isArray(models))
    return 'invalid definition: models must be an object';
  const recipes: unknown =
    t.definition.recipes === undefined ? [] : t.definition.recipes;
  if (
    !Array.isArray(recipes) ||
    recipes.length > MAX_RECIPES ||
    recipes.some(
      (id) =>
        typeof id !== 'string' ||
        id.length > MAX_RECIPE_LENGTH ||
        !RECIPE.test(id),
    )
  )
    return 'recipes is a list of recipe ids such as products.simple';
  // The recipes belong to packages that may not be installed yet, and the
  // lists they bring are theirs: what is checked here is the template's own.
  const errors = validate({
    ...t.definition,
    recipes: [],
    models: ownModels(t.definition),
  });
  if (errors.length) return `invalid definition: ${errors[0]}`;
  if (t.records && Object.keys(t.records).length)
    return 'templates carry structure only, not records';
  if (
    Object.values(t.definition.models).some(
      (m) => m.methods && Object.keys(m.methods).length,
    )
  )
    return 'templates cannot carry method code';
  return null;
}

export function summarize(
  entry: TemplateEntry,
  source: TemplateSummary['source'],
): TemplateSummary {
  const { id, name, description, icon } = entry;
  const models = ownModels(entry.template.definition);
  const modelLabel = (model: string) => models[model].label ?? words(model);
  const recipes = templateRecipes(entry).map((recipe) => ({
    id: recipe,
    label: words(recipe.replace(/[.-]/g, ' ')),
  }));
  return {
    id,
    name,
    description,
    icon,
    source,
    ...(recipes.length ? { recipes } : {}),
    models: Object.entries(models).map(([model, definition]) => {
      const fields: string[] = [];
      const relationships: { field: string; target: string }[] = [];
      for (const [name, field] of Object.entries(definition.fields)) {
        if (field.hidden) continue;
        const label = field.label ?? words(name);
        fields.push(label);
        if (
          field.type === 'reference' &&
          field.ref &&
          Object.hasOwn(models, field.ref)
        ) {
          relationships.push({ field: label, target: modelLabel(field.ref) });
        }
      }
      return {
        name: model,
        label: modelLabel(model),
        fields,
        ...(relationships.length > 0 ? { relationships } : {}),
      };
    }),
  };
}

export class TemplateCatalog {
  private readonly entries = new Map<
    string,
    { entry: TemplateEntry; source: TemplateSummary['source'] }
  >();
  private readonly hidden = new Set<string>();

  constructor(shipped: readonly TemplateEntry[] = []) {
    for (const entry of shipped) this.add(entry, 'shipped');
  }

  private add(entry: TemplateEntry, source: TemplateSummary['source']) {
    const problem = entryProblem(entry);
    if (problem)
      throw new Error(`template ${(entry as TemplateEntry)?.id}: ${problem}`);
    this.entries.set(entry.id, { entry, source });
  }

  /** A product's own template; the same id replaces a shipped one. */
  register(entry: TemplateEntry): void {
    this.add(entry, 'product');
  }

  /** Keep shipped (or any) templates out of the list. */
  hide(...ids: string[]): void {
    for (const id of ids) this.hidden.add(id);
  }

  list(): TemplateSummary[] {
    return [...this.entries.values()]
      .filter(({ entry }) => !this.hidden.has(entry.id))
      .map(({ entry, source }) => summarize(entry, source));
  }

  /** The entry to apply, or undefined (unknown or hidden). */
  get(id: string): TemplateEntry | undefined {
    const found = this.entries.get(id);
    return found && !this.hidden.has(id) ? found.entry : undefined;
  }
}
