<script lang="ts">
import { Provider } from '@happyvertical/smrt-svelte';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import FieldRenderer from '../../lib/components/auto-generated/FieldRenderer.svelte';
import LiveProductList from '../../lib/components/LiveProductList.svelte';
import type { ProductCollectionDefinition } from '../../lib/stores/product-collection.js';

const {
  initial,
  definition,
}: {
  initial: I18nSnapshot;
  definition?: ProductCollectionDefinition;
} = $props();
let i18n = $state.raw(untrack(() => initial));

export function switchLocale(snapshot: I18nSnapshot) {
  i18n = snapshot;
}
</script>

<Provider {i18n}>
  {#if definition}
    <LiveProductList {definition} />
  {:else}
    <FieldRenderer fieldName="emptyArray" fieldType="array" value={[]} label="" placeholder="" />
    <FieldRenderer fieldName="omittedArray" fieldType="array" value={[]} />
    <FieldRenderer fieldName="emptyObject" fieldType="object" value={{}} label="" placeholder="" />
    <FieldRenderer fieldName="omittedObject" fieldType="object" value={{}} />
    <FieldRenderer fieldName="literalObject" fieldType="object" value={{}} label="products.labels.enter_json_object" placeholder="products.labels.enter_json_object" />
  {/if}
</Provider>
