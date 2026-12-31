import {
  type BusinessSettings,
  validBusinessSettings,
} from './business-settings.ts';
// The user app's definition: plain, versioned JSON. The engine turns it into
// run-time smrt models (core's `registerRuntimeModel`) and table changes.

import { workerData } from 'node:worker_threads';
import type {
  GeneratedExpression,
  RuntimeFieldType,
  RuntimeModelDefinition,
} from '@happyvertical/smrt-core';
import {
  ObjectRegistry,
  runtimeModelEntry,
  SmrtObject,
} from '@happyvertical/smrt-core/app-engine';
import type { LoadRecordsCommand } from './data-migrations.ts';
import { sqliteDialect } from './db/sqlite-dialect.ts';
import type { ExtractModelCommand } from './extract-model.ts';
import { WORKBOOK_LOOKUP, WORKBOOK_ROW } from './import-bookkeeping.ts';
import type { MergeRecordsCommand } from './merge-records.ts';
import { RECIPES, type RecipeModel } from './recipe-catalog.ts';
import type { ReportDef } from './reports.ts';
import { type SalePostingDef, validSalePosting } from './sale-posting.ts';
import {
  type TransactionBinding,
  transactionProblem,
} from './transaction-document.ts';
import type { WorkbookSalesAppend } from './workbook-refresh-records.ts';

export type { SalePostingDef } from './sale-posting.ts';
export type { TransactionBinding } from './transaction-document.ts';

/**
 * Checks a report spec for `validate`. The app worker never validates a
 * definition (the host does, before it starts one), so there it does NOT
 * import the reports package, about 3 MiB of heap that only report paths
 * need (#5214). Everywhere else it is loaded with this module, as before.
 */
const parseRuntimeReportSpec: typeof import('@happyvertical/smrt-reports').parseRuntimeReportSpec =
  workerData?.appWorker
    ? () => {
        throw new Error('report specs are checked on the host');
      }
    : (await import('@happyvertical/smrt-reports')).parseRuntimeReportSpec;

export const USER_PKG = '@local/app';
export const FORMAT = 1;

export type FieldType =
  | 'text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'date'
  | 'money'
  | 'choice'
  | 'reference'
  | 'json';

export interface FieldDef {
  type: FieldType;
  label?: string;
  required?: boolean;
  choices?: string[];
  money?: { currency: string; scale: number };
  /** For `reference`: the name of another model of the app. */
  ref?: string;
  hidden?: boolean;
  /** Database-owned same-row expression from core / the SQL SDK. */
  calculated?: GeneratedExpression;
}

export interface MethodParamDef {
  type: FieldType;
  required?: boolean;
}

export interface MethodDef {
  description: string;
  params?: Record<string, MethodParamDef>;
  /**
   * JavaScript body of `function ({ record, params, data, app })`. Return a
   * result; call `app.create/update/delete` to propose writes.
   */
  code: string;
}

export interface ModelDef {
  label?: string;
  titleField?: string;
  /**
   * Qualified name of a shipped model this app model extends (the app-subclass
   * rule: `Profile` extends `@happyvertical/smrt-profiles:Profile`). The
   * model's fields become nullable columns on the parent's table.
   */
  extends?: string;
  fields: Record<string, FieldDef>;
  methods?: Record<string, MethodDef>;
}

/** Home tasks use only the existing model record routes. */
export type AppExperienceTask = {
  id: string;
  label: string;
  model: string;
} & (
  | { kind: 'browse' | 'create'; parentModel?: never; parentField?: never }
  | { kind: 'related'; parentModel: string; parentField: string }
);

export interface AppExperience {
  title: string;
  description?: string;
  /** Ordered presentation overrides. Unlisted models keep normal visibility. */
  navigation: { model: string; visible: boolean; internal?: true }[];
  tasks: AppExperienceTask[];
}

export interface AppDefinition {
  format: 1;
  name: string;
  /** Shipped SMRT packages turned on. Only `profiles` for now. */
  recipes: string[];
  models: Record<string, ModelDef>;
  reports?: Record<string, ReportDef>;
  salePosting?: SalePostingDef;
  transactions?: TransactionBinding[];
  /** Models whose prior transaction view was explicitly removed. */
  transactionViewDisabled?: string[];
  experience?: AppExperience;
  businessSettings?: BusinessSettings;
}

/** The name a brand-new app carries until its owner renames it. */
export const DEFAULT_APP_NAME = 'My app';

/**
 * The name to show for an app (header, home, page title). An app still on the
 * placeholder name shows the product's own name when the host sets
 * `SMRT_APP_SHELL_NAME` (a packaged product such as a desktop app); a name the
 * owner chose is always kept.
 */
export function displayAppName(
  name: string,
  env: Readonly<Record<string, string | undefined>> = typeof process ===
  'undefined'
    ? {}
    : process.env,
): string {
  return (name === DEFAULT_APP_NAME && productName(env)) || name;
}

