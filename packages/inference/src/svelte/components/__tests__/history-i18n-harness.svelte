<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import type { InferencePromptHistoryProps } from '../InferencePromptHistory.svelte';
import InferencePromptHistory from '../InferencePromptHistory.svelte';

const {
  locale,
  messages,
  costBasisCaptionKey,
  ...props
}: InferencePromptHistoryProps & {
  locale: string;
  messages: Record<string, string>;
  costBasisCaptionKey?: string;
} = $props();
const store = setI18nContext(createI18nContext({ locale, messages }));
export function switchLocale(next: I18nSnapshot) {
  store.snapshot = next;
}
</script>
<div lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}><InferencePromptHistory {...props} costBasisCaption={costBasisCaptionKey ? store.t(costBasisCaptionKey) : undefined} /></div>
