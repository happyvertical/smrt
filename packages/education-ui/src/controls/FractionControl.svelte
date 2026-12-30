<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { L } from '../i18n/control-messages.js';

const i18n = useI18n();
const { t } = i18n;

let {
  segments,
  indices = [],
  disabled = false,
  review = false,
  onchange,
}: {
  segments: number;
  indices?: number[];
  disabled?: boolean;
  review?: boolean;
  onchange: (indices: number[]) => void;
} = $props();

const pieces = $derived(Array.from({ length: segments }, (_, index) => index));

function formatSections(selected: number[]) {
  const formatNumber = new Intl.NumberFormat(i18n.locale);
  const formatList = new Intl.ListFormat(i18n.locale, { type: 'unit' });
  return formatList.format(
    pieces
      .filter((piece) => selected.includes(piece))
      .map((piece) => formatNumber.format(piece + 1)),
  );
}

function toggle(index: number) {
  onchange(
    pieces.filter((piece) =>
      piece === index ? !indices.includes(piece) : indices.includes(piece),
    ),
  );
}
</script>

<fieldset>
  <legend>{t(L['education-ui.controls.fraction.label'])}</legend>
  <div data-smrt-part="fraction-bar" style:--smrt-activity-segment-count={segments} aria-hidden={review || undefined}>
    {#each pieces as index (index)}
      {@const selected = indices.includes(index)}
      {#if review}
        <span data-smrt-part="segment" data-selected={selected}>{index + 1}{selected ? ' ✓' : ''}</span>
      {:else}
        <Button
          variant={selected ? 'primary' : 'secondary'}
          density="touch"
          fullWidth
          aria-label={t(L['education-ui.controls.fraction.section'], { index: index + 1, total: segments })}
          aria-pressed={selected}
          {disabled}
          onclick={() => toggle(index)}
        >{index + 1}{selected ? ' ✓' : ''}</Button>
      {/if}
    {/each}
  </div>
  <p aria-live={review ? undefined : 'polite'}>{t(L['education-ui.controls.fraction.selection_count'], { count: indices.length, total: segments })}</p>
  {#if review && indices.length}
    <p>{t(L['education-ui.controls.fraction.selected_sections'], { sections: formatSections(indices) })}</p>
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='fraction-bar'] {
    display: grid;
    grid-template-columns: repeat(var(--smrt-activity-segment-count), minmax(2.75rem, 1fr));
    overflow-x: auto;
    gap: var(--smrt-spacing-1, 0.25rem);
    padding: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='segment'] {
    padding: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  [data-smrt-part='segment'] {
    text-align: center;
    border: 0.0625rem solid currentColor;
  }
  [data-selected='true'] {
    font-weight: bold;
    border-width: 0.125rem;
  }
}

</style>
