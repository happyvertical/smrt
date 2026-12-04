import type { GeneratedExpression } from '@happyvertical/smrt-core';
import { RuntimeReportError } from '@happyvertical/smrt-reports';
import { ReportTimeoutError } from '../../engine/errors.ts';
import type { AppDefinition, ReportDef } from '../../engine/index.ts';
import { englishTranslate } from '../../i18n/translate.ts';
import { fieldLabel } from '../ui/fields.ts';
import {
  type ReportFailureReason,
  reportFailureKey,
} from '../ui/report-failure.ts';
import { HttpError } from './http.ts';

/** Separate a known report failure's stock copy from the public diagnostic. */
export class ReportFailure extends HttpError {
  constructor(
    status: number,
    readonly reason: ReportFailureReason | undefined,
    message = reason ? englishTranslate(reportFailureKey(reason)) : '',
  ) {
    super(status, message);
  }

  ownerSummary(): string {
    if (!this.reason || this.reason === 'invalid_result') return this.message;
    return englishTranslate(reportFailureKey(this.reason));
  }
}

function specReason(path: string): ReportFailureReason {
  const part = /^spec\.(filters|having|sort|dimensions|measures)\b/.exec(
    path,
  )?.[1];
  if (part === 'filters' && /\.op$/.test(path)) return 'filter_comparison';
  switch (part) {
    case 'filters':
      return 'filter';
    case 'having':
      return 'having';
    case 'sort':
      return 'sort';
    case 'dimensions':
      return 'dimension';
    case 'measures':
      return 'measure';
    default:
      return 'spec';
  }
}

/** Never forward a compiler/driver message: it can contain SQL or file paths. */
export function reportFailure(
  error: unknown,
  definition?: AppDefinition,
  report?: ReportDef,
): ReportFailure {
  if (
    error instanceof RuntimeReportError &&
    error.code === 'invalid_spec' &&
    /^spec\.(dimensions|measures)\[\d+\]\.as$/.test(error.path)
  )
    return new ReportFailure(400, 'alias');
  if (error instanceof RuntimeReportError && error.code === 'invalid_spec') {
    // Parser paths and reasons are fixed grammar text, never SQL or file paths.
    // The model needs them to correct its own spec instead of guessing again.
    const path = /^spec[\w.[\]]*$/.test(error.path) ? error.path : 'spec';
    const prefix = `${error.path}: `;
    const reason = (
      error.path && error.message.startsWith(prefix)
        ? error.message.slice(prefix.length)
        : error.message
    )
      .replace(/[^\x20-\x7e]/g, ' ')
      .slice(0, 200)
      .trim();
    const hint = /^spec\.sort\[\d+\]/.test(path)
      ? ' Sort entries are {"by": output alias, "direction": "asc" or "desc"}.'
      : /^spec\.dimensions\[\d+\]\.bucket$/.test(path)
        ? ' A bucket is only valid on a date or datetime field.'
        : '';
    return new ReportFailure(
      400,
      specReason(path),
      `The report definition is invalid at ${path}: ${reason}.${hint} Correct that part and run the report again.`,
    );
  }
  if (error instanceof RuntimeReportError && error.code === 'invalid_result') {
    const measure = report?.spec.measures.find((m) => m.as === error.path);
    const model = report && definition?.models[report.spec.source];
    const field = measure?.field && model?.fields[measure.field];
    if (measure?.fn === 'sum' && measure.field && field && model) {
      const inputs = new Set<string>();
      const visit = (node: GeneratedExpression) => {
        if ('col' in node) {
          const input = model.fields[node.col];
          if (input) inputs.add(fieldLabel(node.col, input));
        } else {
          for (const child of Object.values(node)) {
            if (Array.isArray(child)) child.forEach(visit);
            else if (child && typeof child === 'object') visit(child);
          }
        }
      };
      if (field.calculated) visit(field.calculated);
      const hint = inputs.size
        ? ` One of the ${model.label ?? report?.spec.source} probably has a mistyped ${[...inputs].join(' or ')}.`
        : ' Check the values in this field.';
      return new ReportFailure(
        400,
        'invalid_result',
        `The total of ${fieldLabel(measure.field, field)} is too large to show exactly.${hint}`,
      );
    }
    return new ReportFailure(400, 'invalid_result');
  }
  // A staff member's report that reaches a model they may not read (#5197).
  if ((error as { code?: unknown } | null)?.code === 'forbidden')
    return new ReportFailure(403, 'forbidden');
  if (error instanceof ReportTimeoutError)
    return new ReportFailure(409, 'timeout');
  return new ReportFailure(400, 'changed');
}
