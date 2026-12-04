<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { getAllContexts, untrack } from 'svelte';

let {
  store,
  onContext,
}: {
  store: I18nStore;
  onContext: (context: Map<unknown, unknown>) => void;
} = $props();

setI18nContext(untrack(() => store));
untrack(() => onContext(getAllContexts()));
</script>
