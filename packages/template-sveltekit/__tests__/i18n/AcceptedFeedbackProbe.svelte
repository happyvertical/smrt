<script lang="ts">
let { onDrilldown, onSaveDefaults, message, error, details } = $props();
</script>
{#if onDrilldown}<button onclick={() => onDrilldown({ id:'cell', columnId:'amount' })}>Drill down</button>{/if}
{#if onSaveDefaults}<button onclick={() => onSaveDefaults({provider:'openai'})}>Save settings</button>{/if}
{#if message}<p data-message>{message}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}

{#if details}<pre data-raw>{JSON.stringify(details)}</pre>{/if}
