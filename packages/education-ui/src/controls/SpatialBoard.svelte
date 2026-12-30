<script lang="ts">
import type { ActivityLocatedItem } from '@happyvertical/smrt-education/activity';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import { L } from '../i18n/control-messages.js';

const { t } = useI18n();

let {
  items,
  label,
  keyLabel,
  renderFigure,
  review = false,
  disabled = false,
  actionName,
  isActive,
  isUnavailable,
  currentLabel,
  onpick,
}: {
  items: ActivityLocatedItem[];
  label: string;
  keyLabel: string;
  renderFigure?: Snippet;
  review?: boolean;
  disabled?: boolean;
  actionName: (item: ActivityLocatedItem, index: number) => string;
  isActive: (item: ActivityLocatedItem) => boolean;
  isUnavailable?: (item: ActivityLocatedItem) => boolean;
  currentLabel?: (item: ActivityLocatedItem) => string | undefined;
  onpick: (item: ActivityLocatedItem, button: HTMLButtonElement) => void;
} = $props();

const markers = $derived(
  items.flatMap((item, index) =>
    item.point ? [{ item, point: item.point, number: index + 1 }] : [],
  ),
);
</script>

{#if markers.length || renderFigure}
  <div data-smrt-part="spatial-board" role="group" aria-label={label} data-has-figure={Boolean(renderFigure)}>
    {#if renderFigure}
      <div data-smrt-part="spatial-figure">
        {@render renderFigure()}
      </div>
    {/if}
    {#each markers as { item, point, number } (item.id)}
      <div
        data-smrt-part="spatial-marker"
        data-active={isActive(item)}
        style:--smrt-activity-left={`${point.x}%`}
        style:--smrt-activity-top={`${point.y}%`}
      >
        {#if review}
          <span data-smrt-part="spatial-readout" aria-hidden="true">{number}</span>
        {:else}
          <Button
            variant={isActive(item) ? 'primary' : 'secondary'}
            density="touch"
            class="smrt-activity__spatial-pick"
            aria-label={actionName(item, number)}
            aria-pressed={isUnavailable ? undefined : isActive(item)}
            aria-disabled={isUnavailable?.(item)}
            {disabled}
            onclick={(event) => {
              if (!isUnavailable?.(item)) onpick(item, event.currentTarget);
            }}
          >{number}</Button>
        {/if}
        {#if currentLabel?.(item)}
          <span data-smrt-part="spatial-occupant" aria-hidden="true">{currentLabel(item)}</span>
        {/if}
      </div>
    {/each}
  </div>
  {#if markers.length}
    <ul data-smrt-part="spatial-key" aria-label={keyLabel}>
      {#each markers as { item, number } (item.id)}
        <li data-active={isActive(item)}>{t(L['education-ui.controls.spatial.key_entry'], { index: number, label: item.label })}</li>
      {/each}
    </ul>
  {/if}
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-part='spatial-board'] {
    position: relative;
    inline-size: min(100%, 32rem);
    margin-block: var(--smrt-spacing-2);
    --smrt-activity-spatial-hit: max(2.75rem, var(--smrt-control-hit-size, 2.75rem));
    min-block-size: calc(2 * var(--smrt-activity-spatial-hit));
  }

  [data-smrt-part='spatial-board'][data-has-figure='false'] {
    aspect-ratio: 4 / 3;
  }

  [data-smrt-part='spatial-figure'] :global(img) {
    display: block;
    inline-size: 100%;
    block-size: auto;
  }

  [data-smrt-part='spatial-marker'] {
    position: absolute;
    left: clamp(calc(var(--smrt-activity-spatial-hit) / 2), var(--smrt-activity-left), calc(100% - var(--smrt-activity-spatial-hit) / 2));
    top: clamp(calc(var(--smrt-activity-spatial-hit) / 2), var(--smrt-activity-top), calc(100% - var(--smrt-activity-spatial-hit) / 2));
    translate: -50% -50%;
  }

  :global(button.smrt-activity__spatial-pick),
  [data-smrt-part='spatial-readout'] {
    inline-size: var(--smrt-activity-spatial-hit);
    min-block-size: var(--smrt-activity-spatial-hit);
    padding: 0;
  }

  [data-smrt-part='spatial-readout'] {
    display: grid;
    place-items: center;
    box-sizing: border-box;
  }

  [data-smrt-part='spatial-occupant'] {
    display: block;
    position: absolute;
    inset-block-start: 100%;
    left: 50%;
    translate: -50% 0;
    max-inline-size: var(--smrt-activity-spatial-hit);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-inline: var(--smrt-spacing-1);
    pointer-events: none;
  }

  [data-smrt-part='spatial-key'] {
    display: flex;
    flex-wrap: wrap;
    list-style: none;
    gap: var(--smrt-spacing-2);
    padding: 0;
  }
}

@layer smrt.theme {
  [data-smrt-part='spatial-board'] {
    border: 0.0625rem solid currentColor;
    background: var(--smrt-color-surface);
  }

  [data-smrt-part='spatial-readout'] {
    border: 0.0625rem solid currentColor;
    border-radius: 50%;
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }

  [data-smrt-part='spatial-occupant'] {
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    text-align: center;
  }

  [data-active='true'] > [data-smrt-part='spatial-readout'] {
    border-width: 0.1875rem;
    font-weight: bold;
  }

  [data-smrt-part='spatial-key'] [data-active='true'] {
    font-weight: bold;
    text-decoration: underline;
  }
}
</style>
