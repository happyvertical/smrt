<script lang="ts">
import type { ActivityItem } from '@happyvertical/smrt-education/activity';
import { Checkbox, Radio, RadioGroup } from '@happyvertical/smrt-ui/forms';

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../i18n/control-messages.js';

const { t } = useI18n();

let {
  label,
  options,
  ids = [],
  multiple = false,
  disabled = false,
  review = false,
  onchange,
}: {
  label: string;
  options: ActivityItem[];
  ids?: string[];
  multiple?: boolean;
  disabled?: boolean;
  review?: boolean;
  onchange: (ids: string[]) => void;
} = $props();

const groupId = $props.id();
const selected = $derived(options.filter((option) => ids.includes(option.id)));

function toggle(id: string, checked: boolean) {
  onchange(
    options
      .filter((option) =>
        option.id === id ? checked : ids.includes(option.id),
      )
      .map((option) => option.id),
  );
}
</script>

{#if review}
  <div data-smrt-part="choice-summary">
    <strong>{label}</strong>
    {#if selected.length}
      <ul>
        {#each selected as option (option.id)}
          <li>{option.label}</li>
        {/each}
      </ul>
    {:else}
      <p>{t(L['education-ui.controls.choice.empty'])}</p>
    {/if}
  </div>
{:else if multiple}
  <fieldset>
    <legend>{label}</legend>
    {#each options as option (option.id)}
      <div data-smrt-part="choice">
        <Checkbox
          label={option.label}
          density="touch"
          checked={ids.includes(option.id)}
          {disabled}
          interaction={false}
          onchange={(event) => toggle(option.id, event.currentTarget.checked)}
        />
      </div>
    {/each}
  </fieldset>
{:else}
  <RadioGroup
    name={groupId}
    {label}
    density="touch"
    {disabled}
    interaction={false}
    value={ids[0] ?? ''}
    onvaluechange={(id) => onchange([id])}
  >
    {#each options as option (option.id)}
      <div data-smrt-part="choice">
        <Radio value={option.id} label={option.label} />
      </div>
    {/each}
  </RadioGroup>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
}

@layer smrt.theme {
}

</style>
