<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatLocalizedNumber } from '@happyvertical/smrt-ui/i18n/format';
import type { PropertyStatsWithTrend } from '../index.js';
import { M } from './i18n.js';
import StatCard from './StatCard.svelte';
import { L } from './strings.js';

const i18n = useI18n();
const { t } = i18n;

interface Props {
  /** Analytics data including pageview and user counts with trend comparison. */
  stats: PropertyStatsWithTrend | null;
}

const { stats }: Props = $props();

function formatCount(count: number): string {
  return formatLocalizedNumber(count, { locale: i18n.locale, fallback: '—' });
}
</script>

{#if stats}
	<div class="smrt-analytics-summary__root" data-smrt-component="AnalyticsSummary">
		<StatCard
			label={t(L["analytics.ui.pageviews_today"])}
			value={formatCount(stats.todayPageviews)}
			trend={stats.trend}
			trendPercent={stats.trendPercent}
			subtitle={t(L["analytics.ui.vs_yesterday"], { count: formatCount(stats.yesterdayPageviews) })}
		/>
		<StatCard
			label={t(L["analytics.ui.users_today"])}
			value={formatCount(stats.todayUsers)}
			subtitle={t(L["analytics.ui.unique_visitors"])}
		/>
		<StatCard
			label={t(L["analytics.ui.yesterday_pageviews"])}
			value={formatCount(stats.yesterdayPageviews)}
		/>
		<StatCard
			label={t(L["analytics.ui.yesterday_users"])}
			value={formatCount(stats.yesterdayUsers)}
		/>
	</div>
{:else}
	<div class="smrt-analytics-summary__empty" data-smrt-component="AnalyticsSummary" >
		<p>{t(M['analytics.analytics_summary.empty'])}</p>
	</div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-analytics-summary__root {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 1rem;
  }
  .smrt-analytics-summary__empty {
    padding: 2rem;
  }
  .smrt-analytics-summary__empty p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-analytics-summary__empty {
    text-align: center;
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-container);
    border-radius: 0.5rem;
  }
}

</style>
