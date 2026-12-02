<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ProductionRunList from '../components/ProductionRunList.svelte';
import RequirementsTree from '../components/RequirementsTree.svelte';
import type { ProductionRunView, RequirementLineView } from '../types.js';

let {
  store,
  oncomplete,
}: { store: I18nStore; oncomplete: (id: string, qty: number) => boolean } =
  $props();
setI18nContext(store);
const runs: ProductionRunView[] = [
  {
    id: 'run-1',
    label: 'User supplied run',
    targetQty: 2.5,
    completedQty: 0,
    status: 'in_progress',
  },
];
const lines: RequirementLineView[] = [
  {
    key: 'part-1',
    level: 1,
    name: 'User supplied material',
    skuCode: 'SKU-1',
    kind: 'material',
    required: 1.5,
    uom: 'kg',
    available: 1.25,
    short: 0.25,
    buildable: false,
    children: [],
  },
];
</script>
<main lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}><RequirementsTree {lines} /><ProductionRunList {runs} {oncomplete} /></main>
