# Attention Stream

`@happyvertical/smrt-attention` projects product records awaiting action for a
human or agent in one tenant. The package runs in memory and ships a shared
Svelte queue, item card and count.

## Server integration

Use `listAttentionItems(scope, sources)` in a server load, API handler or
agent execution context. Derive the `AttentionScope` tenant ID and recipient
`{ type: 'human' | 'agent', id }` from the authenticated session, or a trusted
server authorization decision when serving a delegated recipient. The source
must enforce its product's tenant membership and record-level permissions
for that request before returning any row, including authorization for the
projected `data` fields. The aggregator compares exact tenant and recipient
identifiers as a second check. A recipient match alone cannot authorize a
source record.

Each `AttentionSource<T>` has a unique source ID and an async `list(scope)`
method. Return each row's source-local ID, authoritative tenant and recipient,
display title, `pending` or `resolved` status, and the source data the UI needs.
Omit `href` when there's no link. Supported links begin with a single slash and
can include query strings or fragments. For a mixed queue, use a discriminated
union for `T` and supply a variant from each source.

Results retain source order and each source's row order. Use the opaque
`key` for list identity within the tenant and recipient. Local IDs can repeat
across sources. Duplicate source IDs or duplicate item IDs within a source
reject the whole read, as do source failures, invalid rows and scope
mismatches. An authorized source with no visible records returns an empty
array. On rejection, log the error and its cause on the server and show the
host's unavailable state. Reserve the empty state for a successful read that
returned no items.

### Example: assigned reviews

Call `loadReviewAttention` from a server load after authentication and tenant
membership checks. Pass the session's active tenant and user IDs and supply
your existing product service as `reviews`. Its query selects pending reviews
assigned to that user in the tenant, and `canRead` checks permission for each
record and its displayed fields. Send the returned `items` to the Svelte
component as a prop.

```ts
import {
  type AttentionScope,
  type AttentionSource,
  type AttentionSourceItem,
  listAttentionItems,
} from '@happyvertical/smrt-attention';

type Session = { tenantId: string; userId: string };
type Review = {
  id: string;
  tenantId: string;
  assigneeId: string;
  title: string;
  summary: string;
};
type ReviewData = { summary: string };
type ReviewService = {
  listPendingAssignedTo(session: Session): Promise<readonly Review[]>;
  canRead(session: Session, review: Review): Promise<boolean>;
};

export async function loadReviewAttention(
  session: Session,
  reviews: ReviewService,
) {
  const scope: AttentionScope = {
    tenantId: session.tenantId,
    recipient: { type: 'human', id: session.userId },
  };
  const source: AttentionSource<ReviewData> = {
    id: 'reviews',
    async list(scope) {
      const items: AttentionSourceItem<ReviewData>[] = [];
      for (const review of await reviews.listPendingAssignedTo(session)) {
        if (
          review.tenantId !== scope.tenantId ||
          review.assigneeId !== scope.recipient.id
        ) {
          throw new Error('Review assignment does not match the requested scope');
        }
        if (!(await reviews.canRead(session, review))) continue;

        items.push({
          id: review.id,
          tenantId: review.tenantId,
          recipient: { type: 'human', id: review.assigneeId },
          title: review.title,
          status: 'pending',
          href: `/reviews/detail?id=${encodeURIComponent(review.id)}`,
          data: { summary: review.summary },
        });
      }
      return items;
    },
  };

  return listAttentionItems(scope, [source]);
}
```

## Svelte integration

Import `AttentionQueue`, `AttentionItemCard` and `AttentionCount` from
`@happyvertical/smrt-attention/svelte`. Svelte 5 is required by this entry point.
Pass the projected `items` and an `item` snippet that receives one typed
`AttentionItem<T>`. Supply an optional `label` for the list and an optional
`empty` snippet for the host's localized empty state. The card accepts `item`
and renders its title, optional link and optional child snippet. For an unsafe
link supplied directly to the card, it renders the title as plain text. The
count displays the host-provided `count`. In this example, every item is pending,
so the count is the length of the list.

```svelte
<script lang="ts">
  import type { AttentionItem } from '@happyvertical/smrt-attention';
  import {
    AttentionCount,
    AttentionItemCard,
    AttentionQueue,
  } from '@happyvertical/smrt-attention/svelte';

  let { items }: { items: AttentionItem<{ summary: string }>[] } = $props();
</script>

<p>Pending reviews: <AttentionCount count={items.length} /></p>
<AttentionQueue {items} label="Pending reviews">
  {#snippet item(review)}
    <AttentionItemCard item={review}>
      <p>{review.data.summary}</p>
    </AttentionItemCard>
  {/snippet}
  {#snippet empty()}
    <p>No reviews awaiting your attention.</p>
  {/snippet}
</AttentionQueue>
```

The card links to the product's review page. Use the product's existing
commands for actions such as approving a review, and check the current actor's
permissions against the record on the server each time a command runs.
