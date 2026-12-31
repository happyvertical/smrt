// The form of one package operation (#6693), as the Actions pages draw it.
// A package says what an operation takes (its input schema) and may send a
// form for it; this joins the two with the shared rules in smrt-svelte, so the
// page and the server agree on what a form holds. It names no package.
//
// Until a package's own form reaches the shell, the form is made from the
// schema alone, and two plain readings of a field's name stand in for what a
// written form would say: `<thing>Id` picks from the app's list of that
// thing, and `<when>At` is a date. A written form always wins.
import {
  type ApprovedOperationForm,
  approvedOperationForms,
  derivedOperationForm,
  fieldWords,
  type OperationFormDefinition,
  type OperationFormSpec,
} from '@happyvertical/smrt-svelte/operations/forms';
import type { ModelInfo } from './types.ts';

/** What the shell knows of one package operation. */
export interface PackageOperationView {
  recipe: string;
  name: string;
  description: string;
  effect: 'read' | 'write' | 'destructive';
  inputSchema: Record<string, unknown>;
  /** Sending it twice with the same `operationId` does it once. */
  idempotent?: boolean;
  secretFields?: readonly string[];
  /** The form its package wrote for it. */
  form?: OperationFormSpec;
}

type Models = Record<string, Pick<ModelInfo, 'extends' | 'label'>>;

/** The class a package model id (`<package>:<Class>`) names. */
const classOf = (id: string) => id.slice(id.lastIndexOf(':') + 1);

/** The app model that is a package's model, by the package's id for it. */
export function appModelFor(models: Models, packageModel: string) {
  return Object.keys(models).find(
    (name) => models[name].extends === packageModel,
  );
}

/**
 * The package model an id field points at, read from its name: `skuId` is
 * the one model whose class is `Sku`, else the one whose class ends in it
 * (`locationId`: `InventoryLocation`). Two candidates mean no answer.
 */
function namedModel(models: Models, field: string): string | undefined {
  const stem = /^([a-z][A-Za-z0-9]*)Id$/.exec(field)?.[1]?.toLowerCase();
  if (!stem) return;
  const ids = [
    ...new Set(
      Object.values(models).flatMap((model) =>
        model.extends ? [model.extends] : [],
      ),
    ),
  ];
  const exact = ids.filter((id) => classOf(id).toLowerCase() === stem);
  if (exact.length === 1) return exact[0];
  if (exact.length) return;
  const ending = ids.filter((id) => classOf(id).toLowerCase().endsWith(stem));
  return ending.length === 1 ? ending[0] : undefined;
}

/** An operation's own request key: a string `operationId` on a change. */
function keyed(info: PackageOperationView): boolean {
  if (info.idempotent !== undefined) return info.idempotent;
  const properties = (
    info.inputSchema as { properties?: Record<string, { type?: unknown }> }
  ).properties;
  return info.effect !== 'read' && properties?.operationId?.type === 'string';
}

function definitionOf(info: PackageOperationView): OperationFormDefinition {
  return {
    name: info.name,
    effect: info.effect,
    description: info.description,
    inputSchema:
      info.inputSchema as unknown as OperationFormDefinition['inputSchema'],
    idempotent: keyed(info),
    ...(info.secretFields ? { secretFields: [...info.secretFields] } : {}),
  };
}

/** Whether the schema says the field (`name` or `list.name`) is free text. */
function freeText(schema: unknown, name: string): boolean {
  type Node = {
    type?: unknown;
    enum?: unknown;
    properties?: Record<string, Node>;
    items?: Node;
  };
  let node = schema as Node | undefined;
  for (const part of name.split('.')) {
    node = node?.type === 'array' ? node.items : node;
    node = node?.properties?.[part];
  }
  return node?.type === 'string' && node.enum === undefined;
}

/** The schema-only form, with the two readings of a field's name applied. */
function plainForm(
  info: PackageOperationView,
  definition: OperationFormDefinition,
  models: Models,
): OperationFormSpec {
  const form = derivedOperationForm(info.recipe, definition);
  const fields = Object.fromEntries(
    Object.entries(form.fields).map(([name, field]) => {
      const own = name.slice(name.lastIndexOf('.') + 1);
      // Only free text is read as a record's id or a date: a number or a
      // fixed set of answers stays what its schema says.
      if (!freeText(definition.inputSchema, name)) return [name, field];
      const model = namedModel(models, own);
      if (model) {
        const app = appModelFor(models, model);
        return [
          name,
          {
            ...field,
            label: (app && models[app].label) || fieldWords(own.slice(0, -2)),
            widget: 'reference' as const,
            model,
          },
        ];
      }
      if (/[a-z]At$/.test(own))
        return [
          name,
          {
            ...field,
            label: fieldWords(own.slice(0, -2)),
            widget: 'date' as const,
          },
        ];
      return [name, field];
    }),
  );
  return { ...form, fields };
}

/**
 * A picker needs a list to pick from. Where the app has no list for the
 * package's model, the field stays a plain box for the record's id, so the
 * action can still be run; it becomes a picker when the list can be read.
 */
function withKnownLists(form: OperationFormSpec, models: Models) {
  const fields = Object.fromEntries(
    Object.entries(form.fields).map(([name, field]) => {
      if (field.widget !== 'reference' || !field.model) return [name, field];
      if (appModelFor(models, field.model)) return [name, field];
      const { widget: _widget, model: _model, among: _among, ...plain } = field;
      return [name, plain];
    }),
  );
  return { ...form, fields };
}

/**
 * The form to draw for an operation, or null when it has none: its input
 * holds something a form cannot (a nested object, a secret), so it is run by
 * an assistant or the API instead.
 */
export function operationForm(
  info: PackageOperationView,
  models: Models,
): ApprovedOperationForm | null {
  const definition = definitionOf(info);
  const group = [{ recipeId: info.recipe, operations: [definition] }];
  if (info.form) {
    const [written] = approvedOperationForms(group, [
      withKnownLists(info.form, models),
    ]);
    if (written) return written;
  }
  const [plain] = approvedOperationForms(group, [
    plainForm(info, definition, models),
  ]);
  return plain ?? null;
}

/** What an operation is called on a page: its form's title, else its name. */
export const operationTitle = (info: PackageOperationView): string =>
  info.form?.title || fieldWords(info.name);

/** Where an operation's form is. */
export const operationHref = (recipe: string, operation: string): string =>
  `/actions/${encodeURIComponent(recipe)}/${encodeURIComponent(operation)}`;

/**
 * A fresh request key for the next thing recorded. A phone on the home
 * network is not a secure context, so `randomUUID` may be missing there.
 */
export function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * What an action answered, as lines a person can read and copy: the plain
 * values at the top of its result ("Sku code: MUG-1"). The next action may
 * ask for one of them.
 */
export function resultLines(result: unknown): string[] {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return [];
  return Object.entries(result)
    .filter(
      ([, value]) =>
        (typeof value === 'string' && value !== '') ||
        typeof value === 'number',
    )
    .map(([name, value]) => `${fieldWords(name)}: ${String(value)}`);
}
