<script lang="ts">
import { Provider } from '@happyvertical/smrt-svelte';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import HostPlanner from '../src/lib/planner/host/HostPlanner.svelte';
import PlannerFrame from '../src/mcp/PlannerFrame.svelte';
let { snapshot, frame, frameSnapshot }: { snapshot: I18nSnapshot; frame: boolean; frameSnapshot: I18nSnapshot } = $props();
const callTool = async () => null;
</script>
<Provider i18n={snapshot}>
  {#if frame}<PlannerFrame {callTool} snapshot={frameSnapshot} />{:else}<HostPlanner {callTool} />{/if}
</Provider>
