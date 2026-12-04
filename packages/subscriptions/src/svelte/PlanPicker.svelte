<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../i18n/component-messages.js';
import { M } from './i18n.js';

const i18n = useI18n();
const { t } = i18n;
/**
 * Serializable plan shape accepted by PlanPicker. `SubscriptionPlan` model
 * instances satisfy it structurally, but it can also be plain data returned
 * from a SvelteKit `load` — models lose their methods across serialization,
 * so components must not *require* them. `featureKeys` is accepted as an
 * explicit view-model field; `features` supports the framework's normal
 * serialized model shape; and model instances can still use getFeatureKeys().
 */
type SerializedFeatureGrant =
  | string
  | { featureKey?: string; enabled?: boolean };

export interface PlanPickerPlan {
  id?: string;
  planKey: string;
  name: string;
  description?: string | null;
  /** Integer minor units of `currency` — `$19.99` is `1999` (#2401). */
  priceAmount: number;
  pricingMode?: 'free' | 'fixed' | 'pay_what_you_can';
  minimumAmount?: number;
  suggestedAmount?: number;
  currency: string;
  billingInterval: string;
  featureKeys?: string[];
  features?: string | SerializedFeatureGrant[];
  getFeatureKeys?: () => string[];
}

/**
 * Render `priceAmount` for display.
 *
 * The stored value is integer minor units (#2401), and `Intl.NumberFormat`
 * expects major units, so the scale has to be undone here — without it a
 * $10.00 plan renders as $1,000.00.
 *
 * Uses the currency's own minor-unit exponent rather than a hard-coded 100, so
 * zero-decimal currencies (JPY, KRW) are not divided by anything.
 */
function formatPrice(plan: PlanPickerPlan, amount = plan.priceAmount): string {
  const format = new Intl.NumberFormat(i18n.locale, {
    style: 'currency',
    currency: plan.currency,
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

function intervalLabel(value: string): string {
  switch (value) {
    case 'day':
      return t(B['subscriptions.interval.day']);
    case 'week':
      return t(B['subscriptions.interval.week']);
    case 'month':
      return t(B['subscriptions.interval.month']);
    case 'year':
      return t(B['subscriptions.interval.year']);
    default:
      return value;
  }
}
function featureCount(plan: PlanPickerPlan): number {
  if (plan.featureKeys) return plan.featureKeys.length;
  if (plan.getFeatureKeys) return plan.getFeatureKeys().length;

  try {
    const features =
      typeof plan.features === 'string'
        ? (JSON.parse(plan.features) as unknown)
        : plan.features;
    if (!Array.isArray(features)) return 0;
    return features.filter(
      (feature) =>
        typeof feature === 'string' ||
        (feature !== null &&
          typeof feature === 'object' &&
          'featureKey' in feature &&
          typeof feature.featureKey === 'string' &&
          feature.enabled !== false),
    ).length;
  } catch {
    return 0;
  }
}

let {
  plans = [],
  selectedPlanKey = null,
  onSelect,
}: {
  plans?: PlanPickerPlan[];
  selectedPlanKey?: string | null;
  onSelect?: (plan: PlanPickerPlan) => void;
} = $props();
</script>

<div class="smrt-plan-picker" data-smrt-component="PlanPicker">
  {#each plans as plan (plan.planKey)}
    <!-- raw-primitive-allow: pressable selection card (aria-pressed toggle with multi-line plan summary), not a standard action button -->
    <button
      aria-pressed={plan.planKey === selectedPlanKey}
      class:smrt-plan-picker__selected={plan.planKey === selectedPlanKey}
      class="smrt-plan-picker__plan"
      type="button"
      onclick={() => onSelect?.(plan)} data-smrt-part="trigger"
    >
      <span class="smrt-plan-picker__name" data-smrt-part="title">{plan.name}</span>
      <span class="smrt-plan-picker__price" data-smrt-part="value">
        {#if plan.pricingMode === 'free'}
          {t(M['subscriptions.picker.free'])}
        {:else if plan.pricingMode === 'pay_what_you_can'}
          {t(M['subscriptions.picker.pay_what_you_can'])}
          <small>{t(M['subscriptions.picker.minimum'], { amount: formatPrice(plan, plan.minimumAmount ?? 0), interval: intervalLabel(plan.billingInterval) })}</small>
          {#if plan.suggestedAmount}
            <small>{t(M['subscriptions.picker.suggested'], { amount: formatPrice(plan, plan.suggestedAmount), interval: intervalLabel(plan.billingInterval) })}</small>
          {/if}
        {:else}
          {formatPrice(plan)}
          <small>/ {intervalLabel(plan.billingInterval)}</small>
        {/if}
      </span>
      {#if plan.description}
        <span class="smrt-plan-picker__description" data-smrt-part="description">{plan.description}</span>
      {/if}
      <span class="smrt-plan-picker__features" data-smrt-part="group">
        {t(B[new Intl.PluralRules(i18n.locale).select(featureCount(plan)) === 'one' ? 'subscriptions.picker.features_one' : 'subscriptions.picker.features_other'], {count: new Intl.NumberFormat(i18n.locale).format(featureCount(plan))})}
      </span>
    </button>
  {/each}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-plan-picker {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  }
  .smrt-plan-picker__plan {
    align-items: flex-start;
    cursor: pointer;
    display: grid;
    gap: 0.45rem;
    padding: 1rem;
  }
}

@layer smrt.theme {
  .smrt-plan-picker__plan {
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    color: inherit;
    text-align: left;
  }
  .smrt-plan-picker__plan.smrt-plan-picker__selected {
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 1px var(--smrt-color-primary);
  }
  .smrt-plan-picker__name {
    font-weight: var(--smrt-typography-weight-bold, 650);
  }
  .smrt-plan-picker__price {
    font-size: var(--smrt-typography-title-large-size, 1.25rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
  .smrt-plan-picker__price small,
  .smrt-plan-picker__description,
  .smrt-plan-picker__features {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
}

</style>
