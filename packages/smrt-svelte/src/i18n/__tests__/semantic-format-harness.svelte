<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  assembleApplicationCatalog,
  messageCatalog as uiCatalog,
} from '@happyvertical/smrt-ui/i18n/catalog';
import RecordHistory from '../../components/audit/RecordHistory.svelte';
import { coreRegistry } from '../../components/overview/__tests__/app-fixtures.js';
import { createOverview } from '../../components/overview/controller.svelte.js';
import OverviewGrid from '../../components/overview/OverviewGrid.svelte';
import ActivityItem from '../../components/workspace/admin-shell/ActivityItem.svelte';
import { messageCatalog } from '../catalog.js';

const combined = assembleApplicationCatalog([uiCatalog, messageCatalog]);

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    combined.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
const store = setI18nContext(createI18nContext(snapshot('es')));
const at = '2026-10-01T12:00:00Z';
const controller = createOverview({
  definition: {
    id: 'locale-test',
    allowed: ['metric', 'records'],
    models: ['events:Event'],
    defaults: [
      {
        id: 'metric',
        type: 'metric',
        span: 1,
        options: { model: 'events:Event' },
      },
      {
        id: 'records',
        type: 'records',
        span: 4,
        titleKey: 'ui.overview.section_records',
        titleVariables: { model: 'Order' },
        options: { model: 'events:Event', title: 'Order records' },
      },
    ],
  },
  registry: coreRegistry(),
  loadWidget: async (widget) =>
    widget.type === 'metric'
      ? { value: 1234567.89, format: 'decimal' }
      : { rows: [] },
});
export function inspectOverview() {
  return {
    document: controller.document,
    override: controller.committedOverride,
  };
}
</script>
<button onclick={()=>store.snapshot=snapshot(store.locale==='es'?'en':'es')}>Switch</button>
<button onclick={()=>controller.setOptions('records',{model:'events:Event',title:'Order records'})}>Custom equal title</button>
<section data-testid="history"><RecordHistory entries={[{id:'audit',profileId:'actor',action:'created',resourceType:'Order',resourceId:'order',occurredAt:at}]} /></section>
<section data-testid="activity"><ActivityItem entry={{id:'activity',title:'Caller activity',occurredAt:at}} now={Date.parse(at)+5*60*1000} /></section>
<OverviewGrid {controller} editing />
