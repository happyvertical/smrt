<script lang="ts">
import { untrack } from 'svelte';
import Layout from '../../cookbook-template/src/routes/+layout.svelte';
let { data: initial }: { data: unknown } = $props();
let data = $state.raw(untrack(() => initial));
/** What SvelteKit does after `invalidateAll`: new page data, same layout. */
export function reload(next: unknown) {
  data = next;
}
</script>
<Layout data={data as never}>{#snippet children()}<p>Page</p>{/snippet}</Layout>
