# s-m-r-t SvelteKit app

<!-- smrt:agents:begin -->
## smrt framework

- Framework reference: `.agents/smrt-framework.md`
- Intent index: `.agents/smrt-knowledge/intents/index.md`
- Data shape rules (what smrt requires of a field, how to harden a smrt class in this app): the "Data shape rules" section of the framework reference.
- Before adding infrastructure, utility or integration code, read the intent index.
- Keep product composition, policy and SDKs in the app repository. Explain why the app or its SDK cannot own a capability before proposing it upstream. Cookbooks are design-time inputs only.
- [Start here for SMRT app work](https://github.com/happyvertical/smrt/blob/main/agents/start-app.md) for new apps and UI rebuilds. For ordinary edits, follow the app’s local guidance.
- Refresh this block and the references: `smrt docs:agents`.
- Check for duplicated capability: `smrt-dev-mcp review --directory . --format summary`.
- Who may do what: `can(person, permission, tenant, { db })`; who runs this installation: `isInstallationOwner(person, { db })`, both from `@happyvertical/smrt-users`. Never decide by owner count, email, role name or `NODE_ENV`.

_Generated; edit outside the markers only. Text between them is replaced on refresh._
<!-- smrt:agents:end -->

This project uses s-m-r-t objects to generate REST routes, CLI commands, MCP
tools, WebMCP definitions, and agent/developer knowledge artifacts.

## Agent workflow

- Treat `.smrt/`, `src/routes/api/**/+server.ts`,
  `src/lib/server/smrt-register.ts`, and
  `src/lib/types/smrt-generated/` as generated.
- Regenerate them with `pnpm build` or `pnpm dev`; run `pnpm db:migrate` after
  object schema changes.
- Keep `CLAUDE.md` as the one-line `@AGENTS.md` shim.
- The root-owned `smrt.runtime.diagnostics.read` WebMCP tool calls only the
  authenticated `/api/_runtime/diagnostics` route as the page user. Keep its
  registration singular/read-only and preserve owner disposal. The route must
  authorize a direct active tenant principal before projection or probing and
  return only the schema-versioned allowlist; never expose private runtime
  objects, identity fields, paths, URLs, secrets, PII, raw errors, or logs.
- Never improvise setup internals. Run `pnpm app:install`; use individual
  `app:*` commands only for recovery or explicit operator control. They call
  `smrt app <operation>` from `@happyvertical/smrt-cli`; do not copy operator
  scripts into this app.
- Server composition (profile, storage custody, owner bootstrap, tenant
  selection, session, health, diagnostics) comes from
  `@happyvertical/smrt-app-runtime/sveltekit`, configured once in
  `src/lib/server/smrt.ts`, which holds only `runtime` and its options. Pass
  app-specific behaviour as options (`selectTenant`, `classOverrides`,
  `session`, `prepareDatabase`); do not reimplement hooks, re-add the
  `smrt-register` import (the `smrt()` plugin injects it), or export
  `getCollection` (generated routes import this module and use its
  `runtime.getCollection()`; a legacy export would win, deprecated).
  `runtime.getCollection()`/`runtime.classOptions()` are request-scoped: never
  keep their result beyond the request.
- Recover an interrupted unclaimed owner invitation with `pnpm app:stop`, then
  `pnpm app:recover`, `pnpm app:start`, and `pnpm app:open`; never print or copy
  its token. With an existing, signed-out owner the same command shows a
  single-use sign-in link on the terminal, served by the
  `/api/_runtime/owner-link` route; keep that route.
- Treat `smrt.config.ts` `runtime.profile` as the only infrastructure selector.
- Treat the local health route's configuration digest as a loopback-only
  identity; it must never contain or hash provider credentials. Deployed
  health responses expose only generic status and profile.

## UI, API and MCP parity

- Anything a user can do in this app's UI must also be possible through the
  API and MCP. A UI action with no API and MCP equivalent is a defect; new UI
  work is not done until both exist.
- UI code calls the REST routes and MCP tools smrt generates from `@smrt()`
  objects. A hand-written UI-only server action or form handler is the
  exception and needs a matching API route and MCP tool.
- Apply the same permission checks on the UI, API and MCP paths.

## Data and authorization

- Load initial page data in `+page.server.ts`, return plain serializable rows,
  and never fetch initial `/api/*` data from `onMount` or `$effect`.
- Declare `depends('smrt:<collection>')` in loads and call
  `invalidate('smrt:<collection>')` after mutations.
- URL tenant selection lives in `selectedTenantId`/`selectedTenantSlug`; it is
  not authorization. Only the session-authorized `tenantId` may scope queries.
- Ignore untrusted tenant headers. Use `switchSessionTenant()` for
  membership-gated browser tenant changes.
- Ask about a person with `can(user, 'notes.update', tenant, { db })`, and about
  running the whole installation with `isInstallationOwner(user, { db })`, from
  `@happyvertical/smrt-users`. State the main tenant in `smrt.config.ts`
  (`packages.users.installation.mainTenantId`); unset means nobody. The build
  and `pnpm exec smrt doctor` warn about hand-written substitutes; excuse a line
  only with `// smrt-permission-ok: <reason>`.
- Use `assertOperationPermission()` for hand-written server mutations and pass
  the exact session permission snapshot when available.
- Keep data, assets, secrets, PID state, backups, and exports outside source.
  Never copy secrets into diagnostics, logs, exports, or agent prompts.
- Local onboarding creates real authorization records and stays loopback-only.

## Extension rules

- Keep object relationship metadata close to `@smrt()`.
- Add human-facing routes explicitly; generated REST routes do not create nav
  pages.
- The root layout is `AppShell` from `@happyvertical/smrt-svelte/app`; it
  includes `@happyvertical/smrt-web` and registers generated WebMCP read tools
  through its Provider when the browser exposes `modelContext`.
  Keep the guard in place for SSR and seed live collections with SSR
  `initialData`.
- Do not enable knowledge HTTP routes in production without explicit admin auth.
- `compose.yaml` is the deployment declaration: its `x-happyvertical` fields
  (`role`, `health`, `binding`, top-level `migrate`) are what a hosting
  platform that implements the contract reads and what
  `smrt deploy:chart-values` renders. Keep them when editing services, keep
  `entrypoint` equal to the image's own (the chart replaces it), use no `$`
  variables in `command`, and run `pnpm deploy:check` after any Compose change.
- Run task and schedule workers as separate deployed processes. The worker
  imports `.smrt/runtime/register.js` (compiled by `pnpm build`) before any
  runner starts, so jobs can target this app's own `@smrt()` objects; keep that
  import ahead of runner creation and keep domain objects free of SvelteKit
  virtual modules (`$env/*`, `$app/*`), which a worker cannot load. Add a
  `scripts/smrt-portability.mjs` adapter (it overrides the CLI's built-in one)
  instead of converting database files. Deployed provider
  readiness must come from installed modules that probe the real backing
  services; environment booleans are not readiness evidence.
- Every supported local web entry point (`app:start` or `pnpm dev`) holds the
  same writer lease. Direct production startup requires an explicit loopback
  `HOST`; prefer `app:start`. Stop the app before backup/import; never bypass
  or delete a live lease. Deployed imports require stopped web/workers plus
  explicit `SMRT_MAINTENANCE_MODE=true`.
- Logical export reads every model table in one transaction and includes
  filesystem assets referenced by exported asset rows in a bounded,
  digest-verified manifest. Keep imports transactional, stage and verify assets
  before commit, and preserve the relationship-aware ordering/deferred-cycle
  contract.
