<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import RecipeScreens from '../../screens/RecipeScreens.svelte';

let { snapshot, noun }: { snapshot: I18nSnapshot; noun: string } = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
const definition = $derived({
  objectRef: '@caller/app:Record',
  className: 'Record',
  label: noun,
  singularLabel: noun,
  fields: { name: { type: 'text' as const } },
});
const source = {
  list: async () => [],
  create: async (values: Record<string, unknown>) => ({ id: 'one', ...values }),
};
</script>
<RecipeScreens {definition} {source} />
