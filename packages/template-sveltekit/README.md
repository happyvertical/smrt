# @happyvertical/smrt-template-sveltekit

The minimal “learn and build from the ground up” SvelteKit template for
smrt. The package exports `copyTemplate()`, `getTemplatePath()`, and
`templateInfo` and is the `sveltekit` template used by `smrt gnode create`.

## 1. Install and run

Scaffold through the public CLI:

```bash
node --input-type=module -e "import { copyTemplate } from './packages/template-sveltekit/index.js'; copyTemplate('./my-app', { name: 'my-app' })"
cd my-app
pnpm install
cp .env.example .env
pnpm app:install
```

Run the copy command from the monorepo root. `smrt gnode create
--template=sveltekit` uses the same `copyTemplate()` export.

Generated projects require Node.js 26.0.0 or newer and pnpm 11.25.0. They pin
all directly used `@happyvertical/smrt-*` packages to the current monorepo
release, including opt-in MCP Apps dependencies. Their direct
`@happyvertical/sql` dependency uses the workspace catalog's range so the
starter and runtime packages resolve the same SQL release line. Update their
versions together when you upgrade. The publish pipeline updates both sets of scaffold pins with
`scripts/sync-template-versions.mjs`. After installing workspace dependencies,
run it with `--check` to detect drift.

`smrt gnode create <name> --mcp-apps` supports installed, local, and Git
subdirectory templates. Plugin names must satisfy the pinned Agent Plugins
1.0.0 schema before generation starts. `smrt mcp-apps validate` applies the
official closed plugin/MCP schemas offline, then smrt endpoint and credential
checks. Every existing scoped registry directive must be canonical; inline
`#` and `;` comments are supported. Hosted MCP caches its successfully created
authenticator for the process, preserving JWKS keys across requests while
principal resolution and task authorization still run for each request.

For programmatic scaffolding:

```js
import { copyTemplate } from '@happyvertical/smrt-template-sveltekit';

copyTemplate('/absolute/path/to/my-app', {
  name: 'my-app',
  overwrite: false,
});
```

`copyTemplate()` turns an unscoped project name such as `my-app` into the
runtime-safe package identity `@smrt-app/my-app`; explicitly scoped package
names are preserved. It also excludes package-internal `.svelte-kit` and test
fixtures.

## 2. Understand the generated files

For a recipe-based start, run `smrt cookbook validate <blueprint>` followed by
`smrt cookbook apply <blueprint> <new-directory>`. The generated app declares
its provider packages and exposed models in `smrt.config.ts` and its
navigation in `src/lib/application.ts`. See the [CLI guide](../cli/agents/cookbook-apply.md)
for migrating an existing hosted app.

The checked-in template contains authored objects, one server module
(`src/lib/server/smrt.ts`, the runtime and its options), thin hooks and
routes that mount package handlers, pages, and configuration. It ships no
operator scripts. Vite generates `.smrt/manifest.json`,
`.smrt/smrt-knowledge.json`, `.smrt/register.js`,
`src/lib/server/smrt-register.ts`, `src/lib/types/smrt-generated/`, and
`src/routes/api/**/+server.ts`. All are ignored and excluded from scaffold
fixtures.

`vite.config.ts` is `plugins: [sveltekit(), smrt()]`: the
`@happyvertical/smrt-core/vite` preset applies the decorator transform, scans
the local object directory, generates local routes and types, and consumes the
packages `smrt.config.ts` lists under `consumer.packages` (profiles, tenancy,
users). `@happyvertical/smrt-cli` is a direct dev dependency because every
lifecycle script is `smrt app <operation>`.

## 3. Define the first object

A new app ships with no object: `src/lib/objects/index.ts` is an empty barrel,
the home page is an empty state, and nothing is registered or migrated.

The Note example is kept outside the template, in `examples/notes/`, as an
`src/`-shaped tree you can copy into a generated app:

```bash
cp -r packages/template-sveltekit/examples/notes/src/. my-app/src/
```

It adds `src/lib/objects/Note.ts` (a required-tenant object with title and body
fields, a small explicit `NoteCollection` that keeps generated CLI/MCP runtime
commands constructible, and an `@smrt()` configuration that exposes CRUD to
REST, MCP, WebMCP definitions, and CLI with an API writable allowlist) and a
`/notes` page. Then:

1. Export it in `src/lib/objects/index.ts`:
   `export { Note, NoteCollection } from './Note.js';`
