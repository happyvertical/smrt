<script lang="ts">
import type { ActivityRangeSettings } from '@happyvertical/smrt-education/activity';
import { Button } from '@happyvertical/smrt-ui/ui';
import EntryControl from './EntryControl.svelte';
import { onStep, position } from './ranges.js';

type Interval = { start: number; end: number };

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
let error = $state('');
const ordered = $derived(
  intervals.toSorted((left, right) => left.start - right.start),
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
    error = 'Enter a start and end.';
    return;
  }
  if (!permitted(start) || !permitted(end)) {
    error = `Use marks from ${settings.min} to ${settings.max} in steps of ${settings.step}.`;
    return;
  }
  if (start >= end) {
    error = 'Choose an end after the start.';
    return;
  }
  const next = { start, end };
  if (
    intervals.some(
      (interval) => next.start < interval.end && next.end > interval.start,
    )
  ) {
    error = 'Choose a time that does not overlap an interval.';
    return;
  }
  onchange([...ordered, next].sort((left, right) => left.start - right.start));
  start = null;
  end = null;
  error = '';
}

function update(side: 'start' | 'end', next: string | number | null) {
  const value = typeof next === 'number' ? next : null;
  if (side === 'start') start = value;
  else end = value;
  error = '';
}
</script>

<fieldset>
  <legend>Time strip</legend>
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
    <span>{settings.max}{settings.unit ? ` ${settings.unit}` : ''}</span>
  </div>
  {#if ordered.length}
    <ol data-smrt-part="interval-list">
      {#each ordered as interval (interval.start)}
        <li>
          {interval.start} to {interval.end}{settings.unit ? ` ${settings.unit}` : ''}
          {#if !review}
            <Button
              variant="secondary"
              density="touch"
              aria-label={`Remove interval from ${interval.start} to ${interval.end}`}
              {disabled}
              onclick={() => onchange(ordered.filter((value) => value.start !== interval.start))}
            >Remove</Button>
          {/if}
        </li>
      {/each}
    </ol>
  {:else}
    <p>No intervals selected</p>
  {/if}

  {#if !review}
    <div data-smrt-part="interval-fields">
      <EntryControl label="Start" kind="numeric" {settings} value={start} {disabled} onchange={(value) => update('start', value)} />
      <EntryControl label="End" kind="numeric" {settings} value={end} {disabled} onchange={(value) => update('end', value)} />
      <Button variant="secondary" density="touch" {disabled} onclick={add}>Add interval</Button>
    </div>
    {#if error}
      <p role="status">{error}</p>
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
