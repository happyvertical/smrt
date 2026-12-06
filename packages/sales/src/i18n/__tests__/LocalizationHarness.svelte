<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import LeadCreateForm from '../../svelte/components/LeadCreateForm.svelte';
import LeadList from '../../svelte/components/LeadList.svelte';
import SalesDashboard from '../../svelte/components/SalesDashboard.svelte';
import { messageCatalog } from '../catalog.js';

let { initialLocale = 'es' }: { initialLocale?: string } = $props();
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
const store = setI18nContext(createI18nContext(snapshot(initialLocale)));
let rtl = $state(false);
let expanded = $state(false);
function expand() {
  expanded = !expanded;
  const current = snapshot(store.locale);
  current.messages['sales.lead_create_form.create_lead'] = expanded
    ? 'Crear un prospecto con un nombre extremadamente largo para revisar la expansión de la interfaz'
    : current.messages['sales.lead_create_form.create_lead'];
  store.snapshot = current;
}
</script>
<div dir={rtl ? 'rtl' : 'ltr'} data-testid="localization-root">
<button type="button" onclick={() => store.snapshot = snapshot(store.locale === 'es' ? 'en' : 'es')}>Switch locale</button>
<button type="button" onclick={() => rtl = !rtl}>RTL</button>
<button type="button" onclick={expand}>Expand</button>
<LeadCreateForm onSubmit={() => undefined} />
<LeadList leads={[{id:'one',name:'Customer supplied <name>',status:'new',createdAt:'2026-10-03T23:00:00Z'}]} onAssign={() => undefined} total={1} onPageChange={() => undefined}/>
<SalesDashboard opportunities={[{id:'opportunity',name:'Caller opportunity',stageId:'intro',status:'open',expectedValueCents:100,currency:'EUR',probability:0.5}]} stages={[{id:'intro',name:'Caller stage'}]}/>
</div>
