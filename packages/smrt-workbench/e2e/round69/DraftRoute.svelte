<script lang="ts">
let { label }: { label?: string } = $props();
let draft = $state('');
</script>

<p data-testid="route-implementation">{label}</p>
<label>Route draft <input bind:value={draft} /></label>
<output aria-label="Bound draft">{draft}</output>
