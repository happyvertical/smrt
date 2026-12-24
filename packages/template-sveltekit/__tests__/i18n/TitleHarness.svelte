<script lang="ts">
import { type I18nStore, type I18nSnapshot, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { AppShell, OwnerSetupForm } from '@happyvertical/smrt-svelte/app';
import AppSetup from '../../../app-shell/src/routes/setup/+page.svelte';
import TemplateSetup from '../../template/src/routes/setup/+page.svelte';
import TemplateLayout from '../../template/src/routes/+layout.svelte';
let { store, snapshots }: { store: I18nStore; snapshots: Record<string,I18nSnapshot> } = $props();
setI18nContext(store);
const setup = { available: false, desktop: false };
const snapshot = $derived(snapshots[store.locale]);
const data = $derived({
  i18n: snapshot, direction: 'ltr',
  session: { authenticated: false, user: null },
  languageConfiguration: { enabledLocales: ['en', 'es'] },
});
</script>
<section data-test="app-setup"><AppSetup data={setup} form={null} /></section>
<section data-test="template-setup"><TemplateSetup data={{...setup,productName:null}} form={null} /></section>
<section data-test="branded-template-setup"><TemplateSetup data={{...setup,productName:"Tricia"}} form={null} /></section>
<section data-test="template-layout"><TemplateLayout {data}>{#snippet children()}<p>Host content</p>{/snippet}</TemplateLayout></section>
<section data-test="literal-setup"><OwnerSetupForm data={setup} title="s-m-r-t app" /></section>
<section data-test="literal-layout"><AppShell i18n={snapshot} title="s-m-r-t app" config={{left:{initial:'expanded'}}}>{#snippet children()}<p>Host content</p>{/snippet}</AppShell></section>
