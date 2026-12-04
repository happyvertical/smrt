<script lang="ts">
import { setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import Inference from '../../host/InferenceSettingsPage.svelte';
import Prompts from '../../template/src/routes/settings/prompts/+page.svelte';
let { store, kind = 'inference' } = $props();
setI18nContext(untrack(() => store));
</script>
{#if kind === 'inference'}
  <Inference data={{canEdit:true,tenantId:'tenant'}} />
{:else}
  <Prompts data={{canEdit:true,tenantId:'tenant',prompts:[{key:'raw-key',description:'Raw prompt',effectiveTemplate:'Raw template',supplyingLevel:'default',editable:{template:true}}]}} />
{/if}
