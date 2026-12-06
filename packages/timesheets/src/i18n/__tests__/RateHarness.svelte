<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import TimeEntryCard from '../../svelte/components/TimeEntryCard.svelte';
import type { TimeEntry } from '../../svelte/components/utils.js';
import { messageCatalog } from '../catalog.js';

let {
  entry,
  onselect,
}: { entry: TimeEntry; onselect: (id: string, selected: boolean) => void } =
  $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map((message) => [message.key, message.template]),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button type="button" onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
<TimeEntryCard {entry} currency="CAD" selectable {onselect}/>
