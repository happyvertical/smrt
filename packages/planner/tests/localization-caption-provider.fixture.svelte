<script lang="ts">
import {untrack} from 'svelte';
import {Provider} from '@happyvertical/smrt-svelte';
import type {I18nSnapshot} from '@happyvertical/smrt-ui/i18n';
import type { CatalogModel } from '../src/lib/catalog/types.ts';
import {provideDataSource} from '../src/lib/data/context.ts';
import type {DataSource} from '../src/lib/data/source.ts';
import Views from './localization-caption-views.fixture.svelte';
let {snapshot,source,model,child}: {snapshot:I18nSnapshot;source:DataSource;model:CatalogModel;child:CatalogModel}=$props();
let current=$state(untrack(()=>snapshot));
provideDataSource(untrack(()=>source));
export function update(next:I18nSnapshot){current=next;}
</script>
<Provider i18n={current}><Views {model} {child}/></Provider>
