# Conversation actions on MCP, CLI and WebMCP (#6048)

| Operation | Route | MCP / WebMCP tool | CLI |
|---|---|---|---|
| list | `GET threads` | `assistant_conversations_list` | `assistant list` |
| create | `POST threads` | `assistant_conversations_create` | `assistant new` |
| read | `GET threads/:id/messages` | `assistant_conversations_read` | `assistant read` |
| send | `POST threads/:id/messages` | `assistant_conversations_send` | `assistant send` |

## Mounting

- Server: pass the routes REST already mounts, so `sessionKey`, `agentId`,
  tools and approvals match and a person sees one set of conversations.
- `caller(context)` returns `{ principal, locals? }` from the host's records.
  `principal.permissions` is required and is the ceiling of the credential the
  call came with; the assistant's tools never exceed it. `userId` and
  `tenantId` must equal the context's, and only user actors are accepted.
- MCP: `surface.mcpTools({ context })` with `surface.toolScopes()`
  (`assistant.use`). CLI: `parseOperationCommand` then `surface.invoke`.
- Call inside the same tenant and database context a browser request gets.
  `allowedTools`, `extraTools` and similar hooks see a synthetic request with
  the caller's `locals` and no cookies or headers.
- WebMCP: mount `AssistantConversationTools` with the dock's transport.

## Rules

- `asPrincipal` serves only the two conversation routes and caps `permissions`
  at the person's current grants. It is for server code that has authenticated the person. Never
  build its principal from request input.
- Inside an RLS request transaction with `runtime`, a turn waits for the
  request to end, so `send` answers `{ status: 'pending' }`; read later. A
  one-shot process that exits at once may never run that turn.
## One running turn per thread

- A send (any surface) while the thread's turn runs gets 409
  `turn_in_progress` (`conflict` on MCP/CLI) and stores nothing. Repeating a
  `clientRequestId` still gets its stored answer. A turn waiting on the
  browser does not block; one older than `abandonedTurnMs` counts as dead.
- Atomic within one process. Across processes it rests on stored state: two
  sends arriving at the same instant on two processes can both run, and under
  an RLS request transaction a send is unseen elsewhere until it commits.
  Resume and workflow passes are not checked.

## Limits

- A send runs under the mounted routes' `turnBudget`, `maxTurnTokens`,
  `maxTurnMs`, `maxSteps`, `maxTokens` and `requestTimeoutMs`, pending or not.
  Pass them: only `maxSteps` (8) has a default.
- Nothing limits how many sends, conversations or parallel turns across
  conversations one person starts.

## Other rules

- The dock never offers `assistant_conversations_*` page tools to its own model.
- Not offered: approval decisions (a person only), resume of browser tool calls,
  stop, attachments, models, workflow runs. There is no rename or delete.
