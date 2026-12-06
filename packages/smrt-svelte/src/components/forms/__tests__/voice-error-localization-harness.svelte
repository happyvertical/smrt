<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { messageCatalog } from '../../../i18n/catalog.js';
import TextInput from '../TextInput.svelte';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
const store = setI18nContext(createI18nContext(snapshot('es')));
</script>
<button onclick={()=>store.snapshot=snapshot('en')}>Switch</button>
<TextInput name="voice" label="Caller field" />
