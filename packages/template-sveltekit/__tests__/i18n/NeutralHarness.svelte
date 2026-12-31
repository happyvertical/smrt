<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { SmrtWorkbenchProject } from '../../../smrt-workbench/src/types.js';
import WorkbenchHost from '../../../smrt-workbench/src/svelte/WorkbenchHost.svelte';
let { store, project }: { store: I18nStore; project: SmrtWorkbenchProject } = $props();
setI18nContext(store);
</script>
<section data-test="workbench"><WorkbenchHost {project} /></section>
