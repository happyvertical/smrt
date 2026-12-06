<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ExecutedAgreementsList from '../../svelte/components/ExecutedAgreementsList.svelte';
import type { AgreementVersionView } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';

let {
  agreement,
  artifactHref,
}: {
  agreement: AgreementVersionView;
  artifactHref: (id: string, kind: 'signed_document' | 'audit_trail') => string;
} = $props();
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
<ExecutedAgreementsList agreements={[agreement]} {artifactHref}/>
