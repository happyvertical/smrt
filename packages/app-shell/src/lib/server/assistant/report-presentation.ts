import type { FieldDef } from '../../../engine/definition.ts';
import { recordFieldLabel } from '../../../engine/record-search-contract.ts';
import type { AppReportResult } from '../../ui/types.ts';
import type { RequestLanguage } from './mutation-requests.ts';

const aggregations = {
  count: ['Count', 'Recuento'],
  countDistinct: ['Distinct count', 'Recuento de valores distintos'],
  sum: ['Total', 'Total'],
  avg: ['Average', 'Promedio'],
  min: ['Minimum', 'Mínimo'],
  max: ['Maximum', 'Máximo'],
} as const;

/** Keep the verified data and formatting, with server-owned display text and
 * keys. The ad-hoc aliases can occur in rows and chart references as well as
 * headings. Re-key the whole projection before it reaches the event. */
export function publicAdHocReport(
  report: AppReportResult,
  fields: Record<string, FieldDef>,
  language: RequestLanguage,
): { result: AppReportResult; summary: string } {
  const spanish = language === 'es';
  const title = spanish ? 'Resultado del informe' : 'Report result';
  const keys = new Map(
    report.columns.map(({ id }, index) => [id, `column_${index + 1}`]),
  );
  // Reference display labels can be auxiliary row keys rather than columns.
  for (const [index, { labelColumn }] of report.columns.entries()) {
    if (labelColumn && !keys.has(labelColumn))
      keys.set(labelColumn, `display_${index + 1}`);
  }
  const columns = report.columns.map(
    (
      { id, label: _label, labelKey: _labelKey, labelColumn, ...column },
      index,
    ) => {
      const field =
        column.field && Object.hasOwn(fields, column.field)
          ? recordFieldLabel(column.field, fields[column.field])
          : undefined;
      const fn = column.fn;
      const aggregation =
        fn && Object.hasOwn(aggregations, fn)
          ? aggregations[fn as keyof typeof aggregations][spanish ? 1 : 0]
          : undefined;
      const label =
        [aggregation, field].filter(Boolean).join(' · ') ||
        `${spanish ? 'Columna' : 'Column'} ${index + 1}`;
      const referenceLabel = labelColumn ? keys.get(labelColumn) : undefined;
      return {
        ...column,
        id: `column_${index + 1}`,
        label,
        ...(referenceLabel ? { labelColumn: referenceLabel } : {}),
      };
    },
  );
  const rows = report.rows.map((row) =>
    Object.fromEntries(
      [...keys].map(([original, safe]) => [safe, row[original] ?? null]),
    ),
  );
  const x = report.chart.x ? keys.get(report.chart.x) : undefined;
  const y = report.chart.y?.flatMap((original) => {
    const safe = keys.get(original);
    return safe ? [safe] : [];
  });
  const { version, specHash, rowCount, truncated, ranAt } = report;
  return {
    result: {
      version,
      specHash,
      rowCount,
      truncated,
      ranAt,
      title,
      columns,
      rows,
      chart: {
        type: report.chart.type,
        ...(x ? { x } : {}),
        ...(y ? { y } : {}),
      },
    },
    summary: spanish
      ? `El informe devolvió ${rowCount} ${rowCount === 1 ? 'fila' : 'filas'}.`
      : `The report returned ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}.`,
  };
}
