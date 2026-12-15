<script lang="ts">
import type { ComponentProps } from 'svelte';
import ContextHelpButton from '../lib/components/ContextHelpButton.svelte';
import Layout from '../routes/+layout.svelte';

let { data }: Pick<ComponentProps<typeof Layout>, 'data'> = $props();
</script>

<Layout {data} params={{}}>
  <header class="smrt-app-shell__head">
    <div class="smrt-app-shell__heading-label">
      <h1>Inventory and sales</h1>
      <ContextHelpButton />
    </div>
  </header>
</Layout>
