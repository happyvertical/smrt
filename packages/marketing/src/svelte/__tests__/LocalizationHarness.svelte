<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import BudgetPacing from '../components/BudgetPacing.svelte';
import CampaignDetail from '../components/CampaignDetail.svelte';
import CampaignList from '../components/CampaignList.svelte';
import ChannelMix from '../components/ChannelMix.svelte';
import MarketingDashboard from '../components/MarketingDashboard.svelte';
import type {
  BudgetPacingView,
  CampaignChannelView,
  CampaignSummaryView,
} from '../types.js';

interface Props {
  initial: I18nSnapshot;
  next?: I18nSnapshot;
  campaign?: CampaignSummaryView;
  dashboardCampaigns?: CampaignSummaryView[];
  channels?: CampaignChannelView[];
  pacing?: BudgetPacingView;
  locale?: string;
}

let {
  initial,
  next,
  campaign,
  dashboardCampaigns,
  channels,
  pacing,
  locale,
}: Props = $props();
const i18n = setI18nContext(createI18nContext(untrack(() => initial)));

function changeLocale() {
  if (next) i18n.snapshot = i18n.locale === initial.locale ? next : initial;
}
</script>

{#if next}
  <button type="button" onclick={changeLocale}>Change locale</button>
{/if}
{#if dashboardCampaigns}<MarketingDashboard campaigns={dashboardCampaigns} {locale} />{/if}
{#if campaign}
  <CampaignList campaigns={[campaign]} {locale} />
  <CampaignDetail {campaign} {locale} />
{/if}
{#if channels}<ChannelMix {channels} {locale} />{/if}
{#if pacing}<BudgetPacing {pacing} {locale} />{/if}
