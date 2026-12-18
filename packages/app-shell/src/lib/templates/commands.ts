// A catalog template as the ordinary builder commands that make it: one
// `defineModel` per model, referenced models first. Using the commands the
// assistant itself uses (rather than `importTemplate`, which needs an empty
// app) lets a template be added to an app that already has models, as one
// reviewable change that History can undo.
import type { Command, FieldDef } from '../../engine/index.ts';
import type { TemplateEntry } from './catalog.ts';

export function templateCommands(entry: TemplateEntry): Command[] {
  const models = entry.template.definition.models;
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
  return [...define, ...later, ...transactions];
}
