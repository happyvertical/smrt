<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import './i18n/view-messages.js';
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

const { t } = useI18n();
const numericLabels = {
  min: 'education-ui.settings.min',
  max: 'education-ui.settings.max',
  step: 'education-ui.settings.step',
  unit: 'education-ui.settings.unit',
};
const collections = {
  items: {
    title: 'education-ui.settings.items',
    add: 'education-ui.settings.items_add',
    remove: 'education-ui.settings.items_remove',
  },
  options: {
    title: 'education-ui.settings.options',
    add: 'education-ui.settings.options_add',
    remove: 'education-ui.settings.options_remove',
  },
  groups: {
    title: 'education-ui.settings.groups',
    add: 'education-ui.settings.groups_add',
    remove: 'education-ui.settings.groups_remove',
  },
  targets: {
    title: 'education-ui.settings.targets',
    add: 'education-ui.settings.targets_add',
    remove: 'education-ui.settings.targets_remove',
  },
  parts: {
    title: 'education-ui.settings.parts',
    add: 'education-ui.settings.parts_add',
    remove: 'education-ui.settings.parts_remove',
  },
};

type Collection = keyof typeof collections;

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
    {@render scalarField(t(label), current[key], key !== 'unit', (value) => update(key, value))}
  {/each}
{/snippet}

{#snippet rowFields(field: Collection, rows: Row[], update: (rows: Row[]) => void)}
  <fieldset>
    <legend>{t(collections[field].title)}</legend>
    {#each rows as row, index}
      {@const replace = (next: Row) => update(rows.map((entry, i) => i === index ? next : entry))}
      {@const change = (key: string, value: unknown) => replace({ ...row, [key]: value })}
      <fieldset>
        <legend>{t('education-ui.settings.numbered_collection', { collection: t(collections[field].title), index: index + 1 })}</legend>
        {@render scalarField(t('education-ui.settings.identifier'), row.id, false, (value) => change('id', value ?? ''))}
        {@render scalarField(t('education-ui.settings.label'), row.label, false, (value) => change('label', value ?? ''))}
        {#if field === 'groups'}
          {@render scalarField(t('education-ui.settings.capacity'), row.capacity, true, (value) => change('capacity', value))}
        {:else if component === 'highlight' && field === 'options'}
          {@render scalarField(t('education-ui.settings.passage_start'), row.start, true, (value) => change('start', value))}
          {@render scalarField(t('education-ui.settings.passage_end'), row.end, true, (value) => change('end', value))}
        {:else if (component === 'map-regions' && field === 'options') ||
          ((component === 'shape-placement' || component === 'diagram-labels') && field === 'targets')}
          {@const point = marker(row.point)}
          {#each ['x', 'y'] as axis (axis)}
            {@const coordinate = axis as 'x' | 'y'}
            {@render scalarField(coordinate === 'x' ? t('education-ui.settings.horizontal_position') : t('education-ui.settings.vertical_position'),
              point[coordinate], true, (value) => {
                const next = { ...point, [coordinate]: value };
                change('point', next.x === undefined && next.y === undefined ? undefined : next);
              })}
          {/each}
        {:else if field === 'parts'}
          <FormGroup label={t('education-ui.settings.answer_type')}>
            <Select value={typeof row.kind === 'string' ? row.kind : 'text'} onchange={(event) => {
              const kind = event.currentTarget.value;
              replace({ id: row.id, label: row.label, kind, ...(kind === 'selection' ? { options: [] } : {}) });
            }}>
              <option value="text">{t('education-ui.settings.text_answer')}</option>
              <option value="numeric">{t('education-ui.settings.numeric_answer')}</option>
              <option value="selection">{t('education-ui.settings.choice_answer')}</option>
            </Select>
          </FormGroup>
          {#if row.kind === 'selection'}
            {@render rowFields('options', row.options as Row[], (value) => change('options', value))}
          {:else if row.kind === 'numeric'}
            {@render numericFields(row, change)}
          {:else}
            {@render scalarField(t('education-ui.settings.max_length'), row.maxLength, true, (value) => change('maxLength', value))}
          {/if}
        {/if}
        <Button variant="ghost" onclick={() => update(rows.filter((_, i) => i !== index))}
          aria-label={t(collections[field].remove, { index: index + 1 })}>{t('education-ui.settings.remove')}</Button>
      </fieldset>
    {/each}
    <Button variant="secondary" onclick={() => update([...rows, {
      id: nextId(rows), label: '',
      ...(field === 'parts' ? { kind: 'text' } : {}),
    }])}>{t(collections[field].add)}</Button>
  </fieldset>
{/snippet}

<div data-smrt-component="ActivitySettingsEditor">
  {#if component === 'short-text' || component === 'extended-writing'}
    {@render scalarField(t('education-ui.settings.max_length'), settings.maxLength, true, (value) => set('maxLength', value))}
  {:else if component === 'numeric' || component === 'number-line' || component === 'clock' || component === 'time-strip'}
    {@render numericFields(settings, set)}
  {:else if component === 'fraction-bar'}
    {@render scalarField(t('education-ui.settings.segments'), settings.segments, true, (value) => set('segments', value))}
  {:else if component === 'map-point'}
    {@render scalarField(t('education-ui.settings.coordinate_step'), settings.step, true, (value) => set('step', value))}
  {/if}
  {#each Object.keys(collections) as field (field)}
    {#if Array.isArray(settings[field])}
      {@render rowFields(field as Collection, settings[field] as Row[], (rows) => set(field, rows))}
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
