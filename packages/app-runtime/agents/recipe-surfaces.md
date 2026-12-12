# Recipe surface mount

`createRecipeSurfaceMount(runtime, { surfaces, recipes })` from `./sveltekit`
(`src/sveltekit/recipe-surfaces.ts`) serves the operations recipes ship. A
package publishes a `RecipeSurfaceDefinition` (type in
`smrt-core/operation-surface`); the mount imports none of those packages.

- Publishers: `languageSettingsRecipeSurface({ catalogs })`
  (`smrt-languages/switching`) and
  `inferenceSettingsRecipeSurface({ resolver, allowedBaseUrls })`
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
- The inference host owns process-wide routing. Install it once with the
  operator endpoint policy and pass its `userResolver()` to the recipe.
  The mount uses that resolver for settings operations without registering
  inference routing. See [inference settings](../../inference/agents/settings.md).
- A settings page load passes `await mount.allowed(locals)` to the browser.
  For each recipe panel, derive `host.can(operation)` from its allowed names.
  The server checks authority again for every operation.
