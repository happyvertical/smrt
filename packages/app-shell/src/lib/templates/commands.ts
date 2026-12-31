// A catalog template as the ordinary builder commands that make it: one
// `defineModel` per model, referenced models first. Using the commands the
// assistant itself uses (rather than `importTemplate`, which needs an empty
// app) lets a template be added to an app that already has models, as one
// reviewable change that History can undo.
import type { Command, FieldDef } from '../../engine/index.ts';
import { ownModels, type TemplateEntry, templateRecipes } from './catalog.ts';

/** What one recipe builds on (the engine's `requires` and `requiresAny`). */
export interface RecipeNeeds {
  /** Every one of these must be on first. */
  all?: readonly string[];
  /** One of each of these sets must be on first. */
  any?: readonly (readonly string[])[];
}

/** What the app already has, and what each recipe builds on. */
export interface TemplateRecipes {
  /** Recipes already on: they are not turned on again. */
  on?: readonly string[];
  needs?: (recipe: string) => RecipeNeeds;
}

/**
 * The template's recipes that are not on yet, each after what it builds on,
 * otherwise in the order the template wrote them. A recipe is placed once
 * all it requires, and one of each set of alternatives, is on or placed
 * before it. Recipes that can never be placed (something they build on is
 * neither on nor in the template) keep their written order at the end: the
 * engine then says, in its own words, what is missing.
 */
export function recipesToEnable(
  entry: TemplateEntry,
  { on = [], needs = () => ({}) }: TemplateRecipes = {},
): string[] {
  const waiting = templateRecipes(entry).filter((id) => !on.includes(id));
  const have = new Set(on);
  const ordered: string[] = [];
  const ready = (id: string) => {
    const { all = [], any = [] } = needs(id);
    return (
      all.every((first) => have.has(first)) &&
      any.every((set) => set.some((choice) => have.has(choice)))
    );
  };
  while (waiting.length) {
    const next = waiting.findIndex(ready);
    if (next < 0) break;
    const [id] = waiting.splice(next, 1);
    have.add(id);
    ordered.push(id);
  }
  return [...ordered, ...waiting];
}

export function templateCommands(
  entry: TemplateEntry,
  recipes: TemplateRecipes = {},
): Command[] {
  // A starter's recipes go first: its own lists may sit beside theirs.
  const enable: Command[] = recipesToEnable(entry, recipes).map((recipe) => ({
    type: 'enableRecipe',
    recipe,
  }));
  const models = ownModels(entry.template.definition);
  const defined = new Set<string>();
  const define: Command[] = [];
  const later: Command[] = [];
  // Reference fields to a model not defined yet are added once it exists
  // (a cycle between two models would otherwise never start).
  const pending = new Set(Object.keys(models));
  while (pending.size) {
    const ready = [...pending].filter((name) =>
      Object.values(models[name].fields).every(
        (f) =>
          f.type !== 'reference' ||
          !f.ref ||
          f.ref === name ||
          defined.has(f.ref) ||
          !(f.ref in models),
      ),
    );
    // Breaking a cycle defers the reference fields to models not defined yet.
    // Start with a model whose deferred fields do not include its own
    // titleField (no command sets titleField later, and a defineModel naming a
    // field it lacks is rejected), so every step stays valid.
    const deferred = (name: string) =>
      Object.entries(models[name].fields).filter(
        ([, f]) =>
          f.type === 'reference' &&
          f.ref &&
          f.ref !== name &&
          !defined.has(f.ref),
      );
    const startable = [...pending].find(
      (name) =>
        !deferred(name).some(([field]) => field === models[name].titleField),
    );
    const batch = ready.length ? ready : [startable ?? [...pending][0]];
    for (const name of batch) {
      const md = models[name];
      const fields: Record<string, FieldDef> = {};
      for (const [field, fd] of Object.entries(md.fields)) {
        if (
          !ready.length &&
          fd.type === 'reference' &&
          fd.ref &&
          fd.ref !== name &&
          !defined.has(fd.ref)
        )
          later.push({ type: 'addField', model: name, field, definition: fd });
        else fields[field] = fd;
      }
      define.push({
        type: 'defineModel',
        name,
        ...(md.label ? { label: md.label } : {}),
        ...(md.titleField && fields[md.titleField]
          ? { titleField: md.titleField }
          : {}),
        fields,
      });
      defined.add(name);
      pending.delete(name);
    }
  }
  const transactions: Command[] = (
    entry.template.definition.transactions ?? []
  ).map((definition) => ({ type: 'defineTransaction', definition }));
  return [...enable, ...define, ...later, ...transactions];
}
