<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../svelte/strings.js';

const { t } = useI18n();

import { PlaygroundHost } from '@happyvertical/smrt-playground/svelte';
import chatPlayground from '../../playground.js';

const modules = [chatPlayground];
</script>

<PlaygroundHost
  title={t(L['chat.page.chat_previews'])}
  subtitle={t(L['chat.previews.component_previews_for_happyvertical_smrt_chat'])}
  {modules}
/>
