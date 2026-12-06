<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { spanishMessages } from '../../../i18n/spanish.js';
import FieldPolicyFormPreview from '../../playground/FieldPolicyFormPreview.svelte';

import ObjectFormPreview from '../../playground/ObjectFormPreview.svelte';

let { generated = false }: { generated?: boolean } = $props();
const i18n = setI18nContext(createI18nContext({ locale: 'en', messages: {} }));
</script>
<button onclick={() => i18n.snapshot = i18n.locale === 'en' ? {locale:'es',messages:spanishMessages} : {locale:'en',messages:{}}}>Switch locale</button>
{#if generated}
  <ObjectFormPreview />
{:else}
  <FieldPolicyFormPreview />
{/if}
