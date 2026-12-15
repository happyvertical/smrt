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

import type { Template } from '../../engine/commands.ts';
import { validate } from '../../engine/definition.ts';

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
  const errors = validate(t.definition);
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
  const models = entry.template.definition.models;
  const modelLabel = (model: string) => models[model].label ?? words(model);
  return {
    id,
    name,
    description,
    icon,
    source,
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
