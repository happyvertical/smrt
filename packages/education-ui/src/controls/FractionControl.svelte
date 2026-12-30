<script lang="ts">
import { Button } from '@happyvertical/smrt-ui/ui';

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

function toggle(index: number) {
  onchange(
    pieces.filter((piece) =>
      piece === index ? !indices.includes(piece) : indices.includes(piece),
    ),
  );
}
</script>

<fieldset>
  <legend>Fraction bar</legend>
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
          aria-label={`Section ${index + 1} of ${segments}`}
          aria-pressed={selected}
          {disabled}
          onclick={() => toggle(index)}
        >{index + 1}{selected ? ' ✓' : ''}</Button>
      {/if}
    {/each}
  </div>
  <p aria-live={review ? undefined : 'polite'}>{indices.length} of {segments} selected</p>
  {#if review && indices.length}
    <p>Selected sections: {pieces.filter((piece) => indices.includes(piece)).map((piece) => piece + 1).join(', ')}</p>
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