2. Link `/notes` from the `nav` array in `src/routes/+layout.svelte`.
3. Run `pnpm db:migrate`.

Add your own objects the same way. `vite.config.ts` already scans
`src/lib/objects`.

## 4. Initialize or migrate the database

Generated local projects use SQLite in the current user's operating-system
application-data directory by default:

```bash
pnpm db:migrate
```

The script builds first to refresh manifests, registrations, types, and API
routes, then runs `smrt app migrate`, which holds the operation lock and runs
`smrt db:migrate`. The deprecated `smrt db:setup` command is
not documented or shipped.

## 5. Understand tenant context

`src/hooks.server.ts` mounts `createSmrtSvelteKitRuntime()` from
`@happyvertical/smrt-app-runtime/sveltekit`. It resolves a URL tenant candidate
into separate `selectedTenantId`/`selectedTenantSlug` locals and does not
establish query context from that selection. The session step runs afterward
and only its membership-authorized tenant enters the smrt tenancy context.

Untrusted tenant headers are ignored. Applications may pass `selectTenant` for
a path, signed-cookie, or trusted-gateway selector, but selection must remain
separate from authorization and session switches must use
`switchSessionTenant()`.

## 6. Understand users, profiles, memberships, roles, and permissions

The generated project consumes the current profiles and users manifests and
loads the signed session through the runtime, which enters tenant context only
for a verified active membership. A User is the auth
identity, Profile is person-facing metadata, Membership joins a User to a
Tenant and Role, Role maps to Permission records, and Session publishes the
resolved permission snapshot.

The example page's form action calls `assertOperationPermission()` with that exact
snapshot. Provider-specific login and provisioning remain app-owned extension
points.

## 7. Load data into a SvelteKit page

The example `/notes` page loads Note rows in `+page.server.ts`, returns plain serialized
data, and declares `depends('smrt:notes')`. The Svelte 5 page reads hydrated
`$props()` data and calls `invalidate('smrt:notes')` after a successful form
mutation. It does not fetch initial data in `onMount` or `$effect`.

## 8. Use generated REST, MCP, WebMCP, and CLI interfaces

REST routes are generated under `src/routes/api`. MCP and WebMCP descriptors
come from the same action metadata. CLI commands are available through the
declared dev dependency:

```bash
pnpm smrt objects
pnpm smrt schema <YourObject>
pnpm smrt generate-mcp --no-config --no-readme
```

The root layout wires the generated `webMcpToolDefinitions` into the Provider,
so each browser page exposes only read-effect generated model tools by default.
Write and destructive effects require explicit page-owned opt-in, and all
custom actions execute through their authenticated generated REST routes. For a
smaller page-specific surface, pass a filtered `definitions` array or use the
framework-agnostic `registerWebMcpTools()` API from `@happyvertical/smrt-web`.
The CLI's manifest-only `objects` and `schema` commands work in this
source-first template. Local-object CRUD execution through the generic CLI
additionally requires a compiled JavaScript project entry point.

## 9. Add optional live browser data

`@happyvertical/smrt-web` is included on the synchronized release line because
the root Provider loads the generated WebMCP definitions. No separate install
is needed for WebMCP. Live browser collections remain opt-in per page; import
the collection helpers only on pages that need interactive client data.

The generated-project README shows the current hydration pattern:
`createSmrtCollection(getCollectionDefinition('notes'), { initialData,
basePath: '/api' })` followed by `liveCollection()`. The root layout's
read-only WebMCP registration does not materialize live collections.

## 10. Graduate to smrt-start

