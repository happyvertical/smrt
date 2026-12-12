<script lang="ts">
import Button from '../Button.svelte';
import Tooltip from '../Tooltip.svelte';
</script>

<Tooltip text="Remove this change">
  {#snippet trigger(descriptionId)}
    <Button aria-label="Remove the table change" aria-describedby={descriptionId}>×</Button>
  {/snippet}
</Tooltip>
<Tooltip text="Previous trigger content">
  <button type="button">Next control</button>
</Tooltip>
