<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { SmrtWorkbenchProject } from '../../../smrt-workbench/src/types.js';
import AccessPage from '../../../app-shell/src/routes/settings/access/+page.svelte';
import WorkbenchHost from '../../../smrt-workbench/src/svelte/WorkbenchHost.svelte';
let { store, project }: { store: I18nStore; project: SmrtWorkbenchProject } = $props();
setI18nContext(store);
</script>
<section data-test="access"><AccessPage data={{models:[],guestHosted:false,allowedOrigins:['https://host.example']}} /></section>
<section data-test="workbench"><WorkbenchHost {project} /></section>
