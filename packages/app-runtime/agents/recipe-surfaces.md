# Recipe surface mount

`createRecipeSurfaceMount(runtime, { surfaces, recipes })` from `./sveltekit`
(`src/sveltekit/recipe-surfaces.ts`) serves the operations recipes ship. A
package publishes a `RecipeSurfaceDefinition` (type in
`smrt-core/operation-surface`); the mount imports none of those packages.

- Publishers: `languageSettingsRecipeSurface({ catalogs })`
  (`smrt-languages/switching`) and `inferenceSettingsRecipeSurface()`
  (`smrt-inference/provider-settings`).
- Create it in a module `hooks.server.ts` imports: creation registers the
  permission slugs, and the local owner gains them at `runtime.init()`. Call
  `mount.init()` after that.
- Identity and permissions come only from the session `locals` (`rest`,
  `allowed`, `invoke`, `language`) or the principal passed to `mcp` / `cli`,
  whose `permissions` must already be capped to its credential. `rest` refuses
  a cross-origin write.
- `mcp(principal)` returns tools and scopes for a verified request. Each call
  must retain that principal's actor, kind and tenant and hold the required
  credential scope. Hosts build the tools after authentication. Template
  `/mcp` and the app CLI's network discovery still need #6050.
- `inference.settings` keeps one resolver over the database it saw first and
  registers it process-wide. Hosts that bind a database per request
  (`database-rls`, `session.postgresRls`) are not covered: mount that surface
  yourself.
