<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import LocationForm from '../../svelte/LocationForm.svelte';
import { messageCatalog } from '../catalog.js';

let { hostError = false }: { hostError?: boolean } = $props();
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  ),
});
const store = setI18nContext(createI18nContext(snapshot('es')));
function submit() {
  if (hostError)
    throw new Error('inventory.location_form.unable_to_save_location');
  throw null;
}
</script>
<button type="button" onclick={()=>store.snapshot=snapshot('en')}>Switch locale</button>
<LocationForm location={{code:'MAIN',name:'Caller location',kind:'warehouse',active:true}} onsubmit={submit}/>
