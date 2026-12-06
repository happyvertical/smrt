<script lang="ts">
import { Provider } from '@happyvertical/smrt-svelte';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import type { ComponentProps } from 'svelte';
import HostPlanner from '../lib/planner/host/HostPlanner.svelte';

let {
  snapshot,
  ...props
}: ComponentProps<typeof HostPlanner> & { snapshot: I18nSnapshot } = $props();
</script>
<Provider i18n={snapshot}><HostPlanner {...props} /></Provider>
