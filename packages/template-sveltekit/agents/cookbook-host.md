# Local cookbook host

The CLI starter compiles the app's initial recipes and policies from `smrt.application.json` and takes its REST allowlist from `hostedModels`. The app owns its SvelteKit layout and routes. Use `smrt cookbook apply --runtime-composition` for the runtime-composed starter and its onboarding recipe picker. [Cookbook graduation](../../cli/agents/cookbook-apply.md#graduate-an-existing-bundled-host) covers existing hosts.

The native stock-market runtime host offers the curated planner template documents from
`host/cookbook-library.generated.json`. Regenerate the portable snapshot from
the planner's canonical library using
`node packages/template-sveltekit/scripts/generate-cookbook-library.mjs` after
editing its entries. The catalog parity test checks every document. The native
profile adds its Stock and orders document to this library and keeps its
statically compiled operations. Generic hosts retain the cookbook service's
bundled CLI documents and existing navigation and exposure contracts.
Onboarding adds Fresh. Missing recipe
or model providers are reported in the picker; the runtime only activates
compiled, installed providers. Hosts targeting all shipped templates install
the commerce, inventory, products, profiles, events, ledgers, expenses,
projects and timesheets manifest providers alongside their runtime dependencies.

Runtime recipe changes on a production starter can use compiled models and
app-authored runtime lists. To enable a recipe that needs more provider models,
add those refs to `hostedModels` and rebuild before applying the change. The
same bound applies to template changes and undo. Generated collection pages
are projected from the build's collection definitions and tenant-supported
runtime definitions before saved layout preferences apply. Manually composed
hosts can pass their generated definitions as `compiledCollections` to adopt
the same projection. Hosts that omit them retain the existing screen selection.

