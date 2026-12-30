<script lang="ts">
import { Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import { L } from '../i18n/control-messages.js';

const { t } = useI18n();

let {
  point = null,
  step = 1,
  disabled = false,
  review = false,
  renderFigure,
  onchange,
}: {
  point?: { x: number; y: number } | null;
  step?: number;
  disabled?: boolean;
  review?: boolean;
  renderFigure?: Snippet;
  onchange: (point: { x: number; y: number } | null) => void;
} = $props();

const fieldId = $props.id();
const xId = `${fieldId}-x`;
const yId = `${fieldId}-y`;
const hintId = `${fieldId}-help`;
const max = $derived(Math.floor(100 / step) * step);
let pendingX = $state<number | null>(null);
let pendingY = $state<number | null>(null);
const x = $derived(point ? point.x : pendingX);
const y = $derived(point ? point.y : pendingY);

function coordinate(axis: 'x' | 'y', value: number) {
  const next = Number.isFinite(value) ? value : null;
  pendingX = axis === 'x' ? next : x;
  pendingY = axis === 'y' ? next : y;
  if (pendingX === null || pendingY === null) {
    onchange(null);
  } else {
    onchange({ x: pendingX, y: pendingY });
    pendingX = null;
    pendingY = null;
  }
}

function plot(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
  if (event.detail === 0) {
    document.getElementById(xId)?.focus();
    return;
  }
  const bounds = event.currentTarget.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const snap = (value: number) =>
    Math.max(0, Math.min(max, Math.round(value / step) * step));
  const x = snap((100 * (event.clientX - bounds.left)) / bounds.width);
  const y = snap((100 * (event.clientY - bounds.top)) / bounds.height);
  pendingX = null;
  pendingY = null;
  onchange({ x, y });
}
</script>

{#snippet grid()}
  <span data-smrt-part="map-grid" aria-hidden="true">
    {#if point}
      <span data-smrt-part="map-point" style:--smrt-activity-x={`${point.x}%`} style:--smrt-activity-y={`${point.y}%`}></span>
    {/if}
  </span>
{/snippet}

<fieldset>
  <legend>{t(L['education-ui.controls.point.label'])}</legend>
  {#if !review}
    <p id={hintId}>{t(L['education-ui.controls.point.instructions'])}</p>
  {/if}
  <div data-smrt-part="map-surface" data-has-figure={Boolean(renderFigure)}>
    {#if renderFigure}
      <div data-smrt-part="map-figure">
        {@render renderFigure()}
      </div>
    {/if}
    {#if review}
      {@render grid()}
    {:else}
      <Button
        variant={renderFigure ? 'ghost' : 'secondary'}
        class="smrt-activity__education-map"
        aria-label={t(L['education-ui.controls.point.choose'])}
        aria-describedby={hintId}
        {disabled}
        onclick={plot}
      >
        {@render grid()}
      </Button>
    {/if}
  </div>
  {#if review}
    <p>{point ? t(L['education-ui.controls.point.position'], { x: point.x, y: point.y }) : t(L['education-ui.controls.point.empty'])}</p>
  {:else}
    <div data-smrt-part="coordinates">
      <div>
        <label for={xId}>{t(L['education-ui.controls.point.across'])}</label>
        <Input
          id={xId}
          type="number"
          min={0}
          {max}
          {step}
          value={x ?? ''}
          {disabled}
          density="touch"
          interaction={false}
          oninput={(event) => coordinate('x', event.currentTarget.valueAsNumber)}
        />
      </div>
      <div>
        <label for={yId}>{t(L['education-ui.controls.point.down'])}</label>
        <Input
          id={yId}
          type="number"
          min={0}
          {max}
          {step}
          value={y ?? ''}
          {disabled}
          density="touch"
          interaction={false}
          oninput={(event) => coordinate('y', event.currentTarget.valueAsNumber)}
        />
      </div>
    </div>
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='map-surface'] {
    position: relative;
    inline-size: min(100%, 18rem);
  }

  [data-smrt-part='map-figure'] :global(img) {
    display: block;
    inline-size: 100%;
    block-size: auto;
  }

  [data-smrt-part='map-surface'][data-has-figure='true'] > :global(button.smrt-activity__education-map),
  [data-smrt-part='map-surface'][data-has-figure='true'] [data-smrt-part='map-grid'] {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
  }

  :global(button.smrt-activity__education-map) {
    position: relative;
    display: block;
    inline-size: min(100%, 18rem);
    padding: 0;
  }
  :global(button.smrt-activity__education-map > [data-smrt-part='label']) {
    display: block;
    inline-size: 100%;
  }

  [data-smrt-part='map-grid'] {
    display: block;
    position: relative;
    aspect-ratio: 1;
    inline-size: min(100%, 18rem);
  }
  [data-smrt-part='map-point'] {
    position: absolute;
    width: 0.75rem;
    height: 0.75rem;
    left: var(--smrt-activity-x);
    top: var(--smrt-activity-y);
  }
  [data-smrt-part='coordinates'] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr));
    gap: var(--smrt-spacing-2, 0.5rem);
    margin-block: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  [data-smrt-part='map-grid'] {
    background:
      repeating-linear-gradient(to right, currentColor 0 0.0625rem, transparent 0.0625rem 10%),
      repeating-linear-gradient(to bottom, currentColor 0 0.0625rem, transparent 0.0625rem 10%);
    border-inline-end: 0.0625rem solid currentColor;
    border-block-end: 0.0625rem solid currentColor;
  }
  [data-smrt-part='map-surface'][data-has-figure='true'] [data-smrt-part='map-grid'] {
    background: none;
    border: 0;
  }
  [data-smrt-part='map-point'] {
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 0 0.2rem var(--smrt-color-surface, Canvas);
    translate: -50% -50%;
  }
}

</style>
