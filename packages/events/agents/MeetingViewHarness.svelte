<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import MeetingView from '../src/svelte/components/MeetingView.svelte';
import { messageCatalog } from '../src/i18n/catalog.js';
import type { Meeting } from '../src/svelte/types.js';

const {
  locale,
  meeting,
  timeZone,
}: { locale: string; meeting: Meeting; timeZone?: string } = $props();
setI18nContext(
  untrack(() =>
    createI18nContext({
      locale,
      messages: Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map((message) => [message.key, message.template]),
      ),
    }),
  ),
);
</script>
<MeetingView {meeting} {timeZone} />