/** The host-supplied product name (`SMRT_APP_SHELL_NAME`), or null. */
export function productName(
  env: Readonly<Record<string, string | undefined>> = typeof process ===
  'undefined'
    ? {}
    : process.env,
): string | null {
  return env.SMRT_APP_SHELL_NAME?.trim().slice(0, 80) || null;
}

export const EMPTY_APP: AppDefinition = {
  format: 1,
  name: DEFAULT_APP_NAME,
  recipes: [],
  models: {},
};

export type { Recipe, RecipeModel } from './recipe-catalog.ts';
export { RECIPES };

/** The recipe model an app model extends, if it does. */
export function recipeModelFor(
  model: string,
  md: ModelDef | undefined,
): RecipeModel | undefined {
  if (!md?.extends) return undefined;
  for (const r of Object.values(RECIPES))
    for (const [name, rm] of Object.entries(r.models))
      if (name === model && rm.parent === md.extends) return rm;
  return undefined;
}

export const MAX_CODE_LENGTH = 20_000;
export const MAX_MODELS = 100;
export const MAX_FIELDS = 200;
export const MAX_METHODS = 50;
export const MAX_PARAMS = 20;
export const MAX_CHOICES = 200;

const MODEL_NAME = /^[A-Z][A-Za-z0-9]{0,39}$/;
// camelCase without consecutive capitals, so snake-casing is unambiguous and
// matches core's `toSnakeCase` for every legal name.
const FIELD_NAME = /^[a-z][a-z0-9]{0,39}(?:[A-Z][a-z0-9]{1,39})*$/;
const RESERVED = new Set([
  'id',
  'slug',
  'context',
  'createdAt',
  'updatedAt',
  'tenantId',
  'save',
  'delete',
  'load',
  'do',
  'is',
  'describe',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'typeId',
  'metaType',
]);
/** The actions every model's generated tools and routes already own (#5194). */
export const CRUD_ACTIONS: readonly string[] = [
  'list',
  'get',
  'create',
  'update',
  'delete',
];

/**
 * Why a method of that name cannot be installed or get a tool or route, or
 * null when it can (#5194). A name the framework itself calls (`initialize`,
 * `validateBeforeSave`, any `SmrtObject` or recipe-parent member) would run
 * app code on a record load or save; a CRUD action name would take over the
 * ordinary `<model>_list` tool. One rule for the runtime and for `validate`.
 */
export function reservedMethodReason(
  name: string,
  parentClass?: string | null,
): 'crud' | 'framework' | null {
  if (CRUD_ACTIONS.includes(name)) return 'crud';
  if (name in SmrtObject.prototype) return 'framework';
  if (
    parentClass &&
    name in
      ((
        ObjectRegistry.getClass(parentClass)?.constructor as
          | { prototype: object }
          | undefined
      )?.prototype ?? {})
  )
    return 'framework';
  return null;
}

export const FIELD_TYPES: readonly FieldType[] = [
  'text',
  'number',
  'integer',
  'boolean',
  'date',
  'money',
  'choice',
  'reference',
  'json',
];

const TYPES = FIELD_TYPES;

/** The regular expression field and method names must match (camelCase). */
export const FIELD_NAME_PATTERN = FIELD_NAME.source;

/** A legal camelCase spelling of a rejected name, e.g. `due_date` -> `dueDate`. */
export function suggestFieldName(name: string): string | undefined {
  const words = String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (!words.length || /^[0-9]/.test(words[0])) return undefined;
  const camel =
    words[0] +
    words
      .slice(1)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join('');
  return FIELD_NAME.test(camel) && camel !== name ? camel : undefined;
}

export const snake = (s: string) =>
  s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function isValidModelName(s: string): boolean {
  return MODEL_NAME.test(s);
}
export function isValidFieldName(s: string): boolean {
  return FIELD_NAME.test(s) && !RESERVED.has(s);
}

export function tableFor(model: string, md?: ModelDef): string {
  const rm = recipeModelFor(model, md);
  if (rm) return rm.table;
  const s = snake(model).replace(/^_/, '');
  return `u_${s.endsWith('s') ? s : `${s}s`}`;
}

/** Class name a model is registered under (generated tools use it). */
export function classNameFor(model: string, md?: ModelDef): string {
  return recipeModelFor(model, md)?.className ?? model;
}

/** Route segment of the generated REST collection. */
export function routeFor(model: string, md?: ModelDef): string {
  const t = tableFor(model, md);
  return t.startsWith('u_') ? t.slice(2) : t;
}

/**
 * Whether a REST request may be served: only `/api/<route>` and
 * `/api/<route>/<id or action>` of the app's own models. Core's generated
 * handler also serves reserved endpoints (`sync/apply`, whose `delete` op
 * deletes records, `_changes`, `_events`, ...) and any shipped class it can
 * find in its registry; none of those belong to the app.
 */
