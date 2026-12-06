<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import PackageSelection from '../src/routes/packages/+page.svelte';
let { store }: { store: I18nStore } = $props();
setI18nContext(untrack(() => store));
</script>
<Provider><PackageSelection /></Provider>
