<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog } from '../../i18n/catalog.js';
import type { LanguageSettingsInventory } from '../../settings-types.js';
import LanguageSettingsPanel from '../LanguageSettingsPanel.svelte';

let {
  inventory,
  onpreferences = () => {},
}: {
  inventory: LanguageSettingsInventory;
  onpreferences?: () => void | Promise<void>;
} = $props();
const store = setI18nContext(
  createI18nContext({
    locale: 'es',
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === 'es')
        .map((message) => [message.key, message.template]),
    ),
  }),
);
</script>
<button onclick={() => store.snapshot = { locale: 'en', messages: {} }}>Switch interface</button>
<LanguageSettingsPanel {inventory} locale="es" onlocalechange={() => {}} onsave={() => {}} onreset={() => {}} onreview={() => {}} {onpreferences} />