export function restRouteAllowed(def: AppDefinition, rawUrl: string): boolean {
  let path: string;
  try {
    path = new URL(rawUrl, 'http://app.local').pathname;
  } catch {
    return false;
  }
  if (path !== '/api' && !path.startsWith('/api/')) return false;
  const parts = path.slice('/api'.length).split('/').filter(Boolean);
  if (parts.length < 1 || parts.length > 2) return false;
  const routes = new Set(
    Object.entries(def.models).map(([m, md]) => routeFor(m, md)),
  );
  if (!routes.has(parts[0])) return false;
  return parts.length === 1 || !parts[1].startsWith('_');
}

/**
 * The one model a REST url writes to: the model whose route is the first path
 * segment. Null when the url names none or several models (a table shared by
 * more than one model), so a caller filtering by model never guesses.
 */
export function restModelFor(
  def: AppDefinition,
  rawUrl: string,
): string | null {
  let path: string;
  try {
    path = new URL(rawUrl, 'http://app.local').pathname;
  } catch {
    return null;
  }
  const first = path.slice('/api'.length).split('/').filter(Boolean)[0];
  if (!path.startsWith('/api/') || first === undefined) return null;
  const hits = Object.entries(def.models)
    .filter(([m, md]) => routeFor(m, md) === first)
    .map(([m]) => m);
  return hits.length === 1 ? hits[0] : null;
}

/** Names of the generated tools: `<class>_list`, ... and one per method. */
export function toolNamesFor(model: string, md: ModelDef): string[] {
  const cls = classNameFor(model, md).toLowerCase();
  return [...CRUD_ACTIONS, ...Object.keys(md.methods ?? {})].map(
    (a) => `${cls}_${a}`,
  );
}

/** Shipped (built-in) fields of an app model. */
export function builtInFields(
  model: string,
  md: ModelDef | undefined,
): Record<string, FieldDef> {
  return recipeModelFor(model, md)?.builtIn ?? {};
}

export function visible(fields: Record<string, FieldDef>) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, f]) => !f.hidden),
  );
}

/** Core's run-time field type of each app field type. */
const RUNTIME_TYPE: Record<FieldType, RuntimeFieldType> = {
  text: 'text',
  number: 'decimal',
  integer: 'integer',
  boolean: 'boolean',
  date: 'datetime',
  money: 'integer', // minor units (cents)
  choice: 'text',
  reference: 'text', // the referenced record's id
  json: 'json',
};
export const runtimeType = (t: FieldType) => RUNTIME_TYPE[t];

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const MAX_EXPERIENCE_TASKS = 50;
const TASK_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function experienceText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim();
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** Returns the first bounded shape or exact-schema problem in a saved experience. */
function experienceProblem(def: AppDefinition): string | null {
  const value: unknown = def.experience;
  const knownModel = (name: unknown): name is string =>
    typeof name === 'string' && Object.hasOwn(def.models, name);

  if (
    !isObj(value) ||
    !onlyKeys(value, ['title', 'description', 'navigation', 'tasks']) ||
    !experienceText(value.title, 100) ||
    (value.description !== undefined && !experienceText(value.description, 500))
  )
    return 'Home needs a title (1 to 100 characters) and an optional description (up to 500 characters).';
  if (!Array.isArray(value.navigation) || value.navigation.length > MAX_MODELS)
    return `Home can have up to ${MAX_MODELS} navigation entries.`;
  if (!Array.isArray(value.tasks) || value.tasks.length > MAX_EXPERIENCE_TASKS)
    return `Home can have up to ${MAX_EXPERIENCE_TASKS} tasks.`;

  const navigation = new Set<string>();
  const internal = new Set<string>();
  for (const entry of value.navigation) {
    if (
      !isObj(entry) ||
      !onlyKeys(entry, ['model', 'visible', 'internal']) ||
      typeof entry.model !== 'string' ||
      !MODEL_NAME.test(entry.model) ||
      typeof entry.visible !== 'boolean'
    )
      return 'A Home navigation entry needs a model name and a visibility setting.';
    if (!knownModel(entry.model))
      return `Home navigation uses model "${entry.model}", which is missing from the app.`;
    if (navigation.has(entry.model))
      return `Home navigation lists "${entry.model}" twice.`;
    if (entry.internal !== undefined) {
      if (entry.internal !== true || entry.visible)
        return `Internal model "${entry.model}" must be hidden from Home navigation.`;
      internal.add(entry.model);
    }
    navigation.add(entry.model);
  }

  const ids = new Set<string>();
  for (const task of value.tasks) {
    if (
      !isObj(task) ||
      typeof task.id !== 'string' ||
      !TASK_ID.test(task.id) ||
      !experienceText(task.label, 100) ||
      typeof task.model !== 'string' ||
      !MODEL_NAME.test(task.model) ||
      (task.kind !== 'browse' &&
        task.kind !== 'create' &&
        task.kind !== 'related')
    )
      return 'A Home task needs an id, a label, a model and a supported action.';
    const path = `Home task "${task.label}"`;
    if (ids.has(task.id)) return `${path} has a duplicate id.`;
    ids.add(task.id);
    if (!knownModel(task.model))
      return `${path} uses model "${task.model}", which is missing from the app.`;
    if (internal.has(task.model))
      return `${path} uses internal model "${task.model}".`;
    const keys = ['id', 'label', 'model', 'kind'];
    if (task.kind !== 'related') {
      if (!onlyKeys(task, keys)) return `${path} has unsupported settings.`;
      continue;
    }
    if (
      !onlyKeys(task, [...keys, 'parentModel', 'parentField']) ||
      !knownModel(task.parentModel) ||
      typeof task.parentField !== 'string' ||
      !isValidFieldName(task.parentField)
    )
      return `${path} needs an existing parent model and a link field.`;
    if (internal.has(task.parentModel))
      return `${path} opens internal parent model "${task.parentModel}".`;
    const fields = def.models[task.model]?.fields;
    const field =
      fields && Object.hasOwn(fields, task.parentField)
        ? fields[task.parentField]
        : undefined;
    if (
      field?.type !== 'reference' ||
      field.hidden ||
      field.calculated ||
      field.ref !== task.parentModel
    )
      return `${path} needs a visible, editable link from ${task.model}.${task.parentField} to ${task.parentModel}.`;
  }
  return null;
}

