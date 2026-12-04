import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'analytics.analytics_summary.empty': 'No analytics data available yet.',
  'analytics.events_table.empty': 'No recent events.',
  'analytics.events_table.caption': 'Recent analytics events',
  'analytics.events_table.showing': 'Showing {maxRows} of {total} events',
  'analytics.property_info.title': 'Analytics Property',
  'analytics.property_info.measurement_id': 'Measurement ID',
  'analytics.property_info.last_synced': 'Last Synced',
  'analytics.property_info.no_property':
    'No analytics property configured for this site.',
  'analytics.trend_badge.rise_aria': 'Increased by {percent}',
  'analytics.trend_badge.fall_aria': 'Decreased by {percent}',
  'analytics.trend_badge.flat_aria': 'Stable ({percent})',
  'analytics.trend_badge.new_aria': 'New activity',
});
