/**
 * Declared recipes for smrt-ads (#4409, #4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { AdDeliveryTier } from './models/AdDeliveryTier.js';
import { AdFormat } from './models/AdFormat.js';
import { AdGroup } from './models/AdGroup.js';
import { AdVariation } from './models/AdVariation.js';

/**
 * Ads: run ad campaigns on your site and see which ads get clicked.
 *
 * `AdEvent` is left out on purpose: it is the append-only record of every
 * showing and click the app writes while serving ads (create and list only,
 * no CLI, high volume). Nobody opens it as a list; the counts a person reads
 * live on the ad itself (`AdVariation.impressions` / `clicks`).
 */
export class AdsCampaignsRecipe extends SmrtRecipe {
  static id = 'ads.campaigns';
  static help = './campaigns.recipe.md';
  static label = 'Ads';
  static labelKey = 'ads.recipes.ads.campaigns.label';
  static summary =
    'Run ad campaigns on your site, choose which ads show where, and see which ones get clicked.';
  static summaryKey = 'ads.recipes.ads.campaigns.summary';
  static synonyms = [
    'ads',
    'advertising',
    'ad campaigns',
    'banner ads',
    'advertisements',
    'display ads',
  ];
  static section = {
    id: 'grow',
    label: 'Grow',
    labelKey: 'ads.recipes.ads.campaigns.section.label',
    icon: 'tag',
    description: 'Bring in new customers and reward the people who help.',
    descriptionKey: 'ads.recipes.ads.campaigns.section.description',
  };
  static models = [AdGroup, AdVariation, AdFormat, AdDeliveryTier];
  static nav = [
    {
      label: 'Ad campaigns',
      labelKey: 'ads.recipes.ads.campaigns.nav.adgroup.label',
      model: AdGroup,
      icon: 'tag',
      description:
        'Each campaign you run, with its dates, budget and where it stands.',
      descriptionKey: 'ads.recipes.ads.campaigns.nav.adgroup.description',
      noun: 'ad campaign',
      nounKey: 'ads.recipes.ads.campaigns.nav.adgroup.noun',
    },
    {
      label: 'Ads',
      labelKey: 'ads.recipes.ads.campaigns.nav.advariation.label',
      model: AdVariation,
      icon: 'fileText',
      description:
        'The ads inside each campaign, how often each shows and how many clicks it got.',
      descriptionKey: 'ads.recipes.ads.campaigns.nav.advariation.description',
      noun: 'ad',
      nounKey: 'ads.recipes.ads.campaigns.nav.advariation.noun',
    },
    {
      label: 'Ad sizes',
      labelKey: 'ads.recipes.ads.campaigns.nav.adformat.label',
      model: AdFormat,
      icon: 'layers',
      description:
        'The shapes and sizes an ad can be, shared by every campaign.',
      descriptionKey: 'ads.recipes.ads.campaigns.nav.adformat.description',
      noun: 'ad size',
      nounKey: 'ads.recipes.ads.campaigns.nav.adformat.noun',
    },
    {
      label: 'Priority tiers',
      labelKey: 'ads.recipes.ads.campaigns.nav.addeliverytier.label',
      model: AdDeliveryTier,
      icon: 'settings',
      description:
        'The order campaigns are tried in when more than one could show.',
      descriptionKey:
        'ads.recipes.ads.campaigns.nav.addeliverytier.description',
      noun: 'tier',
      nounKey: 'ads.recipes.ads.campaigns.nav.addeliverytier.noun',
    },
  ];
  static options = {
    AdGroup: {
      fields: {
        name: { order: 1 },
        status: { order: 2 },
        tierId: {
          label: 'Priority tier',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.tierid.label',
          order: 3,
        },
        startDate: {
          label: 'Starts on',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.startdate.label',
          order: 4,
        },
        endDate: {
          label: 'Ends on',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.enddate.label',
          order: 5,
        },
        dailyBudget: {
          label: 'Daily budget',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.dailybudget.label',
          order: 6,
        },
        totalBudget: {
          label: 'Total budget',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.totalbudget.label',
          order: 7,
        },
        tenantId: { visibility: 'hidden' },
        contractId: {
          label: 'Sales contract',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.contractid.label',
          visibility: 'advanced',
        },
        verticalSlug: {
          label: 'Category',
          labelKey:
            'ads.recipes.ads.campaigns.options.adgroup.fields.verticalslug.label',
          visibility: 'advanced',
        },
        targeting: { visibility: 'hidden' },
        zoneIds: { visibility: 'hidden' },
      },
    },
    AdVariation: {
      fields: {
        name: { order: 1 },
        groupId: {
          label: 'Ad campaign',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.groupid.label',
          order: 2,
        },
        formatId: {
          label: 'Ad size',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.formatid.label',
          order: 3,
        },
        assetId: {
          label: 'Picture',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.assetid.label',
          order: 4,
        },
        clickUrl: {
          label: 'Link to',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.clickurl.label',
          order: 5,
        },
        altText: {
          label: 'Words for the picture',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.alttext.label',
          order: 6,
        },
        weight: { order: 7 },
        status: { order: 8 },
        tenantId: { visibility: 'hidden' },
        impressions: {
          label: 'Times shown',
          labelKey:
            'ads.recipes.ads.campaigns.options.advariation.fields.impressions.label',
          locked: true,
          visibility: 'advanced',
        },
        clicks: { locked: true, visibility: 'advanced' },
      },
    },
    AdFormat: {
      fields: {
        name: { order: 1 },
        width: { order: 2 },
        height: { order: 3 },
        formatType: {
          label: 'Kind',
          labelKey:
            'ads.recipes.ads.campaigns.options.adformat.fields.formattype.label',
          order: 4,
        },
        description: { order: 5 },
      },
    },
    AdDeliveryTier: {
      fields: {
        name: { order: 1 },
        priority: { order: 2 },
        pricingModel: {
          label: 'How it is charged',
          labelKey:
            'ads.recipes.ads.campaigns.options.addeliverytier.fields.pricingmodel.label',
          order: 3,
        },
        description: { order: 4 },
      },
    },
  } as const;
}
