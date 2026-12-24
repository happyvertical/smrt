<script lang="ts">
import type { ComponentProps } from 'svelte';
import AssistantDock from '../AssistantDock.svelte';

/** A shell around the dock: closes its panel and changes page on demand. */
const { dock }: { dock: ComponentProps<typeof AssistantDock> } = $props();
let visible = $state(true);
let currentHref = $state('/one');

export function set(next: { visible?: boolean; currentHref?: string }) {
  visible = next.visible ?? visible;
  currentHref = next.currentHref ?? currentHref;
}
</script>
<div hidden={!visible}><AssistantDock {...dock} {visible} {currentHref} /></div>
