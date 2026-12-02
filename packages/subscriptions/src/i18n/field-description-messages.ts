import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fieldMessages = defineMessages({
  'subscriptions.fields.billingcheckoutsession.targettenantid.description':
    'The tenant the host created the session for.',
  'subscriptions.fields.subscriptionplan.plankey.description':
    'A short code that identifies the plan, such as starter or pro.',
  'subscriptions.fields.subscriptionplan.name.description':
    'What the plan is called, as customers see it.',
  'subscriptions.fields.subscriptionplan.description.description':
    'A sentence or two about what the plan offers.',
  'subscriptions.fields.subscriptionplan.status.description':
    'Whether the plan is a draft, on sale (active) or archived.',
  'subscriptions.fields.subscriptionplan.sortorder.description':
    'Where the plan sits when plans are listed; lower numbers come first.',
  'subscriptions.fields.subscriptionplan.priceamount.description':
    'What the plan costs each billing period, in cents, as a whole number.',
  'subscriptions.fields.subscriptionplan.currency.description':
    'The currency the price is in, such as USD.',
  'subscriptions.fields.subscriptionplan.billinginterval.description':
    'How often the subscriber is billed: every day, week, month or year.',
  'subscriptions.fields.subscriptionplan.pricingmode.description':
    'Whether the plan is free, has a fixed price, or lets the subscriber choose what to pay. It cannot change once the plan is saved.',
  'subscriptions.fields.subscriptionplan.minimumamount.description':
    'For a pay-what-you-can plan, the least a subscriber may pay, in cents.',
  'subscriptions.fields.subscriptionplan.suggestedamount.description':
    'For a pay-what-you-can plan, the amount suggested to the subscriber, in cents.',
  'subscriptions.fields.subscriptionplanversion.planid.description':
    'The plan this version belongs to.',
  'subscriptions.fields.subscriptionplanversion.plankey.description':
    'The plan code at the time this version was published.',
  'subscriptions.fields.subscriptionplanversion.version.description':
    'Which version of the plan this is, counting from 1.',
  'subscriptions.fields.subscriptionplanversion.effectivefrom.description':
    'The date and time from which these terms apply.',
  'subscriptions.fields.subscriptionplanversion.name.description':
    'What the plan was called when this version was published.',
  'subscriptions.fields.subscriptionplanversion.status.description':
    'Whether the plan was a draft, on sale (active) or archived under this version.',
  'subscriptions.fields.subscriptionplanversion.priceamount.description':
    'What the plan cost each billing period under this version, in cents.',
  'subscriptions.fields.subscriptionplanversion.currency.description':
    'The currency the price is in, such as USD.',
  'subscriptions.fields.subscriptionplanversion.billinginterval.description':
    'How often the subscriber was billed: every day, week, month or year.',
  'subscriptions.fields.subscriptionplanversion.pricingmode.description':
    'Whether the plan was free, had a fixed price, or let the subscriber choose what to pay.',
  'subscriptions.fields.subscriptionplanversion.minimumamount.description':
    'For a pay-what-you-can plan, the least a subscriber could pay, in cents.',
  'subscriptions.fields.subscriptionplanversion.suggestedamount.description':
    'For a pay-what-you-can plan, the amount suggested to the subscriber, in cents.',
  'subscriptions.fields.tenantsubscription.subscriberkind.description':
    'Whether the subscriber is your own workspace (tenant) or an outside customer (external).',
  'subscriptions.fields.tenantsubscription.subscriberexternalid.description':
    'Who the outside subscriber is, when the subscriber type is external.',
  'subscriptions.fields.tenantsubscription.planid.description':
    'The plan this subscription is for.',
  'subscriptions.fields.tenantsubscription.status.description':
    'Where the subscription stands: incomplete, trialing, active, past due, unpaid or cancelled.',
  'subscriptions.fields.tenantsubscription.startedat.description':
    'The day the subscription began.',
  'subscriptions.fields.tenantsubscription.currentperiodstart.description':
    'When the current billing period began.',
  'subscriptions.fields.tenantsubscription.currentperiodend.description':
    'When the current billing period ends and the next one is due.',
  'subscriptions.fields.tenantsubscription.trialendsat.description':
    'When the free trial ends, if there is one.',
  'subscriptions.fields.tenantsubscription.cancelatperiodend.description':
    'Tick to let the subscription run out at the end of the current period instead of renewing.',
  'subscriptions.fields.tenantsubscription.canceledat.description':
    'When the subscription was cancelled.',
  'subscriptions.fields.tenantsubscription.agreedamount.description':
    'For a pay-what-you-can plan, the amount the subscriber chose to pay, in cents.',
  'subscriptions.fields.tenantsubscription.planversionid.description':
    'The version of the plan terms this subscription is held to for the current period. It is kept up to date automatically.',
  'subscriptions.fields.clientcharge.provider.description':
    'Who supplied the service that was used.',
  'subscriptions.fields.clientcharge.servicekey.description':
    'The service that was used.',
  'subscriptions.fields.clientcharge.metrickey.description':
    'What was used, such as messages sent or minutes of audio.',
  'subscriptions.fields.clientcharge.quantity.description':
    'How much of it was used.',
  'subscriptions.fields.clientcharge.amount.description':
    'What it cost, in cents.',
  'subscriptions.fields.clientcharge.currency.description':
    'The currency the amount is in, such as USD.',
  'subscriptions.fields.clientcharge.status.description':
    'Where the charge stands: draft, approved or adjusted.',
  'subscriptions.fields.clientcharge.approvedat.description':
    'When the charge was approved.',
});
