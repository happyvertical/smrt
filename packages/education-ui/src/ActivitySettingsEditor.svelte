<script lang="ts">
import type { ActivityComponent } from '@happyvertical/smrt-education/activity';
import { FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';

type Row = { id: string; label: string; [field: string]: unknown };
type Settings = Record<string, unknown>;

let {
  component,
  settings,
  onsettings,
}: {
  component: ActivityComponent;
  settings: Settings;
  onsettings: (settings: Settings) => void;
} = $props();

const numericLabels = {
  min: 'Minimum',
  max: 'Maximum',
  step: 'Step',
  unit: 'Unit',
};
const collections = {
  items: 'Pieces',
  options: 'Choices',
  groups: 'Groups',
  targets: 'Targets',
  parts: 'Parts',
};

function set(field: string, value: unknown) {
  onsettings({ ...settings, [field]: value });
}

function nextId(rows: Row[]) {
  const ids = new Set(rows.map((row) => row.id));
  let index = 1;
  while (ids.has(`item-${index}`)) index += 1;
  return `item-${index}`;
}

function scalar(value: unknown) {
  return typeof value === 'number' || typeof value === 'string' ? value : '';
}

function marker(value: unknown): { x?: number; y?: number } {
  return typeof value === 'object' && value !== null ? value : {};
}
</script>

{#snippet scalarField(label: string, current: unknown, numeric: boolean, update: (value: string | number | undefined) => void)}
  <FormGroup {label}>
    <Input type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
      value={scalar(current)} oninput={(event) => {
        const input = event.currentTarget;
        update(input.value === '' ? undefined : numeric ? input.valueAsNumber : input.value);
      }} />
  </FormGroup>
{/snippet}

{#snippet numericFields(current: Settings, update: (key: string, value: unknown) => void)}
  {#each Object.entries(numericLabels) as [key, label] (key)}
    {@render scalarField(label, current[key], key !== 'unit', (value) => update(key, value))}
  {/each}
{/snippet}

{#snippet rowFields(title: string, field: string, rows: Row[], update: (rows: Row[]) => void)}
  <fieldset>
    <legend>{title}</legend>
    {#each rows as row, index}
      {@const replace = (next: Row) => update(rows.map((entry, i) => i === index ? next : entry))}
      {@const change = (key: string, value: unknown) => replace({ ...row, [key]: value })}
      <fieldset>
        <legend>{title} · {index + 1}</legend>
        {@render scalarField('Identifier', row.id, false, (value) => change('id', value ?? ''))}
        {@render scalarField('Label', row.label, false, (value) => change('label', value ?? ''))}
        {#if field === 'groups'}
          {@render scalarField('Capacity', row.capacity, true, (value) => change('capacity', value))}
        {:else if component === 'highlight' && field === 'options'}
          {@render scalarField('Passage start offset', row.start, true, (value) => change('start', value))}
          {@render scalarField('Passage end offset', row.end, true, (value) => change('end', value))}
        {:else if (component === 'map-regions' && field === 'options') ||
          ((component === 'shape-placement' || component === 'diagram-labels') && field === 'targets')}
          {@const point = marker(row.point)}
          {#each ['x', 'y'] as axis (axis)}
            {@const coordinate = axis as 'x' | 'y'}
            {@render scalarField(coordinate === 'x' ? 'Horizontal position (%)' : 'Vertical position (%)',
              point[coordinate], true, (value) => {
                const next = { ...point, [coordinate]: value };
                change('point', next.x === undefined && next.y === undefined ? undefined : next);
              })}
          {/each}
        {:else if field === 'parts'}
          <FormGroup label="Answer type">
            <Select value={typeof row.kind === 'string' ? row.kind : 'text'} onchange={(event) => {
              const kind = event.currentTarget.value;
              replace({ id: row.id, label: row.label, kind, ...(kind === 'selection' ? { options: [] } : {}) });
            }}>
              <option value="text">Text</option>
              <option value="numeric">Number</option>
              <option value="selection">Choice</option>
            </Select>
          </FormGroup>
          {#if row.kind === 'selection'}
            {@render rowFields('Choices', 'options', row.options as Row[], (value) => change('options', value))}
          {:else if row.kind === 'numeric'}
            {@render numericFields(row, change)}
          {:else}
            {@render scalarField('Maximum length', row.maxLength, true, (value) => change('maxLength', value))}
          {/if}
        {/if}
        <Button variant="ghost" onclick={() => update(rows.filter((_, i) => i !== index))}
          aria-label={`Remove ${title.toLowerCase()} entry ${index + 1}`}>Remove</Button>
      </fieldset>
    {/each}
    <Button variant="secondary" onclick={() => update([...rows, {
      id: nextId(rows), label: '',
      ...(field === 'parts' ? { kind: 'text' } : {}),
    }])}>Add {title.toLowerCase()} entry</Button>
  </fieldset>
{/snippet}

<div data-smrt-component="ActivitySettingsEditor">
  {#if component === 'short-text' || component === 'extended-writing'}
    {@render scalarField('Maximum length', settings.maxLength, true, (value) => set('maxLength', value))}
  {:else if component === 'numeric' || component === 'number-line' || component === 'clock' || component === 'time-strip'}
    {@render numericFields(settings, set)}
  {:else if component === 'fraction-bar'}
    {@render scalarField('Segments', settings.segments, true, (value) => set('segments', value))}
  {:else if component === 'map-point'}
    {@render scalarField('Coordinate step', settings.step, true, (value) => set('step', value))}
  {/if}
  {#each Object.entries(collections) as [field, title] (field)}
    {#if Array.isArray(settings[field])}
      {@render rowFields(title, field, settings[field] as Row[], (rows) => set(field, rows))}
    {/if}
  {/each}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-component="ActivitySettingsEditor"], fieldset {
    display: grid;
    gap: var(--smrt-spacing-2);
    min-inline-size: 0;
  }
}
@layer smrt.theme {
  fieldset {
    border: thin solid var(--smrt-color-outline);
  }
}
</style>
