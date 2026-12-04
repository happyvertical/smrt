<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import DetailScreen from '../DetailScreen.svelte';
import type {
  ScreenCollectionDefinition,
  ScreenRecord,
  ScreenRecordPresentation,
} from '../types.js';

const {
  definition,
  record,
  recordPresentation,
}: {
  definition: ScreenCollectionDefinition;
  record: ScreenRecord;
  recordPresentation?: ScreenRecordPresentation;
} = $props();
const store = setI18nContext(
  createI18nContext({
    locale: 'es',
    messages: { 'app.customer.unnamed': 'Contacto sin nombre' },
  }),
);
</script>
<button onclick={()=>store.snapshot={locale:'en',messages:{'app.customer.unnamed':'Unnamed contact'}}}>Switch</button>
<DetailScreen {definition} {record} {recordPresentation} />
