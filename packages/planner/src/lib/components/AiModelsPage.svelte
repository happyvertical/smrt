<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

// The AI models page ("Set up your assistant"): the static app serves it at
// `/ai/`, a mounted `Planner` at `#/ai/`. Both render this.
import { aiState } from '../ai/instance.ts';
import AiSetup from './AiSetup.svelte';

interface AiModelsPageProps {
  /** Where the breadcrumb's "Planner" leads. */
  backHref: string;
}

let { backHref }: AiModelsPageProps = $props();
</script>

<div class="smrt-ai-models-page__root" data-smrt-component="AiModelsPage">
  <p class="smrt-ai-models-page__meta" data-smrt-part="meta"><a href={backHref}>{i18n.t(M["planner.copy.planner_38581d"])}</a> {i18n.t(M["planner.copy.ai_models_ae2bc7"])}</p>
  <h1>{i18n.t(M["planner.copy.set_up_your_assistant_24f378"])}</h1>
  <p class="smrt-ai-models-page__privacy" data-smrt-part="description">{aiState.privacyNoteFor(i18n.t)}</p>
  <AiSetup />
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-ai-models-page__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  h1,
  p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-ai-models-page__meta,
  .smrt-ai-models-page__privacy {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
