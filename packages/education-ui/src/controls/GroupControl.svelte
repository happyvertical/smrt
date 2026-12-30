<script lang="ts">
import type {
  ActivityGroup,
  ActivityItem,
  ActivityLocatedItem,
} from '@happyvertical/smrt-education/activity';
import { Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type Snippet, tick } from 'svelte';
import { L } from '../i18n/control-messages.js';
import SpatialBoard from './SpatialBoard.svelte';

const { t } = useI18n();

let {
  items,
  groups,
  placements = {},
  bundles = false,
  spatial,
  renderFigure,
  disabled = false,
  review = false,
  onchange,
}: {
  items: ActivityItem[];
  groups: (ActivityGroup & Pick<ActivityLocatedItem, 'point'>)[];
  placements?: Record<string, string>;
  bundles?: boolean;
  spatial?: 'shapes' | 'labels';
  renderFigure?: Snippet;
  disabled?: boolean;
  review?: boolean;
  onchange: (placements: Record<string, string>) => void;
} = $props();

const fieldId = $props.id();
let selected = $state<string | null>(null);
let movement = $state<{
  item: string;
  destination?: { name: string; count: number };
} | null>(null);
let activeId = $derived(
  items.some((item) => item.id === selected) ? selected : null,
);
const active = $derived(items.find((item) => item.id === activeId));
const assigned = $derived(new Map(Object.entries(placements)));
const pools = $derived.by(() => {
  const next = new Map<string, ActivityItem[]>();
  for (const item of items) {
    const key = assigned.get(item.id) ?? '';
    const pool = next.get(key);
    if (pool) pool.push(item);
    else next.set(key, [item]);
  }
  return next;
});
const unplaced = $derived(pools.get('') ?? []);
const label = $derived(
  spatial === 'shapes'
    ? t(L['education-ui.controls.group.place_shapes'])
    : spatial === 'labels'
      ? t(L['education-ui.controls.group.place_labels'])
      : t(L['education-ui.controls.group.place_items']),
);

const placementStatus = $derived.by(() => {
  if (!movement) return t(L['education-ui.controls.group.instructions']);
  const { item, destination } = movement;
  return destination
    ? t(L['education-ui.controls.group.moved_to_group'], {
        item,
        group: destination.name,
        count: destination.count,
      })
    : t(L['education-ui.controls.group.moved_to_unplaced'], { item });
});

function isFull(group: ActivityGroup, count: number, itemId?: string) {
  return (
    group.capacity !== undefined &&
    count >= group.capacity &&
    assigned.get(itemId ?? '') !== group.id
  );
}

function place(itemId: string, groupId: string) {
  const next = new Map(assigned);
  if (groupId) next.set(itemId, groupId);
  else next.delete(itemId);
  onchange(Object.fromEntries(next));
}

async function move(groupId: string, button: HTMLButtonElement) {
  if (!activeId) return;
  const itemId = activeId;
  const group = groups.find((candidate) => candidate.id === groupId);
  if (group && isFull(group, pools.get(groupId)?.length ?? 0, itemId)) return;
  if (active) {
    movement = {
      item: active.label,
      destination: group
        ? {
            name: group.label,
            count: (pools.get(groupId)?.length ?? 0) + 1,
          }
        : undefined,
    };
  }
  place(itemId, groupId);
  selected = null;
  await tick();
  if (button.isConnected) button.focus();
}
</script>

