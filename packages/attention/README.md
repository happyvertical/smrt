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
`key` for list identity within the tenant and recipient. Local IDs can repeat across sources. Duplicate source
IDs or duplicate item IDs within a source reject the whole read, as do source
failures, invalid rows and scope mismatches. An authorized source with no
visible records returns an empty array. Handle failures at the host boundary
and log the underlying cause on the server.

## Svelte integration

Import `AttentionQueue`, `AttentionItemCard` and `AttentionCount` from
`@happyvertical/smrt-attention/svelte`. Svelte 5 is required by this entry point.
Pass the projected `items` and an `item` snippet that receives one typed
`AttentionItem<T>`. Supply an optional `label` for the list and an optional
`empty` snippet for the host’s localized empty state. The card accepts `item` and renders its title, optional link
and optional child snippet. For an unsafe link supplied directly to the card,
it renders the title as plain text. The count displays the host-provided `count`.

Use the source's existing commands and ordinary host server authorization
for item actions. The package provides the read projection and display
components.
