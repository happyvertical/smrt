import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'timesheets.time_entry_card.hourly_rate': '@ {rate}/hr',
  'timesheets.time_summary.entry': 'entry',
  'timesheets.time_summary.entries': 'entries',
  'timesheets.time_summary.approved': 'Approved',
  'timesheets.defaults.no_time_entries': 'No time entries',
  'timesheets.status.corrected': 'Corrected',
  'timesheets.status.draft': 'Draft',
  'timesheets.status.approved': 'Approved',
  'timesheets.status.rejected': 'Rejected',
  'timesheets.status.submitted': 'Submitted',
  'timesheets.summary.entries_one': '{count} entry',
  'timesheets.summary.entries_other': '{count} entries',
});

/** Localize only framework-owned states; retain unknown host vocabulary verbatim. */
export function localizeStatus(
  value: string,
  t: (key: string) => string,
): string {
  const key = 'timesheets.status.' + value;
  return Object.hasOwn(M, key) ? t(key) : value;
}