/**
 * Check a whole definition. Returns problems; empty means valid. `stored` is
 * the definition already in place (what a change starts from, or the stored
 * definition itself when it is only being loaded): a method it already has
 * keeps loading even if its name is now reserved (it stays inert), while a
 * method it lacks, added or renamed, is refused with a reserved name (#5194).
 */
export function validate(def: unknown, stored?: AppDefinition): string[] {
  const errs: string[] = [];
  if (!isObj(def)) return ['definition must be an object'];
  if (def.format !== FORMAT)
    return [`unknown definition format '${String(def.format)}'`];
  if (typeof def.name !== 'string' || !def.name.trim() || def.name.length > 80)
    errs.push('name must be 1 to 80 characters');
  if (
    !Array.isArray(def.recipes) ||
    def.recipes.some((r) => typeof r !== 'string')
  ) {
    errs.push('recipes must be a list of names');
    return errs;
  }
  if (!isObj(def.models)) {
    errs.push('models must be an object');
    return errs;
  }
  if (
    def.businessSettings !== undefined &&
    !validBusinessSettings(def.businessSettings)
  )
    errs.push('invalid app business settings');
  const d = def as unknown as AppDefinition;
  for (const r of d.recipes) {
    if (!Object.hasOwn(RECIPES, r)) {
      errs.push(`unknown recipe '${r}'`);
      continue;
    }
    // What a package's recipe builds on must be on too.
    for (const needed of RECIPES[r].requires ?? [])
      if (!d.recipes.includes(needed))
        errs.push(`recipe '${r}' needs '${needed}' to be on`);
    for (const any of RECIPES[r].requiresAny ?? [])
      if (any.length && !any.some((id) => d.recipes.includes(id)))
        errs.push(
          `recipe '${r}' needs one of ${any.map((id) => `'${id}'`).join(', ')} to be on`,
        );
  }
  const names = Object.keys(d.models);
  if (names.length > MAX_MODELS) errs.push(`at most ${MAX_MODELS} models`);
  const known = new Set(names);

  // Recipe models and the app subclasses must agree.
  for (const r of d.recipes) {
    for (const [name, rm] of Object.entries(RECIPES[r]?.models ?? {})) {
      const md = d.models[name];
      if (!md || md.extends !== rm.parent)
        errs.push(`${name}: recipe '${r}' needs the app model ${name}`);
    }
  }

  for (const [m, md] of Object.entries(d.models)) {
    if (!isObj(md) || !isObj(md.fields)) {
      errs.push(`${m}: a model needs a fields object`);
      continue;
    }
    if (!MODEL_NAME.test(m))
      errs.push(
        `${m}: model names are PascalCase (e.g. Chore): uppercase first letter, then letters and digits`,
      );
    if (md.label !== undefined && typeof md.label !== 'string')
      errs.push(`${m}: label must be text`);
    let builtIn: Record<string, FieldDef> = {};
    if (md.extends !== undefined) {
      const rm = recipeModelFor(m, md);
      // Two recipes of one package may bring the same shipped model.
      if (
        !rm ||
        !d.recipes.some((r) => RECIPES[r]?.models[m]?.parent === rm.parent)
      )
        errs.push(`${m}: cannot extend '${md.extends}'`);
      builtIn = builtInFields(m, md);
    } else if (
      // Only the hand-written recipes reserve their names: a package's model
      // names are ordinary words (Product) an app may already use for a list
      // of its own, and turning that package on later is refused instead.
      Object.values(RECIPES).some(
        (r) => !r.package && Object.hasOwn(r.models, m),
      )
    ) {
      errs.push(`${m}: reserved for a recipe; enable the recipe instead`);
    }
    const fieldNames = Object.keys(md.fields);
    if (fieldNames.length > MAX_FIELDS) errs.push(`${m}: too many fields`);
    for (const [f, fd] of Object.entries(md.fields)) {
      const at = `${m}.${f}`;
      if (!FIELD_NAME.test(f)) errs.push(fieldNameProblem(at, f));
      if (RESERVED.has(f)) errs.push(`${at}: reserved name`);
      if (Object.hasOwn(builtIn, f)) errs.push(`${at}: is built in`);
      if (!isObj(fd)) {
        errs.push(`${at}: field must be an object`);
        continue;
      }
      if (!TYPES.includes(fd.type as FieldType))
        errs.push(
          `${at}: unknown type '${String(fd.type)}'; use one of ${TYPES.join(', ')}`,
        );
      if (fd.money !== undefined && fd.type !== 'money')
        errs.push(
          `${at}: only money fields can have currency and decimal places`,
        );
      else if (
        fd.money !== undefined &&
        (!isObj(fd.money) ||
          typeof fd.money.currency !== 'string' ||
          !/^[A-Z]{3}$/.test(fd.money.currency) ||
          !Number.isInteger(fd.money.scale) ||
          fd.money.scale < 0 ||
          fd.money.scale > 6)
      )
        errs.push(
          `${at}: money needs a three-letter currency and decimal places from 0 to 6`,
        );
      if (fd.type === 'choice') {
        const c = fd.choices;
        if (
          !Array.isArray(c) ||
          !c.length ||
          c.length > MAX_CHOICES ||
          c.some((x) => typeof x !== 'string' || !x)
        )
          errs.push(`${at}: choice needs choices (a list of text)`);
      }
      if (fd.type === 'reference' && (!fd.ref || !known.has(fd.ref)))
        errs.push(
          `${at}: reference needs ref to a model of the app (have: ${names.join(', ') || 'none'})`,
        );
      if (
        fd.calculated !== undefined &&
        !['number', 'integer', 'money', 'boolean', 'text', 'date'].includes(
          fd.type,
        )
      )
        errs.push(`${at}: this type cannot be calculated`);
      if (fd.calculated !== undefined) {
        if (fd.type === 'date')
          errs.push(
            `${at}: calculated date outputs are temporarily unavailable (datetime portability; sdk#1516)`,
          );
        const all = { ...builtIn, ...md.fields };
        const title =
          md.titleField ??
          Object.entries(visible(all)).find(
            ([, field]) => field.type === 'text',
          )?.[0];
        if (f === title)
          errs.push(`${at}: lookup/title keys cannot be calculated`);
        let visited = 0;
        const visit = (node: unknown): void => {
          if (++visited > 1024 || !node || typeof node !== 'object') return;
          if ('col' in node && all[String(node.col)]?.type === 'date')
            errs.push(
              `${at}: calculations using date fields are temporarily unavailable (datetime portability; sdk#1516)`,
            );
          if ('kind' in node && node.kind === 'datetime')
            errs.push(
              `${at}: datetime calculation literals are temporarily unavailable (sdk#1516)`,
            );
          for (const value of Object.values(node)) visit(value);
        };
        visit(fd.calculated);
      }
      if (fd.label !== undefined && typeof fd.label !== 'string')
        errs.push(`${at}: label must be text`);
    }
    if (
      md.titleField !== undefined &&
      (typeof md.titleField !== 'string' ||
        !visible({ ...builtIn, ...md.fields })[md.titleField])
    )
      errs.push(`${m}: titleField must name a visible field`);
    try {
      // The public core entry builder validates expressions without registering
      // anything in this process. Include the shipped fields for same-row refs.
      const rt = toRuntimeModel(m, { fields: { ...builtIn, ...md.fields } });
      runtimeModelEntry(rt);
    } catch (e) {
      errs.push(`${m}: ${(e as Error).message}`);
    }
    const methods = md.methods ?? {};
    if (!isObj(methods)) {
      errs.push(`${m}: methods must be an object`);
      continue;
    }
    if (Object.keys(methods).length > MAX_METHODS)
      errs.push(`${m}: too many methods`);
    for (const [name, meth] of Object.entries(methods)) {
      const at = `${m}.${name}()`;
      const reserved = reservedMethodReason(
        name,
        recipeModelFor(m, md)?.parent,
      );
      if (reserved && !Object.hasOwn(stored?.models[m]?.methods ?? {}, name))
        errs.push(
          reserved === 'crud'
            ? `${at}: '${name}' is one of the model's own actions (${CRUD_ACTIONS.join(', ')}); pick another name`
            : `${at}: '${name}' is a name the framework itself uses; pick another name`,
        );
      if (!FIELD_NAME.test(name) || RESERVED.has(name))
        errs.push(
          RESERVED.has(name)
            ? `${at}: '${name}' is a reserved name`
            : fieldNameProblem(`${m} method`, name),
        );
      if (Object.hasOwn(md.fields, name) || Object.hasOwn(builtIn, name))
        errs.push(`${at}: clashes with a field`);
      if (!isObj(meth) || typeof meth.code !== 'string') {
        errs.push(`${at}: a method needs code`);
        continue;
      }
      if (meth.code.length > MAX_CODE_LENGTH)
        errs.push(`${at}: code is longer than ${MAX_CODE_LENGTH} characters`);
      if (typeof meth.description !== 'string')
        errs.push(`${at}: a method needs a description`);
      const params = meth.params ?? {};
      if (!isObj(params) || Object.keys(params).length > MAX_PARAMS) {
        errs.push(`${at}: params must be an object of at most ${MAX_PARAMS}`);
        continue;
      }
      for (const [p, pd] of Object.entries(params)) {
        if (!FIELD_NAME.test(p)) errs.push(fieldNameProblem(`${at} param`, p));
        if (!isObj(pd) || !TYPES.includes(pd.type as FieldType))
          errs.push(
            `${at}: param '${p}' needs a type, one of ${TYPES.join(', ')}`,
          );
      }
    }
  }
  if (d.experience !== undefined) {
    const problem = experienceProblem(d);
    if (problem) errs.push(problem);
  }
  if (d.salePosting !== undefined && !validSalePosting(d))
    errs.push(
      'Invalid sale posting binding. Use app-owned sale, sale line and stock models with matching money fields, references and quantity fields.',
    );
  const invalidTransaction = transactionProblem(d);
  if (invalidTransaction) errs.push(invalidTransaction);
  if (d.reports !== undefined) {
    if (!isObj(d.reports)) errs.push('reports must be an object');
    else
      for (const [name, report] of Object.entries(d.reports)) {
        if (!isValidFieldName(name)) errs.push(`report ${name}: invalid name`);
        try {
          if (
            !isObj(report) ||
            (report.label !== undefined && typeof report.label !== 'string') ||
            (report.description !== undefined &&
              typeof report.description !== 'string')
          )
            throw new Error('invalid report');
          const spec = parseRuntimeReportSpec(report.spec);
          const model = d.models[spec.source];
          if (!model) throw new Error('unknown source');
          const fields = {
            ...builtInFields(spec.source, model),
            ...visible(model.fields),
          };
          for (const f of [
            ...spec.dimensions,
            ...spec.measures,
            ...spec.filters,
          ])
            if (f.field && !Object.hasOwn(fields, f.field))
              throw new Error(`unknown field '${f.field}'`);
        } catch (e) {
          errs.push(`report ${name}: ${(e as Error).message}`);
        }
      }
  }
  return errs;
}

