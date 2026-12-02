import { toolSummary as sharedToolSummary } from '@happyvertical/smrt-chat/tool-summary';
import { validReportResult } from '@happyvertical/smrt-reports/display';
import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
import type { AppReportResult } from '../ui/types.ts';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedToolSummary(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  function toolSummary(name: string, result: unknown, ok = true): string {
    const options = {
      recordLabels: 'generic' as const,
      plainTextSummary: true,
    };
    if (!ok && name === 'app_runreport') {
      const failure = reportPayload(result);
      if (failure?.kind === 'report_failure') {
        const summary = sharedToolSummary(name, failure, true, options);
        if (summary !== 'Completed this action') return summary;
      }
    }
    if (!ok) {
      const reason = plainFailureReason(result);
      if (reason) return reason;
    }
    return sharedToolSummary(name, result, ok, options);
  }
  const FAILURE_REASONS: readonly [RegExp, string][] = [
    [
      /invalid where clause operator|unsupported .*filter operator|unknown (?:filter )?operator/i,
      shellTranslate(
        'app_shell.tool_summary.that_search_used_a_comparison_the_app_cannot_do_so_nothing_was_looked__cb4228',
      ),
    ],
    [
      /invalid where clause field|field does not exist|unknown field|no such column/i,
      shellTranslate(
        'app_shell.tool_summary.that_used_a_field_this_list_does_not_have_6a259d',
      ),
    ],
    [
      /sensitive field/i,
      shellTranslate(
        'app_shell.tool_summary.that_field_is_private_so_it_cannot_be_used_to_search_60e39d',
      ),
    ],
    [
      /unique constraint|duplicate|already exists/i,
      shellTranslate(
        'app_shell.tool_summary.a_record_with_those_details_already_exists_47d475',
      ),
    ],
    [
      /not null constraint|is required|required field|missing required|cannot be (?:null|empty)/i,
      shellTranslate(
        'app_shell.tool_summary.a_required_value_was_missing_93be08',
      ),
    ],
    [
      /not found|no such record|does not exist/i,
      shellTranslate(
        'app_shell.tool_summary.that_could_not_be_found_it_may_have_been_removed_2e483e',
      ),
    ],
    [
      /forbidden|not allowed|permission|unauthori[sz]ed|access denied/i,
      shellTranslate(
        'app_shell.tool_summary.you_do_not_have_permission_to_do_that_5d6c52',
      ),
    ],
    [
      /timed? ?out|took too long/i,
      shellTranslate(
        'app_shell.tool_summary.that_took_too_long_and_was_stopped_7e053b',
      ),
    ],
    [
      /invalid (?:input|argument|value|type|enum)|validation|must be (?:a|an|one of)|expected (?:a|an|string|number|boolean)/i,
      shellTranslate(
        'app_shell.tool_summary.some_of_the_values_were_not_in_a_form_the_app_accepts_437253',
      ),
    ],
  ];
  function failureTexts(
    value: unknown,
    depth = 0,
    out: string[] = [],
  ): string[] {
    if (depth > 6 || out.length > 12) return out;
    if (typeof value === 'string') {
      try {
        const parsed: unknown = JSON.parse(value);
        if (parsed && typeof parsed === 'object')
          return failureTexts(parsed, depth + 1, out);
      } catch {
        // Plain text: matched as is.
      }
      out.push(value.slice(0, 2000));
      return out;
    }
    if (!value || typeof value !== 'object') return out;
    if (Array.isArray(value)) {
      for (const item of value) failureTexts(item, depth + 1, out);
      return out;
    }
    const record = value as Record<string, unknown>;
    for (const key of [
      'error',
      'message',
      'summary',
      'text',
      'content',
      'structuredContent',
      'result',
      'data',
    ])
      failureTexts(record[key], depth + 1, out);
    return out;
  }
  function plainFailureReason(result: unknown): string | undefined {
    const text = failureTexts(result).join('\n');
    if (!text) return;
    return FAILURE_REASONS.find(([pattern]) => pattern.test(text))?.[1];
  }
  function shownSummary(name: string, summary: unknown, ok: boolean) {
    return ok || typeof summary !== 'string'
      ? toolSummary(name, summary, ok)
      : toolSummary(name, { summary }, false);
  }
  const reportPayload = (
    input: unknown,
    depth = 0,
  ): Record<string, unknown> | undefined => {
    if (depth > 6) return;
    if (typeof input === 'string') {
      if (input.length > 2_000_000) return;
      try {
        return reportPayload(JSON.parse(input), depth + 1);
      } catch {
        return;
      }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    const record = input as Record<string, unknown>;
    if (
      validReportResult(record) ||
      (record.kind === 'report_failure' && typeof record.summary === 'string')
    )
      return record;
    for (const key of ['structuredContent', 'result', 'data']) {
      const found = reportPayload(record[key], depth + 1);
      if (found) return found;
    }
    if (Array.isArray(record.content))
      for (const block of record.content) {
        const found = reportPayload(block?.text, depth + 1);
        if (found) return found;
      }
    return;
  };
  function reportPresentation(
    name: string,
    value: unknown,
    ok = true,
  ): { result: AppReportResult; href?: string } | undefined {
    if (!ok || name !== 'app_runreport') return;
    const result = reportPayload(value);
    if (!result || !validReportResult(result)) return;
    const saved =
      typeof result.reportName === 'string' &&
      /^[a-zA-Z][a-zA-Z0-9]*$/.test(result.reportName)
        ? result.reportName
        : undefined;
    return {
      result: result as AppReportResult,
      ...(saved ? { href: `/reports/${encodeURIComponent(saved)}` } : {}),
    };
  }
  function reportLink(value: unknown): string | undefined {
    return typeof value === 'string' &&
      /^\/reports\/[a-zA-Z][a-zA-Z0-9]*$/.test(value)
      ? value
      : undefined;
  }
  return { toolSummary, shownSummary, reportPresentation, reportLink };
}
export const { toolSummary, shownSummary, reportPresentation, reportLink } =
  createLocalizedToolSummary();
