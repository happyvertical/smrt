<script lang="ts">
import type { ControlInteractionRegistry } from '../../components/forms/control-interaction.js';
import Form from '../../components/forms/Form.svelte';
import Input from '../../components/forms/Input.svelte';
import { messageCatalog } from '../catalog.js';
import { createI18nContext, setI18nContext } from '../context.svelte.js';

let {
  registry,
  initialValue = 'Ada',
}: { registry: ControlInteractionRegistry; initialValue?: string } = $props();
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
const i18n = setI18nContext(createI18nContext(snapshot('es')));
let value = $state(initialValue);
</script>
<button onclick={() => i18n.snapshot = snapshot(i18n.locale === 'es' ? 'en' : 'es')}>Switch locale</button>
<Form validate formId="profile" interactionRegistry={registry} aria-label="Profile"><Input name="display-name" aria-label="Display name" required bind:value /></Form>
