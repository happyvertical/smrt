<script lang="ts">
import { M } from '../../lib/i18n/strings.js';
import { usePlannerI18n } from '../../lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import AiModelsPage from '$lib/components/AiModelsPage.svelte';
import { appHref } from '$lib/planner/app.svelte.ts';
</script>

<svelte:head>
  <title>{i18n.t(M["planner.copy.ai_models_smrt_planner_f599d3"])}</title>
</svelte:head>

<main>
  <AiModelsPage backHref={appHref('/')} />
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main {
    width: min(100%, 72rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6);
  }
}

@layer smrt.theme {
}

</style>
