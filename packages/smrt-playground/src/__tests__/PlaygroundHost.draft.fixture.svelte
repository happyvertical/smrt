<script lang="ts">
let { caption }: { caption: string } = $props();
let draft = $state('');
</script>

<label>Draft <input bind:value={draft} /></label>
<output>{caption}</output>
