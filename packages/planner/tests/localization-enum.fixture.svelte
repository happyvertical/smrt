<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { setI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import type { CatalogField, CatalogModel } from '../src/lib/catalog/types.ts';
import FieldInput from '../src/lib/components/FieldInput.svelte';
import ModelWorkspace from '../src/lib/components/ModelWorkspace.svelte';
import { provideDataSource } from '../src/lib/data/context.ts';
import type { DataSource } from '../src/lib/data/source.ts';
import { formatValue } from '../src/lib/data/format.ts';
let { store, field, modelId, value, onchange, model, source }: {
  store: I18nStore;
  field: CatalogField;
  modelId: string;
  value: string;
  onchange: (value: unknown) => void;
  model?: CatalogModel;
  source?: DataSource;
} = $props();
setI18nContext(untrack(() => store));
const initialSource = untrack(() => source);
if (initialSource) provideDataSource(initialSource);
</script>
<Provider>
  <FieldInput {field} {modelId} {value} {onchange} />
  {#if model}
    <ModelWorkspace {model} fields={[{ ...field, label: 'Status' }]} />
  {:else}
    <table><tbody><tr><td>{formatValue(field, value, undefined, store.locale, store.t, store.hasMessage)}</td></tr></tbody></table>
  {/if}
</Provider>
