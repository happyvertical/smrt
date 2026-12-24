<script lang="ts">
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import BrowserAssistant from '../src/lib/components/BrowserAssistant.svelte';

let { registry }: { registry: DataSurfaceRegistry } = $props();
let currentHref = $state('/');
</script>

<button type="button" onclick={() => (currentHref = '/')}>Same page</button>
<button type="button" onclick={() => (currentHref = '/m/')}>Other page</button>
<BrowserAssistant {registry} {currentHref} />
