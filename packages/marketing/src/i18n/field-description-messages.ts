import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'marketing.fields.campaign.customerid.description':
    'The customer this campaign is run for, if any.',
  'marketing.fields.campaign.campaignkey.description':
    'A short reference of your own for this campaign, kept the same once it is in use.',
  'marketing.fields.campaign.name.description': 'What the campaign is called.',
  'marketing.fields.campaign.objective.description':
    'What the campaign is meant to achieve, such as awareness or new leads.',
  'marketing.fields.campaign.status.description':
    'Where the campaign stands, from draft through active to completed and archived.',
  'marketing.fields.campaign.startat.description': 'When the campaign starts.',
  'marketing.fields.campaign.endat.description': 'When the campaign ends.',
  'marketing.fields.campaign.budgetcents.description':
    'The total you plan to spend on the campaign, in cents.',
  'marketing.fields.campaign.currency.description':
    'The currency every amount on this campaign is in.',
  'marketing.fields.campaignchannel.campaignid.description':
    'The campaign this channel runs for.',
  'marketing.fields.campaignchannel.channelkind.description':
    'What sort of channel this is, such as an ad group, a social post, a message, content or an event.',
  'marketing.fields.campaignchannel.channelref.description':
    'The name or reference the channel goes by, so its results can be matched to it.',
  'marketing.fields.campaignchannel.allocatedbudgetcents.description':
    'The share of the campaign budget set aside for this channel, in cents.',
  'marketing.fields.campaignchannel.startat.description':
    'When this channel starts, if different from the campaign.',
  'marketing.fields.campaignchannel.endat.description':
    'When this channel ends, if different from the campaign.',
  'marketing.fields.campaignchannel.status.description':
    'Where this channel stands, from planned through active to completed or cancelled.',
  'marketing.fields.campaignmetricsnapshot.campaignid.description':
    'The campaign these results belong to.',
  'marketing.fields.campaignmetricsnapshot.campaignchannelid.description':
    'The channel these results came from. Empty when they cover the whole campaign.',
  'marketing.fields.campaignmetricsnapshot.periodstart.description':
    'The first day of the period these results cover.',
  'marketing.fields.campaignmetricsnapshot.periodend.description':
    'The last day of the period these results cover.',
  'marketing.fields.campaignmetricsnapshot.spendcents.description':
    'What was spent in the period, in cents.',
  'marketing.fields.campaignmetricsnapshot.impressions.description':
    'How many times the campaign was shown.',
  'marketing.fields.campaignmetricsnapshot.clicks.description':
    'How many times someone clicked through.',
  'marketing.fields.campaignmetricsnapshot.conversions.description':
    'How many people did what the campaign asked, such as buying.',
  'marketing.fields.campaignmetricsnapshot.leads.description':
    'How many new leads came in.',
  'marketing.fields.campaignmetricsnapshot.revenuecents.description':
    'The sales brought in during the period, in cents, if known.',
  'marketing.fields.campaignmetricsnapshot.source.description':
    'Where these results were reported from.',
  'marketing.fields.campaignmetricsnapshot.dedupekey.description':
    'The reference this result is filed under, so the same report is never counted twice.',
});