/** The message for a rejected field, method or parameter name. */
function fieldNameProblem(at: string, name: string): string {
  const hint = suggestFieldName(name);
  return `${at}: field names are camelCase (e.g. dueDate): lowercase first letter, then letters and digits, no underscores, spaces or runs of capitals${hint ? `; did you mean '${hint}'?` : ''} (got '${name}')`;
}

/** Changes that cannot be applied by only adding things. */
export function refuseChanges(
  prev: AppDefinition,
  next: AppDefinition,
  converting = new Set<string>(),
  /** The database's column type of a field type (default: SQLite's). */
  columnType: (t: FieldType) => string = sqliteDialect.columnType,
): string[] {
  const errs: string[] = [];
  for (const [m, md] of Object.entries(prev.models)) {
    const nm = next.models[m];
    if (!nm) continue;
    for (const [f, fd] of Object.entries(md.fields)) {
      const nf = nm.fields[f];
      if (
        nf &&
        columnType(nf.type) !== columnType(fd.type) &&
        !converting.has(`${m}.${f}`)
      )
        errs.push(
          `${m}.${f}: use changeFieldType to change ${fd.type} -> ${nf.type}`,
        );
    }
  }
  return errs;
}

/** What the app looks like to the assistant and the page. */
export function describeApp(def: AppDefinition, version: number) {
  const models: Record<string, DescribedModel> = {};
  for (const [m, md] of Object.entries(def.models)) {
    const built = builtInFields(m, md);
    models[m] = {
      kind: md.extends ? 'shipped-subclass' : 'app',
      label: md.label ?? m,
      table: tableFor(m, md),
      className: classNameFor(m, md),
      extends: md.extends ?? null,
      fields: { ...built, ...visible(md.fields) },
      ownFields: Object.keys(visible(md.fields)),
      ...(md.titleField ? { titleField: md.titleField } : {}),
      methods: Object.fromEntries(
        Object.entries(md.methods ?? {}).map(([k, v]) => [
          k,
          { description: v.description, params: v.params ?? {} },
        ]),
      ),
    };
  }
  const stock = def.salePosting?.stock;
  const stockFields = stock && def.models[stock.model]?.fields;
  const workbookStock =
    stockFields?.[WORKBOOK_ROW]?.hidden &&
    stockFields?.[WORKBOOK_LOOKUP]?.hidden;
  return {
    name: displayAppName(def.name),
    version,
    recipes: def.recipes,
    models,
    reports: def.reports ?? {},
    ...(def.salePosting ? { salePosting: def.salePosting } : {}),
    ...(workbookStock ? { workbookStock: true as const } : {}),
    ...(def.transactions ? { transactions: def.transactions } : {}),
    ...(def.experience ? { experience: def.experience } : {}),
  };
}

