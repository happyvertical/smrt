/**
 * Declared recipes for smrt-marketing (#4409, #4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Campaign } from './models/Campaign.js';
import { CampaignChannel } from './models/CampaignChannel.js';
import { CampaignMetricSnapshot } from './models/CampaignMetricSnapshot.js';

/** Campaigns: Plan a campaign, choose where it runs and see what it brought in. */
export class MarketingCampaignsRecipe extends SmrtRecipe {
  static id = 'marketing.campaigns';
  static help = './campaigns.recipe.md';
  static label = 'Campaigns';
  static labelKey = 'marketing.recipes.campaigns';
  static summary =
    'Plan a marketing campaign, set its budget and dates, choose where it runs and see what it brought in.';
  static summaryKey =
    'marketing.recipes.plan_a_marketing_campaign_set_its_budget_and_dates_choose_where_it_runs_and_see_what_it_brought_in';
  static synonyms = [
    'marketing',
    'marketing campaigns',
    'promotions',
    'advertising',
    'ad campaigns',
    'campaign results',
  ];
  static section = {
    id: 'grow',
    label: 'Grow',
    labelKey: 'marketing.recipes.grow',
    icon: 'tag',
    description: 'Bring in new customers and reward the people who help.',
    descriptionKey:
      'marketing.recipes.bring_in_new_customers_and_reward_the_people_who_help',
  };
  static models = [Campaign, CampaignChannel, CampaignMetricSnapshot];
  static nav = [
    {
      label: 'Campaigns',
      labelKey: 'marketing.recipes.campaigns',
      model: Campaign,
      icon: 'tag',
      description:
        'Every campaign, with its budget, dates and where it stands.',
      descriptionKey:
        'marketing.recipes.every_campaign_with_its_budget_dates_and_where_it_stands',
      noun: 'campaign',
      nounKey: 'marketing.recipes.campaign_noun',
    },
    {
      label: 'Channels',
      labelKey: 'marketing.recipes.channels',
      model: CampaignChannel,
      icon: 'layers',
      description:
        'Where each campaign runs, such as an ad group or a social post, and its share of the budget.',
      descriptionKey:
        'marketing.recipes.where_each_campaign_runs_such_as_an_ad_group_or_a_social_post_and_its_share_of_the_budget',
      noun: 'channel',
      nounKey: 'marketing.recipes.channel_noun',
    },
  ];
  static options = {
    Campaign: {
      fields: {
        name: { order: 1 },
        objective: { order: 2 },
        status: { order: 3 },
        startAt: {
          label: 'Starts',
          labelKey: 'marketing.recipes.starts',
          order: 4,
        },
        endAt: { label: 'Ends', labelKey: 'marketing.recipes.ends', order: 5 },
        budgetCents: {
          label: 'Budget (cents)',
          labelKey: 'marketing.recipes.budget_cents',
          order: 6,
        },
        currency: { order: 7 },
        customerId: {
          label: 'Customer',
          labelKey: 'marketing.recipes.customer',
          visibility: 'advanced',
        },
        campaignKey: {
          label: 'Reference',
          labelKey: 'marketing.recipes.reference',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    CampaignChannel: {
      fields: {
        campaignId: {
          label: 'Campaign',
          labelKey: 'marketing.recipes.campaign',
          order: 1,
        },
        channelKind: {
          label: 'Kind',
          labelKey: 'marketing.recipes.kind',
          order: 2,
        },
        channelRef: {
          label: 'Name',
          labelKey: 'marketing.recipes.name',
          order: 3,
        },
        allocatedBudgetCents: {
          label: 'Budget share (cents)',
          labelKey: 'marketing.recipes.budget_share_cents',
          order: 4,
        },
        status: { order: 5 },
        startAt: {
          label: 'Starts',
          labelKey: 'marketing.recipes.starts',
          order: 6,
        },
        endAt: { label: 'Ends', labelKey: 'marketing.recipes.ends', order: 7 },
        tenantId: { visibility: 'hidden' },
      },
    },
    CampaignMetricSnapshot: {
      fields: {
        campaignId: {
          label: 'Campaign',
          labelKey: 'marketing.recipes.campaign',
          order: 1,
        },
        campaignChannelId: {
          label: 'Channel',
          labelKey: 'marketing.recipes.channel',
          order: 2,
        },
        periodStart: {
          label: 'From',
          labelKey: 'marketing.recipes.from',
          order: 3,
        },
        periodEnd: { label: 'To', labelKey: 'marketing.recipes.to', order: 4 },
        spendCents: {
          label: 'Spend (cents)',
          labelKey: 'marketing.recipes.spend_cents',
          order: 5,
        },
        impressions: { order: 6 },
        clicks: { order: 7 },
        conversions: { order: 8 },
        leads: { order: 9 },
        revenueCents: {
          label: 'Revenue (cents)',
          labelKey: 'marketing.recipes.revenue_cents',
          order: 10,
        },
        source: { order: 11 },
        tenantId: { visibility: 'hidden' },
        dedupeKey: { visibility: 'hidden' },
      },
    },
  } as const;
}
