<script lang="ts">
import type { ComponentProps } from 'svelte';
import PromptArenaPanel from '../PromptArenaPanel.svelte';

let {
  panel,
}: { panel: Omit<ComponentProps<typeof PromptArenaPanel>, 'contextKey'> } =
  $props();
let contextKey = $state('tenant-a');
export function setContextKey(next: string) {
  contextKey = next;
}
</script>
<PromptArenaPanel {...panel} {contextKey} />
