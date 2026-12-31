<script lang="ts">
import type { ConfirmGateAsk } from '@happyvertical/smrt-ui/feedback';
import PageActionTools from '../PageActionTools.svelte';
import type { PageActionKit, PageActionTool } from '../page-action-tool.js';

const {
  tools,
  kit,
  ask,
}: {
  tools: PageActionTool[];
  kit: PageActionKit;
  ask?: ConfirmGateAsk;
} = $props();
</script>

<PageActionTools {tools} {kit} {ask} />
