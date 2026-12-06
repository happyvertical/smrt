/**
 * Analytics Module UI Slot Declarations
 *
 * This file defines the UI extension points for the analytics module.
 * UI components are implemented in the ./svelte subpath and auto-register
 * with `ModuleUIRegistry` when that subpath is imported.
 *
 * @example Usage
 * ```typescript
 * import { ANALYTICS_MODULE_META } from '@happyvertical/smrt-analytics/ui';
 * console.log(ANALYTICS_MODULE_META.uiSlots);
 * ```
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Analytics module UI slots
 */
export const ANALYTICS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'analytics-summary': {
    id: 'analytics-summary',
    label: 'Analytics Summary',
    labelKey: 'analytics.metadata.analytics_summary',
    description:
      'Summary cards for pageviews, users, and trend deltas across today/yesterday',
    descriptionKey:
      'analytics.metadata.summary_cards_for_pageviews_users_and_trend_deltas_across_today_yesterday',
    icon: 'bar-chart-3',
    category: 'display',
    order: 1,
    propsInterface: 'AnalyticsSummaryProps',
  },
  'events-table': {
    id: 'events-table',
    label: 'Events Table',
    labelKey: 'analytics.metadata.events_table',
    description: 'Tabular display of recent analytics events with filters',
    descriptionKey:
      'analytics.metadata.tabular_display_of_recent_analytics_events_with_filters',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'EventsTableProps',
  },
  'property-info': {
    id: 'property-info',
    label: 'Property Info',
    labelKey: 'analytics.metadata.property_info',
    description: 'Display analytics property identifiers and configuration',
    descriptionKey:
      'analytics.metadata.display_analytics_property_identifiers_and_configuration',
    icon: 'info',
    category: 'display',
    order: 3,
    propsInterface: 'PropertyInfoProps',
  },
  'property-status-badge': {
    id: 'property-status-badge',
    label: 'Property Status Badge',
    labelKey: 'analytics.metadata.property_status_badge',
    description: 'Compact status indicator for an analytics property',
    descriptionKey:
      'analytics.metadata.compact_status_indicator_for_an_analytics_property',
    icon: 'badge',
    category: 'display',
    order: 4,
    propsInterface: 'PropertyStatusBadgeProps',
  },
  'stat-card': {
    id: 'stat-card',
    label: 'Stat Card',
    labelKey: 'analytics.metadata.stat_card',
    description:
      'Single-metric card with label, value, optional trend and subtitle',
    descriptionKey:
      'analytics.metadata.single_metric_card_with_label_value_optional_trend_and_subtitle',
    icon: 'trending-up',
    category: 'display',
    order: 5,
    propsInterface: 'StatCardProps',
  },
  'trend-badge': {
    id: 'trend-badge',
    label: 'Trend Badge',
    labelKey: 'analytics.metadata.trend_badge',
    description: 'Up/down/flat trend indicator with percentage delta',
    descriptionKey:
      'analytics.metadata.up_down_flat_trend_indicator_with_percentage_delta',
    icon: 'arrow-up-right',
    category: 'display',
    order: 6,
    propsInterface: 'TrendBadgeProps',
  },
};

/**
 * Analytics module metadata
 */
export const ANALYTICS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-analytics',
  displayName: 'Analytics',
  displayNameKey: 'analytics.metadata.analytics',
  description:
    'Analytics integration models for GA4, Plausible, and Matomo with server-side event tracking and AI-powered reporting',
  descriptionKey:
    'analytics.metadata.analytics_integration_models_for_ga4_plausible_and_matomo_with_server_side_event_tracking_and_ai_powered_reporting',
  uiSlots: ANALYTICS_UI_SLOTS,
  models: [
    'AnalyticsProperty',
    'AnalyticsDataStream',
    'AnalyticsEvent',
    'AnalyticsReport',
  ],
  collections: [
    'AnalyticsPropertyCollection',
    'AnalyticsDataStreamCollection',
    'AnalyticsEventCollection',
    'AnalyticsReportCollection',
  ],
};
