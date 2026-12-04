<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog } from '../../../i18n/catalog.js';
import ConnectAi from '../ConnectAi.svelte';
import type { ConnectAiClient } from '../types.js';

let { client }: { client: ConnectAiClient } = $props();
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button onclick={()=>store.snapshot=snapshot('es')}>Switch language</button>
<ConnectAi {client} apiKeyHref="/settings/ai" presentation="compact" />
