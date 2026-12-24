<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import Page from '../../cookbook-template/src/routes/settings/inference/+page.svelte';
let { store, data }: { store: I18nStore; data: never } = $props();
setI18nContext(untrack(() => store));
</script>
<Page {data} />
