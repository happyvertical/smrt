# Connect AI (`./connect-ai`, `./connect-ai/server`)

`tool_host_policy` is an inference startup failure, not a signed-out state.
Connect AI shows its translated app-only-tools incompatibility, suppresses ready
and In use, and offers Check again. It never enables the CLI's built-in tools.

CLI readiness requires `ready === true` from inference's startup preflight,
not merely installed/signed-in or a stale top-level `configured` snapshot.
Both presentations and the onboarding `onchange` gate use this same condition.
Each engine is missing, signed out/unknown, installed-but-unusable with its fixed
reason, or preflighted ready. Only the last may say In use / assistant ready.
The native Codex compatibility/options evidence lives in inference's
[engine contract](../../inference/agents/engines.md#codex-01621-compatibility-evidence-and-owner-options).
Mounted tests refuse absent preflight even when `configured: true`; existing
positive sign-in fixtures explicitly complete preflight before selection.
Both presentations call that final state “Ready in this app”; compact hosts
retain the validated CLI version in the translated ready message. Installed and
signed-in alone is never the final readiness claim. Tricia delegates its state
GET to the shared route helper and supplements only host presentation metadata.

`ConnectAi` is a Provider-free, Svelte 5 onboarding step or settings panel. It
composes smrt-ui Button/Card/Badge and translated `ui.connect_ai.*` messages,
with token-only styling, heading/region names, live status, accessible errors,
external-link announcements and keyboard controls. It uses plain product names.
`variant="onboarding" | "settings"` shares the same engine policy; `onchange`
reports the selected engine's readiness to the host's next-step button.

```svelte
<script lang="ts">
  import { ConnectAi, createConnectAiClient } from '@happyvertical/smrt-svelte/connect-ai';
  const client = createConnectAiClient({ endpoint: '/api/connect-ai' });
</script>
<ConnectAi {client} apiKeyHref="/settings/inference" />
```

## Screens

Onboarding and Settings show the same screens. The first is a short list of
choices, at most four, always in this order and only when they can work here:
this Mac's built-in AI, Sign in with ChatGPT, Run a model on this computer, I
have an API key. It waits (at most three seconds) for the local reads, so a
choice never appears and then goes. What is connected sits above the list with
**Change**. Installed CLIs are one quiet link ("Use Claude Code instead"), not a
choice. No form, licence, model detail or legal text belongs on this screen.

Each method has its own screen with Back, a heading that takes focus, and only
what it needs. ChatGPT: the official button, waiting, errors, the preview note.
On this computer: the managed model card, then detected local servers. API key:
the host's form. Tools: one row per installed CLI. The ChatGPT, API key and
tools screens say that what is asked leaves this computer. A screen that does
not exist here (hosted, or no such capability) falls back to the choices.

- `screen` (bindable) is the open screen. `connectAiNavigation(() => page.url,
  goto)` keeps it in the address as `?ai=`, so browser Back and reload work;
  opening pushes an entry and Back to the choices replaces it.
- `apiKeyForm` (snippet) shows the host's existing key form on the API key
  screen. Without it the screen links to `apiKeyHref`.
- `presentation="compact"` only leaves out this component's own title, for a
  host that shows one. `additionalProvidersLabel` is ignored and `onUseApiKey`
  is deprecated.
- `client.stopUsing` is optional. With it, and a `selection` revision from the
  host, the connected method's screen has "Stop using this" and says what stays.
  It goes back to no AI: a host with `selection`/`stop` forgets only the choice
  it was shown (409 when that changed), never a download, key or sign-in, and
  nothing may answer until the person chooses again, not even a default.
- `client.builtInModel` (`state`, `use`) is optional:
  `createConnectAiClient({ endpoint, builtInModel: true })` reads and selects it
  through the host's authenticated `/api/connect-ai/built-in-model` route. The
  Mac choice is listed only when `ready`. `turned-off` and `preparing` show one
  sentence about System Settings instead, and `unsupported` shows nothing. When
  it is the selected AI and cannot answer, Connect AI says so and nothing else
  is chosen (`builtInModelActive: false`).

Opening, leaving or abandoning a screen saves nothing. Only an explicit action
or the completion of a sign-in started here changes the selected AI. The latest
explicit choice wins: after another choice, "Stop using this" or a pressed key
Save, the sign-in still completes but selects nothing. One recovered after a
reload selects its AI only where none is chosen.

`apiKeyHref` points to the host's existing inference settings panel/controller
(`@happyvertical/smrt-inference/svelte`, `createInferenceSettingsController`).
That surface owns provider choice, key entry, origin binding and smrt-secrets
storage. Connect AI receives only `apiReady`; it has no key form or key storage
API of its own (`apiKeyForm` renders the host's). Such a form saves through
`saveApiKeyChoice` (`./connect-ai/server`): all checks first, then the service,
key and engine in the host's one transaction, read back before it commits.
`apiKeySubmission` turns the compact form's two callbacks into that one request,
and `showApiKeyProblem` moves to the refused field. `apiKeyMatchesService` is the
host's check that a stored key belongs to the service named on screen. Returning from settings/focusing the page refreshes status.
The component never reads or renders tokens, account credentials or upstream
errors. It translates fixed errors and only renders an inference-validated
ChatGPT authorization link, with another browser protocol/host guard. Installation
URLs come from inference's canonical CLI metadata. The existing `safeHref` guard
is reused for ordinary links.

A server route exports `mountConnectAiRoutes({ authorize, openBrowser? })`'s
`GET` and `POST`. `authorize(event)` is REQUIRED on every request/poll and must
verify authenticated owner, active tenant and settings permissions before returning
`ConnectAiServerBinding` (or `null` to refuse). It supplies the CURRENT principal's
stored `engine` read/`select` write, CLI service, ChatGPT connection and API status
resolver. Nothing binds a process-wide user. Pass the same stored preference to
chat's `createInferenceAssistantAdapters`; no engine preference schema is added.

GET projects a key-free `ConnectAiState` using inference's `inferenceEngineStatus`,
`createAgentCliService` status and login snapshots, connection status and host API
resolution. POST accepts `connect`, `select`, `stop`, `chatgpt-start`, `chatgpt-sign-out`.
It enforces exact same-origin JSON, bounded bodies, known actions/engine/tool
values and live readiness before saving a selection. Every response is no-store.
Failures return fixed codes, never caught error text. Hosts supply their canonical
preference store; route code does not create model schema or write SQL.

CLI sign-in starts only the installed vendor CLI's OWN login. Unknown auth state
is a retry, not a login attempt. No in-app Claude subscription login is offered,
no CLI credential files/keychain are read or proxied, and ChatGPT is an opt-in
preview billed separately from an API key. The published preview limitations
link and legal note remain visible. ChatGPT sign-out leaves the selected engine
unconfigured; it never silently selects another billing path.

Desktop hosts may use inference's `openSystemBrowser` as `openBrowser`; the URL
is checked by `isChatGPTAuthorizationUrl` before opening. The opener confirms
launch only if the system command exits successfully within three seconds.
If the command fails, is still running at the deadline, or the host supplies no
opener, the first response includes the manual new-tab link. The component polls
only while sign-in is running, refreshes on focus, serializes its requests and
cleans up the timer and listener on unmount. Hosts can supply `initialState` from
a load function and an injected client for tests or other authenticated
transports. Browser entries import inference contracts as types only. Node APIs
stay on `./connect-ai/server`.

## Validation design

Tests use the package's jsdom harness on Node, fake connection/API states and
inference's vendor CLI fixtures; no real credentials, vendor login, containers,
database schema or new SQL dialect contract is introduced.

| Behavior/invariant | Trigger | Positive | Failure | Actor/context | Executor/transaction | Runtime/dialect | Edge | Level | Command |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Connection states | Mount onboarding/settings | Missing, installed signed-out/signed-in, key saved, readiness | Sign-in/status errors translated; unknown CLI retry | Host-authenticated user's snapshot | N/A: props/status only | jsdom/Node; no SQL | Inference status DTO | Component + axe | smrt-svelte test |
| Sign-in and polling | Human connect/select/sign-out | Real fixture vendor CLI login; fake plan start/poll/select | Missing tool, unready engine, upstream failure, foreign URL | Current owner/tenant via authorize | Existing host preference callback; no new transaction | Node subprocess/jsdom | Inference CLI/connection APIs | Route/component | smrt-svelte test |
| Authorization/CSRF | Status/action request | Current host binding used per request | Denied host, foreign origin, oversized/malformed/unknown action refused before mutation | Authorized versus denied owner/tenant binding | Host owns authorization and persistence | jsdom/Node; no SQL | Same-origin Fetch handler | Route | smrt-svelte test |
| Credential hygiene/lifecycle | Failure/unmount | No-store, bounded key-free projection, abort and timer cleanup | SDK/account/key text omitted; hostile URL refused | Authenticated browser | N/A: no credential persistence here | jsdom/Node | Browser/server transport | Unit/component | smrt-svelte test |

## Reuse check

MCP `review_smrt_project` reviewed chat and smrt-svelte; `build_context` architecture
query searched tool descriptions, engine adapters and Connect AI composition.
The configured server has architecture/model listings, no standalone component,
intent or recipe search. Read `docs/knowledge/intents/index.md` (AI, secrets, local
credentials, auth, approvals) and used `rg` by name AND purpose in smrt-ui,
smrt-svelte, chat, core, inference and app-shell: `ConnectAi`, `connect AI`,
`onboarding`, settings/status/sign-in/poll, API key, safe href and recipes.

| Introduced production file | Existing capability reused / why no existing file fits |
| --- | --- |
| `components/connect-ai/ConnectAi.svelte` | Ports shell's engine-connection composition to the owning shared Svelte layer; adopts smrt-ui primitives, i18n, safeHref and inference DTOs. Existing OwnerSetupForm creates the app owner, and InferenceSettingsPanel edits bindings/keys; neither composes vendor CLI and ChatGPT sign-in. No duplicate primitive or key form. |
| `components/connect-ai/client.ts` | Framework-neutral thin transport over the server mount, adapted from shell's onboarding client. No other shared transport provides these connection actions; no SvelteKit `$app` or shell global dependencies. |
| `components/connect-ai/server.ts` | Reuses inferenceEngineStatus, createAgentCliService, canonical CLI metadata, ChatGPTPlanConnection and URL validator. Shell mount is owner/model/runtime-specific; existing inference settings controller is reused for key saving but has no vendor CLI/plan action routes. Host authorizer/preference store remain external. Bounded JSON handling is local to this small Fetch route, not a new general HTTP layer. |
| `components/connect-ai/types.ts` | UI projection derives engine/tool/plan contracts from inference, with key-free fields only. Existing inference settings view types concern tiers/keys, not CLI/plan connection status. |
| `components/connect-ai/index.ts`, `i18n/strings.connect-ai.ts` | Export/catalog glue following existing package patterns; server snapshot builder registers the catalog. No model, recipe or MCP tool added. |

Tests reuse the established Svelte testing/axe harness and inference's
`installFakeCli`/`fakeDeps` fixtures. New helpers are test-local status fixtures
and request builders. Package DAG check confirms both new inference edges remain
acyclic. MCP's existing dependency/UI heuristic findings are not new copies.

## Integration exposure boundary

Connection setup is independent of cookbook model exposure and reference picker
sources. A tenant with no enabled models must still be able to connect AI before
onboarding creates its model offerings. The route regression installs a closed
core gate, verifies API readiness and selection, and proves no model exposure
lookup is used. No screen, picker, or cookbook module is changed.

Account and version text is optional host-projected data, and a login started
here selects its engine after completion. Optional client
`modelState`/`chooseModel` methods connect the settings-only model picker to the
host's existing preference. One serialized request/poll/abort lifecycle serves
every screen.
`./connect-ai/client` exposes the browser-safe transport and pure presentation
functions without importing a Svelte component (Node adapter tests can use it).
The route mount's `allowUnconfiguredApiSelection` and
`includeSignOutConfirmation` options preserve older host contracts; both default
false. Fresh/Skip, saved model validation and a sign-out fallback preference
remain host policy. No new key form, credential store, model or route file.

Host clients may additionally supply `connectOutcome` for their existing
ready/login/missing DTO and `errorMessage` to project fixed key-free errors. The
ordinary `connect(): Promise<void>` contract and default error policy stay
unchanged. Tricia uses these hooks for a CLI removed between status and click.

## Managed local model: a choice card, not a disclosure

Hosts with the authenticated `/api/connect-ai/managed-local-model` subroute
can opt in with `createConnectAiClient({ endpoint, managedLocalModel: true })`.
The "Download a local model" card (`ManagedLocalModel.svelte`, built on the
shared `ChoiceCard.svelte`) is the first thing on the **Run a model on this
computer** screen and is always open: there is no setup toggle. Detected servers
such as Ollama (read when the host's client enables `localServers`) follow under
"Already running on this computer". The choice is offered when at least one
model or server can work here (`managedModelCanWork`), so `desktop-required`, an
empty list or an all-`qualification-required` list (older hosts only) offers
nothing. A hosted deployment never reads the routes. Cards share one look and
one status ("Connected" badge, never colour alone).

`headingLevel` (default 2) is the level of the first heading the component
renders: its title, or the open screen's heading when the host shows the title.
Everything else nests below it.

Reading the card never selects an engine. With `availabilities[]` every model is a
radio with its download size (including a runtime it still needs) and one plain
sentence: the estimated `fit` (`comfortable` or `tight`, plus a line when
`verified`), or the per-model `blockedReason`: `insufficient-memory` ("Too large
for this computer"), `insufficient-disk`, `unsupported-platform`,
`memory-unreadable`, `runtime-unavailable`, `unavailable`. Hosts that send no
`fit` still get the sentence built from `memory` and `disk`. Without `availabilities` the top-level `availability`, `offer`
and `blockedReason` are one model. The privacy line sits above the per-model
licence checkbox; Download (or Resume after `reason: 'interrupted'`, or Retry)
stays disabled until that model's current `offer` is acknowledged, and only one
download runs at a time (another model's Download waits, and a 409
`download_in_progress` is shown as such). Progress distinguishes
`phase: 'downloading'` from `'verifying'`. **Use this local model** is a
separate explicit action after verification. A failed, cancelled or refused
download changes nothing about which AI is shown as connected.

When `availability.runtime` is present the install fetches the local model
runtime first. The panel then names its size and licence with a link, the one
checkbox accepts both licences, and progress starts with `phase: 'runtime'`;
`progress.expectedBytes` covers the runtime and the model.

The fit is an estimate, not a hardware allowlist.

Offered models lead with a plain name ("Smaller model", "Larger model", by
download size) and show the exact model beneath it; no quality claim is made.
Each shows the same facts: one download size (runtime included), the free space
it needs when that is larger, and memory. Downloads and disk use decimal GB and
memory uses the binary GB macOS shows, to at most one decimal; needs round up,
free space rounds down. The licence link opens `licenseTextUrl` when the host
sends one, otherwise the pack's `notice`, and names what it opens. The controls show
reported download bytes, allow cancellation, and require a fresh acceptance
before retrying a cancelled, failed or interrupted download. Connect AI
refreshes engine readiness only once the host confirms that the selected model
is ready. The host authorizes the principal, binds offers, and owns download and
selection state. An offer has no time limit. One the host no longer knows is read again
and sent once more, only if the model, licences and state shown are unchanged.
Switching steps or unmounting aborts browser requests and
polling.

| Invariant | Trigger | Allow | Failure/deny | Actor, executor and runtime | Edge and validation |
| --- | --- | --- | --- | --- | --- |
| Fail closed | Card read on mount | Eligible offer exposes exact model, bytes and license | Browser, too-large or absent offer exposes no download or use | Browser receiving a key-free owner-scoped projection; Node/jsdom, no SQL in UI | Connect AI DOM and same-origin Fetch fixtures |
| Explicit download and retry | Accept license and click Download | Current offer sent once; reported progress and Cancel work | Unchecked or changed offer, interruption, failed request and cancel never select | Browser dispatches; desktop model bank owns download and integrity, no UI persistence | Connect AI DOM fixtures (single and multi-model); isolated Node model-bank proofs belong to its package |
| Explicit activation | Click Use after verification | Host confirms selected and ready; refresh reports readiness | No Use while downloading; rejected Use preserves prior connection | Browser dispatches; host owns saved binding and its transaction | Connect AI DOM qualified fixture and installed host readback |

Run `pnpm --dir packages/smrt-svelte exec vitest run src/components/connect-ai/__tests__/ConnectAi.test.ts` for the browser fixture rows.

`./onboarding` composes this step with durable template selection; see
[starter migration guide](../../cli/agents/cookbook-apply.md#move-an-existing-hosted-app-to-source).

An enclosing wizard may pass `headingId` to reference its existing heading.
The standard step then omits its own heading and keeps its labelled region;
standalone/settings and compact presentations retain their existing defaults.

## Startup readiness

Inference CLI status now carries optional `ready` and fixed-vocabulary
`startError`. Signed-in status alone never overrides a failed startup probe.
The probe starts the exact locked invocation with `--help` in a private empty
working directory, in the same sanitized process environment; it performs no
model request or credential mint. The existing 15-second detection cache owns
its lifetime. Connect AI projects only these safe fields and translates specific
runtime, invocation and directory failures; it neither renders provider output
nor offers a ready selection when the probe fails. The mounted tests cover all
three failures and accessible presentation. No new component/helper file.

## OpenAI route ordering and first-run follow-up

Claude Code and Codex share the tools screen (see Screens). Shared status/route preflight and strict `ready ===
true` remain unchanged; Tricia still consumes the canonical handler. Compatible
Codex no longer receives a version refusal. Tests cover the screens and wording,
ready/unready states, model preference, sign-in completion and Tricia composer refresh.
FirstRunOnboarding shows Settings only for a completed/restarted app, hides Skip
and its hint after readiness, and exposes `aiAlternative` (the existing `InferenceEngineAction` label/href DTO)
inside the AI step card for the host's existing plugin Settings link. Reuse search found the
existing Card, link actions and wizard actions; no new component, route or transport.

The optional onboarding link uses data rather than a Svelte Snippet across the
package boundary. Linked consumers can use another compatible Svelte patch
(5.57.1 in the SDK, 5.57.3 in the product); their branded Snippet types differ.
Reuse `InferenceEngineAction`, Button and safeHref for the actual link requirement.
Component tests cover placement, disappearance after the AI step and unsafe URLs;
product svelte-check verifies the real cross-version boundary. No type assertion,
new action type, helper, component or dependency override is needed.

S1: failed engine selection stays visible across focus/status refresh. Pending ChatGPT sign-in recovers its validated link through `chatgpt-start` after reload without reopening the system browser. The link, ten-minute expiry explanation and Cancel live on the ChatGPT screen. `chatgpt-cancel` invokes the authenticated connection's cancellation handle; unsupported SDK cancellation returns a fixed 409 and is never shown as success. No raw remote errors/URLs enter logs. The default-on removal and local-CLI protection settings live in the inference settings panel's assistant section; disabling protection requires the explicit command/file risk confirmation. The ChatGPT engine choice links to Connect AI when signed out.
