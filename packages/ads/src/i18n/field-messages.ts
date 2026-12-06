/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'ads.fields.AdDeliveryTier.name.label': 'Name',
  'ads.fields.AdDeliveryTier.name.description':
    'What the tier is called, for example Sponsorship, Standard or House.',
  'ads.fields.AdDeliveryTier.priority.label': 'Priority',
  'ads.fields.AdDeliveryTier.priority.description':
    'The order tiers are tried in: 1 is tried first, then 2, and so on.',
  'ads.fields.AdDeliveryTier.pricingModel.label': 'Pricing model',
  'ads.fields.AdDeliveryTier.pricingModel.description':
    'How ads in this tier are charged: a fixed price, per thousand showings, per click, or per sale.',
  'ads.fields.AdDeliveryTier.description.label': 'Description',
  'ads.fields.AdDeliveryTier.description.description':
    'A note about what this tier is for.',
  'ads.fields.AdEvent.variationId.label': 'Ad variation',
  'ads.fields.AdEvent.zoneId.label': 'Zone',
  'ads.fields.AdEvent.siteId.label': 'Site',
  'ads.fields.AdEvent.eventType.label': 'Event type',
  'ads.fields.AdEvent.timestamp.label': 'Timestamp',
  'ads.fields.AdEvent.metadata.label': 'Metadata',
  'ads.fields.AdFormat.name.label': 'Name',
  'ads.fields.AdFormat.name.description':
    'What the size is called, for example Leaderboard.',
  'ads.fields.AdFormat.width.label': 'Width',
  'ads.fields.AdFormat.width.description': 'How wide the ad is, in pixels.',
  'ads.fields.AdFormat.height.label': 'Height',
  'ads.fields.AdFormat.height.description': 'How tall the ad is, in pixels.',
  'ads.fields.AdFormat.formatType.label': 'Format type',
  'ads.fields.AdFormat.formatType.description':
    'What kind of ad fits this size: a picture, a piece written to look like your own content, or a video.',
  'ads.fields.AdFormat.description.label': 'Description',
  'ads.fields.AdFormat.description.description':
    'A note about where this size is usually used.',
  'ads.fields.AdGroup.contractId.label': 'Contract',
  'ads.fields.AdGroup.contractId.description':
    'The sales contract this campaign is sold under, if there is one.',
  'ads.fields.AdGroup.tierId.label': 'Delivery tier',
  'ads.fields.AdGroup.tierId.description':
    'The priority tier the campaign runs in. Tiers are tried in order when more than one campaign could show.',
  'ads.fields.AdGroup.name.label': 'Name',
  'ads.fields.AdGroup.name.description':
    'What you call the campaign, for example Summer sale.',
  'ads.fields.AdGroup.verticalSlug.label': 'Category slug',
  'ads.fields.AdGroup.verticalSlug.description':
    'The category the campaign belongs to, such as retail.',
  'ads.fields.AdGroup.targeting.label': 'Targeting',
  'ads.fields.AdGroup.zoneIds.label': 'Zones',
  'ads.fields.AdGroup.startDate.label': 'Start date',
  'ads.fields.AdGroup.startDate.description':
    'The first day the campaign can show.',
  'ads.fields.AdGroup.endDate.label': 'End date',
  'ads.fields.AdGroup.endDate.description':
    'The last day the campaign can show.',
  'ads.fields.AdGroup.dailyBudget.label': 'Daily budget',
  'ads.fields.AdGroup.dailyBudget.description':
    'The most to spend in one day. The app shows this but does not stop the campaign by itself.',
  'ads.fields.AdGroup.totalBudget.label': 'Total budget',
  'ads.fields.AdGroup.totalBudget.description':
    'The most to spend over the whole campaign.',
  'ads.fields.AdGroup.status.label': 'Status',
  'ads.fields.AdGroup.status.description':
    'Where the campaign stands: draft, active, paused or completed. Only active campaigns show ads.',
  'ads.fields.AdVariation.groupId.label': 'Campaign',
  'ads.fields.AdVariation.groupId.description':
    'The campaign this ad belongs to.',
  'ads.fields.AdVariation.formatId.label': 'Ad format',
  'ads.fields.AdVariation.formatId.description':
    'The ad size this ad is made for.',
  'ads.fields.AdVariation.assetId.label': 'Asset',
  'ads.fields.AdVariation.assetId.description': 'The picture people see.',
  'ads.fields.AdVariation.name.label': 'Name',
  'ads.fields.AdVariation.name.description':
    'What you call this ad, for example Version A, blue button.',
  'ads.fields.AdVariation.clickUrl.label': 'Click URL',
  'ads.fields.AdVariation.clickUrl.description':
    'The web address people go to when they tap the ad.',
  'ads.fields.AdVariation.altText.label': 'Alternative text',
  'ads.fields.AdVariation.altText.description':
    'A few words that describe the picture for people who cannot see it.',
  'ads.fields.AdVariation.weight.label': 'Weight',
  'ads.fields.AdVariation.weight.description':
    'How often this ad shows compared with the others in its campaign: an ad with weight 2 shows twice as often as one with weight 1.',
  'ads.fields.AdVariation.status.label': 'Status',
  'ads.fields.AdVariation.status.description':
    'Where the ad stands: draft, active or paused. Only active ads show.',
  'ads.fields.AdVariation.impressions.label': 'Impressions',
  'ads.fields.AdVariation.impressions.description':
    'How many times the ad has been shown. The app counts this as it serves ads and refreshes it a little later.',
  'ads.fields.AdVariation.clicks.label': 'Clicks',
  'ads.fields.AdVariation.clicks.description':
    'How many times the ad has been tapped. The app counts this as it serves ads and refreshes it a little later.',
} as const;
