<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { setI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import type { CatalogModel } from '../src/lib/catalog/types.ts';
import type { DataSource } from '../src/lib/data/source.ts';
import { provideDataSource } from '../src/lib/data/context.ts';
import { catalog } from '../src/lib/catalog/index.ts';
import { presentChildCaptions } from '../src/lib/i18n/models.ts';
import ModelWorkspace from '../src/lib/components/ModelWorkspace.svelte';
import ChildRecords from '../src/lib/components/ChildRecords.svelte';
import PackagePage from '../src/lib/components/PackagePage.svelte';
let {store,source,model,child}: {store:I18nStore;source:DataSource;model:CatalogModel;child:CatalogModel}=$props();
setI18nContext(untrack(()=>store));
provideDataSource(untrack(()=>source));
const captions=$derived(presentChildCaptions(catalog,child,model.id,store));
</script>
<Provider>
  <ModelWorkspace {model} fields={[]} />
  <ChildRecords model={child} fields={[]} fk="invoiceId" parentId="caption-parent" title={captions.title} noun={captions.noun} />
  <PackagePage id="commerce" />
</Provider>
