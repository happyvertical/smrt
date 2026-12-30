import type {
  RuntimeReportResult,
  RuntimeReportSpec,
} from '@happyvertical/smrt-reports';
import {
  type AppDefinition,
  builtInFields,
  classNameFor,
  snake,
  tableFor,
  USER_PKG,
  visible,
} from './definition.ts';

export interface ReportDef {
  label?: string;
  description?: string;
  spec: RuntimeReportSpec;
}
export interface ReportOptions {
  maxRows?: number;
  timeoutMs?: number;
}
export type AppReportResult = Omit<RuntimeReportResult, 'columns'> & {
  columns: (RuntimeReportResult['columns'][number] & {
    choices?: string[];
    money?: { currency: string; scale: number };
    reference?: string;
    labelColumn?: string;
  })[];
};

/** The same first-visible-text convention used by the shell's record labels. */
export function titleField(
  def: AppDefinition,
  model: string,
): string | undefined {
  const md = def.models[model];
  return (
    md.titleField ??
    Object.entries({ ...builtInFields(model, md), ...visible(md.fields) }).find(
      ([, f]) => f.type === 'text',
    )?.[0]
  );
}

export function reportSources(def: AppDefinition) {
  return Object.entries(def.models).map(([model, md]) => ({
    id: model,
    className: `${USER_PKG}:${classNameFor(model, md)}`,
    fields: Object.keys({ ...builtInFields(model, md), ...visible(md.fields) }),
    label: md.label ?? model,
  }));
}
// The reports package (about 3 MiB of a worker's heap) loads on first use: a
// worker that never defines or runs a report never imports it (#5214).
export async function compileReport(
  def: AppDefinition,
  input: unknown,
  /** The app's tenant on PostgreSQL, where its tables are tenant-scoped; null on SQLite. */
  tenantId: string | null = null,
) {
  const { compileRuntimeReportSpec, parseRuntimeReportSpec } = await import(
    '@happyvertical/smrt-reports'
  );
  return compileRuntimeReportSpec(parseRuntimeReportSpec(input), {
    sources: reportSources(def),
    tenantId,
  });
}

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
export async function runAppReport(
  def: AppDefinition,
  db: any,
  input: string | RuntimeReportSpec,
  options: ReportOptions = {},
  /** The database's SQL dialect for the report's aggregate (the handle has no file URL to infer it from). */
  adapterType?: 'sqlite' | 'postgres',
  tenantId: string | null = null,
): Promise<AppReportResult> {
  const raw =
    typeof input === 'string'
      ? Object.hasOwn(def.reports ?? {}, input)
        ? def.reports?.[input]?.spec
        : undefined
      : input;
  if (!raw) throw new Error('unknown report');
  const compiled = await compileReport(def, raw, tenantId);
  const { runRuntimeReport } = await import('@happyvertical/smrt-reports');
  // PostgreSQL truncates TIMESTAMPTZ in the session zone. The operation's
  // broker transaction keeps the UTC report calendar scoped to this query.
  if (
    adapterType === 'postgres' &&
    compiled.spec.dimensions.some(({ bucket }) => bucket)
  )
    await db.query("SET LOCAL TIME ZONE 'UTC'");
  const result: AppReportResult = await runRuntimeReport(compiled, {
    db,
    ...(adapterType ? { adapterType } : {}),
    maxRows: options.maxRows ?? 1000,
  });
  const fields = {
    ...builtInFields(compiled.spec.source, def.models[compiled.spec.source]),
    ...visible(def.models[compiled.spec.source].fields),
  };
  // At most one lookup query per linked model, for all reference dimensions.
  const outputNames = new Set(result.columns.map((c) => c.id));
  const lookups = new Map<string, { ids: Set<string>; columns: string[] }>();
  for (const column of result.columns) {
    const fd = column.field ? fields[column.field] : undefined;
    if (!fd) continue;
    if (column.format === 'money' && fd.money) column.money = { ...fd.money };
    if (fd.choices) column.choices = fd.choices;
    if (column.role !== 'dimension' || fd.type !== 'reference' || !fd.ref)
      continue;
    column.reference = fd.ref;
    let labelColumn = `${column.id}Label`;
    while (outputNames.has(labelColumn)) labelColumn += 'Label';
    outputNames.add(labelColumn);
    column.labelColumn = labelColumn;
    const batch = lookups.get(fd.ref) ?? {
      ids: new Set<string>(),
      columns: [],
    };
    for (const row of result.rows)
      if (row[column.id] != null) batch.ids.add(String(row[column.id]));
    batch.columns.push(column.id);
    lookups.set(fd.ref, batch);
  }
  for (const [model, batch] of lookups) {
    const label = titleField(def, model);
    const ids = [...batch.ids];
    const names = new Map<string, string>();
    if (ids.length) {
      const rows = (
        await db.query(
          `SELECT id, ${label ? q(snake(label)) : 'id'} AS label FROM ${q(tableFor(model, def.models[model]))} WHERE id IN (${ids.map(() => '?').join(',')})`,
          ids,
        )
      ).rows;
      for (const row of rows)
        names.set(
          String(row.id),
          row.label == null ? String(row.id) : String(row.label),
        );
    }
    for (const id of batch.columns) {
      const column = result.columns.find((c) => c.id === id);
      if (!column?.labelColumn) continue;
      for (const row of result.rows)
        row[column.labelColumn] =
          row[id] == null
            ? null
            : (names.get(String(row[id])) ?? String(row[id]));
    }
  }
  return result;
}