Use this template for learning and focused, ground-up applications. Choose
[`smrt-start`](https://github.com/happyvertical/smrt-start), the canonical
application template, when you want a production-shaped baseline. This package
intentionally avoids becoming a second production starter.

The generated project has one canonical `runtime.profile` and deterministic
`app:*` operations. Local state stays outside source. The production baseline
uses adapter-node and includes a container plus separate task/schedule workers;
Compose requires operator-supplied database secrets, and cloud examples
describe provider composition without pretending to provision it.
Install/start/stop/recover are local-profile commands; deployed web processes
run the production Node build or container directly.

Every supported local web entry point (`app:start` or `pnpm dev`) shares one
writer lease outside the source checkout. Direct production startup requires
an explicit loopback `HOST`; prefer `app:start`. Filesystem backup and logical
import fail closed while a writer is alive; logical export reads every model
table from one transaction snapshot and reports that uploaded assets are
excluded. The production image retains the generated manifest and operator CLI
required by doctor/export/import.

### Language API and MCP action parity

The settings page, `/api/settings/languages` and session-only
`/api/languages/mcp` use the languages package's shared strict operation executor.
The old `/settings/languages` JSON POST remains an alias (scope selected in its
URL). The explicit API takes scope in JSON, defaults GET inventory to tenant,
and rejects unknown/duplicate query options. GET requires `locale`.

| Action | HTTP | MCP tool |
| --- | --- | --- |
| Inventory, coverage, filters, effective preview and scope/locale selection | GET `/api/settings/languages?scope=tenant&locale=es` (optional search/packageName) | `languages_inventory` |
| Validate a draft's placeholders | POST operation `preview` | `languages_preview` |
| Save / reset / review override | POST operation `save` / `reset` / `review` | `languages_save` / `languages_reset` / `languages_review` |
| Default/enabled locales | POST operation `preferences` | `languages_preferences` |
| Exact-gap AI preview / enqueue / retry / progress | POST operation `fillPreview` / `fillEnqueue` / `fillRetry` / `fillProgress` | `languages_fill_preview` / `languages_fill_enqueue` / `languages_fill_retry` / `languages_fill_progress` |
| Persist active browser locale | POST `/language` (native form or strict JSON) | Remote MCP and root WebMCP `languages_locale_set` |

All POST API operations include `scope: 'tenant' | 'app'`. API callers use the
same-origin session. Remote MCP accepts only a verified human session cookie;
**any** Authorization header is rejected even with a valid cookie. It retains
the mount's default origin check and uses `legacy: 'stateless'` for client
initialize/list/call compatibility. `models: []` closes generated CRUD and
`requiredScopes: []` allows authenticated tool discovery only: the shared executor
still authorizes each invocation, requiring `languages.customize` for tenant
operations except inventory, and live `hasApplicationPermission(sessionId,
'languages.customize_app')` for every app operation. Tenant permission slugs
cannot grant application authority. Scope uses the verified active tenant,
review uses the session user, and AI source/glossary/job inputs are server bound.
Reset and external AI enqueue/retry advertise confirmation requirements; callers
supply `confirm: true` in MCP arguments. Revoked permission after discovery denies
execution. No real AI runs during tests.

`languages_locale_set` has an explicit root-owned write policy and is disposed
on layout teardown. It posts with same-origin credentials and reloads the safe
returned URL with `lang` removed. The HTTP-only SameSite cookie belongs to the
browser performing that POST; a remote HTTP client's cookies cannot change a
different browser's preference. Generated WebMCP stays read-only.

Remote `languages_locale_set` uses the same enabled-locale operation as `/language`,
sets this request client's HTTP-only cookie, and returns
`{ locale, preferenceTarget: 'request-client' }`. It needs no language management
permission. The session-only MCP transport still requires a verified session and
rejects Authorization headers. Set-Cookie is carried on the real MCP HTTP response.
The language MCP route opts into the public `awaitResponseCompletion` mount
option: its finite operation finishes before SvelteKit finalizes cookie headers
or releases the request context. Other MCP routes retain default streaming.

The `/i18n/catalog` export inventories English and Spanish defaults for the
starter, cookbook overlay, host pages and Notes example without importing UI.
Copied apps compose that pure inventory before lazy routes load. Both starter
and cookbook layouts preserve request locale policy, SSR document attributes,
and mounted snapshot updates. Shipped presentation keys localize metadata;
user cookbook names, record text, rich document Markdown and code stay literal.
Materialized drilldown hosts may additionally supply `selectedMeasure.labelKey`
and warning `messageKey`/`messageVariables`. The renderer resolves these with the
active snapshot on every locale change, preserving raw host text as fallback.

Settings submissions retain explicit `lang` query candidates, in their original
order, for both client saves and native prompt forms. Inference defaults failures
keep the existing error string and an optional action/client presentation hint
selected by the controller's request-local translator. The page resolves that
hint against its active snapshot; custom error strings remain literal.

Cookbook workflow progress adds `step.nameKey` and `noteKey` for its fixed public
step names and notes. The assistant resolves these hints against its active
snapshot; canonical names/notes remain fallbacks, while private model, checkpoint
and provider-error text stays outside the public progress payload.

Existing applications: follow the [SvelteKit 3 migration guide](../../docs/content/sveltekit-3-migration.md) and the [sessions, credentials, permissions and background jobs guide](../../docs/content/access-hardening-migration.md) before upgrading.
