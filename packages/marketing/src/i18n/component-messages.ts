import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'marketing.budget_pacing.no_budget_pacing_is_available':
    'No budget pacing is available.',
  'marketing.budget_pacing.spent': 'spent',
  'marketing.budget_pacing.no_budget': 'No budget',
  'marketing.budget_pacing.budget': 'Budget',
  'marketing.budget_pacing.remaining': 'Remaining',
  'marketing.budget_pacing.expected_by_now': 'Expected by now',
  'marketing.budget_pacing.variance': 'Variance',
  'marketing.campaign_detail.select_a_campaign_to_see_its_details':
    'Select a campaign to see its details.',
  'marketing.campaign_detail.objective': 'Objective',
  'marketing.campaign_detail.schedule': 'Schedule',
  'marketing.campaign_detail.budget': 'Budget',
  'marketing.campaign_detail.spend': 'Spend',
  'marketing.campaign_detail.impressions': 'Impressions',
  'marketing.campaign_detail.leads': 'Leads',
  'marketing.campaign_detail.campaign_channels': 'Campaign channels',
  'marketing.campaign_detail.executions': 'Executions',
  'marketing.campaign_detail.budget_pacing': 'Budget pacing',
  'marketing.campaign_detail.channel_mix': 'Channel mix',
  'marketing.campaign_list.no_campaigns_yet': 'No campaigns yet.',
  'marketing.campaign_list.campaign': 'Campaign',
  'marketing.campaign_list.status': 'Status',
  'marketing.campaign_list.schedule': 'Schedule',
  'marketing.campaign_list.spend_budget': 'Spend / budget',
  'marketing.campaign_list.channels': 'Channels',
  'marketing.campaign_list.actions': 'Actions',
  'marketing.campaign_list.of': 'of',
  'marketing.campaign_list.view': 'View',
  'marketing.channel_mix.channel_mix': 'Channel mix',
  'marketing.channel_mix.no_channel_performance_yet':
    'No channel performance yet.',
  'marketing.channel_mix.spent': 'spent',
  'marketing.channel_mix.of_mix': 'of mix',
  'marketing.channel_mix.allocation': 'Allocation',
  'marketing.channel_mix.impressions': 'Impressions',
  'marketing.channel_mix.clicks': 'Clicks',
  'marketing.channel_mix.leads': 'Leads',
  'marketing.marketing_dashboard.campaigns': 'Campaigns',
  'marketing.marketing_dashboard.active': 'active',
  'marketing.marketing_dashboard.total': 'total',
  'marketing.marketing_dashboard.channels': 'Channels',
  'marketing.marketing_dashboard.linked_executions': 'linked executions',
  'marketing.marketing_dashboard.leads': 'Leads',
  'marketing.marketing_dashboard.conversions': 'conversions',
  'marketing.marketing_dashboard.reach': 'Reach',
  'marketing.marketing_dashboard.clicks': 'clicks',
  'marketing.marketing_dashboard.spent': 'spent',
  'marketing.marketing_dashboard.of': 'of',
  'marketing.marketing_dashboard.budget': 'budget',
  'marketing.defaults.budget_pacing': 'Budget pacing',
  'marketing.status.draft': 'Draft',
  'marketing.status.completed': 'Completed',
  'marketing.status.active': 'Active',
  'marketing.status.scheduled': 'Scheduled',
  'marketing.status.paused': 'Paused',
  'marketing.status.archived': 'Archived',
  'marketing.status.cancelled': 'Cancelled',
  'marketing.status.on_track': 'On track',
  'marketing.status.over_budget': 'Over budget',
  'marketing.channel_mix.spend_share_for_label': 'Spend share for {label}',
  'marketing.schedule.no_fixed_schedule': 'No fixed schedule',
  'marketing.terms.ad_group': 'Ad group',
  'marketing.terms.social_post': 'Social post',
  'marketing.terms.message': 'Message',
  'marketing.terms.content': 'Content',
  'marketing.terms.event': 'Event',
  'marketing.terms.referral_program': 'Referral program',
  'marketing.status.planned': 'Planned',
  'marketing.status.unbudgeted': 'Unbudgeted',
  'marketing.status.not_started': 'Not started',
  'marketing.status.behind': 'Behind',
  'marketing.status.ahead': 'Ahead',
  'marketing.status.complete': 'Complete',
  'marketing.count.active_one': '{count} active',
  'marketing.count.active_other': '{count} active',
  'marketing.count.conversions_one': '{count} conversion',
  'marketing.count.conversions_other': '{count} conversions',
  'marketing.count.clicks_one': '{count} click',
  'marketing.count.clicks_other': '{count} clicks',
});

/** Localize only framework-owned states; retain unknown host vocabulary verbatim. */
export function localizeStatus(
  value: string,
  t: (key: string) => string,
): string {
  const key = 'marketing.status.' + value;
  return Object.hasOwn(M, key) ? t(key) : value;
}

/** Framework vocabulary only; custom terms remain verbatim. */
export function localizeTerm(
  value: string,
  t: (key: string) => string,
): string {
  const key = 'marketing.terms.' + value;
  return Object.hasOwn(M, key) ? t(key) : value;
}
