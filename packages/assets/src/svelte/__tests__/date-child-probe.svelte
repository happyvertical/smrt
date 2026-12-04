<script lang="ts">
// A boundary probe: AssetManager's data remains private; inspect only child props.
let { timeZone }: { timeZone?: string } = $props();
</script>
<output data-testid="date-child-zone">{timeZone ?? 'absent'}</output>
