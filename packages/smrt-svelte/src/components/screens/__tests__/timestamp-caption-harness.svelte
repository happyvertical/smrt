<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import RecipeScreens from '../RecipeScreens.svelte';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';

let {
  definition,
  snapshot,
  row,
  include,
  view = 'view',
}: {
  definition: ScreenCollectionDefinition;
  snapshot: I18nSnapshot;
  row: ScreenRecord;
  include?: readonly string[];
  view?: 'list' | 'view';
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
const source = { list: async () => [row], get: async () => row };
</script>
<RecipeScreens {definition} {source} {view} recordId={String(row.id)} fields={include} columns={include} can={{create:false,update:false,delete:false}} />
