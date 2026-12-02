import type { RuntimeReportSpec } from '@happyvertical/smrt-reports/svelte';
import {
  formatTimeBucket,
  type TimeBucketUnit,
} from '@happyvertical/smrt-ui/charts/format';
import { createLocalizedColumns } from './columns.ts';
import { createLocalizedFields, fieldLabel } from './fields.ts';
import { createLocalizedFormula } from './formula.ts';
import { createLocalizedMenu, modelHref } from './menu.ts';
import type { AppReportResult, ModelInfo, ReportDef } from './types.ts';
export interface ReportChange {
  kind: 'added' | 'changed' | 'removed';
  text: string;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedReports(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  const { formulaWords } = createLocalizedFormula(shellTranslate, locale);
  const { cellText } = createLocalizedColumns(shellTranslate, locale);
  const { fieldLabel } = createLocalizedFields(shellTranslate, locale);
  const { modelHref } = createLocalizedMenu(shellTranslate, locale);
  const reportHref = (name: string) => `/reports/${encodeURIComponent(name)}`;
  const reportApi = (name: string) =>
    `/api/shell/reports/${encodeURIComponent(name)}`;
  function reportCell(
    value: unknown,
    column: AppReportResult['columns'][number],
    row: AppReportResult['rows'][number],
  ): string {
    if (column.labelColumn) return String(row[column.labelColumn] ?? '');
    if (column.bucket && typeof value === 'string')
      return formatTimeBucket(value, column.bucket as TimeBucketUnit, locale);
    return cellText(
      {
        ...(column.money ? { money: column.money } : {}),
        type:
          column.format === 'money'
            ? 'money'
            : column.format === 'date' || column.type === 'datetime'
              ? 'date'
              : column.type === 'boolean'
                ? 'boolean'
                : 'text',
      },
      value,
    );
  }
  const CHAT_KEY_COLUMNS = 3;
  const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  function isAsked(
    column: AppReportResult['columns'][number],
    asked: string[],
  ): boolean {
    if (asked.length === 0) return false;
    const named = (text: string) => {
      const w = words(text);
      return (
        w.length > 0 &&
        w.every(
          (x) =>
            asked.includes(x) ||
            asked.includes(`${x}s`) ||
            asked.includes(x.replace(/s$/, '')),
        ) &&
        !(w.length === 1 && w[0].length < 3)
      );
    };
    return named(column.label ?? '') || named(column.id);
  }
  function keyColumns(
    result: AppReportResult,
    max = CHAT_KEY_COLUMNS,
    asked = '',
  ): { result: AppReportResult; hidden: number } {
    const picked = new Set(
      [result.chart.x, ...(result.chart.y ?? [])].filter(
        (id): id is string => typeof id === 'string',
      ),
    );
    const request = words(asked);
    const [first, ...others] = result.columns;
    const order = first
      ? [
          first,
          ...others.filter((c) => isAsked(c, request)),
          ...others.filter((c) => !isAsked(c, request) && picked.has(c.id)),
          ...others.filter((c) => !isAsked(c, request) && !picked.has(c.id)),
        ]
      : [];
    const shown = new Set(order.slice(0, max));
    const key = result.columns.filter((c) => shown.has(c));
    return {
      result: { ...result, columns: key, chart: { type: 'table' } },
      hidden: result.columns.length - key.length,
    };
  }
  function reportCellHref(
    column: AppReportResult['columns'][number],
    row: AppReportResult['rows'][number],
  ) {
    return column.reference && row[column.id] != null
      ? `${modelHref(column.reference)}/${encodeURIComponent(String(row[column.id]))}`
      : undefined;
  }
  const operators: Record<string, string> = {
    eq: shellTranslate('app_shell.vocabulary.is'),
    ne: shellTranslate('app_shell.reports.is_not_e1bf15'),
    gt: shellTranslate('app_shell.reports.is_more_than_cc0e5f'),
    gte: shellTranslate('app_shell.reports.is_at_least_d65b49'),
    lt: shellTranslate('app_shell.reports.is_less_than_ebc99a'),
    lte: shellTranslate('app_shell.reports.is_at_most_476639'),
    in: shellTranslate('app_shell.reports.is_one_of_4b1120'),
    notIn: shellTranslate('app_shell.reports.is_not_one_of_21fe99'),
    contains: shellTranslate('app_shell.vocabulary.contains'),
    isNull: shellTranslate('app_shell.reports.is_empty_86aaa0'),
    isNotNull: shellTranslate('app_shell.reports.is_not_empty_5a78c3'),
  };
  const measures: Record<string, string> = {
    count: shellTranslate('app_shell.reports.count_37bac4'),
    countDistinct: shellTranslate('app_shell.reports.distinct_count_33bee9'),
    sum: shellTranslate('app_shell.reports.sum_a21d7d'),
    avg: shellTranslate('app_shell.reports.average_b38ae2'),
    min: shellTranslate('app_shell.reports.lowest_5c5909'),
    max: shellTranslate('app_shell.reports.highest_d402ef'),
  };
  function reportWords(
    report: ReportDef,
    models: Record<string, ModelInfo>,
  ): string {
    const spec: RuntimeReportSpec = report.spec;
    const model = models[spec.source];
    const fields = model?.fields ?? {};
    const label = (name: string) => {
      const field = fields[name];
      return field
        ? fieldLabel(name, field)
        : shellTranslate('app_shell.reports.removed_field_09e9e7');
    };
    // A calculated field is named plainly; how it is worked out follows once.
    const calculated = new Set<string>();
    const note = (name: string) => {
      if (fields[name]?.calculated) calculated.add(name);
      return label(name);
    };
    const conditions = spec.filters.map((f) =>
      `${note(f.field)} ${operators[f.op]} ${f.value === undefined ? '' : (Array.isArray(f.value) ? f.value : [f.value]).map((v) => (fields[f.field]?.type === 'reference' ? shellTranslate('app_shell.reports.the_selected_record_ed63d0') : cellText(fields[f.field] ?? { type: 'text' }, v))).join(', ')}`.trim(),
    );
    conditions.push(
      ...spec.having.map((h) => {
        const measure = spec.measures.find((m) => m.as === h.measure);
        const name = measure
          ? `${measures[measure.fn]}${measure.field ? shellTranslate('app_shell.reports.of_c09641', { value1: note(measure.field) }) : shellTranslate('app_shell.reports.of_records_e24c9e')}`
          : shellTranslate('app_shell.reports.removed_measure_7a7b42');
        return `${name} ${operators[h.op]} ${measure?.field && fields[measure.field] ? cellText(fields[measure.field], h.value) : h.value}`;
      }),
    );
    const text = shellTranslate('app_shell.reports.from_6459ba', {
      value1: spec.measures
        .map(
          (m) =>
            `${measures[m.fn]}${m.field ? shellTranslate('app_shell.reports.of_c09641', { value1: note(m.field) }) : shellTranslate('app_shell.vocabulary.of_records')}`,
        )
        .join(', '),
      value2:
        model?.label ?? shellTranslate('app_shell.vocabulary.a_removed_model'),
      value3: spec.dimensions.length
        ? shellTranslate('app_shell.reports.grouped_by', {
            dimensions: spec.dimensions
              .map(
                (d) =>
                  `${note(d.field)}${d.bucket ? shellTranslate('app_shell.reports.by_bucket', { bucket: d.bucket }) : ''}`,
              )
              .join(', '),
          })
        : '',
      value4: conditions.length
        ? shellTranslate('app_shell.reports.where', {
            conditions: conditions.join(
              shellTranslate('app_shell.vocabulary.and'),
            ),
          })
        : '',
    });
    const how = [...calculated].flatMap((name) => {
      const formula = fields[name]?.calculated;
      return formula
        ? [
            shellTranslate('app_shell.reports.is_284bd5', {
              value1: label(name),
              value2: formulaWords(formula, fields),
            }),
          ]
        : [];
    });
    return [text, ...how].join(' ');
  }
  function reportChanges(
    before: Record<string, ReportDef>,
    after: Record<string, ReportDef>,
    summary = '',
  ): ReportChange[] {
    const rename = /rename report (\w+) -> (\w+)/.exec(summary);
    const label = (name: string, reports: Record<string, ReportDef>) =>
      reports[name]?.label ??
      reports[name]?.spec.title ??
      shellTranslate('app_shell.reports.untitled_report_96b574');
    if (rename && before[rename[1]] && after[rename[2]])
      return [
        {
          kind: 'changed',
          text:
            label(rename[1], before) === label(rename[2], after)
              ? shellTranslate(
                  'app_shell.reports.changed_the_link_of_report_7b3bef',
                  { value1: label(rename[1], before) },
                )
              : shellTranslate('app_shell.reports.renamed_report_to_abe520', {
                  value1: label(rename[1], before),
                  value2: label(rename[2], after),
                }),
        },
      ];
    return [
      ...Object.keys(after)
        .filter((n) => !Object.hasOwn(before, n))
        .map((n) => ({
          kind: 'added' as const,
          text: shellTranslate('app_shell.reports.added_report_dad525', {
            value1: label(n, after),
          }),
        })),
      ...Object.keys(before)
        .filter((n) => !Object.hasOwn(after, n))
        .map((n) => ({
          kind: 'removed' as const,
          text: shellTranslate('app_shell.reports.removed_report_94cb06', {
            value1: label(n, before),
          }),
        })),
      ...Object.keys(after)
        .filter(
          (n) =>
            Object.hasOwn(before, n) &&
            JSON.stringify(before[n]) !== JSON.stringify(after[n]),
        )
        .map((n) => ({
          kind: 'changed' as const,
          text:
            before[n].label !== after[n].label &&
            JSON.stringify(before[n].spec) === JSON.stringify(after[n].spec)
              ? shellTranslate('app_shell.reports.renamed_report_to_abe520', {
                  value1: label(n, before),
                  value2: label(n, after),
                })
              : shellTranslate('app_shell.reports.changed_report_608bc8', {
                  value1: label(n, after),
                }),
        })),
    ];
  }
  return {
    reportHref,
    reportApi,
    reportCell,
    CHAT_KEY_COLUMNS,
    keyColumns,
    reportCellHref,
    reportWords,
    reportChanges,
  };
}
export const {
  reportHref,
  reportApi,
  reportCell,
  CHAT_KEY_COLUMNS,
  keyColumns,
  reportCellHref,
  reportWords,
  reportChanges,
} = createLocalizedReports();