export interface DescribedModel {
  kind: 'app' | 'shipped-subclass';
  label: string;
  table: string;
  className: string;
  extends: string | null;
  fields: Record<string, FieldDef>;
  ownFields: string[];
  titleField?: string;
  methods: Record<
    string,
    { description: string; params: Record<string, MethodParamDef> }
  >;
}

/** A model as core's `registerRuntimeModel` wants it (hidden fields left out). */
export function toRuntimeModel(
  model: string,
  md: ModelDef,
  options: { tenantScoped?: boolean } = {},
): RuntimeModelDefinition {
  const fields: NonNullable<RuntimeModelDefinition['fields']> = {};
  for (const [f, fd] of Object.entries(visible(md.fields))) {
    fields[f] = {
      type: runtimeType(fd.type),
      required: !!fd.required && !md.extends && !fd.calculated,
      ...(fd.calculated !== undefined ? { generated: fd.calculated } : {}),
      ...(fd.type === 'money' || fd.type === 'date'
        ? { ui: { format: fd.type === 'money' ? 'money' : 'date' } }
        : {}),
      ...(fd.type === 'choice' && fd.choices ? { enum: fd.choices } : {}),
      ...(fd.label ? { description: fd.label } : {}),
    };
  }
  const methods: NonNullable<RuntimeModelDefinition['methods']> = {};
  for (const [name, m] of Object.entries(md.methods ?? {})) {
    methods[name] = {
      description: m.description,
      parameters: Object.entries(m.params ?? {}).map(([p, pd]) => ({
        name: p,
        type: runtimeType(pd.type),
        optional: !pd.required,
      })),
    };
  }
  return {
    name: classNameFor(model, md),
    packageName: USER_PKG,
    fields,
    methods,
    ...(options.tenantScoped
      ? { tenantScoped: { mode: 'required' as const } }
      : {}),
    ...(md.extends
      ? { extends: md.extends }
      : { tableName: tableFor(model, md) }),
    // A package's model is replaced, not subclassed: one list, one table.
    ...(recipeModelFor(model, md)?.replaces ? { replaces: true } : {}),
  };
}

