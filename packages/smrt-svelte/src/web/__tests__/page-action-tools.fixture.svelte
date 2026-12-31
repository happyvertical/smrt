<script lang="ts">
import type { ConfirmGateAsk } from '@happyvertical/smrt-ui/feedback';
import type { WebMcpToolEffect } from '@happyvertical/smrt-web';
import Provider from '../../Provider.svelte';
import PageActionTools from '../PageActionTools.svelte';
import type { PageActionKit, PageActionTool } from '../page-action-tool.js';

const {
  tools,
  kit,
  ask,
  effects,
}: {
  tools: PageActionTool[];
  kit: PageActionKit;
  ask?: ConfirmGateAsk;
  effects?: readonly WebMcpToolEffect[];
} = $props();
</script>

{#if effects}
  <Provider webmcp={{ definitions: [], effects }}><PageActionTools {tools} {kit} {ask} /></Provider>
{:else}
  <PageActionTools {tools} {kit} {ask} />
{/if}
