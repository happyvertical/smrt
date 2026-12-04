/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'subscriptions.models.BillingAdjustment.label': 'Ajuste de facturación',
  'subscriptions.models.ClientCharge.label': 'Cargo al cliente',
  'subscriptions.models.CreditGrant.label': 'Concesión de crédito',
  'subscriptions.models.CreditGrant.description':
    "Un crédito de solo adición en una política de gasto prepago (period: 'balance'). Los importes positivos añaden crédito; un importe negativo revierte una concesión anterior.",
  'subscriptions.models.PricingRule.label': 'Regla de precios',
  'subscriptions.models.RetailCharge.label': 'Cargo minorista',
  'subscriptions.models.RetailCharge.description':
    'Lo que un revendedor cobra a una organización subordinada por un evento de uso, con el precio de su tarifa minorista.',
  'subscriptions.models.SpendingPolicy.label': 'Política de gasto',
  'subscriptions.models.SubscriptionPlan.label': 'Plan de suscripción',
  'subscriptions.models.SubscriptionPlanVersion.label':
    'Versión de plan de suscripción',
  'subscriptions.models.SubscriptionPlanVersion.description':
    'Una instantánea inmutable de las condiciones de un plan con fecha de vigencia (#4032).',
  'subscriptions.models.TenantSubscription.label':
    'Suscripción de organización',
  'subscriptions.models.TenantUsageMetric.label':
    'Métrica de uso de organización',
} as const;
