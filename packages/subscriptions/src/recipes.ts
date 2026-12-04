/**
 * Declared recipes for smrt-subscriptions (#4409): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { ClientCharge } from './models/commercial.js';
import { SubscriptionPlan } from './models/SubscriptionPlan.js';
import { SubscriptionPlanVersion } from './models/SubscriptionPlanVersion.js';
import { TenantSubscription } from './models/TenantSubscription.js';

/**
 * Subscriptions: the plans you sell, who is subscribed to which, the terms
 * each paid period is held to, and what usage was charged. Reseller pricing
 * (price books, pricing rules, credits) stays out: it is a wholesale concern,
 * not something a person opens day to day.
 */
export class SubscriptionPlansRecipe extends SmrtRecipe {
  static id = 'subscriptions.plans';
  static help = './plans.recipe.md';
  static label = 'Subscriptions';
  static labelKey = 'subscriptions.recipes.subscriptions';
  static summary =
    'Sell plans that renew, see who is subscribed to which, and what their usage cost.';
  static summaryKey =
    'subscriptions.recipes.sell_plans_that_renew_see_who_is_subscribed_to_which_and_what_their_usage_cost';
  static synonyms = [
    'subscriptions',
    'subscription plans',
    'plans',
    'memberships',
    'recurring billing',
    'pricing tiers',
  ];
  static section = {
    id: 'sales',
    label: 'Sales',
    labelKey: 'subscriptions.recipes.sales',
    icon: 'shoppingBag',
    description: 'Customers, orders and quotes: everything you sell.',
    descriptionKey:
      'subscriptions.recipes.customers_orders_and_quotes_everything_you_sell',
  };
  static models = [
    SubscriptionPlan,
    SubscriptionPlanVersion,
    TenantSubscription,
    ClientCharge,
  ];
  static nav = [
    {
      label: 'Plans',
      labelKey: 'subscriptions.recipes.plans',
      model: SubscriptionPlan,
      icon: 'tag',
      description:
        'The plans you sell, with their price and how often they bill.',
      descriptionKey:
        'subscriptions.recipes.the_plans_you_sell_with_their_price_and_how_often_they_bill',
      noun: 'plan',
      nounKey: 'subscriptions.recipes.plan_noun',
    },
    {
      label: 'Subscriptions',
      labelKey: 'subscriptions.recipes.subscriptions',
      model: TenantSubscription,
      icon: 'repeat',
      description:
        'Who is subscribed to which plan, and where each one stands.',
      descriptionKey:
        'subscriptions.recipes.who_is_subscribed_to_which_plan_and_where_each_one_stands',
      noun: 'subscription',
      nounKey: 'subscriptions.recipes.subscription',
    },
    {
      label: 'Plan versions',
      labelKey: 'subscriptions.recipes.plan_versions',
      model: SubscriptionPlanVersion,
      icon: 'fileText',
      description:
        'Every set of terms a plan has had, and from when each applied.',
      descriptionKey:
        'subscriptions.recipes.every_set_of_terms_a_plan_has_had_and_from_when_each_applied',
      noun: 'plan version',
      nounKey: 'subscriptions.recipes.plan_version_noun',
    },
    {
      label: 'Charges',
      labelKey: 'subscriptions.recipes.charges',
      model: ClientCharge,
      icon: 'receipt',
      description: 'What each subscriber used and what it cost them.',
      descriptionKey:
        'subscriptions.recipes.what_each_subscriber_used_and_what_it_cost_them',
      noun: 'charge',
      nounKey: 'subscriptions.recipes.charge',
    },
  ];
  static options = {
    SubscriptionPlan: {
      fields: {
        name: { order: 1 },
        planKey: {
          label: 'Plan code',
          labelKey: 'subscriptions.recipes.plan_code',
          order: 2,
        },
        description: { order: 3 },
        status: { order: 4 },
        priceAmount: {
          label: 'Price (in cents)',
          labelKey: 'subscriptions.recipes.price_in_cents',
          order: 5,
        },
        currency: { order: 6 },
        billingInterval: {
          label: 'Billed every',
          labelKey: 'subscriptions.recipes.billed_every',
          order: 7,
        },
        pricingMode: {
          label: 'How it is priced',
          labelKey: 'subscriptions.recipes.how_it_is_priced',
          order: 8,
        },
        minimumAmount: {
          label: 'Minimum (in cents)',
          labelKey: 'subscriptions.recipes.minimum_in_cents',
          visibility: 'advanced',
        },
        suggestedAmount: {
          label: 'Suggested (in cents)',
          labelKey: 'subscriptions.recipes.suggested_in_cents',
          visibility: 'advanced',
        },
        sortOrder: {
          label: 'Position in list',
          labelKey: 'subscriptions.recipes.position_in_list',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        features: { visibility: 'hidden' },
        thresholds: { visibility: 'hidden' },
        externalProvider: { visibility: 'hidden' },
        providerProductId: { visibility: 'hidden' },
        providerPriceId: { visibility: 'hidden' },
        stripeProductId: { visibility: 'hidden' },
        stripePriceId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    SubscriptionPlanVersion: {
      fields: {
        planId: {
          label: 'Plan',
          labelKey: 'subscriptions.recipes.plan',
          order: 1,
        },
        version: {
          label: 'Version number',
          labelKey: 'subscriptions.recipes.version_number',
          order: 2,
        },
        effectiveFrom: {
          label: 'In force from',
          labelKey: 'subscriptions.recipes.in_force_from',
          order: 3,
        },
        name: { order: 4 },
        status: { order: 5 },
        priceAmount: {
          label: 'Price (in cents)',
          labelKey: 'subscriptions.recipes.price_in_cents',
          order: 6,
        },
        currency: { order: 7 },
        billingInterval: {
          label: 'Billed every',
          labelKey: 'subscriptions.recipes.billed_every',
          order: 8,
        },
        planKey: {
          label: 'Plan code',
          labelKey: 'subscriptions.recipes.plan_code',
          visibility: 'advanced',
        },
        pricingMode: {
          label: 'How it is priced',
          labelKey: 'subscriptions.recipes.how_it_is_priced',
          visibility: 'advanced',
        },
        minimumAmount: {
          label: 'Minimum (in cents)',
          labelKey: 'subscriptions.recipes.minimum_in_cents',
          visibility: 'advanced',
        },
        suggestedAmount: {
          label: 'Suggested (in cents)',
          labelKey: 'subscriptions.recipes.suggested_in_cents',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        features: { visibility: 'hidden' },
        thresholds: { visibility: 'hidden' },
      },
    },
    TenantSubscription: {
      fields: {
        planId: {
          label: 'Plan',
          labelKey: 'subscriptions.recipes.plan',
          order: 1,
        },
        status: { order: 2 },
        startedAt: {
          label: 'Started on',
          labelKey: 'subscriptions.recipes.started_on',
          order: 3,
        },
        currentPeriodStart: {
          label: 'Current period starts',
          labelKey: 'subscriptions.recipes.current_period_starts',
          order: 4,
        },
        currentPeriodEnd: {
          label: 'Current period ends',
          labelKey: 'subscriptions.recipes.current_period_ends',
          order: 5,
        },
        trialEndsAt: {
          label: 'Trial ends',
          labelKey: 'subscriptions.recipes.trial_ends',
          order: 6,
        },
        cancelAtPeriodEnd: {
          label: 'Cancel at end of period',
          labelKey: 'subscriptions.recipes.cancel_at_end_of_period',
          order: 7,
        },
        canceledAt: {
          label: 'Cancelled on',
          labelKey: 'subscriptions.recipes.cancelled_on',
          visibility: 'advanced',
        },
        agreedAmount: {
          label: 'Agreed amount (in cents)',
          labelKey: 'subscriptions.recipes.agreed_amount_in_cents',
          visibility: 'advanced',
        },
        subscriberKind: {
          label: 'Subscriber type',
          labelKey: 'subscriptions.recipes.subscriber_type',
          visibility: 'advanced',
        },
        subscriberExternalId: {
          label: 'Outside subscriber',
          labelKey: 'subscriptions.recipes.outside_subscriber',
          visibility: 'advanced',
        },
        planVersionId: {
          label: 'Plan version',
          labelKey: 'subscriptions.recipes.plan_version',
          visibility: 'advanced',
          locked: true,
        },
        tenantId: { visibility: 'hidden' },
        planVersionPinnedAt: { visibility: 'hidden' },
        planVersionPinReason: { visibility: 'hidden' },
        planVersionPinNote: { visibility: 'hidden' },
        retainsPaidPeriod: { visibility: 'hidden' },
        externalProvider: { visibility: 'hidden' },
        stripeCustomerId: { visibility: 'hidden' },
        stripeSubscriptionId: { visibility: 'hidden' },
        stripeCheckoutSessionId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    ClientCharge: {
      fields: {
        metricKey: {
          label: 'What was used',
          labelKey: 'subscriptions.recipes.what_was_used',
          order: 1,
        },
        quantity: {
          label: 'How much',
          labelKey: 'subscriptions.recipes.how_much',
          order: 2,
        },
        amount: {
          label: 'Amount (in cents)',
          labelKey: 'subscriptions.recipes.amount_in_cents',
          order: 3,
        },
        currency: { order: 4 },
        status: { order: 5 },
        approvedAt: {
          label: 'Approved on',
          labelKey: 'subscriptions.recipes.approved_on',
          order: 6,
        },
        serviceKey: {
          label: 'Service',
          labelKey: 'subscriptions.recipes.service',
          visibility: 'advanced',
        },
        provider: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
        usageEventId: { visibility: 'hidden' },
        usageTenantId: { visibility: 'hidden' },
        subscriberKind: { visibility: 'hidden' },
        subscriberExternalId: { visibility: 'hidden' },
        projectId: { visibility: 'hidden' },
        workRefType: { visibility: 'hidden' },
        workRefId: { visibility: 'hidden' },
        pricingRuleId: { visibility: 'hidden' },
        priceBookId: { visibility: 'hidden' },
        pricingSnapshot: { visibility: 'hidden' },
      },
    },
  } as const;
}
