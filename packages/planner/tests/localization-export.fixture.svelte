<script lang="ts">
import { untrack } from 'svelte';
import { Provider } from '@happyvertical/smrt-svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ExportPanel from '../src/lib/components/ExportPanel.svelte';
import type { PlannerExportAction } from '../src/lib/planner/types.ts';
let { store, write, exportAction }: { store: I18nStore; write?: (text: string) => Promise<void>; exportAction?: PlannerExportAction } = $props();
setI18nContext(untrack(() => store));
</script>
<Provider><ExportPanel {write} {exportAction}/></Provider>
