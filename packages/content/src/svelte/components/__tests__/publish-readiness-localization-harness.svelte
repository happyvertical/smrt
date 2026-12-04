<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { spanishMessages } from '../../../i18n/spanish.js';
import GovernedContentEditor from '../GovernedContentEditor.svelte';

const store = setI18nContext(
  createI18nContext({ locale: 'es', messages: spanishMessages }),
);
</script>
<button onclick={() => store.snapshot={locale:store.locale==='es'?'en':'es',messages:store.locale==='es'?{}:spanishMessages}}>Switch locale</button>
<GovernedContentEditor content={{id:'new',title:'Host draft',type:'article',status:'published',body:'Host body'}} contentId="new" enforcePublishReadiness={true} hideChat={true} showGovernancePanel={false} showFactCatalog={false} onSave={() => {}} onCancel={() => {}} />
