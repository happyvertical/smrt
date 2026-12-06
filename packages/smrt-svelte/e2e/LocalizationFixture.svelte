<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { InferenceBackend } from '@happyvertical/smrt-web/ai';
import DownloadProgress from '../src/browser-ai/svelte/components/DownloadProgress.svelte';
import ModelStatusControl from '../src/browser-ai/svelte/components/ModelStatusControl.svelte';
import FileUpload from '../src/components/forms/FileUpload.svelte';
import { messageCatalog } from '../src/i18n/catalog.js';
import '@happyvertical/smrt-ui/styles/tokens.css';

let locale = $state('es');
let rtl = $state(false);
const dictionary = (language: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === language)
      .map((message) => [message.key, message.template]),
  );
const store = setI18nContext(
  createI18nContext({ locale, messages: dictionary(locale) }),
);
$effect(() => {
  store.snapshot = { locale, messages: dictionary(locale) };
  document.documentElement.lang = locale;
  document.documentElement.dir = rtl ? 'rtl' : 'ltr';
});
const backend = { status: 'idle', load: async () => {} } as InferenceBackend;
</script>
<div class="controls"><button onclick={() => locale = locale === 'es' ? 'en' : 'es'}>Switch locale</button><button onclick={() => rtl = !rtl}>Toggle direction</button></div>
<main>
<ModelStatusControl {backend} />
<DownloadProgress progress={{state:'downloading', percent: 42.5, bytesLoaded: 1536, bytesTotal: 10240, currentFile: 'model.bin'}} showBytes />
<FileUpload name="files" accept="image/png" maxSize={1000} multiple />
</main>
<style>
main { max-width: 32rem; margin: 1rem auto; padding: 1rem; }
.controls {display:flex; flex-wrap:wrap; gap: .5rem; }
</style>
