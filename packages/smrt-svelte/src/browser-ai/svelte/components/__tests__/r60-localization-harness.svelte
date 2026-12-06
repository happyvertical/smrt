<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { messageCatalog } from '../../../../i18n/catalog.js';
import type { SmrtAppStateManager } from '../../../../state/app-state.svelte.js';
import { setAppStateContext } from '../../../../state/context.js';
import type { DownloadProgressInfo } from '../../../core/types.js';
import AILoadingOverlay from '../AILoadingOverlay.svelte';
import DownloadProgress from '../DownloadProgress.svelte';
import STTTest from '../STTTest.svelte';
import VoiceInput from '../VoiceInput.svelte';

const {
  manager,
  progress,
  mode,
}: {
  manager: SmrtAppStateManager;
  progress?: DownloadProgressInfo;
  mode: 'speech' | 'overlay';
} = $props();

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      'host.diagnostic': 'Owned by the host',
    },
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
setAppStateContext(untrack(() => manager));
export function setLocale(locale: 'en' | 'es') {
  store.snapshot = snapshot(locale);
}
</script>

{#if mode === 'speech'}
  <DownloadProgress progress={progress ?? null} />
  <VoiceInput />
  <STTTest />
{:else}
  <section data-test-overlay="explicit"><AILoadingOverlay show={true} /></section>
  <section data-test-overlay="automatic"><AILoadingOverlay /></section>
{/if}
