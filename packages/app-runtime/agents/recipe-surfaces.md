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
