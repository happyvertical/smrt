import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'subscriptions.commercial_overview.ok': 'ok',
  'subscriptions.commercial_overview.usage': 'Usage',
  'subscriptions.commercial_overview.allowance': 'Allowance',
  'subscriptions.commercial_overview.forecast': 'Forecast',
  'subscriptions.commercial_overview.charge': 'Charge',
  'subscriptions.plan_picker.features': 'features',
  'subscriptions.subscription_summary.status': 'Status',
  'subscriptions.subscription_summary.none': 'none',
  'subscriptions.subscription_summary.features': 'Features',
  'subscriptions.subscription_summary.thresholds': 'Thresholds',
  'subscriptions.status.draft': 'Draft',
  'subscriptions.status.active': 'Active',
  'subscriptions.status.archived': 'Archived',
  'subscriptions.status.blocked': 'Blocked',
  'subscriptions.status.ok': 'Ok',
  'subscriptions.status.warn': 'Warning',
  'subscriptions.status.observed': 'Observed',
  'subscriptions.status.warned': 'Warned',
  'subscriptions.status.approval_required': 'Approval required',
  'subscriptions.status.trialing': 'Trialing',
  'subscriptions.status.past_due': 'Past due',
  'subscriptions.status.canceled': 'Canceled',
  'subscriptions.status.unpaid': 'Unpaid',
  'subscriptions.status.none': 'None',
  'subscriptions.usage_thresholds.label_usage': '{label} usage',
  'subscriptions.interval.hour': 'hour',
  'subscriptions.interval.day': 'day',
  'subscriptions.interval.week': 'week',
  'subscriptions.interval.month': 'month',
  'subscriptions.interval.year': 'year',
  'subscriptions.status.incomplete': 'Incomplete',
  'subscriptions.picker.features_one': '{count} feature',
  'subscriptions.picker.features_other': '{count} features',
});

/** Localize only framework-owned states; retain unknown host vocabulary verbatim. */
export function localizeStatus(
  value: string,
  t: (key: string) => string,
): string {
  const key = 'subscriptions.status.' + value;
  return Object.hasOwn(M, key) ? t(key) : value;
}
