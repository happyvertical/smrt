<script lang="ts">
import { untrack } from 'svelte';
import { tryGetFormContext } from '../../../state/form-context.js';

let {
  name,
  initialValue,
  disabled = false,
  readonly = false,
  writable = true,
  onprepare,
  onchange,
  programmatic = false,
}: {
  name: string;
  initialValue: string;
  disabled?: boolean;
  readonly?: boolean;
  writable?: boolean;
  onprepare?: (name: string, value: unknown) => unknown | Promise<unknown>;
  onchange?: (name: string, value: string) => void;
  programmatic?: boolean;
} = $props();

let value = $state(untrack(() => initialValue));
const context = tryGetFormContext();
$effect(() => {
  const registrationName = name;
  return context?.registerField({
    name: registrationName,
    type: 'text',
    get writable() {
      return writable;
    },
    getValue: () => value,
    prepareExtractedValue: (candidate) =>
      onprepare?.(registrationName, candidate) ?? candidate,
    setValue: (candidate) => {
      value = String(candidate);
      onchange?.(registrationName, value);
    },
  });
});
</script>

<label>{name}<input {name} {disabled} {readonly} bind:value /></label>
{#if programmatic}
  <button type="button" onclick={() => context?.getFieldSchema()
    .find((field) => field.name === name)?.setValue('Explicit programmatic change')}>
    Set restricted programmatically
  </button>
{/if}
