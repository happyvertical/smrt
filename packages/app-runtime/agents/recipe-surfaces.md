# Recipe surface mount

`createRecipeSurfaceMount(runtime, { surfaces, recipes })` from `./sveltekit`
(`src/sveltekit/recipe-surfaces.ts`) serves the operations recipes ship. A
package publishes a `RecipeSurfaceDefinition` (type in
`smrt-core/operation-surface`); the mount imports none of those packages.

- Publishers: `languageSettingsRecipeSurface({ catalogs })`
  (`smrt-languages/switching`) and `inferenceSettingsRecipeSurface()`
  (`smrt-inference/provider-settings`), and `runtimeReportsRecipeSurface()`
  (`smrt-reports`) for running saved reports.
- Create it in a module `hooks.server.ts` imports: creation registers the
  permission slugs, and the local owner gains them at `runtime.init()`. Call
  `mount.init()` after that.
- Identity and permissions come only from the session `locals` (`rest`,
  `allowed`, `invoke`, `language`) or the principal passed to `mcp` / `cli`,
  whose `permissions` must already be capped to its credential. `rest` refuses
  a cross-origin write.
- `mcp()` returns tools and scopes; mounting them stays the host's decision.
- `inference.settings` keeps one resolver over the database it saw first and
  registers it process-wide. Hosts that bind a database per request
  (`database-rls`, `session.postgresRls`) are not covered: mount that surface
  yourself.

For a tenant-owned cookbook, mount statically loaded `providers` and an
`approvalFor(tenantId)` reader. Each approved entry holds the package, recipe,
offer, contract identity and contract version, and the allowed operation names. The
tenant comes from the authenticated principal. The current approval must
match the installed contract and can narrow its operation list. The principal
still needs each operation's permission. A retained MCP handle rechecks the
approval before it runs.

The installed package release version is evidence attached to the existing
`around` hook. It is independent of the contract version stored in the
definition. The host owns persistence of operation receipts, the cookbook,
and approvals. In this mode the mount has no tenant at startup. A provider
that needs resources must be able to construct its surface when the first
approved request arrives. Its permissions getter describes that caller's
effective snapshot and is absent for an unauthenticated caller.

## Compound operations

Hosts with their own request handling can import `createRecipeTransactionHost`
and `recipeTransactionDelegations` from `@happyvertical/smrt-app-runtime/recipe-transactions`.
The SvelteKit mount uses the same coordinator. Supply the authenticated tenant,
the installed providers, and callbacks for the source permission check and
participant invocation. Both callbacks receive the open transaction.

An approved recipe surface can forward the core `runScoped` hook and call
`host.transaction(async scope => …)` from its operation body. Use
`scope.database` for the source business writes and await each
`scope.invoke(bindingId, interfaceOperation, input)` call. The package picks
the binding and operation names from its own recipe. A capability that
requires the transaction refuses when the host method is absent.

The mount requires `compositionFor(tenantId, transaction)` and the exact
installed registry object as each provider's `registration`. Load the active
recipe definitions, their approved relationship selections, and the approved delegations
for each source operation. Pass `relationships.activeRecipes` to the coordinator.
The SvelteKit mount also accepts `catalog.recipes` and `cookbook.recipes` and
selects the active definitions by id. Use `recipeTransactionDelegations(plan)` to derive
the available transaction choices from verified events, effects, published
source operations, and the selected binding. Persist the owner-approved
subset, including each event, effect, and phase. The native resolver checks the installed package
contracts and any enabled legacy effects again inside the transaction.
`approvalFor` receives that same handle for the source grant check. A sibling
needs the caller's held operation permission and a matching delegation. The
delegation grants no direct route. Both factories are scoped to that call, and
the participant runs through its regular authenticated `OperationSurface`.

Return or await the transaction from the source operation. A sibling error
rolls back the source writes even when the package catches the error. Run
siblings sequentially. Siblings cannot start a compound operation, and the
transaction port expires when the package callback finishes. The existing
`around` hook still receives redacted calls for audit. It has no role in
transaction ownership or durable replay receipts.

Native providers can share path prefixes and CLI groups when the complete
route or command differs. Duplicate complete REST, CLI, or MCP addresses
fail at mount construction.
