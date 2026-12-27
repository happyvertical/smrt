<script lang="ts">
/** Rich Form hosting a RadioGroup whose options sit in their own wrappers. */
import {
  type ControlInteractionRegistry,
  Radio,
  RadioGroup,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import Form from '../Form.svelte';

let {
  options = [
    { id: 'queue', label: 'Use the queue' },
    { id: 'cron', label: 'Use cron' },
  ],
  selected = $bindable('queue'),
  required = false,
  relabel = undefined,
  interactionRegistry = undefined,
}: {
  options?: { id: string; label: string }[];
  selected?: string;
  required?: boolean;
  /** Renames every option while the group is still mounting. */
  relabel?: (label: string) => string;
  interactionRegistry?: ControlInteractionRegistry;
} = $props();
// svelte-ignore state_referenced_locally
let shown = $state.raw(options);
$effect(() => {
  if (relabel)
    shown = options.map(({ id, label }) => ({ id, label: relabel(label) }));
});
</script>

<Form
  formId="question"
  subject={{ type: 'question', id: 'q1' }}
  webmcp={{ name: 'answer_question' }}
  {interactionRegistry}
>
  <RadioGroup name="option" label="Answer" bind:value={selected} {required}>
    {#each shown as option (option.id)}
      <div><Radio value={option.id} label={option.label} /></div>
    {/each}
  </RadioGroup>
  <Textarea name="details" aria-label="Details" rows={3} />
  <button type="submit">Save</button>
</Form>
