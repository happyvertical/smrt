<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

import { Card } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import { formatCents, formatNumber } from '../format.js';
import type { CampaignSummaryView } from '../types.js';
import { summarizeMarketingDashboard } from '../types.js';

export interface Props {
  /** Campaigns to summarize in dashboard tiles. */
  campaigns?: CampaignSummaryView[];
  /** Locale for formatting currency and numbers. */
  locale?: string;
  /** Snippet to render the campaign list. */
  campaignList?: Snippet;
  /** Snippet to render the campaign detail. */
  detail?: Snippet;
  children?: Snippet;
}

let {
  campaigns = [],
  locale,
  campaignList,
  detail,
  children,
}: Props = $props();

const summary = $derived(summarizeMarketingDashboard(campaigns));
const formatLocale = $derived(locale ?? i18n.locale);
const pluralRules = $derived(createPluralRules(i18n.locale));

function createPluralRules(locale: string): Intl.PluralRules {
  try {
    return new Intl.PluralRules(locale);
  } catch {
    return new Intl.PluralRules('en');
  }
}

function countMessage(count: number, one: string, other: string): string {
  if (!Number.isFinite(count)) return '—';
  return t(pluralRules.select(count) === 'one' ? one : other, {
    count: formatNumber(count, formatLocale),
  });
}
</script>

<section class="smrt-marketing-dashboard__root" data-smrt-component="MarketingDashboard">
  <div class="smrt-marketing-dashboard__tiles" data-smrt-part="list">
    <Card padding="sm">
      <dl class="smrt-marketing-dashboard__tile" data-smrt-part="item">
        <dt>{t(B["marketing.marketing_dashboard.campaigns"])}</dt>
        <dd>{countMessage(
          summary.activeCampaignCount,
          B["marketing.count.active_one"],
          B["marketing.count.active_other"],
        )}</dd>
        <dd class="smrt-marketing-dashboard__secondary" data-smrt-part="value">{t(B["marketing.marketing_dashboard.total_count"], {
          count: formatNumber(summary.campaignCount, formatLocale),
        })}</dd>
      </dl>
    </Card>
    <Card padding="sm">
      <dl class="smrt-marketing-dashboard__tile" data-smrt-part="item">
        <dt>{t(B["marketing.marketing_dashboard.channels"])}</dt>
        <dd>{formatNumber(summary.channelCount, formatLocale)}</dd>
        <dd class="smrt-marketing-dashboard__secondary" data-smrt-part="value">{t(B["marketing.marketing_dashboard.linked_executions"])}</dd>
      </dl>
    </Card>
    <Card padding="sm">
      <dl class="smrt-marketing-dashboard__tile" data-smrt-part="item">
        <dt>{t(B["marketing.marketing_dashboard.leads"])}</dt>
        <dd>{formatNumber(summary.leads, formatLocale)}</dd>
        <dd class="smrt-marketing-dashboard__secondary" data-smrt-part="value">{countMessage(
          summary.conversions,
          B["marketing.count.conversions_one"],
          B["marketing.count.conversions_other"],
        )}</dd>
      </dl>
    </Card>
    <Card padding="sm">
      <dl class="smrt-marketing-dashboard__tile" data-smrt-part="item">
        <dt>{t(B["marketing.marketing_dashboard.reach"])}</dt>
        <dd>{formatNumber(summary.impressions, formatLocale)}</dd>
        <dd class="smrt-marketing-dashboard__secondary" data-smrt-part="value">{countMessage(
          summary.clicks,
          B["marketing.count.clicks_one"],
          B["marketing.count.clicks_other"],
        )}</dd>
      </dl>
    </Card>
  </div>

  {#if summary.currencyTotals.length > 0}
    <Card padding="sm">
      <div class="smrt-marketing-dashboard__currency-totals" data-smrt-part="meta">
        {#each summary.currencyTotals as total (total.currency)}
          <dl class="smrt-marketing-dashboard__currency-total" data-smrt-part="value">
            <dt>{total.currency}</dt>
            <dd>{t(B["marketing.marketing_dashboard.spend_amount"], {
              amount: formatCents(total.spendCents, total.currency, formatLocale),
            })}</dd>
            <dd class="smrt-marketing-dashboard__secondary" data-smrt-part="value">
              {t(B["marketing.marketing_dashboard.budget_amount"], {
                amount: formatCents(total.budgetCents, total.currency, formatLocale),
              })}
            </dd>
          </dl>
        {/each}
      </div>
    </Card>
  {/if}

  {#if campaignList}
    <div class="smrt-marketing-dashboard__surface" data-smrt-part="body">{@render campaignList()}</div>
  {/if}
  {#if detail}
    <div class="smrt-marketing-dashboard__surface" data-smrt-part="body">{@render detail()}</div>
  {/if}
  {@render children?.()}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-marketing-dashboard__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4);
  }
  .smrt-marketing-dashboard__tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: var(--smrt-spacing-3);
  }
  .smrt-marketing-dashboard__tile,
  .smrt-marketing-dashboard__currency-total {
    margin: 0;
  }
  dd {
    margin: var(--smrt-spacing-1) 0 0;
  }
  .smrt-marketing-dashboard__currency-totals {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: var(--smrt-spacing-4);
  }
  .smrt-marketing-dashboard__surface {
    min-width: 0;
  }
}

@layer smrt.theme {
  dt {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
    text-transform: uppercase;
    letter-spacing: var(--smrt-typography-label-medium-tracking);
  }
  dd {
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-marketing-dashboard__secondary {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-body-small-font);
  }
}

</style>
