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

## Subject reference and recipient state

Sources may set optional `kind` (a lowercase token such as `work-item`),
`projectId` and `subjectId` on an item so consumers can resolve what it is
about without reading `data`. `subjectId` requires `kind`, may be any non-blank
string (including `:`), and the durable wire format is unchanged.

`applyAttentionRecipientStates(items, states)` returns items annotated with
`recipientState: 'skipped'` for each `{ sourceId, itemId, state }` entry. It is
pure: the package stores nothing. Keep the state table in the host app, load it
for the same tenant and recipient, and apply it after `listAttentionItems`.
`AttentionStatus` is unchanged.

## Durable Attention v2 feed

Use the package root in Node or in a browser to share the Durable Attention
contract. Products expose the feed at `/api/attention/v2` with the OAuth scope
`attention.read`. Producers and consumers enforce the 1 MiB
`DURABLE_ATTENTION_MAX_FEED_BYTES` limit on the encoded response. The decoded
JSON has three fields.

| Field | Contents |
| --- | --- |
| `authority` | `subject`, `grantId`, and `expiresAt` as a UTC ISO timestamp with three millisecond digits |
| `company` | `id` and display `name` |
| `items` | At most 500 pending rows with `sourceId`, `id`, `title`, and `href`. Project items also include both `projectId` and `projectName`. |

Source IDs start with a lowercase ASCII letter or digit and contain up to 64
lowercase ASCII letters, digits, periods, underscores, or hyphens. Other IDs
start with an ASCII letter or digit and contain up to 128 ASCII letters,
digits, periods, underscores, tildes, or hyphens. Names and titles must contain
non-whitespace text and are limited to 512 and 1,024 UTF-16 code units,
respectively. An action destination must be unique across all sources in a
single feed. The same item ID may appear in a different project or once in
the company-level queue because those addresses are distinct.

An opted-in producer can include any of these optional item fields.

| Field | Value |
| --- | --- |
| `externalProjectRef` | A destination reference with `product`, `tenantId`, `projectId`, and optional `projectTypeKey`. Product and type keys follow the source ID alphabet and bounds. Tenant and project IDs follow the native ID format. |
| `kind` | A product-defined key following the source ID alphabet and bounds |
| `raisedAt`, `dueAt` | UTC ISO timestamps with three millisecond digits |
| `urgency` | `low`, `normal`, `high`, or `critical` |

`parseExternalProjectRef` and `externalProjectRefSchema` share the closed
reference schema. An unknown destination type key is valid. Before grouping
by this hint, the consumer must verify its destination product and active
tenant, then check that the current viewer can independently read the named
project. Use company-level or product-level grouping when any check fails.

Consumers call `parseDurableAttentionFeed(decodedJson, { origin })` with the
canonical HTTPS origin from trusted issuer configuration. The parser rejects
the entire feed with a `TypeError` if its shape, field bounds, row identity, or
action links are invalid. Configure the same `actionPathPrefix` on both ends
when a product uses a route other than `/app/attention/open`. The prefix is a
leading slash followed by one or more slash-separated ID segments, up to 256
characters including the leading slash. The same-origin action URL appends
`/<companyId>/<projectId>/<id>` for a project item or `/<companyId>/<id>` for
a projectless item. Both forms exclude query strings and fragments.

Use `durableAttentionActionHref(config, coordinates)` to construct the URL and
`parseDurableAttentionActionHref(href, config)` to recover its native IDs.
The action parser accepts projectless paths only with `allowProjectless: true`
in its config. Set that option in a handler that authorizes projectless
items independently. Both helpers return `null` for an invalid value. The feed parser validates the
expiry format. The consumer must verify the connection and check that it is
still live. The host authorizes the current actor against the native company,
item, and project when present on every action request.

The updated parser accepts the legacy and extended item shapes and rejects
unknown fields in either. Deploy it in the pinned consumer and mount the
producer's projectless action handler before enabling the extended shape.
Earlier consumers reject the full feed when new fields or projectless items
appear.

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
