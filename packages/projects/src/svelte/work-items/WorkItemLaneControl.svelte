<script lang="ts">
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy } from 'svelte';
import type {
  WorkItemLaneSummary,
  WorkItemSurfaceClient,
} from '../../work-item-surface/operations.js';

export interface Props {
  /** The mounted client that reads the allowed lanes and sends the move. */
  client: Pick<WorkItemSurfaceClient, 'lanes' | 'move'>;
  /** The canonical ID of the work item to move. */
  workItemId: string;
  /** The displayed item version. Defaults to the version the lanes read returns. */
  expectedVersion?: number;
  /** The caller's live claim, which moving a claimed item must present. */
  fence?: { generation: number; version: number } | null;
  /** Offer one large button for the best next lane. False lists every lane equally. */
  emphasize?: boolean;
  /** Runs with the destination lane ID after the move succeeds. */
  onmoved?: (laneId: string) => void;
  /** Localized copy. `{lane}` in `moveTo` is replaced with the lane name. */
  labels?: {
    moveTo: string;
    moving: string;
    others: string;
    another: string;
    denied: string;
  };
}

let {
  client,
  workItemId,
  expectedVersion,
  fence = null,
  emphasize = true,
  onmoved,
  labels = {
    moveTo: 'Move to {lane}',
    moving: 'Moving…',
    others: 'Other lanes',
    another: 'Move to another lane',
    denied: 'Could not move this item.',
  },
}: Props = $props();

let active = true;
onDestroy(() => {
  active = false;
});

let moves = $state.raw<WorkItemLaneSummary[]>([]);
let loadedVersion = $state<number | null>(null);
let pending = $state<string | null>(null);
let denied = $state(false);
let reload = $state(0);

$effect(() => {
  const reader = client;
  const id = workItemId;
  void reload;
  let current = true;
  void Promise.resolve()
    .then(() => reader.lanes({ workItemId: id }))
    .then(
      (result) => {
        if (!current) return;
        moves = result.moves;
        loadedVersion = result.version;
      },
      () => {
        if (!current) return;
        moves = [];
        loadedVersion = null;
      },
    );
  return () => {
    current = false;
  };
});

$effect(() => {
  void client;
  void workItemId;
  pending = null;
  denied = false;
});

// Never lead with a terminal lane: closing out is a deliberate choice.
const primary = $derived.by(() => {
  if (!emphasize) return undefined;
  const open = moves.filter((lane) => !lane.terminal);
  return (
    open.find((lane) => lane.name.trim().toLowerCase() === 'ready') ??
    open.find((lane) => lane.claimable) ??
    open[0]
  );
});
const others = $derived(moves.filter((lane) => lane.id !== primary?.id));
const text = (lane: WorkItemLaneSummary) =>
  labels.moveTo.replace('{lane}', lane.name);

async function move(lane: WorkItemLaneSummary) {
  const version = expectedVersion ?? loadedVersion;
  if (pending !== null || version === null) return;
  const id = workItemId;
  const mover = client;
  const held = fence;
  const isCurrent = () => active && workItemId === id && client === mover;
  pending = lane.id;
  denied = false;
  try {
    await mover.move({
      workItemId: id,
      expectedVersion: version,
      laneId: lane.id,
      ...(held && {
        claimGeneration: held.generation,
        claimVersion: held.version,
      }),
    });
  } catch {
    if (isCurrent()) {
      pending = null;
      denied = true;
    }
    return;
  }
  if (!isCurrent()) return;
  pending = null;
  reload += 1;
  onmoved?.(lane.id);
}
</script>

{#if moves.length}
<div class="smrt-work-item-lane-control__root" data-smrt-component="WorkItemLaneControl">
  {#if primary}
    <Button type="button" variant="primary" size="lg" density="touch" labelWhitespace="trim"
      class="smrt-work-item-lane-control__target"
      disabled={pending !== null} aria-busy={pending === primary.id}
      onclick={() => move(primary)}
    >
      {pending === primary.id ? labels.moving : text(primary)}
    </Button>
  {/if}
  {#if others.length}
    <details open={!primary}>
      <summary>{primary ? labels.others : labels.another}</summary>
      <div role="group" aria-label={primary ? labels.others : labels.another}>
        {#each others as lane (lane.id)}
          <Button type="button" variant="secondary" density="touch" labelWhitespace="trim"
            class="smrt-work-item-lane-control__target"
            disabled={pending !== null} aria-busy={pending === lane.id}
            onclick={() => move(lane)}
          >
            {pending === lane.id ? labels.moving : text(lane)}
          </Button>
        {/each}
      </div>
    </details>
  {/if}
  {#if denied}
    <p role="alert">{labels.denied}</p>
  {/if}
</div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-work-item-lane-control__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    justify-items: start;
    --smrt-work-item-lane-target-min: max(44px, 2.75rem, var(--smrt-touch-target-min, 0rem));
  }
  .smrt-work-item-lane-control__root :global(.smrt-work-item-lane-control__target) {
    min-block-size: var(--smrt-work-item-lane-target-min);
    min-inline-size: var(--smrt-work-item-lane-target-min);
    padding-inline: var(--smrt-spacing-3);
  }
  summary {
    cursor: pointer;
    display: flex;
    align-items: center;
    min-block-size: var(--smrt-work-item-lane-target-min);
  }
  details > div {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
}
</style>
