import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'analytics.ui.unique_visitors': 'unique visitors',
  'analytics.ui.pageviews_today': 'Pageviews Today',
  'analytics.ui.users_today': 'Users Today',
  'analytics.ui.yesterday_pageviews': 'Yesterday Pageviews',
  'analytics.ui.yesterday_users': 'Yesterday Users',
  'analytics.ui.event': 'Event',
  'analytics.ui.page': 'Page',
  'analytics.ui.client': 'Client',
  'analytics.ui.time': 'Time',
  'analytics.ui.status': 'Status',
  'analytics.ui.provider': 'Provider',
  'analytics.ui.domain': 'Domain',
  'analytics.ui.inactive': 'inactive',
  'analytics.ui.unknown': 'Unknown',
  'analytics.ui.never': 'Never',
  'analytics.ui.connected': 'Connected',
  'analytics.ui.pending': 'Pending',
  'analytics.ui.disconnected': 'Disconnected',
  'analytics.ui.new': 'new',
  'analytics.ui.value_sent': 'Sent',
  'analytics.ui.value_failed': 'Failed',
  'analytics.ui.value_pending': 'Pending',
  'analytics.ui.value_other': 'Unknown',
  'analytics.ui.vs_yesterday': 'vs. yesterday ({count})',
});
/** Presentation only: wire enums and host record text are never rewritten. */
export function enumLabel(
  t: (key: string) => string,
  value: string | null | undefined,
): string {
  const keys: Record<string, string> = {
    sent: 'analytics.ui.value_sent',
    failed: 'analytics.ui.value_failed',
    pending: 'analytics.ui.value_pending',
  };
  return t(
    (Object.hasOwn(keys, value ?? '') ? keys[value ?? ''] : undefined) ??
      L['analytics.ui.value_other'],
  );
}
