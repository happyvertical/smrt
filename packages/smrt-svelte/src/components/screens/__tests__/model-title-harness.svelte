<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import DetailScreen from '../DetailScreen.svelte';
import EditForm from '../EditForm.svelte';
import ListScreen from '../ListScreen.svelte';
import RecipeScreens from '../RecipeScreens.svelte';
import RecordScreen from '../RecordScreen.svelte';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';

let {
  definition,
  row,
  snapshot,
  kind,
  title,
}: {
  definition: ScreenCollectionDefinition;
  row: ScreenRecord;
  snapshot: I18nSnapshot;
  kind: 'recipe-list' | 'recipe-view' | 'list' | 'detail' | 'edit' | 'record';
  title?: string;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
const source = { list: async () => [row], get: async () => row };
</script>
{#if kind==='recipe-list'||kind==='recipe-view'}
<RecipeScreens {definition} {source} view={kind==='recipe-list'?'list':'view'} recordId={String(row.id)} can={{create:false,update:false,delete:false}} />
{:else if kind==='list'}<ListScreen {definition} {title} rows={[row]} />
{:else if kind==='detail'}<DetailScreen {definition} {title} record={row} />
{:else if kind==='edit'}<EditForm {definition} {title} record={row} onsubmit={()=>{}} />
{:else}<RecordScreen {definition} {title} record={row} mode="view" />{/if}
