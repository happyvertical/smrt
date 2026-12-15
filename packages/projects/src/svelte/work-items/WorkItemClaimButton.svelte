<script lang="ts">
import { onDestroy } from 'svelte';
import type { WorkItemSurfaceClient } from '../../work-item-surface/operations.js';

export interface Props {
  client: Pick<WorkItemSurfaceClient, 'claim'>;
  workItemId: string;
  expectedVersion: number;
  onclaimed?: (workItemId: string) => void;
  labels?: { claim: string; claiming: string; claimed: string; denied: string };
}

let {
  client,
  workItemId,
  expectedVersion,
  onclaimed,
  labels = {
    claim: 'Claim',
    claiming: 'Claiming…',
    claimed: 'Claimed',
    denied: 'Could not claim this item.',
  },
}: Props = $props();

let active = true;
onDestroy(() => {
  active = false;
});

let state = $state<'ready' | 'pending' | 'claimed' | 'denied'>('ready');

$effect(() => {
  void client;
  void workItemId;
  void expectedVersion;
  state = 'ready';
});

async function claim() {
  if (state === 'pending' || state === 'claimed') return;
  const id = workItemId;
  const version = expectedVersion;
  const claimant = client;
  const isCurrent = () =>
    active &&
    workItemId === id &&
    expectedVersion === version &&
    client === claimant;
  state = 'pending';
  try {
    await claimant.claim({ workItemId: id, expectedVersion: version });
  } catch {
    if (isCurrent()) state = 'denied';
    return;
  }
  if (!isCurrent()) return;
  state = 'claimed';
  onclaimed?.(id);
}
</script>

<div data-smrt-component="WorkItemClaimButton">
<button type="button" disabled={state === 'pending' || state === 'claimed'}
  aria-busy={state === 'pending'} onclick={claim}
>
  {state === 'pending' ? labels.claiming : state === 'claimed' ? labels.claimed : labels.claim}
</button>
{#if state === 'denied'}
  <p role="alert">{labels.denied}</p>
{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  button {
    min-block-size: max(2.75rem, var(--smrt-touch-target-min, 2.75rem));
    min-inline-size: max(2.75rem, var(--smrt-touch-target-min, 2.75rem));
    padding-inline: var(--smrt-spacing-3);
  }
}
</style>
