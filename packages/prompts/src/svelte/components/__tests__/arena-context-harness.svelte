<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, untrack } from 'svelte';
import PromptArenaPanel from '../PromptArenaPanel.svelte';

let {
  panel,
  messages,
}: {
  panel: Omit<ComponentProps<typeof PromptArenaPanel>, 'contextKey'>;
  messages?: Record<string, string>;
} = $props();
const initialMessages = untrack(() => messages);
if (initialMessages) {
  setI18nContext(
    createI18nContext({ locale: 'fr', messages: initialMessages }),
  );
}
let contextKey = $state('tenant-a');
export function setContextKey(next: string) {
  contextKey = next;
}
</script>
<PromptArenaPanel {...panel} {contextKey} />
