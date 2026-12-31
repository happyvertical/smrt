<script lang="ts">
import {
  type ControlInteractionRegistry,
  FormGroup,
  Input,
} from '@happyvertical/smrt-ui/forms';
import Form from '../Form.svelte';
import FormScope from '../FormScope.svelte';

const {
  host,
  registry,
  revealProposals,
}: {
  host: 'form' | 'scope';
  registry: ControlInteractionRegistry;
  revealProposals?: boolean;
} = $props();
let name = $state('');
let town = $state('');
</script>

<input aria-label="Elsewhere" />
<details data-testid="outer">
  <summary>Settings</summary>
  <details data-testid="inner">
    <summary>Site</summary>
    {#if host === 'form'}
      <Form formId="site" webmcp interactionRegistry={registry} {revealProposals}>{@render fields()}</Form>
    {:else}
      <FormScope formId="site" interactionRegistry={registry} {revealProposals}>{@render fields()}</FormScope>
    {/if}
  </details>
</details>
<details data-testid="other"><summary>Other</summary></details>

{#snippet fields()}
  <FormGroup label="Site name" id="site-name"><Input name="name" bind:value={name} /></FormGroup>
  <FormGroup label="Town" id="site-town"><Input name="town" bind:value={town} /></FormGroup>
{/snippet}
