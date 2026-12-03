/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'subscriptions.models.BillingAdjustment.label': 'Billing Adjustment',
  'subscriptions.models.ClientCharge.label': 'Client Charge',
  'subscriptions.models.CreditGrant.label': 'Credit Grant',
  'subscriptions.models.CreditGrant.description':
    "An append-only credit on a prepaid (period: 'balance') spending policy. Positive amounts add credit; a negative amount reverses an earlier grant.",
  'subscriptions.models.PricingRule.label': 'Pricing Rule',
  'subscriptions.models.RetailCharge.label': 'Retail Charge',
  'subscriptions.models.RetailCharge.description':
    "What a reseller charges one child for one usage event, priced from the reseller's retail book.",
  'subscriptions.models.SpendingPolicy.label': 'Spending Policy',
  'subscriptions.models.SubscriptionPlan.label': 'Subscription Plan',
  'subscriptions.models.SubscriptionPlanVersion.label':
    'Subscription Plan Version',
  'subscriptions.models.SubscriptionPlanVersion.description':
    "An immutable, effective-dated snapshot of a plan's terms (#4032).",
  'subscriptions.models.TenantSubscription.label': 'Tenant Subscription',
  'subscriptions.models.TenantUsageMetric.label': 'Tenant Usage Metric',
} as const;
