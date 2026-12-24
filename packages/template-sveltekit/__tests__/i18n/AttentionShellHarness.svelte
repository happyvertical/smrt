<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ApplicationShell from '../../cookbook-template/src/lib/ApplicationShell.svelte';
let { store }: { store: I18nStore } = $props();
setI18nContext(store);
</script>
<ApplicationShell
  title="Host app"
  currentHref="/"
  i18n={store.snapshot}
  config={{ left: { initial: 'expanded' } }}
  navMode="sections-with-items"
>
  {#snippet children()}<p>Host content</p>{/snippet}
</ApplicationShell>
