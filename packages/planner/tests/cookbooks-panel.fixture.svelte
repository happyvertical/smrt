<script lang="ts">
// The Cookbooks tab inside the app state its settings form needs, as
// PlannerControls provides it.
import { Provider } from '@happyvertical/smrt-svelte';
import { setI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import CookbooksPanel from '../src/lib/components/CookbooksPanel.svelte';
let { store }: { store?: I18nStore } = $props();
const host = untrack(() => store);
if (host) setI18nContext(host);
</script>

<Provider><CookbooksPanel /></Provider>
