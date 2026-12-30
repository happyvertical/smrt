<script lang="ts">
import type { ActivityRangeSettings } from '@happyvertical/smrt-education/activity';
import { Button } from '@happyvertical/smrt-ui/ui';
import EntryControl from './EntryControl.svelte';
import { onStep, position } from './ranges.js';

type Interval = { start: number; end: number };

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../i18n/control-messages.js';

const { t } = useI18n();

let {
  settings,
  intervals = [],
  disabled = false,
  review = false,
  onchange,
}: {
  settings: ActivityRangeSettings;
  intervals?: Interval[];
  disabled?: boolean;
  review?: boolean;
  onchange: (intervals: Interval[]) => void;
} = $props();

let start = $state<number | null>(null);
let end = $state<number | null>(null);
let error = $state<
  'missing_endpoints' | 'valid_marks' | 'end_after_start' | 'overlap' | null
>(null);
const ordered = $derived(
  intervals.toSorted((left, right) => left.start - right.start),
);

const errorMessage = $derived(
  error === null
    ? ''
    : t(L[`education-ui.controls.interval.${error}`], {
        min: settings.min,
        max: settings.max,
        step: settings.step,
      }),
);

function permitted(value: number) {
  return (
    value >= settings.min &&
    value <= settings.max &&
    onStep(value, settings.min, settings.step)
  );
}

function add() {
  if (start === null || end === null) {
    error = 'missing_endpoints';
    return;
  }
  if (!permitted(start) || !permitted(end)) {
    error = 'valid_marks';
    return;
  }
  if (start >= end) {
    error = 'end_after_start';
    return;
  }
  const next = { start, end };
  if (
    intervals.some(
      (interval) => next.start < interval.end && next.end > interval.start,
    )
  ) {
    error = 'overlap';
    return;
  }
  onchange([...ordered, next].sort((left, right) => left.start - right.start));
  start = null;
  end = null;
  error = null;
}

function update(side: 'start' | 'end', next: string | number | null) {
  const value = typeof next === 'number' ? next : null;
  if (side === 'start') start = value;
  else end = value;
  error = null;
}
</script>

<fieldset>
  <legend>{t(L['education-ui.controls.interval.label'])}</legend>
  <div data-smrt-part="time-strip" aria-hidden="true">
    {#each ordered as interval (interval.start)}
      <span
        data-smrt-part="interval"
        style:--smrt-activity-start={`${position(interval.start, settings.min, settings.max)}%`}
        style:--smrt-activity-end={`${position(interval.end, settings.min, settings.max)}%`}
      ></span>
    {/each}
  </div>
  <div data-smrt-part="range-labels">
    <span>{settings.min}</span>
    <span>{settings.unit ? t(L['education-ui.controls.interval.maximum_with_unit'], { max: settings.max, unit: settings.unit }) : settings.max}</span>
  </div>
  {#if ordered.length}
    <ol data-smrt-part="interval-list">
      {#each ordered as interval (interval.start)}
        <li>
          {settings.unit
            ? t(L['education-ui.controls.interval.range_with_unit'], { start: interval.start, end: interval.end, unit: settings.unit })
            : t(L['education-ui.controls.interval.range'], { start: interval.start, end: interval.end })}
          {#if !review}
            <Button
              variant="secondary"
              density="touch"
              aria-label={t(L['education-ui.controls.interval.remove_action'], { start: interval.start, end: interval.end })}
              {disabled}
              onclick={() => onchange(ordered.filter((value) => value.start !== interval.start))}
            >{t(L['education-ui.controls.interval.remove'])}</Button>
          {/if}
        </li>
      {/each}
    </ol>
  {:else}
    <p>{t(L['education-ui.controls.interval.empty'])}</p>
  {/if}

  {#if !review}
    <div data-smrt-part="interval-fields">
      <EntryControl label={t(L['education-ui.controls.interval.start'])} kind="numeric" {settings} value={start} {disabled} onchange={(value) => update('start', value)} />
      <EntryControl label={t(L['education-ui.controls.interval.end'])} kind="numeric" {settings} value={end} {disabled} onchange={(value) => update('end', value)} />
      <Button variant="secondary" density="touch" {disabled} onclick={add}>{t(L['education-ui.controls.interval.add'])}</Button>
    </div>
    {#if error}
      <p role="status">{errorMessage}</p>
    {/if}
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='time-strip'] {
    position: relative;
    min-block-size: 1.5rem;
  }
  [data-smrt-part='interval'] {
    position: absolute;
    top: 0;
    bottom: 0;
    left: var(--smrt-activity-start);
    width: calc(var(--smrt-activity-end) - var(--smrt-activity-start));
    box-sizing: border-box;
  }
  [data-smrt-part='range-labels'] {
    display: flex;
    justify-content: space-between;
  }
  [data-smrt-part='interval-list'] li {
    margin-block: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='interval-fields'] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
    align-items: end;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  [data-smrt-part='time-strip'] {
    border: 0.0625rem solid currentColor;
  }
  [data-smrt-part='interval'] {
    border: 0.125rem solid currentColor;
    background: repeating-linear-gradient(45deg, transparent 0 0.25rem, currentColor 0.25rem 0.3125rem);
  }
}

</style>
