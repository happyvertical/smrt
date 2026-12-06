<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../i18n/component-messages.js';
import type { EntitlementResolution } from '../types.js';
import { M } from './i18n.js';
import { formatPeriodDate } from './subscription-summary.js';

let {
  resolution = null,
  periodEnd = null,
  periodDisposition = 'unknown',
  periodDateLocale,
  periodTimeZone = 'UTC',
}: {
  resolution?: EntitlementResolution | null;
  /** ISO date string (or null) for the current billing period end. */
  periodEnd?: string | null;
  /** How to describe `periodEnd`: renews / ends / perpetual / unknown. */
  periodDisposition?: 'perpetual' | 'renews' | 'ends' | 'unknown';
  /** Stable locale override for the billing date. Defaults to the i18n locale. */
  periodDateLocale?: string;
  /** Billing timezone used by both SSR and hydration. Defaults to UTC. */
  periodTimeZone?: string;
} = $props();

const i18n = useI18n();
const { t } = i18n;

const formattedPeriodEnd = $derived(
  periodEnd
    ? formatPeriodDate(
        periodEnd,
        periodDateLocale ?? i18n.locale,
        periodTimeZone,
      )
    : null,
);

const periodLabel = $derived(
  periodDisposition === 'perpetual'
    ? t(M['subscriptions.summary.no_expiration'])
    : periodDisposition === 'renews' && formattedPeriodEnd
      ? `${t(M['subscriptions.summary.renews'])} ${formattedPeriodEnd}`
      : periodDisposition === 'ends' && formattedPeriodEnd
        ? `${t(M['subscriptions.summary.ends'])} ${formattedPeriodEnd}`
        : null,
);
</script>

<section class="smrt-subscription-summary" data-smrt-component="SubscriptionSummary">
  <div>
    <p class="smrt-subscription-summary__label" data-smrt-part="label">{t(M['subscriptions.summary.current_plan'])}</p>
    <h2>{resolution?.planKey ?? t(M['subscriptions.summary.no_active_plan'])}</h2>
  </div>
  <dl>
    <div>
      <dt>{t(B["subscriptions.subscription_summary.status"])}</dt>
      <dd>{localizeStatus(resolution?.status ?? 'none', t)}</dd>
    </div>
    <div>
      <dt>{t(B["subscriptions.subscription_summary.features"])}</dt>
      <dd>{resolution?.featureKeys.length ?? 0}</dd>
    </div>
    <div>
      <dt>{t(B["subscriptions.subscription_summary.thresholds"])}</dt>
      <dd>{resolution?.thresholds.length ?? 0}</dd>
    </div>
    {#if periodLabel}
      <div>
        <dt>{t(M['subscriptions.summary.period'])}</dt>
        <dd>{periodLabel}</dd>
      </div>
    {/if}
  </dl>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-subscription-summary {
    align-items: center;
    display: flex;
    gap: 1rem;
    justify-content: space-between;
  }
  .smrt-subscription-summary h2,
  .smrt-subscription-summary__label {
    margin: 0;
  }
  .smrt-subscription-summary dl {
    display: flex;
    gap: 1rem;
    margin: 0;
  }
  .smrt-subscription-summary dd {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-subscription-summary__label,
  .smrt-subscription-summary dt {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-medium-size, 0.8rem);
  }
  .smrt-subscription-summary dd {
    font-weight: var(--smrt-typography-weight-bold, 650);
  }
}

</style>
