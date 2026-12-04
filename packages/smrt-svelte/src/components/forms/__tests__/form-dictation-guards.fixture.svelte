<script lang="ts">
import Form from '../Form.svelte';
import TextInput from '../TextInput.svelte';
import GuardField from './dictation-guard-field.fixture.svelte';

let {
  onprepare,
  onchange,
  onsubmit,
}: {
  onprepare?: (name: string, value: unknown) => unknown | Promise<unknown>;
  onchange?: (name: string, value: string) => void;
  onsubmit?: (values: Record<string, unknown>) => void;
} = $props();
let lateDisabled = $state(false);
let lateReadonly = $state(false);
let lateWritable = $state(true);
let showLate = $state(true);
let generation = $state(0);
</script>

<button type="button" onclick={() => { lateDisabled = true; }}>Disable late field</button>
<button type="button" onclick={() => { lateReadonly = true; }}>Make late field readonly</button>
<button type="button" onclick={() => { lateWritable = false; }}>Make late field nonwritable</button>
<button type="button" onclick={() => { generation += 1; }}>Replace late field</button>
<button type="button" onclick={() => { showLate = false; }}>Unmount late field</button>

<Form showFormListen sttAdapter="browser-speech" {onsubmit}>
  <TextInput name="locked" label="Locked" disabled value="Original locked"
    onchange={(value) => onchange?.('locked', value)} />
  <GuardField name="review" readonly initialValue="Original review" {onprepare} {onchange} />
  <GuardField name="restricted" writable={false} initialValue="Original restricted"
    {onprepare} {onchange} programmatic />
  <fieldset disabled>
    <GuardField name="fieldsetword" initialValue="Original fieldset" {onprepare} {onchange} />
  </fieldset>
  {#if showLate}
    {#key generation}
      <GuardField name="late" initialValue={generation ? 'Replacement late' : 'Original late'}
        disabled={lateDisabled} readonly={lateReadonly} writable={lateWritable} {onprepare} {onchange} />
    {/key}
  {/if}
  <TextInput name="plain" label="Plain" value="Original plain"
    onchange={(value) => onchange?.('plain', value)} />
  <button type="submit">Submit fixture</button>
</Form>
