<script lang="ts">
import type { CatalogModel } from '../src/lib/catalog/types.ts';
import { catalog } from '../src/lib/catalog/index.ts';
import { presentChildCaptions } from '../src/lib/i18n/models.ts';
import { usePlannerI18n } from '../src/lib/i18n/use-planner-i18n.ts';
import ModelWorkspace from '../src/lib/components/ModelWorkspace.svelte';
import ChildRecords from '../src/lib/components/ChildRecords.svelte';
import PackagePage from '../src/lib/components/PackagePage.svelte';
let {model,child}: {model:CatalogModel;child:CatalogModel}=$props();
const i18n=usePlannerI18n();
const captions=$derived(presentChildCaptions(catalog,child,model.id,i18n));
</script>
<ModelWorkspace {model} fields={[]} />
<ChildRecords model={child} fields={[]} fk="invoiceId" parentId="caption-parent" title={captions.title} noun={captions.noun} />
<PackagePage id="commerce" />
