<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { ComponentProps } from 'svelte';
import { spanishMessages } from '../../../i18n/spanish.js';
import FieldPolicyControlPanel from '../../components/FieldPolicyControlPanel.svelte';
import FieldPolicyGearProvider from '../../components/FieldPolicyGearProvider.svelte';

let { panel }: { panel: ComponentProps<typeof FieldPolicyControlPanel> } =
  $props();
const i18n = setI18nContext(createI18nContext({ locale: 'en', messages: {} }));
</script>

<button onclick={() => i18n.snapshot = i18n.locale === 'en' ? {locale:'es',messages:spanishMessages} : {locale:'en',messages:{}}}>Switch locale</button>
<FieldPolicyGearProvider objectRef={panel.data.page.selected?.objectRef ?? ''} fields={{ title: { type: 'text' } }} adapter={panel.adapter} />
<FieldPolicyControlPanel {...panel} />
