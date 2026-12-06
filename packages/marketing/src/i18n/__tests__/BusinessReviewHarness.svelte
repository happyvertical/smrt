<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import CampaignDetail from '../../svelte/components/CampaignDetail.svelte';
import CampaignList from '../../svelte/components/CampaignList.svelte';
import type { CampaignDetailView } from '../../svelte/types.js';
import { messageCatalog } from '../catalog.js';

let { campaign }: { campaign: CampaignDetailView } = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
</script>
<button type="button" data-switch onclick={() => store.snapshot = snapshot(store.locale === 'en' ? 'es' : 'en')}>Switch locale</button>
<CampaignList campaigns={[campaign]}/><CampaignDetail {campaign}/>
