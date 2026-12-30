<script lang="ts">
import type { ActivityItem } from '@happyvertical/smrt-education/activity';
import { Button } from '@happyvertical/smrt-ui/ui';
import { tick } from 'svelte';

let {
  items,
  ids = [],
  disabled = false,
  review = false,
  onchange,
}: {
  items: ActivityItem[];
  ids?: string[];
  disabled?: boolean;
  review?: boolean;
  onchange: (ids: string[]) => void;
} = $props();

const options = $derived(new Map(items.map((item) => [item.id, item])));
const ordered = $derived(
  ids.flatMap((id) => {
    const item = options.get(id);
    return item ? [item] : [];
  }),
);

function toggle(id: string) {
  onchange(
    ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
  );
}

async function move(from: number, to: number, button: HTMLButtonElement) {
  if (to < 0 || to >= ids.length) return;
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  onchange(next);
  await tick();
  if (button.isConnected) button.focus();
}
</script>

<fieldset>
  <legend>Item order</legend>
  {#if !review}
    <div data-smrt-part="tiles">
      {#each items as item (item.id)}
        {@const selected = ids.includes(item.id)}
        <Button
          variant={selected ? 'primary' : 'secondary'}
          density="touch"
          aria-pressed={selected}
          {disabled}
          onclick={() => toggle(item.id)}
        >{item.label}</Button>
      {/each}
    </div>
  {/if}
  {#if ordered.length}
    <ol data-smrt-part="sequence">
      {#each ordered as item, index (item.id)}
        <li>
          <div data-smrt-part="sequence-row">
            <span>{item.label}</span>
            {#if !review}
              <div data-smrt-part="move">
                <Button
                  variant="secondary"
                  density="touch"
                  aria-label={`Move ${item.label} at position ${index + 1} earlier`}
                  aria-disabled={index === 0}
                  {disabled}
                  onclick={(event) => move(index, index - 1, event.currentTarget)}
                >Earlier</Button>
                <Button
                  variant="secondary"
                  density="touch"
                  aria-label={`Move ${item.label} at position ${index + 1} later`}
                  aria-disabled={index === ordered.length - 1}
                  {disabled}
                  onclick={(event) => move(index, index + 1, event.currentTarget)}
                >Later</Button>
              </div>
            {/if}
          </div>
        </li>
      {/each}
    </ol>
  {:else}
    <p>No items placed</p>
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='tiles'],
  [data-smrt-part='move'] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='sequence'] li {
    margin-block: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='sequence-row'] {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
}

@layer smrt.theme {
  :global([data-smrt-part='move'] [aria-disabled='true']) {
    opacity: 0.65;
  }
}

</style>