The real-HTTP CLI fixture in `__tests__/cookbookHost.part*.test.ts` (one suite in four files, see below) models a compatible
app-tool host for both stream protocols: it accepts the secured flags, preflights
successfully, and calls the app MCP endpoint. Claude has built-ins absent; native
Codex 0.162.1 now enables its necessary code-mode host and confines incidental
patch/command items in disposable workspaces (inference's engine contract). The introduction assertion
uses the test's current cookbook (renamed Members plus enabled Memos), rather than
the earlier Customers-only snapshot. It still requires configured readiness and
the same full create/hold/decision/revocation behavior for both compatible stubs.

The host supports one app model registry per process. Disposable host tests
snapshot and restore it through core's public `testing` API, after streamed turns
settle and the host shuts down. Applied runtime subclasses must not leak into the
next fixture's catalog. Native CLI approval tests await the actual streamed hold;
revocation tests gate the real persisted MCP response before delivering it to the
stub. They do not depend on CLI startup completing within a polling interval.

The host suite is split over `cookbookHost.part1..4.test.ts` so the M5 gate can
run them on different runners (#5694). The four files keep the original
`describe` titles, so every test's full name is unchanged and the gate's name
matching still holds. Each file repeats the `vi.mock('@happyvertical/smrt-workflows')`
registration, the module state and the top-level and inner `beforeEach`/`afterEach`
(tests reassign `host`, `permissions` and `response`, which an imported binding
cannot do); only stateless fixtures live in `__tests__/support/cookbookHost*.ts`.
A new test goes in the part that is lightest in `e2e/support/gateSpec.mjs`'s
`SPLIT_FILE_MINIMUMS`, and a change to the shared setup must be made in all four.

Cookbook/app workflow results return both text content and the same object as
`structuredContent`, matching the bridge's declared object `outputSchema`.
Current Claude Code and Codex clients reject text-only successful results when
an output schema is declared. This preserves the existing recipe service result
and its policy; it adds no execution or authorization path.

Host TypeScript entry points compile from `host/` to `dist/host/`; smrt-vitest's
workspace alias table maps public TypeScript host entry points back to their authored
sources. `host/InferenceSettingsPage.svelte` is a runtime component with an
effective `svelte` export condition. Only copied scaffold files under
`./template/*` are classified as `smrt.resourceExports`; runtime components must
remain subject to the packed runtime import and Svelte-condition checks.

`@happyvertical/smrt-template-sveltekit/host/server` exports
`createCookbookHost({ runtime, root?, title?, app?, assistant?, cli?, chatgpt? })`.
Construct it beside `createSmrtSvelteKitRuntime()` before startup. It registers
inference preferences/permissions before owner seeding. Export `host.init` and wrap `host.handle` with the scaffold’s shared
`withLanguageDocument` hook. The cookbook root layout composes `host.load` with
`loadLanguageState`, retaining verified session/tenant authority, tracked locale
selection and the strict inherited language-settings contract. Both starter
layouts use the locale-only `LanguageLayout` context and pass the snapshot into
their AppShell; it adds no second app-state or WebMCP Provider. Mount these handlers:

| Route | Mount |
| --- | --- |
| `/api/_runtime/owner-link` | `GET = host.ownerLink` (auto-claim, launch-secret protected) |
| `/api/assistant/[...path]` | `GET`, `POST` from `host.assistant` |
| `/mcp` | `POST = host.mcp` |
| `/api/connect-ai` | `GET`, `POST` from `host.connectAi` |
| `/api/cookbook/prebuilt` | `GET`, `POST = host.prebuilt` |

This composition supports the **local single-owner SQLite profile** (whereas
core's underlying `createCookbookToolService`, `ActivationCoordinator` and
`createAppModelHistory` support both SQLite and PostgreSQL for custom hosts). It refuses
other profiles at startup; it does not claim PostgreSQL, hosted credentials or
cross-process engine sessions. Ordinary app model migrations remain the runtime's
responsibility. The canonical fixed-graph activation bootstrap includes Languages
with the other always-on framework packages, so locale preferences, overrides
and mutation revisions exist before the first page. It retains `createSchema: false` and `prepareDatabase` → `ActivationCoordinator.boot()`; request handlers
never create those tables. Host system tables store versioned cookbook engine state, per-user
engine selection and audit. Cookbook CAS and its change audit commit in one
transaction before publishing an engine. Each authenticated request re-reads
persisted state and the existing tenant pre-built-components preference. An
unreadable store closes the live gate. Unlike core's optional trusted `initialSetup`
emptiness waiver, this host's `cookbook.apply` conservatively always requires
approval on template replacement (first-run Fresh setup flows through `onboarding.ts`).

The composition installs core's live exposure gate and cookbook tool service.
Generated REST uses the installed gate. Assistant offerings use chat's manifest
catalog and cookbook extra tools, with the normal principal dispatcher, tool
summaries and durable runtime owner approvals. MCP projects the **actual generated
MCP descriptors**, preserving package MCP restrictions and aliases, through the
existing app-MCP principal workflow seam. Tokens are verified by app-runtime;
each call rechecks scopes and live exposure. This endpoint is stateless HTTP:
clients re-list to observe changes; it does not advertise a notification channel.
The host opts into core's `qualifyCollidingNames` over the full installed model
scope. Unrelated same-name models cannot poison the catalog or trade aliases
when recipes change; unique model aliases and qualified dispatch stay intact.
It also selects core's `snakeCaseNames` mode so protocol-valid punctuation and
qualified aliases satisfy the existing workflow adapter's stricter grammar.

Inference owns saved-key resolution, ChatGPT-plan connections, CLI detection and
subprocesses. The host supplies per-user selection and private runtime storage.
CLI credentials are scoped to the offered operation/permission intersection,
last 15 minutes and are revoked at turn completion. A bound CLI delete, when the model declares MCP delete, creates a
hold in the same chat thread; the existing assistant owner-decision route executes
the original operation once under its saved ceiling. External MCP deletes use the
shared non-thread continuation authority; pending results name their approval id
and `owner_approval_outcome`. The original caller can read the terminal result.
Settings can mount the existing AssistantApprovalCard without a thread id.

`host.inferenceSettings` is the existing inference settings controller. The app
mounts its own thin page load/actions using the signed-in session; it never adds
another key store. Its `connectKey` (the Connect AI key screen's one action)
checks everything first, then writes the service, its key and the engine choice
in one transaction, so a refusal or a failed write changes nothing. The host
reads a stored key only for the service the saved choice names; otherwise the
API engine is not ready. An explicit Local Ollama provider and model in the owner's
inference defaults resolve through the shared keyless-local callback. The local
cookbook host accepts the standard loopback Ollama endpoint and its default
port only. Unsupported explicit local targets are unavailable. Connect AI
may select the ready API engine, and any previously selected engine keeps
precedence until the owner changes it. "Stop using this" saves `stopped` in place
of the choice, only from the owner's browser session (no token) and only for the
revision shown; then every turn and workflow step is refused, without the `api`
default. Settings reloads the page data when the connection changes, so the
assistant follows. An AI without app tools sets `assistantIntroduction.textOnly`,
which puts one fixed line under the composer. The native cookbook assistant requires a
fresh owner selection when the local provider or model changes. This path needs
Ollama 0.40.22 or later and an SDK client with strict Ollama context support.
Each request names the model with Ollama's local-only qualifier and caps its
context at 32,768 tokens or the lower limit known from the model or host. Output
is limited to a quarter of that window at most. Ollama rejects overlong requests
without dropping messages or tool output. `host.cookbookApp(tenantId)` projects navigation through the
same gate. Only pass the trusted session tenant. Direct model URLs must resolve
an entry from that projection before rendering.

Browser layout:

```svelte
<script lang="ts">
  import { CookbookApp } from '@happyvertical/smrt-svelte/cookbook';
  import { createCookbookAssistant } from '@happyvertical/smrt-template-sveltekit/host/client';
  const assistantBase = createCookbookAssistant();
  let { data, children } = $props();
  const assistant = $derived({ ...assistantBase, introduction: data.assistantIntroduction });
</script>
<CookbookApp {...data.cookbookApp} assistant={data.session.authenticated ? assistant : undefined} embed={false} phoneTabBar>
  {@render children()}
</CookbookApp>
```

The shell owns sidebar, assistant panel, content and phone opener. The supplied
registry is also its Provider's registry; `embed` omits the assistant component
entirely. Host-selected labels remain supported.

The dock's microphone comes from the owner's own computer, never from a cloud
service. Page load touches no speech API and no route. When the owner first
focuses or presses the assistant composer, `watchLocalDictation`
(`cookbook-template/src/lib/local-dictation.ts`) looks once, bounded, in order:

1. on-device recognition in the browser (`browserLocalSpeechStatus`, a
   `localOnly` source, passed as `assistant.dictation`);
2. the Mac desktop app's speech helper through `GET /api/dictation`, passed as
   `assistant.transcribe`.

Otherwise there is no microphone and no hold-to-dictate. Automated browsers
(`navigator.webdriver`) are never asked for browser speech: headless Chromium's
`available()` kills the renderer.

`host.dictation` (`host/dictation.ts`) runs the helper named by
`SMRT_DESKTOP_APPLE_BRIDGE` with the argument `speech`. It accepts only the
owner's own desktop session on the same origin; a bearer token, another site or
another principal gets 403, and the owner in an ordinary browser is told
`unavailable`. The page records, converts to 16 kHz mono WAV and posts it. The
limit is 125 s of audio (3.84 MiB), so a host needs a `BODY_SIZE_LIMIT` of at
least 4 MiB. One recording is written down at a time. Audio exists only in
memory and in the pipe to the helper: no file, no log. The words go into the
composer for review and are never sent by themselves. If macOS lacks its speech
files for the language, `assistant.dictationSetup` asks in one sentence, and
only the owner's press starts the download (`speech-install`).

`assistant.speakReplies` (set by `createCookbookAssistant`) offers "Speak
replies" above the conversation. It is off until the person turns it on, and
remembered per device (`localStorage`, `smrt-assistant:speak-replies`). The
switch appears once the browser lists the computer's own voice (`localService`)
for the page's language; a network voice is never used. Listing voices makes no
sound and never touches `SpeechRecognition`, which page load must not do. Only a
reply to a message just sent is read, once, without markup or code blocks. Every
turn reloads the page's data before its reply is shown, so nothing here may
start over on a reload with the same language. Typing,
dictating, sending, opening another conversation, closing the assistant, leaving
the page, "Stop speaking" and turning it off all stop it. Playback is
`createReplyPlayback` in `smrt-ui`, shared with the app shell.

## Test design

All persistence cases are Node 26/in-process SQLite; external providers and
containers are excluded. Fake models and CLI fixtures are the external executors.

| Invariant / reachable trigger | Positive | Negative/failure | Actor/context and executor | Contract / level / command |
| --- | --- | --- | --- | --- |
| Gate on request | Enabled REST/MCP/nav visible | Disabled or preference off denies | Session owner/tenant, runtime-bound SQLite | HTTP and layout / integration / template test |
| Recipe activation | Assistant tool enables installed recipe, nav appears | Unknown/stale revision refused | Owner, one CAS + audit transaction before publication | Principal tool / integration / template test |
| Business records | Stub reads Customers and creates Profile + Customer | No Bot discriminator | Owner, existing manifest dispatcher/SQLite | Assistant stream / integration / template test |
| Durable delete | Pending hold, decision executes once | Deny, repeat, foreign owner/tenant, closure refuses | Captured actor/ceiling, runtime approval store and dispatcher | Decision HTTP / integration / template test |
| State restart/concurrency | Saved engine reloaded; one CAS succeeds | Failed audit rolls back cookbook; stale CAS refused | Two host state instances, same SQLite transaction | Persistence / integration / template test |
| Dock | Receives transport/registry, toggle changes visibility, phone opener | Embed mounts no assistant | Browser/jsdom, no SQL (presentation only) | CookbookApp / component / smrt-svelte test |
| Engine selection | Stored user's configured engine | Unknown/unready engine fails before authoring | Authenticated owner, inference fakes/subprocess fixture | Connect AI/chat / integration / template test |

Run each touched package's filtered dependency build, full `pnpm test` and
`pnpm typecheck`; root lint, format-check and strict knowledge check. App smoke
must additionally build, boot on a free port above 4900, owner-sign-in, make a
REST request and complete a stub turn.

## Reuse check

MCP `review_smrt_project` inspected template-sveltekit and smrt-svelte;
`build_context` searched SvelteKit host/template composition, cookbook runtime,
MCP and assistant. The configured server has context and model inventory tools,
not separate component/recipe/intent search endpoints. Read the intent index and
searched smrt-ui, smrt-svelte, chat, core, runtime, inference, preferences and
template by names and purpose: host/composition, mountAssistantRoutes,
AssistantDock/transport/registry, cookbook state/store, engine selection,
approval/hold, MCP workflow and subclass generation.

| New production file | Reused capability / reason |
| --- | --- |
| `host/client.ts` | Existing AssistantDock, HTTP transport and data-surface registry; supplies CookbookApp's new optional composition prop. No new chat UI or transport. |
| `host/server.ts` | Existing SvelteKit runtime, core engine/gate/recipe tools, generated MCP descriptors, app-MCP route, chat mount/dispatcher/approvals/summaries, inference adapters/connection/controller and ConnectAi mount. No existing template API composed these services. |
| `host/state.ts` | Existing cookbook engine's versioned state plus SDK SQLite transactions; the template owns host lifecycle and publication. Existing browser cookbook storage is a planner draft and preferences store UI deltas, neither provides cookbook-state CAS plus audit. No domain model or parallel recipe tool. |

Test-only fixtures reuse the package Vitest harness and existing SQLite/users
collections. `assistant-fixture.svelte` only observes injected dock props.

| Additional new production file | Search and reuse |
| --- | --- |
| `host/generate.ts` | MCP host/subclass context and `rg` same-name/app-subclass/generate in core, CLI and template. Uses installed catalog, cookbook validation and the existing replacement contract; no existing cookbook command generated these customization points. |
| `host/preferences.ts` | MCP package reviews; `rg` cookbook persistence/overview/shell settings across preferences, core, template and smrt-svelte. Composes existing preference kinds, overview store, shell adapter and recipe registry. |
| `host/settings.ts` | `rg` inference settings page/controller/saveKey in template and inference. Extracts the existing template actions, preserving permission checks before reading keys. |
| `host/sveltekit-client.ts` | `rg` signOut/postSetting/logout in template, smrt-svelte and users. Publishes the existing template helpers. |
| `host/InferenceSettingsPage.svelte` | MCP template review; `rg` InferenceSettingsPanel/settings page in template and inference. Moves the existing template page to a reusable data-prop component backed by the same panel. |

`cookbookSubclasses.test.ts` is a filesystem fixture proving regeneration preserves
app edits and refuses path escapes. `cookbookHost.part*.test.ts` reuses the inference stub
CLI, runtime principal branding, users collections and SQLite.

## SQLite lazy host and live model publication

`createCookbookApplication({packageName, application?, lazyActivation: {manifest,
loaders, scope, alwaysOn?}, ...hostOptions})` creates the normal runtime and host.
Export its `runtime` from the app server module. Feed generated
`activationManifest`/`activationLoaders` from `smrt-register`, and opt into
`smrt({lazyActivation:true})` during generation. Its runtime preparation disables
eager full-registry schema creation and awaits the existing activation coordinator.
Activation is the only schema step this local app has, so the host passes
`provisionsDatabase: true`: a production start passes the migrate check after boot
without a `smrt db:migrate` record (core
[schema paths](../../core/agents/schema-paths.md), "Migrate before runtime starts").
An app update with a change a table-limited run may not make still fails boot.
Boot reads the latest editor journal document for every checkpointed tenant,
falling back to that checkpoint/default only without history. It excludes only
declared custom-list identities from the fixed graph; pending journal recipes
are activated before editor replay. Host auth/chat/preferences/inference/approval models are
always on; the caller can supply an explicit always-on set. The ready gate is
composed with the cookbook/preference gate; recipe enables pass the coordinator
to the existing service before publication.

Before serving authenticated tenant data, the host opens `createAppModelEditor`
and awaits replay/publication. `host.modelEditor(trustedTenant)` is the server seam;
`modelEditorFor` supplies the landed `app.*` tools from the same service. Its
native holds own consumption; chat policy delegates those control tools instead
of creating a second hold. Publication
updates the normal cookbook engine and catalog, and supplies dynamic definitions
in layout data. The host handles those registered collection URLs with the existing
APIGenerator under session identity/permissions. Model screens merge these data
with AOT definitions, then apply the same enabled-model filter. Direct URLs retain
the gate. The core service imports recipe writes through the editor journal,
which is the durable authority. Host engine persistence is a derived checkpoint
with a monotonic revision. Custom lists and `app.*` tools remain available when
pre-built components are off; the preference still gates provider models/recipes.

Pass the projected raw cookbook to CookbookApp: it owns raw policy resolution and
uses the generated installed-recipe surface resolver. Hosts need no export map or
resolved field-policy copy. `cookbookModelCatalog` (core app-models) and
`coveredModels` (core cookbook/engine) expose existing engine projection helpers;
they do not introduce competing model-selection rules.

Non-thread native holds use the shared app-runtime continuation adapter with
executor-owned consumption. Cookbook context fingerprints remain unchanged.
Chat's existing owner list/decision routes and card handle these holds; generic
MCP deletes use continuation-owned consumption. Already executing calls do not
replay after a crash; generic external effects cannot claim transactional
exactly-once guarantees. No live provider account was used.

Follow-up reuse check repeated MCP reviews and name/purpose searches across
smrt-ui/smrt-svelte/chat/core/runtime/approvals. Existing host/server.ts and state.ts
compose activation, editor, migration tracker, engine projection and APIGenerator;
no new production file/model/component was added. The app removes its manual
surface resolver and reuses the existing owner approval card/transport.

The Profile fixture is now an empty same-name app subclass. The real customer
turn asserts exact upstream registration is absent, effective lookup returns the
app constructor, persisted create uses that app Profile discriminator (never Bot),
and Customer's JSON projects the linked Profile displayLabel. Published dynamic
definitions are cached only for editor-managed lists/fields; unchanged collections
retain their ordinary generated routes and are not duplicated in layout data.
CookbookToolError uses the existing workflow mapError contract, preserving authored
activation errors while unexpected exception details remain redacted.

The second rebase onto fcf069448e adopts C6's native journal publication path,
removing the host's former duplicate editor-import wrapper. New host tests hold
app.removeField from an assistant turn (one native hold), approve it, hold
app.removeList over MCP and recreate the host before decision. Template apply also
survives host/preview-cache recreation. An owner request resumes an approved but
unconsumed continuation after restart; executing calls remain explicit unknown
outcomes. Repeated outcome reads never replay an already completed call. MCP
control aliases reuse core's public toSnakeCase helper and preserve canonical slugs.

Publication reuses users' seedNewCatalogPermissions inside the existing embedded
transaction helper, so newly registered operations get grants without
re-granting removed permissions; a new owner-made list then follows the default
role matrix (below). It runs before checkpoint publication. The host
fixture resolves permissions from the real SQLite role mappings instead of
injecting new-list scopes, and proves an old customers.create revocation stays
removed. Reuse search: MCP users package review plus rg seedNew/catalog/created
across users/runtime/core/host found this existing users upgrade API; no parallel
permission algorithm or helper is added.

The host's own `/api/<list>` route serves owner-made lists and packaged lists the
owner has added a field to. It decides every method as the packaged routes do:
`<list>.create`, `.update` and `.delete` for writes, `.read` for reads, and a
writer without `.read` gets the `id` and the fields it sent.

Publishing a new owner-made list gives the built-in roles the default matrix
(`DEFAULT_ROLE_PERMISSION_PATTERNS`) for that list's own permissions:

| Role | read | create | update | delete |
| --- | --- | --- | --- | --- |
| `owner`, `admin` | yes | yes | yes | yes |
| `member` | yes | yes | no | no |
| `viewer` | yes | no | no | no |
| custom and tenant-owned roles | no | no | no | no |

- Only permissions that publish catalogues for the first time get grants. A later
  change, a republish and a restart leave a grant an operator removed removed.
- Any other model that is new to the catalog at that moment gets the usual
  upgrade grants: all for `owner`, `.read` for the other three.
- A packaged list keeps the grants it has. Adding a field to it grants nothing.

### Lists published before this rule

Until now any signed-in user could write to these lists, and publishing granted
their writes to `owner` alone. Their permissions are already catalogued, so
nothing grants the rest on its own: `admin` and `member` get 403 on writes until
you run this once per list, after a backup. It needs only the database, not a
running host.

```ts
import {
  DEFAULT_ROLE_PERMISSION_PATTERNS,
  PermissionCollection,
  RolePermissionCollection,
} from '@happyvertical/smrt-users';

const list = 'studio_keys'; // the name in /api/<name>
const permissions = await PermissionCollection.create({ db });
const grants = await RolePermissionCollection.create({ db });
const definitions = (await permissions.list({}))
  .filter(({ slug }) => slug?.startsWith(`${list}.`))
  .map(({ slug }) => ({ slug: slug! }));
const { added } = await grants.seedRolePermissions(
  DEFAULT_ROLE_PERMISSION_PATTERNS,
  {
    catalog: {
      permissions: definitions,
      manifestPermissions: [],
      customPermissions: [],
      runtimePermissions: [],
    },
    syncCatalog: false,
  },
);
console.log(added); // the permissions each role gained
```

It cannot tell a grant you removed from one that was never made, so **it
restores every default grant you removed for that list**. Check `added` and
remove those again with `removePermission(roleId, permissionId)`, or skip the
script and add only the grants you want with `addPermission`. It touches no
other list and no custom role, and a second run adds nothing.

`/mcp` serves the owner of the caller's own tenant: somebody with the `owner`
role in the tenant of their session or key. It need not be the installation's
main tenant. Any other signed-in person, such as a member, gets 403 `not_allowed`.

### Custom actions over `/mcp`

`/mcp` offers a custom action to a caller holding the one permission its route
asks for: the `operationPermissions` alias, else `<collection>.read` for a
read-only action, else `<collection>.<method>` as declared. Exception: a pending
owner approval is saved under that permission, so when the permission is not the
tool's own (an alias, or a method name with capitals) an action that needs
approval is not offered. That includes every such action without a declared
effect, because those count as destructive: declare `effect: 'write'` on one
that is safe to run without asking.

## Rebased D1 verification (Node 26.8.1)

Base: `fcf069448e6144578bee8b5bfe01165cb56ff670`. Generated knowledge was
rebuilt with the full build, OKF and graph commands, not hand-merged. Dependency
builds passed for all six changed packages (48 tasks); the full root build passed
85 tasks. Full suites and each package typecheck passed:

| Package | Passed | Skipped |
| --- | ---: | ---: |
| core | 7016 | 513 (+4 existing todos) |
| smrt-svelte | 2052 Vitest + 5 Node + 4 conformance | 0 |
| template-sveltekit | 118 | 16 |
| chat | 1119 | 16 |
| app-runtime | 917 | 17 |
| content | 1276 | 3 |

Root lint, format-check, strict knowledge and all 87 instruction chains pass.
Knowledge retains seven existing ingestion static-surface warnings; Svelte
typecheck retains 29 warnings. Provider behavior uses fakes/stub CLIs only.
The SQLite disk-reopen continuation cases and live publication/permission tests
run in process. No container, desktop packaging or real account verification.

## Second integration rebase

Base `437a68c806191603fe1c00032e8b1fd0f3417f81` already contains the first
eleven D1 commits. The remaining six are replayed. Conflicts preserve both legacy
and continuation approval documentation, the card's presentation/detail props
and its optional thread transport. Generated pages are rebuilt, not hand-merged.
The authority audit retains legacy TTL/input options and settled waits.

Host interaction tests parameterize the Customer/Profile assistant scenario with
omitted and explicit `createType` selecting the same-name app Profile. MCP creates
that effective app base and refuses a gated Bot or unrelated model before writes.
These extend the existing gate, STI/display-name, recipe activation, reference
picker/publication and durable approval coverage; no host-side create dispatcher
is introduced. Reuse: public ObjectRegistry create-target APIs and the existing
MCP/assistant dispatchers, found through generators.md and name/purpose searches.
All new execution cases use in-process SQLite, fake providers and existing CLI
fixtures. Tricia's suites are run unchanged as downstream compatibility evidence.

First-run onboarding: [composition and test contract](onboarding.md).

### Conversational workbook proposal revision

The owner may explicitly request a revision in the workbook Designer when
Connect AI has accepted the current local Ollama configuration and the owner
still holds `inference.customize`. The host checks the grant and configuration
revision again after inference. Structured proposal editing stays available
without AI, including for ChatGPT, CLI and cloud API engines.

The local model receives the owner's request, installed recipe choices and
labels, sheet and header evidence, column types and verified mapping choices.
The inference request excludes row samples, workbook bytes, credentials and
application tools. The local connection must enforce loopback, local-model
execution and redirect rejection. Revision has no provider fallback or off-device
inference route.

The response is a bounded structured diff selecting or clearing existing
recipe and mapping choices. The host validates that diff against the current
source and passes it through the same composition edit authority as a manual
edit. A successful edit creates a fresh proposal and discards its old preview
and approval references. Revision is bound to the current owner and onboarding
revision. A stale source, revoked grant, malformed response or unsupported
request preserves the proposal. Cookbook publication and workbook import still
require their separate owner review and approval.

## Apply-owned generation (D2)

`host/generate` adds `prepareCookbookHost({root?,objectsDir?,collectionAliases?})`
and `cookbookHostVite(options)`. The first composes the existing subclass,
installed-manifest, consumer aggregation, STI separation and snapshot APIs;
it writes immutable `.smrt/host-snapshots/<digest>.json` and `.smrt/host-options.json`. The second returns the normal
core preset configured with that snapshot, the installed recipe exposure
superset and `lazyActivation:true`. All provider models remain in the activation
graph; only recipe models and explicit cookbook features are hosted as routes.
User-owned feature identities do not get a second subclass.

Core's `aliasHostedCollections(manifest, aliases?, hosted?)` resolves collection
collisions in stable qualified-owner order; later owners receive a provider
prefix. Explicit model-to-collection aliases override that policy. Collection
classes follow their model. The original permission collection and storage table
stay attached. Unsafe alias segments are refused. This is host URL policy;
provider manifests are not mutated.

Mount `loadCookbookModelPage` as the model route's load and
`host/CookbookModelPage.svelte` with `data` and generated `collectionDefinitions`.
The loader composes the session, enabled cookbook entry and effective identity;
the component composes the existing RecipeScreens, entry source and reference
adapters. Dynamic definitions are merged through the same live screen gate.

The CLI's `cookbook-template/` overlay contains only ordinary app routes and
presentation plus calls to these public services. Generic profile-capable
`template/` remains the base. Local sign-in and settings use their original
runtime/controllers. No new assistant, persistence model or record CRUD exists.

D2 reuse: MCP package reviews covered CLI, core, template, profiles, commerce
and content. `build_context` searched snapshot/namespace, recipe prerequisites,
serializer defaults, source checkout and model-page composition; the intent
index and owning sources (including UI, Svelte, chat and core) were searched by
name and purpose. The configured MCP offers context/inventory tools, not
standalone component/recipe/intent search endpoints.

| New production paths | Existing implementation reused |
| --- | --- |
| `host/CookbookModelPage.svelte` | Extracted the existing product route's composition of RecipeScreens, createRecipeScreenEntry and createRecipeScreenReferences. No replacement screens or data source. |
| `cookbook-template/src/**` (route and server mounts) | Existing D1 product mounts, createCookbookApplication, preference/settings controllers, CookbookApp/SectionPage, ConnectAi and approval card. The model route mounts the extracted component/loader. |
| `cookbook-template/vite.config.ts` | New public cookbookHostVite over the existing core preset. |
| `cookbook-template/.pnpmfile.cjs` | The CLI-owned checkout hook, included by `cookbook apply` when the new host selects `SMRT_ROOT`. Published scaffolds omit it so the registry lock is compatible with inert desktop installation. |
| `cli/scripts/source-checkout.cjs` | Moved the existing product checkout integration intact except enabling the published-config path. `rg SMRT_ROOT/local checkout/npm_execpath` found no existing source-link service; build forwarding reuses createPackageManagerRunner. |

New tests `template-sveltekit/__tests__/cookbookApply.<name>.test.ts` use the existing
apply engine and actual adapter Server with offline packages; it is not a new
runtime or domain helper. ProfileIdentityRecipe extends SmrtRecipe in the
existing profiles recipe file and reuses Profile/ProfileType; CustomersRecipe
requires it without importing foreign models into commerce's recipe models.

### D2 prerequisite visibility and rebase interactions

An identity prerequisite has models and an empty `nav`; keep it in the cookbook
for activation, migrations and framework tools. Do not add its classes as
`features`: that is explicit navigation placement. The model-page loader accepts
only shell entries, so unplaced identity URLs return 404 and reference pickers
retain lookup access without linking to an invented page. Core's `app.describe`
uses the same placement boundary for assistant-facing list names.

The four applied-host proofs check active Profile/ProfileType HTTP collections,
refused identity pages, refused installed-but-disabled Leases, every list screen's
cookbook title, and sidebar/shortcut paths. Their labels must come from selected
recipe menus or cookbook layout overrides. The in-process host regression combines
same-name Profile replacement, dependency-only exposure, reference-page mapping,
durable business removal across restart and refusal of approval replay.

The integration rebase keeps its compiled-host Vitest aliases; D2's package-root
fallback was dropped. Inference settings retains integration's Svelte runtime
export alongside the new cookbook page export. Generated knowledge is rebuilt.
Reuse search: MCP review/core architecture context, the intent index, and name
and purpose searches for prerequisite/nav/features/describeApp in core, Svelte,
chat and UI found these existing projections; this follow-up adds no production
component, model, route or file. The packed-consumer fixture extends its existing
external-version map with parent-qualified selectors; its isolated pnpm regression
verifies CLI's MCP SDK 2.3.1 and app-mcp's 2.4.0 coexist without global pinning.

Packed providers retain `importPath`/version provenance when authored source files
are not shipped. Host preparation removes foreign absolute `filePath` metadata that is missing or
outside the actual installed owning package (even if a publisher checkout exists) before computing the source-root boundary; app source and existing linked
provider files still require matching digests. The subclass/snapshot fixture proves
missing or existing out-of-package publisher source is omitted, changed app source
is refused, and missing
app source is never discarded. No fallback import or verification bypass is added.

The installed-package boundary reuses core consumer-plugin's existing
`findInstalledPackageJson` resolver, now public; it follows real workspace links
without assuming published package source exists beside its compiled exports.


## D2 onboarding integration rebase

The apply overlay opts into `onboarding: true`, mounts the existing host endpoint
and `FirstRunOnboarding`, forwards `assistantIntroduction`, hides shell chrome on
first-run screens, and exposes the existing Settings restart confirmation. Fresh
renders the shared empty state. No second onboarding authority or component exists.

The four real generated hosts exercise welcome → skip AI → Fresh → owner approval
→ empty app, then Settings-style restart → their template → approval → populated
sections. Each creates a named Customer using the declared inline name/email/phone
inputs, reads the projected name, and checks readable Customer table headers rendered from its
actual generated effective web definition. Identity routes stay active while identity
navigation/screens remain absent. Existing host tests retain restart-safe holds,
live exposure, explicit/omitted STI create dispatch and reference label controls.

Reuse check: repeated MCP `review_smrt_project` and `build_context` for first-run
composition, writeThrough and display.list; read the intent index and searched
FirstRunOnboarding/createOnboardingClient/first-run/typed Customer/default columns
across UI, Svelte, chat, core and template. New scaffold files
`src/routes/onboarding/{+page.server.ts,+page.svelte}` and
`src/routes/api/onboarding/+server.ts` reuse the landed product's thin mounts of
host.onboarding and FirstRunOnboarding. They contain no new workflow/helper/model.
The existing Fresh, settings and layout mounts are extended. The packed CLI route
test includes onboarding so pnpm cannot silently omit it. Integration's authored
source aliases remain the sole Vitest host-resolution mechanism.

## Onboarding write-through regression

`__tests__/onboardingWriteThrough.integration.test.ts` starts with an empty cookbook and a
fresh local state root, claims an owner, completes onboarding/template approval,
and uses deferred activation with same-name app contact replacements. Each
bundled template exercises generated REST and the assistant create dispatcher
with a typed name/email and an untouched blank phone. It uses real SQLite,
sessions, permissions, approval and migration paths; only the external AI reply
and SvelteKit response helpers are substituted.

Reuse check: MCP review, the intent index and `rg` searches for onboarding, lazy
activation, cookbookHost, runtimeProfileReference, create-targets and inline
contact writes found existing host and generated-route fixtures, but none
combined fresh lazy activation with template approval and inline contact
creation. The new test composes the existing host, activation/route generators,
manifest catalog, real runtime writer lease and assistant stream reader. Its
empty Customer/Profile/ProfileType fixture subclasses reproduce the generated
app replacements; they add no production model or parallel write path.


The Q1 onboarding regression additionally starts each bundled template's contact
with name only, reads it through the generated item route, edits all contact
fields, reads projected list/detail values, clears email and phone, then checks
the refreshed list. It uses the same real owner session, template approval and
lazy activation path; it does not pre-apply a cookbook or replace REST handlers.

The CLI bridge mints scopes from its actual canonical MCP name map, intersected
with the original permission ceiling. The API catalog is larger than the package
MCP surface and must not inflate the token request (local tokens keep their
64-scope bound). No extra scope is minted for an operation that cannot be called.
The host stub regression asserts API-only deletes are absent from that bridge;
package MCP restrictions remain in force.

Yoga Studio's Customer omits public MCP delete; the bridge never widens it.
CLI turn tokens and tool lists use the selected cookbook's existing shell
placements, so dependency-only identity models remain available to framework
lookups without being offered as model-facing lists. Same-name app replacements
are matched through the registry's qualified identity. Inline Customer contact
inputs come from the existing write-through schema and ordinary save path.

The CLI path now captures thread-bound destructive MCP calls through the same
OwnerApprovalContinuations adapter as non-thread MCP. The existing chat owner
decision route resumes them with the original argument/permission ceiling, and
the executor rechecks the live MCP offer as well as permissions before effects.
No raw delete, new dispatch authority, route or approval store is added. The
driver observes the persisted outcome; a second decision cannot execute again.
The host publishes a persisted pending hold synchronously before returning its
MCP response; only terminal states are polled. This fixes a fast-response race
that reached chat's protected-result guard before the 100 ms poll. Observers are
bound to a random turn holder as well as the original thread/user/tenant, so an
unrelated hold cannot satisfy the wait. Approval ids from model output remain
unauthoritative. The extended CLI cases failed at that guard before this fix.

The per-turn `describeTool` callback reuses chat's existing label mechanism with
the shell's selected noun/label; successful inline create therefore says
“Added member Test Person” without exposing internal Profile identities. The
introduction reports only operations common to its offered lists, and model
guidance limits claims/alternatives to each live tool schema. It cannot promise
deletion for every list merely because one exposed list supports it.

Both stub CLI host cases check inline name/email/phone creation, inherited
contact-name projection, hidden prerequisite offerings, the canonical alias
mapping, recipe vocabulary, thread-bound continuation context, foreign-owner
refusal and one delete after approval with a refused repeat. Existing explicit
STI/replacement, reference-picker and restart/permission-revocation cases remain
intact; no separate model/reference dispatcher is introduced.

Local harness setup and Settings: [plugin mode](plugin-mode.md).

### Compiled cookbook catalog

`cookbookHostVite()` also provides `virtual:smrt-cookbook-app` (`app`). Pass that
value through the existing `createCookbookApplication({ app, ... })` seam to use
the validated build document and a slim installed catalog. The projection uses
`catalogFromManifests(manifests, true)`: recipe search/help is retained, model
schemas/methods are not. Model details still arrive through activation's deferred
data modules. Default file-based hosts remain supported. Rebuild after changing
installed recipes or the initial cookbook, as for the existing activation graph.
The preset's generated type directory receives `cookbook-host.d.ts`.

The generated module parses once and freezes its JSON records bottom-up. Both
activation preparation and host initialization share those immutable records.
Host initialization forks only its writable catalog envelope; app-model editing
continues to replace its own models array. Request/session/tenant state is not
shared through the catalog. Editable cookbook documents still use the engine's
existing independent copies, and registry schema copies remain independent.

| Behavior/invariant | Positive / negative case | Actor/context/executor/runtime/edge | Evidence |
| --- | --- | --- | --- |
| Slim catalog preserves features and recipe help | Existing catalog model selection plus optional rich projection; no object schemas in payload | Build-only installed metadata; no DB or provider requests; Node 26 + Vite public virtual module | Catalog unit suite, host generation suite and real Yoga/all-recipes harness |
| Immutable sharing preserves edits | Frozen model/array refuses direct mutation; host owns writable envelope | Separate per-tenant engine and model editor, existing transactions and permission checks unchanged | Host generation freeze test, full host model/history/approval tests |
| Unrelated modules remain untouched | Virtual resolve/load returns null for unrelated ids | Vite build/dev; no external contract | Host generation suite |

Reuse: MCP reviews for template-sveltekit/smrt-svelte and product app, the intent
index and searches by installed manifest, recipe catalog, virtual modules and
immutable metadata found `catalogFromManifests`, the host's `app` injection seam,
`prepareCookbookHost`, and the preset's generated type directory. No parallel
catalog, runtime route or provider implementation is added.

The same virtual module exports `initialApp` for the no-principal preferences
fallback. It uses `narrowCatalog` over the shared records, so resolving the initial
shell does not re-read every installed manifest. It contains only the initial
build document and no personal/request data. Person-specific preferences still
resolve `host.cookbookApp(principal.tenantId)` through the existing principal seam.

The host Vite plugin externalizes the Node-only `smrt-app-mcp` and `smrt-app-cli`
server seams. Plugin setup/config imports the CLI only inside its existing async
read/setup/connect operations, after the unchanged local-owner policy checks. This
keeps the published package responsible for resolving its SDK dependency and
preserves its deferred transport imports. Bundling a workspace-linked copy can
otherwise hoist the SDK into a shared host chunk despite dynamic imports. This
is a host packaging boundary, not an application-supplied external/alias list;
Node cookbook hosts already retain installed runtime packages. The generated
initial preferences data also preserves cookbook validation warnings.

The published-host startup test refuses CLI and MCP SDK resolution, then checks
the plugin's first-use read rejects with the original CLI import error. It fails
against the eager build. The existing real-token/SQLite/stdio plugin test still
covers setup, live tools, writes, owner decisions, revocation and secret refusal;
no auth, persistence, retry or protocol implementation is duplicated. Reuse searches
for CLI setup/config and bridge imports found `generateLocalMcpSetup`,
`saveCliConfig`, and the existing async plugin operations; no new helper is added.

## Which model answers, limits and assistant settings (#5005)

Every assistant turn asks for the tier the `chat.assistant.system` prompt
declares (`best`, read with `resolveChatAssistantTier`). The host
binds it per request: an API key through core's resolver, Claude Code, Codex
and a ChatGPT plan through inference's default tier binding
(`engineTierModel`: `fable`, `gpt-6-astra`, or the strongest ranked model the
ChatGPT account offers). The effort is the tier binding's
(`resolveEngineEffort`), else the engine's default. While durable onboarding is
unfinished or rerunning, assistant requests go straight to a workflow run
(`deferWorkflowTurn`). Deterministic Fresh/template preview and apply remain the
canonical onboarding operations. A chat turn that asks for a structural tool
(limited to workflow runs) is refused before execution and, with the owner's
`escalateToWorkflow` setting on, admitted as a durable workflow run; with it off
the turn ends with a refusal. Authenticated CLI MCP calls run the same check
before side effects.

The assistant turn's budget is `ASSISTANT_TURN_LIMITS.budget` (24 steps,
160,000 tokens, 10 minutes, 3-minute calls; 16,384 output tokens per call and
40,000-character tool results as loop options). It is stored on the turn's AI
run. Each CLI binding checks the same step count and wall time before
execution. A workflow step uses the change workflow's budget
(`WORKFLOW_RUN_BUDGET` in `host/workflow-runs.ts`, overridable by the app's
`workflowBudget` host option): 4 steps, 2,000,000 run tokens, 2 hours, 2 repairs;
per step turn 64 tool-loop steps, 32,768 output tokens per call, 400,000 tokens,
10-minute calls, 30 minutes, 120,000-character tool results. A workflow run pins
its engine, tier, model, effort and the preview setting when it starts.

`createInferenceSettingsPage(host.inferenceSettings, host.assistantSettings)`
adds the owner's assistant settings (workflow handoff, preview before applying,
removal approval, local AI protection) to the one inference settings panel. The
preferences facade preserves live owner checks, `inference.customize` and
revisions. The page's connection and candidate probes need `inference.customize`,
like the saves: they make the server request an address the caller typed. CLI fallback memos reuse host state, keyed by owner, engine,
requested model, CLI version and connection selection generation; the next
model is one step down the engine's tier binding order. Selection changes
invalidate old memos; an external CLI account change cannot currently be
detected by its sanitized status API.

[Workflow runs](cookbook-workflow-runs.md) run the cookbook change workflow on
`@happyvertical/smrt-workflows` (#4994): runs, checkpoints and events in core's
`_smrt_ai_*` system tables, one named handler job per run on the host's
TaskRunner (`claimFencing: true`). The host registers the workflow before it
starts the runner (creating it after throws `JobHandlerRegistrationClosedError`);
`host.shutdown()` drains the runner, then releases the definition. Each step is
an assistant turn over the registered prompt `cookbook-host.change.step`, run as
a child run of the workflow run with read-only tools, the pinned execution, the
original permission ceiling intersected with live permissions and the job's
signal. Technical prompts and raw model output stay server-side; progress is
projected to fixed person-facing notes. A ready proposal is applied by the
step's host check through the core cookbook service with a stable workflow
action identity (one native owner hold per gated action); preview-off applies
additive changes directly with change history, destructive changes keep
approval. Completing an approval re-runs that check without another model turn.
The owner-scoped `history(event)` read handler projects the normal
`app.history` result into browser-safe, undated entries for the existing Change
history component.

The existing assistant endpoint additionally handles owner-scoped `/runs`
status by thread and same-origin Stop/Resume. `createCookbookAssistant` enables
this transport so tab closure leaves the job alive and reopening restores its
progress. No setting grants authority, disables owner approval, or enables CLI
built-ins. Explicit Resume raises the run's token/time limits to the app's
current `workflowBudget` (never above it) while keeping consumed usage and the
pinned engine, model and step definition; a budget stop resumes only once the
stopping limit is raised (else 409), and a run whose worker died is recovered
instead.

The owner layout's `assistantToolCatalog` and plugin settings use one live,
principal-filtered host projection. Native cookbook definitions supply their
annotations, including `runTypes: ['workflow']`; MCP preserves that
presentation hint in `_meta.runTypes`. Provider function schemas remain
unchanged. This metadata cannot select a model or grant authority: tool
arguments retain their closed schemas, and delegated plugin tokens cannot write
owner assistant settings or start host workflow runs. Native decisions use `OwnerApprovalContinuations` and
its canonical adapters; the host carries the recorded native outcome into the
workflow run as its approval decision.

Under `vite dev`, editing a server file evaluates the app's `smrt.ts` again in the
same process. `createCookbookApplication` then retires the application it
replaces, and the new one starts only once that one's runners have stopped: job
handlers are process-wide. The desktop's model control keeps running.

Adapter-node emits `sveltekit:shutdown` after closing HTTP connections. The host
registers one listener for that lifecycle event and drains its existing TaskRunner
through the same idempotent `shutdown()` used by tests. Shutdown waits for any
in-flight initialization, stops polling and liveness via TaskRunner's normal stop
path, and releases the workflow definition. `dispose()` removes the listener with its
other synchronous registrations; callers embedding the host must await
`shutdown()` before closing their database. In-flight work can still read the
initialized host while it drains; shutdown never starts a new runner, and the
stopped host refuses subsequent startup.
If initialization failed after creating resources, shutdown still stops the
partially-started runner and releases the workflow definition. The original
initialization caller owns its error; only cleanup failures reject shutdown.
No signal handler, forced process exit, detached runner or timer unref workaround
is added. Tests use the actual runner for idle and initialization-race shutdown,
reject first initialization after the shutdown event, and clean a runner that
started before initialization failed without a second failure or exit-code change.


C4 follow-up: `/favicon.ico` redirects with public caching to the shipped
`/favicon.svg` before runtime authorization/initialization (browser requests need
no owner session). Cookbook host regression checks this conventional icon path.
OpenAI models reuse inference's reviewed rankings and single-step fallback;
ChatGPT catalogs stay account-bound, and fallback memos include catalog and
connection generation. Codex gets the same fallback-store seam as Claude. No app-local engine, token or approval implementation is introduced.

Drive-by validation repair: onboardingWriteThrough's test fixture uses core's public
`resolveManifestPath` rather than assuming every package emits dist/manifest.json.
Products exports dist/lib/manifest.json; dropping it made all four template
activation cases fail with ContractLineItem -> Product unresolved. All original
REST/assistant write and linked-contact assertions remain. No production registry
or exposure behavior changes.

`onboardingWriteThrough.integration.test.ts` retains the generated contact route coverage for
every bundled template. Mechanic additionally adds a field through the existing
host MCP HTTP workflow and through a three-step workflow run with the native owner
approval POST. There is currently no structural field-editor UI in this product;
the MCP case exercises its existing HTTP mutation seam rather than claiming a
browser editor. Both cases start with the real generated REST fallback, then
exercise the edited dynamic URL and reopen the host over the same on-disk SQLite
app after restoring compiled registrations. This is a same-process host replay
with the existing runtime and public activation coordinator's stable scope;
the fresh host/editor/job worker retains the composed activation gate. The
runtime-owned database handles stay alive until both hosts have drained and are
closed once in final teardown. Separate-process restart belongs to the built
product browser gate. These cases preserve the same-name configured app
Customer's curated columns, API metadata, cookbook policy/exposure, original rows
and custom value. No template-host route workaround is added for a core registry
or exposure defect.

The host opts chat and its client into generic public tool presentation. Trusted
internal step SSE retains its structured handoff; public events and thread reads
exclude internal step rows and render legacy unmarked tool rows generically.
Approval captions come separately from bounded core editor command summaries or
the existing manifest's business noun and trusted local-client label; unsafe
identity labels, tool/package syntax and implementation captions use the fixed
review fallback. This presentation does not change the stored hold or execution
authority, and safe business previews persist after completion. Change history
retains its count/order and stable technical DTO keys, but displays human command
captions with a safe fallback and no revision labels, raw edits or invented dates.

Workflow runs begin by proposing. Without an explicit app step count
(`workflowBudget.steps`), checked scalar/choice/money field additions, field
rename/hide and list-label rename on one existing list can complete after the
first step. Exact canonical descriptor identities/aliases come from normal
`app.describe`; uncertain or complex work expands to the configured maximum.
See [workflow runs](cookbook-workflow-runs.md) for boundaries.

Settings at `/settings/inference` is titled Assistant. Native execution keys
its memo by CLI version and owner engine generation, scoped by tenant, owner,
engine and requested model; a remembered model never becomes the key for
another fallback.

Canonical approval captions describe pending, approved and executing changes in
prospective language; successful captions and history describe completed changes.
The bounded human-caption validator preserves business labels and rejects unsafe
implementation/identity labels. Recipe and template captions reuse their canonical
catalog labels. Whole remove grammar changes to “Remove … and keep its data”;
Undo is “Reverse the last structure change” and completed history is “Reversed
the last structure change”, without promising record restoration. Stored approval
summaries, operation bindings, receipts and history commands are unchanged. Tests
cover delayed real execution through these statuses and its actual Undo/history,
as well as Settings-to-native memo selection and scope/key invalidation.

The browser assistant observes canonical approval responses through its existing
transport. Once it has seen a pending, approved or executing hold, a later
`succeeded` response refreshes application data once for that hold. A decision
response still has its existing immediate refresh; when that response is only
approved, its later completion causes a separate refresh after the effect. An
immediate succeeded decision is not refreshed again by subsequent card polls.
First-seen historical success, including after transport recreation, is inert;
terminal refusals never count as successful completion. No workflow-run/approval
correlation metadata, additional poller or authority is introduced. This covers
approval completion, not arbitrary preview-off run completion.

The cookbook Settings composition connects OwnerApprovalsSettings's optional
`onsettled` callback to the existing `invalidateAll`, separately from `ondecided`.
Its observer owns approval discovery and canonical status polling; whole-page
timed invalidation is unnecessary. The vanilla template Settings page remains
the section menu and has no approval composition. Client tests cover delayed
approved/executing/succeeded observations, stale responses, historical success,
transport recreation, refusal states and unchanged send/resume/decision behavior.

Native approval presentation follows the same offering source as its saved
continuation executor: plugin and thread holds use the app manifest with the
saved permission ceiling; external non-thread MCP holds use generated MCP
definitions. An app-native delete may legitimately be offered while that model's
generated MCP delete is excluded, so MCP eligibility cannot be a prerequisite
for its person-facing preview. The exact saved tool must still belong to the
continuation's allow-list. Safe business vocabulary comes from the registered
current placement/layout, and the client label from the canonical continuation;
raw stored summaries never become a native preview fallback. The plugin fixture
retains its original MCP-enabled case and separately covers API-only native delete
through a real delegated token, pending and succeeded owner-list captions, one
actual deletion and unchanged ledger summary.

One private same-file placement resolver supplies registered identity matching
and layout/noun precedence to the manifest, generated MCP and native approval
presentation paths. An unknown qualified identity returns no placement before
entry matching, so two missing registrations cannot match through undefined
values. A retained hold for an unavailable model stays a generic review caption;
the owning plugin fixture checks this without executing or approving that hold.

## S1 assistant safety composition

The assistant-settings facade stores per-app owner safety choices. Reads report editability only for a verified owner session; writes/reset require that session, live owner membership and revision checks, and protection-off requires explicit confirmation. No tool exposes these settings. Both the built-in chat policy and native/model MCP dispatch read the same removal preference. Only a short-lived token bound to this host's actual thread may opt out; outside MCP/plugin/local tokens always hold. Purges stay held. Only canonical single-record deletes from placed app-data lists receive trusted `recordDeletion` metadata; chat refuses that waiver for security/control identities and sensitive models. Native cookbook services always hold structure removals, undo and recipe disable, independently of both owner settings; workflow preview remains independent for non-removal changes. There is no host-side structural waiver or duplicate downstream check. Existing CRUD/audit execution is retained. CLI protection reaches turn specs and the same mode-specific readiness preflight; it never alters credential or cancellation boundaries.

Reuse check: smrt-dev-mcp reviews and purpose/name searches covered app-runtime, chat, core, inference, preferences, smrt-svelte, template-sveltekit and app-shell, plus `docs/knowledge/intents/index.md`. No new production files/components/helpers were introduced. Extended the existing settings types/facade, approval policy/authority, CLI specs/parsers/preflight, failure reporter/redactor, runtime cookie, ConnectAi route/client and UI primitives.

In-flight removal settings: the MCP boundary honors both the current owner preference and the running turn's existing `requiresApproval` gate. Tightening can add a hold immediately; relaxing never waives a hold already bound to that request. This prevents an effect from running and then being rejected by result authoring. CLI host tests flip the preference just before MCP execution and still require the original owner decision exactly once.

The browser gate accepts `SMRT_BROWSER_TEST_PORT` to reserve an assigned loopback port. Installed Chrome is supported through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; this worker used port 4969.

The shared prepack script verifies and reuses prepared CI artifacts without
building dependency closures. Outside CI it builds and verifies the host itself;
its dependencies must already be built. The real CLI/template tarball tests build
both closures in `test.before`. Release shards restore `dist` without `.turbo`;
packing preserves the prepared exports and all dependency artifacts.

The bundled-template integration fixtures declare commerce, inventory and events
as test dependencies, so a template-only dependency build includes their real
recipe manifests. The lazy onboarding fixture links only this declared runtime
closure, using the desktop build script's existing `readWorkspacePackages` /
`workspaceClosure` functions. It must not link every workspace package: doing
so makes unrelated, unbuilt activation imports a prerequisite for M5.

## Installed native recipe operations

Pass `nativeRecipes` to either host constructor to opt into installed operation
surfaces. Supply the package's literal `RecipeSurfaceProvider` registrations,
`installed` manifest-backed relationship registrations and the host's normal
cookbook catalog. The registry contains the actual package-created operation
surfaces. A request can propose grants and binding settings for those
registrations. It cannot install a package or provide a handler or module path.

Mount the host's `recipeSurfaces.approval` on an owner-only same-origin route.
A preview request contains `{ action: 'preview', choices?, settings? }` and
returns the installed offers, exact proposed grants and transaction
delegations, the current revision and a review digest. Confirm with
`{ action: 'approve', revision, digest, choices?, settings? }`, repeating the
reviewed selections. Use a direct owner session. Revoke the current approval
with `{ action: 'revoke', id }`. Approval state and audit are committed together
on the tenant's existing cookbook row. Relevantly changed recipes need a new
approval. Unrelated cookbook edits and compatible package patches retain grants
when the same authority can still be verified.

Binding settings are keyed by recipe ID, then slot ID. Package hosts supply a
pure `authorizeBinding` for option and capability checks and may supply
`validateBindingSettings` for checks against authorized records on the given
database executor. Read approved settings for package actions from
`recipeSurfaces.bindingSettings(tenantId, recipeId, bindingId, transaction)`.
Use the package's already scoped operation context to get the tenant.

Mount `recipeSurfaces.rest` in an API catch-all; the path after the prefix
uses the package's declared REST address. Server-rendered forms can use
`definitions(locals)` and `invoke(recipeId, operation, locals, input)`.
Native tools on the assistant and MCP use the same dispatcher. Session and
credential permissions cap the stored approval.

Supply qualified `readOnlyModels` to keep protected models and their
replacement aliases out of generated transports. Native operation forms may
use the tenant-scoped `references(model, locals)` and `modelRows(model, locals)`
reads. The compiled host must declare the reference's model, read permission
and projected fields in `references`. The browser supplies no fields or
query. Projections respect package field read permissions and hidden fields
in active recipes and the current cookbook. Declared datetime fields use UTC
ISO 8601 strings with millisecond precision. Invalid datetime values are omitted. Hosts in this profile refuse
terminal-based assistant execution. A separate CLI
process must initialize the same exposure guard to use generated commands.

Use `nativeRecipes.setupOperations` for a small set of package-owned writes an
owner must complete before reviewing the full recipe bindings. Each entry
chooses the recipe ID and operation from the installed, active recipe. The
setup operation cannot depend on a required binding or delegate a sibling
effect. Expose `recipeSurfaces.setup` on a dedicated same-origin POST route.
A request with `{ action: 'preview', recipeId, operation, input }` returns the
exact reviewed arguments and operation with a signed digest and a current
cookbook revision. Repeat those arguments with `action: 'approve'`, the digest
and the revision. The selected operation also requires its existing package
permission in the direct human owner session and in the live tenant role.
The host checks the review and runs the package write and its audit in one
SQLite transaction. Setup approval applies only to that call. A nominated
setup operation is reserved for this route, including after full cookbook
approval. Ordinary recipe REST, server, assistant, MCP and delegated operations
use the tenant's durably approved bindings. An existing approval that included
a newly reserved operation needs fresh review.


### Workbook import in the native stock profile

`host/workbook.ts` reads the rows, `workbook-tables.ts` finds which rows belong
to the chosen table, `workbook-match.ts` compares them with the app, and
`workbook-apply.ts` saves and applies the reviewed plan.

- **Rows:** a blank row does not end a table. Rows with the same columns below
  the gap belong to it; a table with other headings does not. Every row left out
  is in `preview.leftOut` with its sheet, row numbers and reason. A row that
  cannot be read stops the review and is named by its number.
- **Products:** a code links first, then a name when exactly one product has it
  in the same unit. Several matches, another unit, or a code and name that
  disagree become a question; nothing is linked or created by guess. The answers
  are part of the reviewed plan and its digest. A hidden product is never linked;
  its code stays taken, so a new product for that row gets a made-up code.
- **Answers:** `decide` in `workbook-match.ts` is the only place that puts product
  rows on a product. An answer is used, or its question is shown again; matching
  only suggests. "New" joins another new product only for the same code, name and
  unit, and only when there is one such product. A place has one answer, however
  its name is written. `workbookAnswers.test.ts` checks this for small workbooks.
- **Repeated sales:** a line ID counts together with its receipt. A sale equal to
  one already imported is listed as a possible repeat. The owner leaves the rows
  out or says they are different sales before the import can be saved. An answer
  counts only for the repeats it was given to (`repeatsFor`).
- **New stock counts:** stock for a product that already has some is a recount.
  The review shows the old and new count, and Apply posts the difference as a
  stock correction with the reason `stock-count`. Products that are not in the
  workbook keep their stock.
- **Reads:** comparing needs the owner's `products.read`, `skus.read`,
  `inventorylocations.read` and `stocklevels.read`. Without one, the review gets
  nothing from the app and cannot be saved.
- **Changed app:** the plan records what it was compared with. If products, stock
  or imported sales changed since the review, Apply refuses and asks for a new
  check. Applying the same file and mapping again returns the first receipt.
- **Missing features:** the review returns `missing` (recipe id and label).
  `workbookImport.addFeatures` turns them on through `recipes.enable`, as the
  owner, and keeps the upload and its mapping.

Units are checked against prior workbook evidence for a SKU and any approved
stock binding, including when the SKU code has changed. History-only imports
retain the original catalog and opening movements.
A grouped sale can have blank counterparty cells. Populated cells must contain
a readable name, and the names must agree before Apply can record the sale.
Refresh a pending review if it predates validation of blank counterparty cells.

## Native stock-level lookup (#6293)

`NativeCookbookRecipeOptions.stockLevels` mounts Inventory's read-only
`inventory_stock_levels` lookup as an assistant tool, a local MCP tool and
`GET /api/recipes/inventory/stock/levels`. It is not a provider operation, so the
approved authority fingerprint is unchanged. The host reads through the same
permission-checked `readRows` projection as the Stock levels view, so quantities
match it; the Unit column and the lookup's unit come from the owner-approved
stock bindings (`units`, conflict shown as no unit). `recipeSurfaces.stockLevels`
returns null unless the principal holds all required permissions and Inventory's
stock recipe is approved and active for the tenant. An installed Inventory
without the exports leaves `stockLevels` undefined. The cookbook-template wiring
is `cookbook-template/src/lib/server/native-recipes.ts`.

## Attention queue and owner approvals (#6405)

`createCookbookHost` returns `attention`: `list(event)` (owner only, throws
`AttentionAccessError` `unauthenticated` or `forbidden`) and `state(event)`
(null for a non-owner, else `{ ok, count, unavailable }` for the nav badge). It
is built by `host/attention.ts` on `@happyvertical/smrt-attention`: one
`listAttentionItems` call per source, so a failing source is reported in
`unavailable` while the others still list. Each source re-checks that the caller
is the human owner of the tenant. Sources: `approvals` (pending owner approvals,
`approvalAttentionSource`) and `changes` (workbook imports with no receipt,
`workbookAttentionSource`, only when `nativeRecipes.workbook`). A new source is
one more `{ id, load }` entry in the host's source list; its items carry `data`
of the `CookbookAttentionData` union and an `href` to the page that resolves it.

`/approvals` decides through `POST /api/assistant/approvals/:id/decide` with
`{ approve, expectedRevision }`; `approvalRevision` is a digest of the record,
checked in the host's assistant handler. The owner's own same-origin session
must send it (`400 revision_required` when absent, `409 stale_revision` when
changed); the approvals the route lists carry it as `revision`, and the
assistant dock card, Settings cards and `/approvals` send it back. Other
callers reach the route's own refusals unchanged. MCP gets `attention_summary` (kind and count) only;
see `agents/ui-api-mcp-parity.md`. No schema is added: the sources read the
approval store and `_smrt_cookbook_workbook_imports`.

## Owner questions on Attention (#6405)

`/attention` is the owner's one queue. A question is answered, dismissed and
reopened there, on smrt-projects' questions and waiting records (`ProjectQuestion`, `ProjectWaitingItem`, `ProjectDecision`,
`ProjectGovernanceEvent`, `ProjectQuestionEffect`): no model of its own. Boot
activates exactly those five models (`QUESTION_MODEL_IDS`, added to `alwaysOn`
when the generated activation manifest has them). `host/generate.ts` adds the
`@happyvertical/smrt-projects/questions` subpath to the generated consumer
packages and leaves the full `smrt-projects` manifest out of the catalog, so
no other projects model or recipe is installed. Boot is additive and
forward-only: it creates the five tables when missing and never alters another
table (`cookbookWaiting.boot.integration.test.ts`).

`host/questions.ts` builds two `ProjectQuestionsService` instances:

- the tool side (assistant `extra()` and the `/mcp` workflows) can only
  `waiting_raise`, `waiting_list` and `waiting_read`. Its authorizer allows only
  an `agent` actor, only those three actions, and only a question owned by the
  tenant's human owner; `raise` overwrites any caller-passed owner. The service
  marks every authorized actor a manager, so the authorizer is the whole gate:
  the stock `project_questions_*` tools and REST surface are never mounted.
- the owner side (`host.waiting.list/history/answer/dismiss/reopen`) takes the verified
  session principal, requires a same-origin `Origin` for a resolving call (a
  missing one is refused), and is reached only from `routes/attention`'s form
  actions. Each resolve names the revision the page showed (stale is a
  conflict, nothing changes) and a request key derived from it (a repeat is a
  replay with no second event).

A raiser is one conversation or one credential, never a shared label: the
assistant's actor root is `assistant:<threadId>` (the chat turn's server-set
thread id, or the bound CLI turn's thread) and an MCP caller's is
`client:<label>#<tokenId>`. A caller with neither id (an MCP session with no
token, a turn with no thread) can raise but its `list` and `read` fail closed.
`raise` checks its arguments against `RAISE_INPUT_SCHEMA`; there is no limit on
open items. The page reads open questions (up to 500, then says how many more)
apart from history: answered and dismissed, latest decided first, in a closed
"Answered" section that shows 20 more at a time. `/waiting` redirects to
`/attention`, and `#question-<id>` names one row.

What the assistant sees: `raise` returns id, revision and status; `list` and
`read` return id, status and urgency, and only for items that conversation (or
token) raised. Question text, brief, recommendation, link and spend are never
returned to a tool. The one deliberate exception is the owner's answer: once
decided, `waiting_read(id)` returns the chosen option and answer to the raiser,
so blocked work can continue on its next turn. Nothing is done on the owner's
behalf. The answered `ProjectQuestion` (status, selected option, answer,
governance events) is the recorded decision: answering does not also write a
`ProjectDecision` row (that model is activated but unused by this page).
Attention's third source is `questions` (kind `question`, each linking to
`/attention#question-<id>`); a source that fails reads "unavailable", never
empty.

