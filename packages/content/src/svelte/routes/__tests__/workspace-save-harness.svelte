<script lang="ts">
// Stands in for GovernedContentEditor: saves a new article with a chosen fact.
let { onSave }: { onSave: (data: Record<string, unknown>) => void } = $props();
</script>

<button
  type="button"
  data-testid="governed-save"
  onclick={() =>
    onSave({
      type: 'article',
      title: 'With facts',
      factIds: ['fact-1'],
      facts: [{ id: 'fact-1' }],
    })}
>
  Save governed
</button>
