<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import WaitingPage from '../../cookbook-template/src/routes/waiting/+page.svelte';
let { store, data, form }: { store: I18nStore; data: never; form?: never } = $props();
setI18nContext(store);
</script>
<WaitingPage {data} {form} />