/**
 * The recipe, on in this app, that keeps the list of `model` to its package's
 * operations (`Recipe.keeps`), if one does. A posted sale's order is changed
 * by the sale's own operations, which move its stock with it.
 */
export function keptByRecipe(
  def: AppDefinition,
  model: string,
): string | undefined {
  const md = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  const parent = recipeModelFor(model, md)?.parent;
  if (!parent) return undefined;
  return def.recipes.find(
    (id) => Object.hasOwn(RECIPES, id) && RECIPES[id].keeps?.includes(parent),
  );
}

/**
 * Why a record of `model` cannot be created, updated or deleted from outside
 * its package (null: it can). A shipped model lists the record actions it
 * allows; the rest happen only through the package's own operations, which
 * keep its books straight (a stock level is the sum of its movements). The
 * fields an app added to the list are the app's: an update through the
 * engine's own record call or a method that names only those (`fields`, at
 * least one: an update that names none still saves the row) is allowed. The
 * generated REST routes and tools are the package's declared
 * surface and take no `fields`: there its list of actions is the whole answer.
 * A recipe that is on may keep a list that another recipe brought
 * (`keptByRecipe`): then no record action is allowed, whatever the list's own
 * recipe says.
 */
export function packageWriteProblem(
  def: AppDefinition,
  model: string,
  action: 'create' | 'update' | 'delete',
  fields?: readonly string[],
): string | null {
  const md = Object.hasOwn(def.models, model) ? def.models[model] : undefined;
  const actions = recipeModelFor(model, md)?.actions;
  if (!md) return null;
  if (!keptByRecipe(def, model) && (!actions || actions.includes(action)))
    return null;
  if (
    action === 'update' &&
    fields?.length &&
    fields.every((field) => Object.hasOwn(md.fields, field))
  )
    return null;
  return `${md.label ?? model} is kept by its package: use the package's own actions to change it.`;
}

// ---------- migrations ----------

/** Proof supplied by the held workbook import when it binds preloaded history. */
export interface WorkbookSaleSeed {
  sourceDigest: string;
  sales: number;
  lines: number;
}

/**
 * One database step of a definition change that is not purely additive. Each
 * has an inverse, which undo runs. Additive changes (new tables and columns)
 * need no step: the app runtime adds what the definition lacks.
 */
export type Step =
  | { op: 'initializeWorkbookSalePosting'; seed: WorkbookSaleSeed }
  | { op: 'appendWorkbookSales'; seed: WorkbookSalesAppend }
  | { op: 'mergeRecords'; command: MergeRecordsCommand }
  | {
      op: 'extractModel';
      command: ExtractModelCommand;
      from: FieldDef;
      seed: string;
    }
  | {
      op: 'loadRecords';
      command: LoadRecordsCommand;
      seed: string;
      maxUpdates?: number;
    }
  | {
      op: 'calculation';
      table: string;
      column: string;
      from?: FieldDef;
      to?: FieldDef;
    }
  | { op: 'renameColumn'; table: string; from: string; to: string }
  /** Values are archived first, so undo can put them back. */
  | {
      op: 'dropColumn';
      table: string;
      key: string;
      column: string;
      type: FieldType;
    }
  /** Original values are archived; rows that do not convert become null. */
  | {
      op: 'convertColumn';
      table: string;
      key: string;
      column: string;
      from: FieldDef;
      to: FieldDef;
    }
  /** The table is renamed out of the way, not dropped. */
  | { op: 'archiveTable'; table: string; archivedAs: string };

