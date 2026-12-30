<script lang="ts">
import type { ActivityRangeSettings } from '@happyvertical/smrt-education/activity';
import { Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { L } from '../i18n/control-messages.js';
import EntryControl from './EntryControl.svelte';
import { clockText, position } from './ranges.js';

const { t } = useI18n();

let {
  settings,
  value = null,
  clock = false,
  disabled = false,
  review = false,
  onchange,
}: {
  settings: ActivityRangeSettings;
  value?: number | null;
  clock?: boolean;
  disabled?: boolean;
  review?: boolean;
  onchange: (value: number | null) => void;
} = $props();

const fieldId = $props.id();
const guideMarks = $derived.by(() => {
  const range = settings.max - settings.min;
  const steps = Math.round(range / settings.step);
  if (steps > 12) return [];
  return Array.from({ length: steps + 1 }, (_, i) =>
    Number((settings.min + settings.step * i).toPrecision(15)),
  );
});

function stepClock(direction: -1 | 1) {
  if (value === null) {
    onchange(settings.min);
    return;
  }
  const index = Math.round((value - settings.min) / settings.step) + direction;
  const next = settings.min + index * settings.step;
  onchange(Math.min(settings.max, Math.max(settings.min, next)));
}

function adjust(input: HTMLInputElement) {
  if (input.value === '') {
    onchange(null);
    return;
  }
  const [hours, minutes] = input.value.split(':').map(Number);
  onchange(hours * 60 + minutes);
}
</script>

<fieldset>
  <legend>{clock ? t(L['education-ui.controls.scale.clock']) : t(L['education-ui.controls.scale.number_line'])}</legend>
  {#if clock}
    <div data-smrt-part="clock-face" aria-hidden="true">
      <span class="smrt-activity__twelve">12</span>
      <span class="smrt-activity__three">3</span>
      <span class="smrt-activity__six">6</span>
      <span class="smrt-activity__nine">9</span>
      {#if value !== null}
        <span class="smrt-activity__hand smrt-activity__hour" style:--smrt-activity-angle={`${value / 2}deg`}></span>
        <span class="smrt-activity__hand smrt-activity__minute" style:--smrt-activity-angle={`${value * 6}deg`}></span>
      {/if}
    </div>
    {#if review}
      <p>{value === null ? t(L['education-ui.controls.scale.no_time']) : clockText(value)}</p>
    {:else}
      <label for={fieldId}>{t(L['education-ui.controls.scale.time'])}</label>
      <Input
        id={fieldId}
        type="time"
        value={value === null ? '' : clockText(value)}
        min={clockText(settings.min)}
        max={clockText(settings.max)}
        step={settings.step * 60}
        density="touch"
        interaction={false}
        {disabled}
        oninput={(event) => adjust(event.currentTarget)}
      />
      <div data-smrt-part="clock-adjustment">
        <Button
          variant="secondary"
          density="touch"
          aria-disabled={value !== null && value <= settings.min}
          {disabled}
          onclick={() => {
            if (value === null || value > settings.min) stepClock(-1);
          }}
        >{t(L['education-ui.controls.earlier'])}</Button>
        <Button
          variant="secondary"
          density="touch"
          aria-disabled={value !== null && value >= settings.max}
          {disabled}
          onclick={() => {
            if (value === null || value < settings.max) stepClock(1);
          }}
        >{t(L['education-ui.controls.later'])}</Button>
      </div>
      <p>{t(L['education-ui.controls.scale.time_range'], { start: clockText(settings.min), end: clockText(settings.max) })}</p>
    {/if}
  {:else}
    <div data-smrt-part="number-line" aria-hidden="true">
      {#if value !== null}
        <span data-smrt-part="mark" style:--smrt-activity-position={`${position(value, settings.min, settings.max)}%`}></span>
      {/if}
      {#each guideMarks as mark (mark)}
        <span data-smrt-part="tick" style:--smrt-activity-position={`${position(mark, settings.min, settings.max)}%`}></span>
      {/each}
    </div>
    <div data-smrt-part="range-labels">
      <span>{settings.min}</span>
      <span>{settings.max}</span>
    </div>
    {#if !review && guideMarks.length}
      <div data-smrt-part="marks">
        {#each guideMarks as mark (mark)}
          <Button
            variant={value === mark ? 'primary' : 'secondary'}
            density="touch"
            aria-pressed={value === mark}
            {disabled}
            onclick={() => onchange(mark)}
          >{mark}</Button>
        {/each}
      </div>
    {/if}
    <EntryControl
      label={t(L['education-ui.controls.scale.mark'])}
      kind="numeric"
      {settings}
      {value}
      {disabled}
      {review}
      onchange={(next) => onchange(typeof next === 'number' ? next : null)}
    />
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='clock-face'] {
    position: relative;
    aspect-ratio: 1;
    inline-size: min(100%, 10rem);
    margin-block: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-activity__twelve, .smrt-activity__three, .smrt-activity__six, .smrt-activity__nine, .smrt-activity__hand {
    position: absolute;
  }
  .smrt-activity__twelve, .smrt-activity__six {
    left: 50%;
  }
  .smrt-activity__three, .smrt-activity__nine {
    top: 50%;
  }
  .smrt-activity__twelve {
    top: 5%;
  }
  .smrt-activity__three {
    right: 5%;
  }
  .smrt-activity__six {
    bottom: 5%;
  }
  .smrt-activity__nine {
    left: 5%;
  }
  .smrt-activity__hand {
    bottom: 50%;
    left: 50%;
    width: 0.2rem;
    height: 36%;
  }
  .smrt-activity__hour {
    width: 0.35rem;
    height: 25%;
  }
  [data-smrt-part='number-line'] {
    position: relative;
    margin-block-start: var(--smrt-spacing-4, 1rem);
  }
  [data-smrt-part='tick'], [data-smrt-part='mark'] {
    position: absolute;
    left: var(--smrt-activity-position);
    bottom: 0;
    width: 0.0625rem;
    height: 0.5rem;
  }
  [data-smrt-part='mark'] {
    width: 0.7rem;
    height: 0.7rem;
    bottom: -0.25rem;
  }
  [data-smrt-part='range-labels'], [data-smrt-part='marks'], [data-smrt-part='clock-adjustment'] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1, 0.25rem);
    margin-block: var(--smrt-spacing-2, 0.5rem);
  }
  [data-smrt-part='range-labels'] {
    justify-content: space-between;
  }
}

@layer smrt.theme {
  [data-smrt-part='clock-face'] {
    border: 0.125rem solid currentColor;
    border-radius: 50%;
  }
  .smrt-activity__twelve, .smrt-activity__six {
    translate: -50% 0;
  }
  .smrt-activity__three, .smrt-activity__nine {
    translate: 0 -50%;
  }
  .smrt-activity__hand {
    background: currentColor;
    translate: -50% 0;
    transform-origin: center bottom;
    transform: rotate(var(--smrt-activity-angle));
  }
  [data-smrt-part='number-line'] {
    border-bottom: 0.125rem solid currentColor;
  }
  [data-smrt-part='tick'], [data-smrt-part='mark'] {
    background: currentColor;
    translate: -50% 0;
  }
  [data-smrt-part='mark'] {
    border-radius: 50%;
  }
}

</style>
