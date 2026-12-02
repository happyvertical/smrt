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
import ActionBar from '../../src/svelte/ActionBar.svelte';
let { locale = 'en', direction = 'ltr', expanded = false } = $props<{locale?: string; direction?: string; expanded?: boolean}>();
const snapshot = (language: string) => ({ locale: language, messages: { ...Object.fromEntries([assets,support,features,webhooks].flatMap(c=>c.messages).filter(m=>m.locale===language).map(m=>[m.key,m.template])), ...(expanded ? { 'features.ui.save': 'Guardar todos los cambios pendientes de esta organización' } : {}) } });
const store = setI18nContext(createI18nContext(snapshot(locale)));
export function switchLocale(next: string) { store.snapshot = snapshot(next); }
</script>
<ThemeProvider preset="material" colorScheme="light">
<main dir={direction} data-testid="localized-surfaces">
  <FeatureSettingsPanel features={[{featureKey:'app:Invoice#drafts', label:'Host-authored feature title', description:'User-provided description stays unchanged.', defaultEnabled: true,effectiveEnabled: true,inheritedEnabled: false}]} formAction="?/save" showKeys={false} showGlobal globalEditable />
  <CaseQueue cases={[{id:'C1',caseNumber:'SUP-42',subject:'Customer record: invoice support',status:'waiting_on_client',priority:'high',severity:'major',channelKind:'email',clientProfileId:null,projectId:null,assignedSpecialistId:null,assignedSpecialistName:null,reopenCount:0,createdAt:null,updatedAt:'2026-01-02T12:00:00Z',resolutionSummary:''}]} />
  <ActionBar selectedAssets={[{id:'A1', name:'User document'}] as any} onClearSelection={()=>{}} onDelete={()=>{}} />
  <WebhookAdmin subscriptions={[]} deliveries={[]} onCreate={async()=>{throw new Error('transport failure')}} onToggle={async()=>{}} onReplay={async()=>{}} />
</main>
</ThemeProvider>
<style>
main { max-width: 70rem; margin: auto; display: grid; gap: 1.5rem; padding: 1rem; font: 16px system-ui; }
</style>