## Document intake (#6405)

`host.intake` takes one PDF from the signed-in owner, keeps it on this machine
and extracts its embedded text. The owner reaches it through the same-origin
JSON routes below (and the `/intake` pages built on them); there is no MCP tool
or generic REST route for it, and nothing here may be reached by the
assistant, an MCP client or a plugin-delegated token.

- **Catalog.** `host/host-owned.ts` lists packages the host registers itself.
  `@happyvertical/smrt-ingestion` is one: installing it adds no `ingestion.*`
  recipe or generic surface (`cookbookHostOwned.integration.test.ts`).
  `smrt-assets` and `smrt-tags` are host-owned too: the stored originals are
  `Asset` rows, and an app that lists either package would otherwise offer
  `assets.library`, `assets.attachments` and `tags.taxonomy`. Driven for real,
  an MCP client holding the owner's recipe scope enabled `assets.library`
  without approval and `Asset` opened on REST, CLI, MCP and the assistant
  (`cookbookIntake.surfaces.integration.test.ts` now pins that every model of
  the three packages stays closed on every surface, that those recipes cannot
  be found or enabled, and that the MCP and assistant tool lists name nothing
  about documents, files or tags). No cookbook, fixture, example or template in
  this repository names those recipes; an app that wants an asset library of
  its own needs a different mechanism. All three packages are required peers
  and are registered as providers (`INTAKE_PACKAGES`); an app without them
  fails at generate time. `attention_summary` already covers documents (kind
  `document`, a count), so there is no intake tool; the summary is withheld
  from the plugin's delegated token.
