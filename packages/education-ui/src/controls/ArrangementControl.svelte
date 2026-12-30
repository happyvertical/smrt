<script lang="ts">
import type { ActivityItem } from '@happyvertical/smrt-education/activity';
import { Select } from '@happyvertical/smrt-ui/forms';

let {
  items,
  destinations,
  assignments = {},
  layout,
  disabled = false,
  review = false,
  onchange,
}: {
  items: ActivityItem[];
  destinations: ActivityItem[];
  assignments?: Record<string, string>;
  layout: 'pairs' | 'slots';
  disabled?: boolean;
  review?: boolean;
  onchange: (assignments: Record<string, string>) => void;
} = $props();

const fieldId = $props.id();
const byItem = $derived(new Map(Object.entries(assignments)));
const byDestination = $derived(
  new Map(
    Object.entries(assignments).map(([item, destination]) => [
      destination,
      item,
    ]),
  ),
);
const rows = $derived(layout === 'pairs' ? items : destinations);
const options = $derived(layout === 'pairs' ? destinations : items);
const selected = $derived(layout === 'pairs' ? byItem : byDestination);
const used = $derived(layout === 'pairs' ? byDestination : byItem);

function assign(rowId: string, optionId: string) {
  const next = new Map(byItem);
  if (layout === 'pairs') {
    if (optionId) next.set(rowId, optionId);
    else next.delete(rowId);
  } else {
    const previous = byDestination.get(rowId);
    if (previous) next.delete(previous);
    if (optionId) next.set(optionId, rowId);
  }
  onchange(Object.fromEntries(next));
}
</script>

<fieldset>
  <legend>{layout === 'pairs' ? 'Match each item' : 'Fill each space'}</legend>
  <dl>
    {#each rows as row, index (row.id)}
      {@const current = selected.get(row.id)}
      <div data-smrt-part="assignment">
        {#if review}
          <dt>{row.label}</dt>
          <dd>{options.find((option) => option.id === current)?.label ?? (layout === 'pairs' ? 'Unmatched' : 'Empty')}</dd>
        {:else}
          <dt><label for={`${fieldId}-${index}`}>{row.label}</label></dt>
          <dd>
            <Select
              id={`${fieldId}-${index}`}
              value={current ?? ''}
              density="touch"
              interaction={false}
              {disabled}
              onchange={(event) => assign(row.id, event.currentTarget.value)}
            >
              <option value="">{layout === 'pairs' ? 'Choose a match' : 'Choose an item'}</option>
              {#each options as option (option.id)}
                <option value={option.id} disabled={used.has(option.id) && option.id !== current}>
                  {option.label}
                </option>
              {/each}
            </Select>
          </dd>
        {/if}
      </div>
    {/each}
  </dl>
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='assignment'] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    margin-block: var(--smrt-spacing-2, 0.5rem);
  }
  dd {
    margin: 0;
  }
}

@layer smrt.theme {
}

</style>
