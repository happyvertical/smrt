<script lang="ts">
import Layout from '../src/routes/+layout.svelte';
import Model from '../src/routes/m/[package]/[model]/+page.svelte';
import Section from '../src/routes/s/[section]/+page.svelte';
import ScopeProbe from './r18-layout.fixture.svelte';
let { sectionId, showCustomer = false }: { sectionId?: string; showCustomer?: boolean } = $props();
</script>

<Layout>
  {#if sectionId}
    <Section data={{ sectionId }} />
  {:else if showCustomer}
    <Model data={{ packageId: 'commerce', modelName: 'Customer' }} />
  {:else}
    <ScopeProbe />
  {/if}
</Layout>