- **Schema.** `host/intake-models.ts` lists the 22 models registered for storage
  (13 ingestion, 7 assets, 2 tags) and adds them to the always-on activation
  set, filtered to what the manifest has, so an older build still boots a newer
  profile. Boot creates missing tables additively
  (`cookbookIntake.boot.integration.test.ts`).
- **Authority.** `host/intake.ts` builds the `IngestionService`. `authorize`
  allows only an `owner:<id>` actor on a receipt the same owner made (checked
  live against the tenant owner, through the executor ingestion hands in), and
  the host's `worker:intake` actor for read, process and delete. A bare user
  id, assistant, MCP client or plugin principal is refused for every operation.
  The service is reached only through `intake.session(principal)`, minted after
  an owner check. `execution` has one handler, `tricia.intake.review`
  (`reviewOnlyHandler`), and a policy of three layers that offers it to the
  asking owner session only. The handler is a playbook with no operation: it
  cannot be previewed, validated, expanded or applied, nothing proposes it (no
  proposals provider is configured) and the transport has no start-action
  route. It exists because ingestion 0.79.8 authorizes `resolveItem`
  ("handled, no action") only under a handler the item's captured ceiling
  offers (`IntakeExecutionService.reviewerAccess`). Items uploaded before this
  handler existed carry an empty ceiling and cannot be closed.
