const reasons = [
  'filter_comparison',
  'filter',
  'having',
  'sort',
  'dimension',
  'measure',
  'spec',
  'alias',
  'invalid_result',
  'forbidden',
  'timeout',
  'changed',
] as const;

export type ReportFailureReason = (typeof reasons)[number];

export function reportFailureReason(
  value: unknown,
): ReportFailureReason | undefined {
  return reasons.find((reason) => reason === value);
}

export function reportFailureKey(reason: ReportFailureReason) {
  return `app_shell.report.failure.${reason}` as const;
}

/** Only the saved report JSON endpoint emits this presentation reason. */
export const REPORT_FAILURE_HEADER = 'x-smrt-report-failure';
