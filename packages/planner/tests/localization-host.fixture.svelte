<script lang="ts">
import { untrack } from 'svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import Planner from '../src/lib/planner/Planner.svelte';
let { store }: { store: I18nStore } = $props();
setI18nContext(untrack(() => store));
</script>

<Planner persistence="host" tabs={['specs', 'theme']} />