- **Upload.** `POST` one multipart `file`; same origin required, session cookie
  only (any `authorization` header is refused), `%PDF-` signature and `.pdf`
  extension, at most `MAX_INTAKE_UPLOAD_BYTES` (50 MiB, under Tricia's 64 MiB body
  limit). The client file name is display text only; bytes go to
  `<profile>/assets/intake` under generated names (`AssetRuntime`, real-path
  contained).
- **Jobs.** A named handler on the `ingestion` queue, run by a second
  `TaskRunner` (concurrency 1) so `default` is never starved. It claims,
  extracts with unpdf (embedded text only; no OCR, vision or speech; pages
  without text are `unsupported_type`), reads those pages on the Mac where it
  can (below) and completes. Limits: 1,000 pages, 10 minutes,
  2 GiB worker heap, 16 MiB output; the lease is 5 minutes longer than the
  timeout. A crash or timeout fails the analysis, so
  the item shows `needs_attention`, never a stuck state. A timer runs
  `repairDispatches`, `repairDeletions` and `sweepRetention` every minute.
  The child process has no OS native-memory cap (the host promises it).
- **Scanned pages.** On an Apple silicon Mac (macOS 13 or later) whose desktop
  app passes `SMRT_DESKTOP_APPLE_BRIDGE`, `host/page-text-recognition.ts`
  wraps the extraction adapter: pages reported as having no text go to the
  helper (`ocr`: PDFKit renders them, Vision reads them, on this Mac, with no
  download). Recognised pages are ordinary page segments whose provenance is
  `apple-vision`. A blank page, or one the helper did not answer,
  stays `unsupported_type`. Extraction and recognition share
  the one extraction deadline. Elsewhere (Intel Mac, Windows, Linux, no
  desktop helper) scanned pages stay `unsupported_type`. Documents extracted
  before the helper existed are not read again; upload them again.
