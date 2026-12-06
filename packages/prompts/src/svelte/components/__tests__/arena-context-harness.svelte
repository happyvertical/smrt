<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, untrack } from 'svelte';
import PromptArenaPanel from '../PromptArenaPanel.svelte';

let {
  panel,
  messages,
  locale = 'fr',
}: {
  panel: Omit<ComponentProps<typeof PromptArenaPanel>, 'contextKey'>;
  messages?: Record<string, string>;
  locale?: string;
} = $props();
const initialLocale = untrack(() => ({ locale, messages }));
if (initialLocale.messages) {
  setI18nContext(createI18nContext(initialLocale));
}
let contextKey = $state('tenant-a');
export function setContextKey(next: string) {
  contextKey = next;
}
</script>
<PromptArenaPanel {...panel} {contextKey} />