export interface Migration {
  steps: Step[];
  /** 'up' applies steps; 'down' undoes them in reverse order. */
  direction: 'up' | 'down';
  /** The version whose steps these are (archives are keyed by it). */
  version: number;
  /**
   * #5486: the id of the claimed host's in-flight change. The migrating boot
   * records it as `applied` in its own transaction, so a change whose store
   * write never landed can be rolled forward at the next open.
   */
  intent?: string;
  /**
   * Rollback of a failed version write. With `intent` it records `reversed`
   * and clears `applied` instead.
   */
  reverse?: boolean;
}

/** Convert one stored value to a field type. */
export function convertValue(
  v: unknown,
  to: FieldDef,
): { ok: boolean; value: unknown } {
  if (v === null || v === undefined || v === '')
    return { ok: true, value: null };
  const s = String(v).trim();
  switch (to.type) {
    case 'text':
    case 'reference':
      return { ok: true, value: typeof v === 'object' ? JSON.stringify(v) : s };
    case 'integer':
    case 'money': {
      const n = Number(s);
      return Number.isFinite(n)
        ? { ok: true, value: Math.round(n) }
        : { ok: false, value: null };
    }
    case 'number': {
      const n = Number(s);
      return Number.isFinite(n)
        ? { ok: true, value: n }
        : { ok: false, value: null };
    }
    case 'boolean': {
      const l = s.toLowerCase();
      if (['1', 'true', 'yes', 'y', 'done'].includes(l))
        return { ok: true, value: 1 };
      if (['0', 'false', 'no', 'n'].includes(l)) return { ok: true, value: 0 };
      return { ok: false, value: null };
    }
    case 'date': {
      const d = new Date(/^\d+$/.test(s) ? Number(s) : s);
      return Number.isNaN(d.getTime())
        ? { ok: false, value: null }
        : { ok: true, value: d.toISOString() };
    }
    case 'choice':
      return to.choices?.includes(s)
        ? { ok: true, value: s }
        : { ok: false, value: null };
    case 'json':
      try {
        return {
          ok: true,
          value: JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v),
        };
      } catch {
        return { ok: false, value: null };
      }
  }
}

export type Coerced =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/**
 * Check a value against a field and convert it for storage. Shared by record
 * writes and by the writes a method proposes, so both are held to one rule.
 * References are only checked for shape here; the runtime checks the target.
 */
export function coerceValue(fd: FieldDef, v: unknown): Coerced {
  if (fd.calculated !== undefined)
    return { ok: false, error: 'is calculated and read-only' };
  if (v === null || v === undefined) return { ok: true, value: null };
  const bad = (what: string): Coerced => ({
    ok: false,
    error: `must be ${what}`,
  });
  switch (fd.type) {
    case 'text':
      return typeof v === 'string'
        ? { ok: true, value: v }
        : typeof v === 'number' || typeof v === 'boolean'
          ? { ok: true, value: String(v) }
          : bad('text');
    case 'reference':
      return typeof v === 'string' && v
        ? { ok: true, value: v }
        : bad('a record id');
    case 'choice':
      return typeof v === 'string' && fd.choices?.includes(v)
        ? { ok: true, value: v }
        : bad(`one of ${fd.choices?.join(', ')}`);
    case 'integer':
    case 'money':
    case 'number': {
      const n =
        typeof v === 'number'
          ? v
          : typeof v === 'string' && v.trim() !== ''
            ? Number(v)
            : Number.NaN;
      if (!Number.isFinite(n)) return bad('a number');
      if (fd.type === 'number') return { ok: true, value: n };
      // Whole numbers are stored exactly but read back as JavaScript numbers,
      // so one outside the safe range is refused now, not on the next read.
      const whole = Math.round(n);
      if (!Number.isSafeInteger(whole))
        return bad(
          `a whole number between -${Number.MAX_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER} (received ${String(v)})`,
        );
      return { ok: true, value: whole };
    }
    case 'boolean':
      if (v === true || v === 'true' || v === 1)
        return { ok: true, value: true };
      if (v === false || v === 'false' || v === 0)
        return { ok: true, value: false };
      return bad('true or false');
    case 'date': {
      const d =
        v instanceof Date
          ? v
          : typeof v === 'string' || typeof v === 'number'
            ? new Date(v)
            : null;
      return d && !Number.isNaN(d.getTime())
        ? { ok: true, value: d }
        : bad('a date');
    }
    case 'json':
      return { ok: true, value: v };
    default:
      return bad('a known type');
  }
}