- **Retention.** `INTAKE_RETENTION_MS` is the longest ingestion permits (it has
  no cap; deadlines are ISO text, so the year must stay four digits). It is an
  owner-decision placeholder: the sweep never expires earlier.
- **No network.** The extraction test runs under the Tricia network guard.
- **JSON transport for the review components.** `host/intake-api.ts`, reached
  as `host.intake.api` from the one route `routes/api/intake/[...path]`. Each
  route asks `intakeSession` for the owner session first: any `Authorization`
  header (MCP, plugin and every other bearer) is 403, no session is 401, a
  non-human principal or a non-owner is 403, and a changing request must carry
  this server's `Origin` (a missing one is refused). Any request a browser
  labels `Sec-Fetch-Site: cross-site` is 403, reads included. Failures answer
  `{ "code": ... }` only (401 unauthenticated, 403 forbidden, 404, 405, 412
  stale, 413 too large, 415 unsupported, 428 precondition required, 400
  invalid, 503 unavailable), never a message from below. Everything is
  `Cache-Control: private, no-store` and `nosniff`.

  | Route | |
  | --- | --- |
  | `GET /api/intake/items?state&cursor&limit` | the inbox page (`IntakeReviewHost.list`), with each row's `ETag` and why failed rows failed |
  | `POST /api/intake/items` | one PDF in a multipart `file` (50 MiB; the body is checked before it is read) |
  | `GET /api/intake/items/:id?cursor` | `IntakeReviewHost.load` plus an `ETag` header and body field |
  | `POST /api/intake/items/:id/resolve` | "handled, no action"; JSON `{ "requestId", "reason"? }` (at most 4 KiB, counted as read; the reason at most 500 characters) and `If-Match` |
  | `GET /api/intake/items/:id/evidence/:evidenceId` | the stored original |

  The `ETag` covers the item id, its extraction revision, its processing state
  and whether it is closed. Ingestion's `ResolveItemInput` has no revision of
  its own, so the host compares `If-Match` with the item's current ETag first
  (missing is 428, different is 412) and then calls `resolveItem`; an item
  that changes between the two steps is the one remaining window (upstream:
  `expectedRevision` on `ResolveItemInput`). The original is served inline
  only when it is a verified PDF; anything else is an opaque attachment with a
  fixed file name (the client's name never reaches a header). It carries
  `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src
  'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`
  and `no-store`. CSP `sandbox` is left out on purpose: it stops the browsers'
  built-in PDF viewers from drawing the file.

  `cookbook-template/src/lib/intake-client.ts` is the browser `IntakeReviewHost`
  over those routes. It implements `list`, `load`, `upload` and `resolve`
  (sending the ETag it last saw; none is a 412 before any request); `preview`,
  `decide`, `apply`, `candidates`, `assign` and `split` reject without a
  request, and the optional calls are left out so the components draw no
  control for them. The published `IntakeInbox`/`IntakeReview` are used as
  they are. File names are the owner's own and appear only on these pages and
  routes (never in attention, MCP or logs). The closing actor id is never
  sent: a closed item reads as closed by "Owner".
- **Pages.** `/intake` (inbox: PDF-only picker, the plain statement that the
  file stays on this computer and its text is read on this computer, the 50 MB limit,
  rows for processing, needs attention and failed) and `/intake/:id` (the
  published `IntakeReview`, with a banner when pages have no text, saying that
  scanned pages are read only on Apple silicon Macs with macOS 13 or later). Both `load` functions only check
  the owner; everything else is read through the routes above. The nav entry
  "Documents" sits before Attention and, like it, shows
  only for the owner. `IntakeScope.svelte` replaces the one published help line
  that offers "documents, images, email, or audio" with "Choose a PDF file";
  no other published string is overridden. `@happyvertical/smrt-ingestion` is a
  production dependency of the template so its catalog is composed
  (`generate-application-catalogs`).
- **Attention.** A `documents` source (`createCookbookAttention` in
  `server.ts`) lists the items in inbox state `unresolved` or `failed` through
  `intake.owner.pending`, which returns ids and states only, from a session
  minted for the verified owner. Each row's title is the one fixed phrase
  `DOCUMENT_ATTENTION_TITLE`, its data is `{ kind: 'document', itemId, failed }`
  and its link is `/intake/:id`: no file name or extracted text reaches the nav
  count, the attention page's data or the coarse `attention_summary`
  (kind `document`, count; no new MCP tool is needed). The `/attention` page
  shows its own translated title and kind. Processing items are not counted. At
  most 1,000 items are read; beyond that the source is `unavailable`, never a
  low count. `intake.attention: false` leaves the source out for a unit host
  whose database has no document tables.
- **Tests.** `__tests__/i18n/intake-pages.dom.test.ts` (page states, hostile
  filename, close sends the shown ETag), `attention-nav.dom.test.ts`, `cookbookIntake.test.ts` (authorize, upload checks, source
  invariants), `cookbookIntakeApi.test.ts` (every route's auth, origin, size
  and revision rules; evidence headers; the browser client),
  `cookbookIntake.integration.test.ts` and
  `cookbookIntake.review.integration.test.ts` (real boot: upload, list, load,
  close, stale decisions, every non-owner principal refused).

## Models on this computer

Every model that runs on the owner's computer, downloaded here or on a local
server such as Ollama, gets the same turn (`localTurns` in `host/server.ts`): the
owner's records, their recipes' operations, and lists and fields directly. Which
of its changes wait for the owner follows the model's grade or the owner's
`localAutonomy` setting (`host/model-grades.ts`, see `onboarding.md`);
`allowRemovalsInChat` counts only at the level of an online AI. Both also
get recipes, templates, questions and workflow runs, as any AI here does; only
the app's own list and field tools stay out, because `lists.change` does that
work without a planned run. Tool definitions and results are bounded by the
context the model really has (`localRoom`). Online services add and edit
at once and hold removals.

Connect AI always offers "Run a model on this computer" when the host can use a
local server, even before one runs. Where no model can be downloaded (today
everything except Apple silicon Macs), the screen says to install Ollama.

## Help

A product's own Help is the `.md` files in the directory `SMRT_APP_SHELL_MANUAL_DIR`
names, one chapter each, in file-name order. With any, the host serves `/help`, adds
Help to the account menu and offers every AI the read-only `manual_search` tool under
`app.help`. Without, none of these exist. Help is public product text: never put
records or credentials in it.

## Corrections by hand (#6496)

- The product page (`/m/products/Product?record=`) and the sale page link to the
  package's own approved operations. Pages add no write path of their own, so a
  correction by hand and one by the assistant leave the same history.
- `references[model].hidden` says which rows the owner has hidden. `modelPage`
  leaves them out unless asked (`'only'`, `'include'`); reads by id still answer,
  so past sales and stock keep their names.
- A package form may set `record` (the field naming what it changes), `list` (the
  list a person fills in row by row), and per field `among` (offer only records
  with these values) and `from`. A form with both `record` and `list` opens only
  from its record and is left off `/operations`.
