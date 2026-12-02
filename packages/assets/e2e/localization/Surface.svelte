<script lang="ts">
import '../../../smrt-ui/src/themes/styles/base.css';
import '../../../smrt-ui/src/themes/styles/material.css';
import { ThemeProvider } from '@happyvertical/smrt-ui/theme';
import { setI18nContext, createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog as assets } from '../../src/i18n/catalog.js';
import { messageCatalog as support } from '../../../support/src/i18n/catalog.js';
import { messageCatalog as features } from '../../../features/src/i18n/catalog.js';
import { messageCatalog as webhooks } from '../../../webhooks/src/i18n/catalog.js';
import FeatureSettingsPanel from '../../../features/src/svelte/components/FeatureSettingsPanel.svelte';
import CaseQueue from '../../../support/src/svelte/components/CaseQueue.svelte';
import WebhookAdmin from '../../../webhooks/src/svelte/WebhookAdmin.svelte';
import { messageCatalog as events } from '../../../events/src/i18n/catalog.js';
import { messageCatalog as analytics } from '../../../analytics/src/i18n/catalog.js';
import MeetingView from '../../../events/src/svelte/components/MeetingView.svelte';
import AnalyticsSummary from '../../../analytics/src/svelte/AnalyticsSummary.svelte';
import ActionBar from '../../src/svelte/ActionBar.svelte';
let { locale = 'en', direction = 'ltr', expanded = false } = $props<{locale?: string; direction?: string; expanded?: boolean}>();
const snapshot = (language: string) => ({ locale: language, messages: { ...Object.fromEntries([assets,support,features,webhooks,events,analytics].flatMap(c=>c.messages).filter(m=>m.locale===language).map(m=>[m.key,m.template])), ...(expanded ? { 'features.ui.save': 'Guardar todos los cambios pendientes de esta organización' } : {}) } });
const store = setI18nContext(createI18nContext(snapshot(locale)));
export function switchLocale(next: string) { store.snapshot = snapshot(next); }
</script>
<ThemeProvider preset="material" colorScheme="light">
<main dir={direction} data-testid="localized-surfaces">
  <FeatureSettingsPanel features={[{featureKey:'app:Invoice#drafts', label:'Host-authored feature title', description:'User-provided description stays unchanged.', defaultEnabled: true,effectiveEnabled: true,inheritedEnabled: false}]} formAction="?/save" showKeys={false} showGlobal globalEditable />
  <CaseQueue cases={[{id:'C1',caseNumber:'SUP-42',subject:'Customer record: invoice support',status:'waiting_on_client',priority:'high',severity:'major',channelKind:'email',clientProfileId:null,projectId:null,assignedSpecialistId:null,assignedSpecialistName:null,reopenCount:0,createdAt:null,updatedAt:'2026-01-02T12:00:00Z',resolutionSummary:''}]} />
  <ActionBar selectedAssets={[{id:'A1', name:'User document'}] as any} onClearSelection={()=>{}} onDelete={()=>{}} />
  <WebhookAdmin subscriptions={[]} deliveries={[]} onCreate={async()=>{throw new Error('transport failure')}} onToggle={async()=>{}} onReplay={async()=>{}} />
  <section data-testid="meeting-empty-zone"><MeetingView meeting={{ name: 'Host meeting', startDate: '2026-01-02T01:00:00Z', council: { name: 'Host council', timezone: '' } } as any} /></section>
  <section data-testid="meeting-override-zone"><MeetingView timeZone="America/Edmonton" meeting={{ name: 'Host override', startDate: '2026-01-02T01:00:00Z', council: { timezone: 'UTC' } } as any} /></section>
  <AnalyticsSummary stats={{ todayPageviews: 5, yesterdayPageviews: 4, todayUsers: 3, yesterdayUsers: 2, trend: 'up', trendPercent: 25 }} />
</main>
</ThemeProvider>
<style>
main { max-width: 70rem; margin: auto; display: grid; gap: 1.5rem; padding: 1rem; font: 16px system-ui; }
</style>
