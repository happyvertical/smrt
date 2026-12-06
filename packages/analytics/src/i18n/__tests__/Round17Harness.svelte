<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import AnalyticsSummary from '../../svelte/AnalyticsSummary.svelte';
import EventsTable from '../../svelte/EventsTable.svelte';
import PropertyInfo from '../../svelte/PropertyInfo.svelte';
import TrendBadge from '../../svelte/TrendBadge.svelte';
import type { PropertyStatsWithTrend } from '../../types/index.js';

interface Props {
  initial: I18nSnapshot;
  next?: I18nSnapshot;
  timestamp?: string;
  timeZone?: string;
  stats?: PropertyStatsWithTrend;
  showTrends?: boolean;
}

let { initial, next, timestamp, timeZone, stats, showTrends }: Props = $props();
const i18n = setI18nContext(createI18nContext(untrack(() => initial)));

function changeLocale() {
  if (next) i18n.snapshot = i18n.locale === initial.locale ? next : initial;
}
</script>

{#if next}<button type="button" onclick={changeLocale}>Change locale</button>{/if}
{#if stats}<AnalyticsSummary {stats} />{/if}
{#if timestamp}
  <EventsTable
    {timeZone}
    maxRows={1}
    events={[
      { id: 'first', eventName: 'host_event', clientId: 'host-client-opaque', pagePath: '/host?raw=value', eventTimestamp: timestamp, status: 'host-status' },
      { id: 'second', eventName: 'hidden_event', clientId: 'more-client', eventTimestamp: '2026-03-18T23:30:00Z', status: 'sent' },
    ]}
  />
  <PropertyInfo
    {timeZone}
    propertyId="property-opaque"
    measurementId="G-RAW"
    provider="provider-custom"
    status="active"
    lastSyncAt={timestamp}
    siteDomain="example.test"
  />
{/if}
{#if showTrends}
  <TrendBadge trend="up" percent={12.5} />
  <TrendBadge trend="down" percent={-12.5} />
  <TrendBadge trend="flat" percent={0} />
  <TrendBadge trend="up" percent={null} />
{/if}
