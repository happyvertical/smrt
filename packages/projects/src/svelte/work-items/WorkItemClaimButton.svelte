<script lang="ts">
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy } from 'svelte';
import type { WorkItemSurfaceClient } from '../../work-item-surface/operations.js';

export interface Props {
  /** The mounted client that sends the claim through the host session. */
  client: Pick<WorkItemSurfaceClient, 'claim'>;
  /** The canonical ID of the work item this button claims. */
  workItemId: string;
  /** The displayed work item version used to reject a stale claim. */
  expectedVersion: number;
  /** Runs with the work item ID after the claim succeeds. */
  onclaimed?: (workItemId: string) => void;
  /** Localized copy for the button states and claim denial. */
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

<div class="smrt-work-item-claim-control__root" data-smrt-component="WorkItemClaimButton">
<Button type="button" density="touch" labelWhitespace="trim" class="smrt-work-item-claim-button"
  disabled={state === 'pending' || state === 'claimed'}
  aria-busy={state === 'pending'} onclick={claim}
>
  {state === 'pending' ? labels.claiming : state === 'claimed' ? labels.claimed : labels.claim}
</Button>
{#if state === 'denied'}
  <p role="alert">{labels.denied}</p>
{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-work-item-claim-control__root > :global(.smrt-work-item-claim-button) {
    --smrt-work-item-claim-target-min: max(44px, 2.75rem, var(--smrt-touch-target-min, 0rem));
    min-block-size: var(--smrt-work-item-claim-target-min);
    min-inline-size: var(--smrt-work-item-claim-target-min);
    padding-inline: var(--smrt-spacing-3);
  }
}
</style>
