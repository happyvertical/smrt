<script lang="ts">
import type { ComponentProps } from 'svelte';
import ContextHelpButton from '../lib/components/ContextHelpButton.svelte';
import Layout from '../routes/+layout.svelte';

let {
  data,
  heading,
}: Pick<ComponentProps<typeof Layout>, 'data'> & {
  heading: string;
} = $props();
</script>

<Layout {data} params={{}}>
  <header class="smrt-app-shell__head">
    <div class="smrt-app-shell__heading-label">
      <h1>{heading}</h1>
      <ContextHelpButton />
    </div>
  </header>
</Layout>
