<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import Drilldown from '../../template/src/lib/components/MaterializedReportDrilldown.svelte';

let { store }: { store: I18nStore } = $props();
setI18nContext(store);
const details = {
  version: 1,
  selectedMeasure: { id: 'total', label: 'Revenue', labelKey: 'demo.measure' },
  currency: 'CAD',
  complete: false,
  contributors: [
    {
      id: 'a',
      source: 'Invoice',
      identity: 'INV-1',
      date: '2026-09-01',
      party: 'Acme Corp',
      values: { valueMinor: 4050 },
    },
  ],
  warnings: [
    {
      code: 'drift',
      kind: 'drift',
      message: 'Source entries: 2',
      messageKey: 'demo.warning',
      messageVariables: { count: 2 },
    },
  ],
};
</script>
<Drilldown {details}/>
