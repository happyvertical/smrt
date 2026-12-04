<script lang="ts">
import {setI18nContext} from '@happyvertical/smrt-ui/i18n';
import Inference from '../../host/InferenceSettingsPage.svelte';
import Report from '../../template/src/routes/reports/materialized/[id]/+page.svelte';
import Notes from '../../examples/notes/src/routes/notes/+page.svelte';
let {store, kind} = $props();
setI18nContext(store);
</script>
{#if kind==='inference'}<Inference data={{canEdit:true,tenantId:'tenant'}} />
{:else if kind==='report'}<Report data={{hostId:'raw-report',page:{descriptor:{reportClassName:'Raw report'},limit:20},drilldownColumnIds:['amount']}} />
{:else}<Notes data={{loadError:'Raw customer error',notes:[],canCreate:false,authenticated:true}} />{/if}
