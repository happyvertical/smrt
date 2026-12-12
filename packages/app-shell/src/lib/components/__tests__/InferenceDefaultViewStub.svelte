<!-- Test stub for smrt-inference's InferenceDefaultView: one Save key button. -->
<script lang="ts">
const { onSaveKey }: { onSaveKey: (change: unknown) => void } = $props();
</script>

<button type="button" onclick={() => onSaveKey({ key: 'k' })}>Save key</button>
