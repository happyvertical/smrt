<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import TimeEntryApprovalQueue from '../../svelte/components/TimeEntryApprovalQueue.svelte';
import type { HoursFormatter } from '../../svelte/components/utils.js';
import type { TimeEntryApprovalView } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';

let {
  entries,
  hoursFormatter,
  onapprove,
}: {
  entries: TimeEntryApprovalView[];
  hoursFormatter?: HoursFormatter;
  onapprove?: (id: string) => void;
} = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button type="button" data-switch onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
<TimeEntryApprovalQueue {entries} {hoursFormatter} {onapprove}/>
