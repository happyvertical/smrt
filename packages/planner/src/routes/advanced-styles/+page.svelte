<script lang="ts">
import { M } from '../../lib/i18n/strings.js';
import { usePlannerI18n } from '../../lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import AdvancedStyles from '$lib/components/AdvancedStyles.svelte';
import { appQuery, getBasePath } from '$lib/planner/app.svelte.ts';
import { withTab } from '$lib/planner/query.ts';

// Back to the Theme tab under any deployment sub-path, keeping app state.
const backHref = `${getBasePath()}/${withTab(appQuery(), 'theme')}`;
</script>

<svelte:head><title>{i18n.t(M["planner.copy.advanced_styles_smrt_planner_83573a"])}</title></svelte:head>
<main><AdvancedStyles {backHref} /></main>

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
