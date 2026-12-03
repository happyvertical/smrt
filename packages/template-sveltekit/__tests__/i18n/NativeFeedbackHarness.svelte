<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { AppShell } from '@happyvertical/smrt-svelte/app';
import Notes from '../../examples/notes/src/routes/notes/+page.svelte';
import Prompts from '../../template/src/routes/settings/prompts/+page.svelte';
import Setup from '../../../app-shell/src/routes/setup/+page.svelte';
import { templateText } from '../../template/src/lib/i18n/messages.js';
let { store, setupMessage }: { store: I18nStore; setupMessage: string } = $props();
setI18nContext(store);
const snapshot = $derived(store.snapshot);
const promptSaved = $derived(templateText(snapshot, 'app.settings.promptSaved'));
const promptDenied = $derived(templateText(snapshot, 'app.settings.changeDenied'));
const noteError = $derived(templateText(snapshot, 'app.notes.titleRequired'));
</script>
<AppShell i18n={snapshot} title="Raw application" config={{left:{initial:'expanded'}}}>
{#snippet children()}
<section data-feedback="prompt-saved"><Prompts data={{prompts:[],tenantId:'verified',canEdit:true}} form={{message:promptSaved}} /></section>
<section data-feedback="prompt-denied"><Prompts data={{prompts:[],tenantId:'verified',canEdit:true}} form={{error:promptDenied}} /></section>
<section data-feedback="notes"><Notes data={{notes:[{id:'raw',title:'Raw {title}',body:'Raw $body'}],canCreate:true,authenticated:true,loadError:null,accessMessage:null}} form={{error:noteError}} /></section>
<section data-feedback="setup"><Setup data={{available:true,token:'raw-token',link:'ready',desktop:false}} form={{code:'setup_invalid_input',message:setupMessage}} /></section>

{/snippet}
</AppShell>
