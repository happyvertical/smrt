import { fieldLabelMessageKey } from '@happyvertical/smrt-core/ui-metadata';
/**
 * Runtime report sources in the planner (#4100): the browser counterpart of a
 * generated app's `packages.reports.runtime.sources`.
 *
 * A generated app lists its report sources in `smrt.config.ts`; the planner
 * has no config, so it offers the models the app's menu shows (the nav entries
 * of the recipes that are on), each described from the catalog. The in-memory
 * runner (`@happyvertical/smrt-reports/spec`) evaluates specs over their sample
 * rows. Nothing here is an authority boundary: it is sample data.
 */

import {
  describeRuntimeReportMemorySource,
  type RuntimeReportColumnType,
  type RuntimeReportMemoryField,
  type RuntimeReportMemorySource,
} from '@happyvertical/smrt-reports/spec';
import type { CatalogField, CatalogModel } from '../catalog/types.ts';
import { isMoneyField } from '../data/fakes.ts';
import { fieldLabel } from '../data/format.ts';
import type { PlannerTranslate } from '../i18n/translate.js';
import { type Recipe, recipeNav } from '../recipes/index.ts';

/** The RuntimeReport model saved reports are rows of. */
export const RUNTIME_REPORT_MODEL = '@happyvertical/smrt-reports:RuntimeReport';

/** The recipe that brings Reports (Saved reports). */
export const REPORTS_RECIPE = 'reports.runtime';

/** A source the planner offers, with what the assistant needs to fill gaps. */
export interface PlannerReportSource extends RuntimeReportMemorySource {
  label: string;
  /** The catalog model the rows come from. */
  model: CatalogModel;
  /** The natural date (smrt-reports' `defaultTimeField`), for ranking. */
  dateField?: string;
  /** The money field a "summary" or "total" sums by default. */
  amountField?: string;
}

const sourceCaptionKeys = new WeakMap<PlannerReportSource, string>();

export function sourceCaptionKey(
  source: PlannerReportSource,
): string | undefined {
  return sourceCaptionKeys.get(source);
}

/** Resolve only an owning caption key, leaving explicit host values untouched. */
export function reportCaption(
  t: PlannerTranslate,
  key: string | null | undefined,
  literal: string,
): string {
  if (!key) return literal;
  const value = t(key);
  return value === key ? literal : value;
}

function columnType(field: CatalogField): RuntimeReportColumnType | null {
  switch (field.type) {
    case 'text':
      return 'string';
    case 'integer':
      return 'integer';
    case 'decimal':
      return 'decimal';
    case 'boolean':
      return 'boolean';
    case 'datetime':
      return 'datetime';
    case 'foreignKey':
    case 'crossPackageRef':
      return 'id';
    default:
      return null;
  }
}

/** Snake-case plural of a class name: `TaxCode` -> `tax_codes`. */
function sourceId(name: string): string {
  const snake = name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();
  if (/(series|species)$/.test(snake)) return snake;
  if (/[^aeiou]y$/.test(snake)) return `${snake.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(snake)) return `${snake}es`;
  return `${snake}s`;
}

const PREFERRED_AMOUNTS = ['totalAmount', 'total', 'amount'];

/** Describe one catalog model as an in-memory report source. */
export function reportSourceFor(
  model: CatalogModel,
  label: string,
  id = sourceId(model.name),
): PlannerReportSource {
  const idField = model.fields.find((field) => field.name === 'id');
  const idLabelKey =
    idField?.labelKey !== undefined
      ? idField.labelKey
      : idField && model.labelKey
        ? fieldLabelMessageKey(model.id, 'id')
        : undefined;
  const schema: RuntimeReportMemoryField[] = [
    {
      name: 'id',
      type: 'string',
      ...(idLabelKey !== undefined ? { labelKey: idLabelKey } : {}),
    },
  ];
  for (const field of model.fields) {
    const type = columnType(field);
    // System fields (tenant, snapshots, sync state) are framework plumbing;
    // a person never reports on them.
    if (!type || field.system || schema.some((f) => f.name === field.name)) {
      continue;
    }
    // The catalog's field metadata is what smrt-reports reads its time and
    // grouping hints from: `ui.format` ('money', 'date') and `enum`.
    const format = isMoneyField(field)
      ? 'money'
      : type === 'datetime' && field.ui?.format === 'date'
        ? 'date'
        : undefined;
    schema.push({
      name: field.name,
      type,
      label: fieldLabel(field),
      // Only a source-created qualified model/field can supply this presentation hint.
      ...(field.labelKey !== undefined
        ? { labelKey: field.labelKey }
        : model.labelKey
          ? { labelKey: fieldLabelMessageKey(model.id, field.name) }
          : {}),
      ...(format ? { format } : {}),
      ...(type === 'string' && field.enum?.length ? { enum: field.enum } : {}),
    });
  }
  const money = schema.filter((field) => field.format === 'money');
  // Only a document's own total is "how much" by default; a customer's credit
  // limit or a product's price is not, so those sources default to a count.
  const amount = PREFERRED_AMOUNTS.map((name) =>
    money.find((f) => f.name === name),
  ).find(Boolean);
  const source: PlannerReportSource = {
    id,
    label,
    ...(model.description ? { description: model.description } : {}),
    schema,
    model,
    ...(amount ? { amountField: amount.name } : {}),
  };
  // The natural date comes from smrt-reports' descriptor, not a guess here.
  const date = describeRuntimeReportMemorySource([source], id).defaultTimeField;
  return date ? { ...source, dateField: date } : source;
}

/**
 * The report sources of an app: one per model its menu lists (recipe nav
 * entries of the recipes that are on), labelled as the menu labels it, in menu
 * order. Saved reports themselves are never a source.
 */
export function plannerReportSources(
  recipeIds: readonly string[],
  recipes: readonly Recipe[],
): PlannerReportSource[] {
  const on = new Set(recipeIds);
  const entries = new Map<
    string,
    {
      target: ReturnType<typeof recipeNav>[number];
      labelKey?: string;
    }[]
  >();
  for (const recipe of recipes) {
    if (!on.has(recipe.id)) continue;
    for (const entry of recipeNav(recipe)) {
      if (entry.model.id === RUNTIME_REPORT_MODEL) continue;
      const labelKey = recipe.nav.find(
        (declared) =>
          declared.model === entry.model.id && declared.key === entry.key,
      )?.labelKey;
      entries.set(entry.model.id, [
        ...(entries.get(entry.model.id) ?? []),
        { target: entry, labelKey },
      ]);
    }
  }
  const seen = new Map<string, PlannerReportSource>();
  const ids = new Set<string>();
  for (const [modelId, list] of entries) {
    // A filtered entry ("Sales orders") shows part of the rows; the source is
    // the whole model, so the unfiltered entry's label names it when there is one.
    const { target: entry, labelKey } =
      list.find((e) => !e.target.filter) ?? list[0];
    let id = sourceId(entry.model.name);
    // Two packages with one class name: keep both, told apart by package.
    if (ids.has(id)) id = `${entry.packageId}.${id}`;
    ids.add(id);
    const source = reportSourceFor(entry.model, entry.label, id);
    if (labelKey) sourceCaptionKeys.set(source, labelKey);
    seen.set(modelId, source);
  }
  return [...seen.values()];
}