{#snippet tile(item: ActivityItem)}
  {#if review}
    <span>{item.label}</span>
  {:else}
    <Button
      density="touch"
      variant={activeId === item.id ? 'primary' : 'secondary'}
      aria-pressed={activeId === item.id}
      {disabled}
      fullWidth
      onclick={() => {
        movement = null;
        selected = activeId === item.id ? null : item.id;
      }}
    >{item.label}</Button>
  {/if}
{/snippet}

<fieldset>
  <legend>{label}</legend>
  {#if !review}
    <p aria-live="polite" data-smrt-part="placement-instruction">
      {active ? t(L['education-ui.controls.group.item_selected'], { item: active.label }) : placementStatus}
    </p>
  {/if}
  {#if spatial}
    <SpatialBoard
      items={groups}
      label={spatial === 'shapes' ? t(L['education-ui.controls.group.shape_positions']) : t(L['education-ui.controls.group.diagram_positions'])}
      keyLabel={spatial === 'shapes'
        ? t(L['education-ui.controls.group.shape_positions_key'])
        : t(L['education-ui.controls.group.diagram_positions_key'])}
      {renderFigure}
      {review}
      {disabled}
      actionName={(item, index) => t(L['education-ui.controls.group.marker'], { index, group: item.label })}
      isActive={(item) => Boolean(pools.get(item.id)?.length)}
      currentLabel={(item) => pools.get(item.id)?.[0]?.label}
      isUnavailable={(item) => !activeId || assigned.get(activeId) === item.id || Boolean(pools.get(item.id)?.length)}
      onpick={(item, button) => move(item.id, button)}
    />
  {/if}
  <div data-smrt-part="placement-board">
    <div data-smrt-part="unplaced">
      <p data-smrt-part="group-label"><strong>{t(L['education-ui.controls.group.unplaced_count'], { count: unplaced.length })}</strong></p>
      {#if unplaced.length}
        <ul data-smrt-part="pieces">
          {#each unplaced as item (item.id)}
            <li data-smrt-part="piece" data-piece-id={item.id} data-read-only={review}>{@render tile(item)}</li>
          {/each}
        </ul>
      {:else}
        <p>{t(L['education-ui.controls.group.none'])}</p>
      {/if}
      {#if !review}
        <Button
          variant="secondary"
          density="touch"
          aria-disabled={!activeId || !assigned.has(activeId)}
          {disabled}
          onclick={(event) => {
            if (activeId && assigned.has(activeId)) void move('', event.currentTarget);
          }}
        >{t(L['education-ui.controls.group.move_to_unplaced'])}</Button>
      {/if}
    </div>
    {#each groups as group (group.id)}
      {@const placed = pools.get(group.id) ?? []}
      {@const frame = (bundles && group.capacity === 10) || (spatial && group.capacity === 1)}
      <div data-smrt-part="group">
        <p data-smrt-part="group-label"><strong>{group.capacity === undefined
          ? t(L['education-ui.controls.group.count'], { group: group.label, count: placed.length })
          : t(L['education-ui.controls.group.count_with_capacity'], { group: group.label, count: placed.length, capacity: group.capacity })}</strong></p>
        {#if placed.length || frame}
          <ul data-smrt-part={bundles && frame ? 'ten-frame' : 'pieces'}>
            {#each placed as item (item.id)}
              <li data-smrt-part="piece" data-piece-id={item.id} data-read-only={review}>{@render tile(item)}</li>
            {/each}
            {#if frame}
              {#each Array.from({ length: (group.capacity ?? 0) - placed.length }) as _, index (index)}
                <li aria-hidden="true" data-smrt-part="empty-slot"></li>
              {/each}
            {/if}
          </ul>
          {#if !placed.length}<p>{t(L['education-ui.controls.group.empty'])}</p>{/if}
        {:else}
          <p>{t(L['education-ui.controls.group.empty'])}</p>
        {/if}
        {#if !review}
          <Button
            variant="secondary"
            density="touch"
            aria-disabled={!activeId || assigned.get(activeId) === group.id || isFull(group, placed.length, activeId)}
            {disabled}
            onclick={(event) => {
              if (activeId && assigned.get(activeId) !== group.id) void move(group.id, event.currentTarget);
            }}
          >{t(L['education-ui.controls.placeIn'], { group: group.label })}</Button>
        {/if}
      </div>
    {/each}
  </div>
  {#if !review}
    <details>
      <summary>{t(L['education-ui.controls.group.use_menus'])}</summary>
      {#each items as item, index (item.id)}
        <div data-smrt-part="placement-menu">
          <label for={`${fieldId}-${index}`}>{item.label}</label>
          <Select
            id={`${fieldId}-${index}`}
            density="touch"
            interaction={false}
            value={assigned.get(item.id) ?? ''}
            {disabled}
            onchange={(event) => place(item.id, event.currentTarget.value)}
          >
            <option value="">{t(L['education-ui.controls.group.unplaced'])}</option>
            {#each groups as group (group.id)}
              <option value={group.id} disabled={isFull(group, pools.get(group.id)?.length ?? 0, item.id)}>
                {group.label}
              </option>
            {/each}
          </Select>
        </div>
      {/each}
    </details>
  {/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  fieldset {
    min-inline-size: 0;
  }
  [data-smrt-part='placement-board'] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  [data-smrt-part='group'], [data-smrt-part='unplaced'] {
    padding: var(--smrt-spacing-2, 0.5rem);
    overflow-wrap: anywhere;
  }
  [data-smrt-part='group-label'] {
    margin: 0;
  }
  [data-smrt-part='pieces'], [data-smrt-part='ten-frame'] {
    list-style: none;
    padding: 0;
    margin-block: var(--smrt-spacing-2, 0.5rem);
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='pieces'] {
    display: flex;
    flex-wrap: wrap;
  }
  [data-smrt-part='ten-frame'] {
    display: grid;
    grid-template-columns: repeat(5, minmax(2.75rem, 1fr));
    overflow-x: auto;
    padding: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='piece'][data-read-only='true'], [data-smrt-part='empty-slot'] {
    display: block;
    padding: var(--smrt-spacing-1, 0.25rem);
  }
  [data-smrt-part='empty-slot'] {
    min-block-size: 2.75rem;
  }
  details {
    margin-block-start: var(--smrt-spacing-2, 0.5rem);
  }
  summary {
    cursor: pointer;
    min-block-size: 2.75rem;
    align-content: center;
  }
  [data-smrt-part='placement-menu'] {
    margin-block: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  [data-smrt-part='group'], [data-smrt-part='unplaced'] {
    border: 0.0625rem solid currentColor;
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  [data-smrt-part='piece'][data-read-only='true'], [data-smrt-part='empty-slot'] {
    border-radius: var(--smrt-radius-sm, 0.25rem);
  }
  [data-smrt-part='piece'][data-read-only='true'] {
    border: 0.0625rem solid currentColor;
  }
  [data-smrt-part='empty-slot'] {
    border: 0.0625rem dashed currentColor;
  }
  :global([data-smrt-part='placement-board'] [aria-disabled='true']) {
    opacity: 0.65;
  }
}

</style>
