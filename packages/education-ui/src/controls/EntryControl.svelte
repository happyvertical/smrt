<script lang="ts">
import type {
  ActivityNumericSettings,
  ActivityTextSettings,
} from '@happyvertical/smrt-education/activity';
import { Input, Textarea } from '@happyvertical/smrt-ui/forms';

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../i18n/control-messages.js';

const { t } = useI18n();

let {
  label,
  settings = {},
  kind,
  value = null,
  disabled = false,
  review = false,
  onchange,
}: {
  label: string;
  settings?: ActivityTextSettings & ActivityNumericSettings;
  kind: 'text' | 'numeric' | 'writing';
  value?: string | number | null;
  disabled?: boolean;
  review?: boolean;
  onchange: (value: string | number | null) => void;
} = $props();

const fieldId = $props.id();
const fieldLabel = $derived(
  kind === 'numeric' && settings.unit
    ? t(L['education-ui.controls.entry.with_unit'], {
        label,
        unit: settings.unit,
      })
    : label,
);
</script>

{#if review}
  <dl>
    <dt>{fieldLabel}</dt>
    <dd>{value === null || value === '' ? t(L['education-ui.controls.entry.empty']) : value}</dd>
  </dl>
{:else}
  <div data-smrt-part="entry">
    <label for={fieldId}>{fieldLabel}</label>
    {#if kind === 'writing'}
      <Textarea
        id={fieldId}
        value={typeof value === 'string' ? value : ''}
        maxlength={settings.maxLength}
        density="touch"
        interaction={false}
        {disabled}
        oninput={(event) => onchange(event.currentTarget.value)}
      />
    {:else if kind === 'numeric'}
      <Input
        id={fieldId}
        type="number"
        value={value ?? ''}
        min={settings.min}
        max={settings.max}
        step={settings.step ?? 'any'}
        density="touch"
        interaction={false}
        {disabled}
        oninput={(event) => {
          const next = event.currentTarget.valueAsNumber;
          onchange(Number.isFinite(next) ? next : null);
        }}
      />
    {:else}
      <Input
        id={fieldId}
        value={value ?? ''}
        maxlength={settings.maxLength}
        density="touch"
        interaction={false}
        {disabled}
        oninput={(event) => onchange(event.currentTarget.value)}
      />
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  [data-smrt-part='entry'] {
    display: grid;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  dd {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
}

</style>
