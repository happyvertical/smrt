<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { InferencePromptHistoryProps } from '../InferencePromptHistory.svelte';
import InferencePromptHistory from '../InferencePromptHistory.svelte';

const {
  locale,
  messages,
  ...props
}: InferencePromptHistoryProps & {
  locale: string;
  messages: Record<string, string>;
} = $props();
setI18nContext(createI18nContext({ locale, messages }));
</script>
<div lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}><InferencePromptHistory {...props} /></div>
