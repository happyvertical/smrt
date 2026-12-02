<script lang="ts">
import { M } from '#lib/i18n/strings.js';
import { usePlannerI18n } from '#lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { onMount } from 'svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';

// The Blueprint page became the Planner's Export tab. The site is static, so
// the redirect is client-side; a link's other query parameters are kept.
onMount(() => {
  const params = new URLSearchParams(location.search);
  params.set('tab', 'export');
  void goto(`${resolve('/')}?${params.toString().replace(/%2C/gi, ',')}`, {
    replaceState: true,
  });
});
</script>

<svelte:head>
  <title>{i18n.t(M["planner.copy.moved_smrt_planner_5ea710"])}</title>
</svelte:head>

<main>
  <p>{i18n.t(M["planner.copy.the_blueprint_moved_to_the_planner_s_2de9bc"])} <a href={`${resolve('/')}?tab=export`}>{i18n.t(M["planner.copy.export_tab_101292"])}</a>.</p>
</main>
