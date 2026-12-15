<script lang="ts">
import type {
  WorkItemQueueEntry,
  WorkItemSurfaceClient,
} from '../../work-item-surface/operations.js';
import WorkItemClaimButton from './WorkItemClaimButton.svelte';

export interface Props {
  /** The mounted client that loads eligible work and submits claims. */
  client: Pick<WorkItemSurfaceClient, 'list' | 'claim'>;
  /** Restricts the queue to a single project when supplied. */
  projectId?: string;
  /** Change to reload after a successful action on another surface. */
  revision?: number;
  /** Runs with the work item ID after a successful queue claim. */
  onchange?: (workItemId: string) => void;
  /** Localized copy for queue status and its claim buttons. */
  labels?: {
    loading: string;
    empty: string;
    unavailable: string;
    claimed: string;
    button: {
      claim: string;
      claiming: string;
      claimed: string;
      denied: string;
    };
  };
}

let {
  client,
  projectId,
  revision,
  onchange,
  labels = {
    loading: 'Loading work items…',
    empty: 'No work items are available to claim.',
    unavailable: 'Could not load work items.',
    claimed: 'Work item claimed.',
    button: {
      claim: 'Claim',
      claiming: 'Claiming…',
      claimed: 'Claimed',
      denied: 'Could not claim this item.',
    },
  },
}: Props = $props();

let rows = $state.raw<WorkItemQueueEntry[]>([]);
let busy = $state(true);
let unavailable = $state(false);
let claimed = $state(false);

$effect(() => {
  const currentClient = client;
  const filter = projectId;
  void revision;
  let active = true;
  rows = [];
  busy = true;
  unavailable = false;
  claimed = false;
  void Promise.resolve()
    .then(() => currentClient.list({ projectId: filter }))
    .then(
      (result) => {
        if (!active) return;
        rows = result.items;
        busy = false;
      },
      () => {
        if (!active) return;
        busy = false;
        unavailable = true;
      },
    );
  return () => {
    active = false;
  };
});

function onclaimed(id: string) {
  rows = rows.filter((item) => item.id !== id);
  claimed = true;
  onchange?.(id);
}

function localHref(href: string): string | undefined {
  const base = 'https://work-items.invalid';
  if (
    href.startsWith('/') &&
    !href.startsWith('//') &&
    URL.canParse(href, base) &&
    new URL(href, base).origin === base
  )
    return href;
}
</script>

<div data-smrt-component="WorkItemQueue">
{#if claimed}<p role="status">{labels.claimed}</p>{/if}
{#if busy}
  <p role="status">{labels.loading}</p>
{:else if unavailable}
  <p role="alert">{labels.unavailable}</p>
{:else if !rows.length}
  <p>{labels.empty}</p>
{:else}
  <ul>
    {#each rows as item (item.id)}
      {@const href = localHref(item.href)}
      <li>
        <div>
          {#if href}
            <a {href}>{item.title}</a>
          {:else}
            <span>{item.title}</span>
          {/if}
          {#if item.neededBy}
            <time datetime={item.neededBy}>{new Date(item.neededBy).toLocaleString()}</time>
          {/if}
        </div>
        {#key item.version}
          <WorkItemClaimButton
            {client}
            workItemId={item.id}
            expectedVersion={item.version}
            labels={labels.button}
            {onclaimed}
          />
        {/key}
      </li>
    {/each}
  </ul>
{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  ul { list-style: none; padding-inline-start: 0; margin-block: 0; }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--smrt-spacing-3);
    padding-block: var(--smrt-spacing-2);
  }
  a { display: inline-flex; align-items: center; min-block-size: max(2.75rem, var(--smrt-touch-target-min, 2.75rem)); }
  li > div { overflow-wrap: anywhere; }
  time { display: block; }
}
</style>
