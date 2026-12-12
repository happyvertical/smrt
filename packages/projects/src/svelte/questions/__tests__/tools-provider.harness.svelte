<script lang="ts">
import { Provider } from '@happyvertical/smrt-svelte';
import ProjectQuestionTools from '../ProjectQuestionTools.svelte';
import type { ProjectQuestionsHost } from '../types.js';

const {
  host,
  webmcp,
}: {
  host: ProjectQuestionsHost;
  webmcp: false | { effects: ('read' | 'write')[] };
} = $props();
</script>

<Provider {webmcp}>
  <ProjectQuestionTools {host} />
</Provider>
