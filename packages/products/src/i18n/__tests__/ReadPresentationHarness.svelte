<script lang="ts">
import { Provider } from '@happyvertical/smrt-svelte';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ProductsPage from '../../app/pages/ProductsPage.svelte';
import FieldRenderer from '../../lib/components/auto-generated/FieldRenderer.svelte';
import LiveProductList from '../../lib/components/LiveProductList.svelte';
import type { ProductCollectionDefinition } from '../../lib/stores/product-collection.js';

const {
  initial,
  definition,
  showCatalog = false,
}: {
  initial: I18nSnapshot;
  definition?: ProductCollectionDefinition;
  showCatalog?: boolean;
} = $props();
let i18n = $state.raw(untrack(() => initial));

export function switchLocale(snapshot: I18nSnapshot) {
  i18n = snapshot;
}
</script>

<Provider {i18n}>
  {#if showCatalog}
    <ProductsPage />
  {:else if definition}
    <LiveProductList {definition} />
  {:else}
    <FieldRenderer fieldName="emptyArray" fieldType="array" value={[]} label="" placeholder="" />
    <FieldRenderer fieldName="omittedArray" fieldType="array" value={[]} />
    <FieldRenderer fieldName="emptyObject" fieldType="object" value={{}} label="" placeholder="" />
    <FieldRenderer fieldName="omittedObject" fieldType="object" value={{}} />
    <FieldRenderer fieldName="literalObject" fieldType="object" value={{}} label="products.labels.enter_json_object" placeholder="products.labels.enter_json_object" />
  {/if}
</Provider>
