<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { Component as SvelteComponent } from 'svelte';
import { spanishMessages } from '../../../i18n/spanish.js';

let {
  component: Component,
  componentProps = {},
}: { component: SvelteComponent<any>; componentProps?: Record<string, any> } =
  $props();
const store = setI18nContext(createI18nContext({ locale: 'en', messages: {} }));
</script>
<button onclick={() => store.snapshot = {locale: store.locale === 'en' ? 'es' : 'en', messages: store.locale === 'en' ? spanishMessages : {}}}>Switch locale</button>
<Component {...componentProps} />
