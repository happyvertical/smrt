<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import MovementHistory from '../../svelte/MovementHistory.svelte';
import StockLevels from '../../svelte/StockLevels.svelte';
import { messageCatalog } from '../catalog.js';

let { values }: { values: readonly number[] } = $props();
const levels = $derived(
  values.map((qty, i) => ({
    skuId: `caller-${i}`,
    locationId: 'raw-location',
    state: 'available',
    qty,
    reorderPoint: qty === 99.9996 ? 100 : qty,
    reorderQuantity: qty,
  })),
);
const movements = $derived(
  values.map((qty, i) => ({
    skuId: `caller-${i}`,
    locationId: 'raw-location',
    qty,
    reasonCode: 'caller_reason',
  })),
);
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
<StockLevels {levels}/><MovementHistory {movements}/>
