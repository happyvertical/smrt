/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'ads.models.AdDeliveryTier.label': 'Ad Delivery Tier',
  'ads.models.AdEvent.label': 'Ad Event',
  'ads.models.AdEvent.description':
    'AdEvent tracks ad impressions, clicks, and conversions. Events are immutable (append-only, no update/delete).',
  'ads.models.AdFormat.label': 'Ad Format',
  'ads.models.AdGroup.label': 'Ad Group',
  'ads.models.AdGroup.description':
    'AdGroup organizes ad creatives with targeting and budget controls.',
  'ads.models.AdVariation.label': 'Ad Variation',
  'ads.models.AdVariation.description':
    'AdVariation represents a creative asset within an ad group. Supports A/B testing via weighted selection.',
} as const;
