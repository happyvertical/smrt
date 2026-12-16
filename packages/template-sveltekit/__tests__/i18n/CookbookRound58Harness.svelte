<script lang="ts">
import { type I18nSnapshot, type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import CookbookSettings from '../../cookbook-template/src/routes/settings/+page.svelte';
import CookbookModel from '../../host/CookbookModelPage.svelte';
import Inference from '../../host/InferenceSettingsPage.svelte';
import { defaultLanguageConfiguration } from '../../template/src/lib/i18n/locales.js';
import StarterSettings from '../../template/src/routes/settings/+page.svelte';
import Languages from '../../template/src/routes/settings/languages/+page.svelte';

let { store, snapshots, part, className }: { store: I18nStore; snapshots: Record<string, I18nSnapshot>; part: string; className?: string } = $props();
setI18nContext(untrack(() => store));
const entry = { id: 'item:scope:Record', label: 'Host label', description: undefined, noun: null, filter: null, model: '@host/scope:Record' };
</script>

{#if part === 'prebuilt'}
  <CookbookSettings data={{
    i18n: snapshots[store.locale],
    languageConfiguration: defaultLanguageConfiguration,
    prebuilt: { enabled: false, revision: 'r-1' },
    approvals: [],
    hasNativeRecipes: false,
    canImportWorkbook: false,
  }} />
{:else if part === 'model' && className !== undefined}
  <CookbookModel data={{ entry: { ...entry, className }, recordId: null, permissions: [], referenceHrefs: {}, dynamicDefinitions: [], enabledModels: [] }} collectionDefinitions={{}} />
{:else if part === 'assistant'}
  <Inference data={{ canEdit: true, tenantId: 'tenant', assistant: { editable: true, revision: 'original-revision', settings: {} } }} />
{:else if part === 'starter'}
  <StarterSettings />
{:else if part === 'languages'}
  <Languages data={{ appScope: false, locale: 'en', inventory: [] }} />
{/if}
