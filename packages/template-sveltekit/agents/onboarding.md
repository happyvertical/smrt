# First run

## Browser QA follow-up test design

| Behavior/invariant | Trigger and positive case | Failure/negative case | Actor, executor and runtime | Contract edge and validation |
| --- | --- | --- | --- | --- |
| Review/decision is visible | Keyboard preview focuses and reveals review; apply reveals pending decision | Apply failure remains actionable, no success claim | Local owner, browser DOM; no SQL | Component regression and built-app keyboard proof |
| Single initial confirmation | Owner's server-stored unfinished first run and zero tenant list rows apply directly | Rows, restart, forged flags, changed preview or data arriving during activation retain/refuse approval shortcut | Owner/session ceiling; public collection counts on local SQLite; cookbook CAS | Core + real host regression; full package tests |
| Step navigation | One AI heading, visible step progress, back/keep-app controls | Pending writes cannot be abandoned | Authenticated browser; no SQL | Component tests and keyboard proof |
| Background | Full viewport in light/dark at desktop/phone widths | No differently colored area below short card | Browser theme tokens; no SQL | Built-app computed styles/screenshots |
| Settings | Visible explained switch and unsettled decisions | Completed/denied/failed outcomes never rendered here; failed save restores toggle | Owner, existing preference CAS and approval transport, SQLite | Component + product/browser tests |
| Introduction | Cookbook navigation order and labels, short supported help | No engine, unknown actions, technical model/tool vocabulary | Host-projected offerings; browser only | Host/component tests and built-app proof |

Reuse before edits: configured MCP reviewed core, smrt-svelte and template and
architecture context queried first-run emptiness, preview/focus, prebuilt settings,
owner decisions and introduction. Read the intent index; name/purpose `rg`
searched UI, Svelte, chat, core, preferences and template for step/progress,
focus/reveal, prebuilt toggles/settings, `isAppEmpty` and approval policies.
Extend existing onboarding/core contracts. New `PrebuiltComponentsSettings.svelte`
composes Toggle, Button, Card, existing approval card/transport and translated
messages; SettingsCatalog is a registry browser, not this preference editor.
Reuse Progress for the step indicator; native focus/instant scroll is needed for
headings (control `revealControl` always smooth-scrolls a form control).

Opt in with `createCookbookApplication({ onboarding: true, ... })`. Mount
`host.onboarding` as GET/POST `/api/onboarding`. The layout returns `onboarding`
and `assistantIntroduction`; an authenticated local owner sees the saved welcome,
AI, or template step until finished. A completed installation only enters the
picker again through the Settings confirmation. Completion remains durable while
that optional replacement is in progress.

`FirstRunOnboarding` from `smrt-svelte/onboarding` composes ConnectAi and chat's
existing owner approval card. Supply its authenticated clients and a completion
navigation callback. It owns no credential, cookbook mutation, or approval store.
ConnectAi's screens stay inside its step: Back returns to the choices, and the
wizard's own Back is hidden meanwhile. In the workbook wizard and Settings the
open screen is `?ai=` in the address, and the API key screen shows the settings
page's key form (`ApiKeyForm.svelte`), which posts to `/settings/inference`. It lists only `apiKeyServices()`
(`host/settings.ts`): smrt-inference's own key vendors, then any OpenAI-compatible
address. Other saved choices stay in `/settings/inference`. Step headings receive focus; controls use shared
primitives, translated messages and tokens; grids wrap on phones and use no motion.

The optional **Download a local model** card uses the desktop service mounted at
`/api/connect-ai/managed-local-model`. A direct, restored desktop owner session
with live inference permission can review the exact model pack license, download,
cancel, retry, and explicitly select a verified pack. Other signed-in owner
sessions can read status. The lifecycle leaves the previous selection in place
until a verified **Use**. The owner/tenant Cookbook binding stores the target ID
and revision separately from saved API keys and Ollama settings. Changing the
engine explicitly clears the managed selection. Hosts without the registered
desktop service cannot download or select a managed model.

The selected managed model uses private, on-device text inference. It can reply
in chat and return JSON suggestions under Workbook Designer's existing consent
and validation. The provider accepts up to 16 KiB of input and 1,024 output
tokens. It has no app tools, so tool-based workflows require another engine.
If the verified pack becomes unavailable, the request fails without using
another model or showing the app's tool affordances as usable.

This Mac's built-in AI (Apple Foundation Models, `host/built-in-model.ts`) uses
the same no-tools path, saved choice and one-time owner offer through its own
`/api/connect-ai/built-in-model` route. No MCP tool, token or cross-origin
caller can select it. Readiness is the desktop app's helper answering
(`SMRT_DESKTOP_APPLE_BRIDGE`), never the macOS version: requests wait at most
two seconds and page loads use the last known answer. It takes 8 KiB of input,
system text and history included, and replies with up to 512 tokens. That is
Apple's limit, not a choice: the model holds 4,096 tokens, question and answer
together (macOS 26.6: 9,032 bytes passed, 10,435 bytes were 4,214 tokens and
refused), which also leaves no room for the app's tools. Longer
input is refused in plain words and never cut. `BUILT_IN_ERRORS` lists the
codes whose sentences chat shows as written and translates by exact text.

Every model on this computer (downloaded or served by Ollama or another local
server) gets every tool the owner's permissions allow. `host/model-grades.ts`
decides only which changes wait for approval: `strong` works like an online AI,
`good` adds and edits single records directly, `basic` or no grade asks before
every change. The owner's `localAutonomy` setting overrides the grade. Unheld
changes still pass `changeProblem` (`checkUnheld`), because a small model can
make up an id. These models take money as people say it; the host turns it into
minor units with the currency in the call, else the changed record's own, else
the field's usual one. A reply keeps the ids of documents it was built on
(`usedDocuments`), and an online AI chosen later is not sent it unless all of
them are shared. `pnpm grade:model` (`evals/`) grades a model against the real host
by the data it leaves behind; one wrong write caps it at `basic`. Record the
lower of its 16K and 32K grades as `app`, and its grade through Ollama as
`ollama`, under the SHA-256 of the weights, and raise
`SUITE` when a case changes.

An unconfigured host renders chat's `AiUnavailableNotice` with its existing
`unconfigured` reason and a Connect AI link. It does not mount AssistantDock,
its composer/polling, or the tool-derived greeting until an engine is connected.
Connected docks retain `aiSettingsHref` for a later unavailable response.

A rerun opens on step 3 and Back walks 3, 2, 1 as in first-run setup. Restart
keeps the finished setup in `beforeRerun`; Cancel puts exactly that back, and
finishing the rerun drops it.

`host/onboarding.ts` persists owner/tenant progress using SQLite CAS in a separate
host system table. Its primary key is also the index for every query. Same-origin,
bounded JSON POST accepts only known actions and a current revision. Owner
membership is checked on every call; cookbook tool permissions are rechecked by
the canonical tool service. Preview labels come from the engine snapshot, including
layout overrides/hidden items. Apply regenerates the process-local preview token
and checks the original template ID, diff fingerprint, compiled provider and
native profile identity, and revision before applying. The trusted onboarding
route always requires the explicit preview, even when the assistant's preview
preference is disabled. Durable template approvals carry the same compiled
provider identity. Unfinished first run counts the current cookbook list collections
through the tenant-scoped public collection API. With no rows, the explicit Use
confirmation applies directly; technical owner identity is not a person-facing
list. Populated apps and Settings restarts request a durable owner approval. Approval decisions use chat's existing route/continuation. A
successful terminal hold marks onboarding done on refresh, including after
restart. Failed/denied holds retain the step and require a fresh preview to retry.
No rows are deleted by template application; changed policies/navigation/recipes
are reviewed through the canonical preview, with owner approval for replacement.

The native workbook entry in the cookbook template is workbook-first. The
owner can upload a workbook or start blank, then inspect and edit one proposed
composition. `host/workbook-advisor.ts` derives bounded evidence from visible
workbook regions, headings, column types and overlap counts while selecting
only installed recipe dependencies. `host/workbook-composition.ts` reconstructs
the cookbook through the engine and stores the proposal with the existing owner
onboarding row. Edits change the opaque proposal identity and clear the review.
The trusted template resolver binds the exact proposed document, source digest,
mapping hints, provider/profile fingerprint and app revision to the cookbook
service's existing preview and approval. The owner must re-upload an expired
workbook before preview or approval; no workbook contents or unreviewed mapping
become app records. Native stock/historical sales import is a separate typed
mapping and transaction after composition completion. Other roles remain advisory.

The advisor proposes everything the sheets need to be imported, so a stock list
brings the stock features and dated work with prices brings past sales. When
setup is reviewed again with a workbook, the proposal starts from the current
app (`appInUse`): its features, names, layout and own lists stay, and `inUse`
and `holdsRecords` mark what is on now. Start blank is the choice to start over.
The page names every list that will leave the menu before the owner goes ahead.

## Test design

| Behavior / trigger | Positive | Failure | Actor/context | Executor/transaction | Runtime/edge | Level / command |
| --- | --- | --- | --- | --- | --- | --- |
| Welcome/AI advance | Engine first; explicit skip | Wrong step, unknown action rejected | Authenticated local owner | SQLite scoped CAS | Node 26 / HTTP | Component + host / package test |
| Resume/complete | Recreate helper at each step; done stays done | Stale revision cannot overwrite progress | Owner and tenant identity | One UPDATE CAS; failed action saves nothing | SQLite / Fetch | Host / template test |
| Preview/apply | Cookbook labels, durable hold, success after restart | Changed preview, apply failure, denied hold retry | Live owner/tool permission | Core CAS/audit + runtime approval continuation | SQLite / cookbook tools | Host + core / package test |
| Runtime template catalog | Fresh, stock and all 16 planner documents; Yoga activates Events and survives restart | Missing provider, stale profile/closure, concurrent apply or replay | Live owner, tenant-bound review and approval | Per-owner local transition reservation + core cookbook/editor CAS and approval ledger | Local SQLite, generated native profile | `pnpm --filter @happyvertical/smrt-template-sveltekit exec vitest run __tests__/cookbookLibrary.test.ts __tests__/onboarding.test.ts` and `pnpm --filter @happyvertical/smrt-template-sveltekit exec vitest run -c vitest.integration.config.ts __tests__/cookbookApply.nativeStockAssistant.integration.test.ts` |
| Trusted template preview | Explicit review when assistant preview preference is off, approved hold with unchanged provider identity | Missing review, expired/stale receipt, changed provider identity and foreign principal | Trusted onboarding marker plus owner session and tool checks | Cookbook tool receipt, approval ledger, core CAS | In-process SQLite | `pnpm --filter @happyvertical/smrt-core exec vitest run src/cookbook/tools.test.ts` |
| Transport security | Same-origin owner | Anonymous, other tenant/non-owner, foreign origin, malformed/oversized body | Session bound, no body identity | No mutation on refusal | Local SQLite only | Host / template test |
| Accessible UI | Keyboard focus, labelled buttons, axe; phone wrapping | Retry remains on step | Browser owner | No SQL in component | jsdom / fake clients | Component / Svelte test |
| Managed pack selection | License-reviewed install, cancel, retry, verified explicit use and private chat | Browser session is status-only; stale pack rejects; unavailable pack preserves the pin and refuses without fallback | Restored direct desktop owner, active tenant and live inference permission | Desktop model bank owns pack state; owner engine row changes atomically only after readiness | Local SQLite / shared Fetch mounts and fake private provider | `pnpm --filter @happyvertical/smrt-template-sveltekit exec vitest run __tests__/cookbookHost.part1.test.ts` |
| Mac's built-in AI | Listed when the helper is ready; explicit use, private chat, switch back | Off, preparing, missing, crashed or hung helper; stale offer, wrong revision, over-long input; no fallback or network | Restored direct desktop owner; bearer, cross-origin and password sessions refused | Same owner engine row as a managed pack | Injected provider and fake helper; no Apple Intelligence needed | `smrt test __tests__/builtInModel.test.ts __tests__/cookbookHost.part1.test.ts` |
| Working app | Yoga sections, named customer, stub assistant reads | No-engine inline prompt | Auto-claimed local owner | Product SQLite and generated REST | adapter-node / stub model | Product first-run smoke |

## Reuse check

Configured smrt-dev-mcp `review_smrt_project` on core, smrt-svelte and template;
`build_context` queried durable first run, ConnectAi, template preview/apply,
approval and lazy activation. This server has context/model inventories but no
standalone component/intent/recipe search endpoint. Read the intent index and
searched names AND purposes with `rg` in smrt-ui, smrt-svelte, chat, core,
inference and template: onboarding/first-run/wizard, template/listTemplates,
preview/approval/resume, settings/engine selection and cookbook nav labels.

| New production file | Existing implementation reused / reason |
| --- | --- |
| `host/onboarding.ts` | Composes core cookbook tools/engine snapshots, host SQLite and runtime owner approval continuation. OwnerSetupForm claims an owner; ConnectAi selects an engine; neither stores this first-run sequence. |
| `smrt-svelte/src/components/onboarding/FirstRunOnboarding.svelte` | ConnectAi, Button/Card/ConfirmDialog and AssistantApprovalCard; no duplicate wizard, engine form or authority. |
| `smrt-svelte/src/components/onboarding/OnboardingAssistant.svelte` | Existing AssistantDock/controller; adds a tool-derived first greeting and calm settings link. No new chat history or transport. |
| `smrt-svelte/src/components/onboarding/client.ts` | Follows ConnectAi's bounded same-origin route transport; this endpoint has different action/revision semantics. |
| `smrt-svelte/src/components/onboarding/types.ts` | Reuses AssistantApprovalView; defines only first-run progress/transport DTOs, not business models. |
| `smrt-svelte/src/components/onboarding/index.ts`, `i18n/strings.onboarding.ts` | Existing export and defineMessages catalog patterns. |
| `__tests__/onboarding.test.ts` | Reuses core's `getTestDatabase` and the existing host/ConnectAi request-fixture pattern. Its private event/read/change functions exercise this new revision-bound endpoint; no reusable first-run request fixture existed. |
| `smrt-svelte/src/components/onboarding/__tests__/FirstRunOnboarding.test.ts` | Reuses Testing Library, userEvent and UI's `expectNoA11yViolations`, as in ConnectAi tests. Its private fixture fakes the new first-run DTO/client plus the existing ConnectAi contract. |
| `smrt-svelte/src/components/onboarding/__tests__/OnboardingAssistant.test.ts` | Reuses cookbook's existing dock test fixture and actual AiUnavailableNotice; mocks only the dock to observe mount/transport behavior. |

Test-fixture searches used `rg` for `fixture`, `event`, `getTestDatabase` and
`expectNoA11yViolations` in the owning ConnectAi tests, cookbook host tests and
onboarding tests, alongside the first-run/approval searches above. These remain
test-local adapters rather than exported framework helpers.

Integration rebase `c8a329c455`: retain the host's public source-alias table and
Svelte runtime inference export; drop E2's duplicate generic alias commit.
Regenerate knowledge from the full build. The real host tests now recreate the
host between first-run apply and owner decision, prove Fresh closes REST/MCP and
navigation, and activate a template before exercising effective app Profile STI
creation, gated subtype refusal and Customer reference labels through REST.
Customer intentionally publishes read-only MCP; the test preserves that boundary.
The existing subclass, dispatcher and reference-picker implementations are reused.
The earlier rebase introduced no new production helper or component.

Browser QA #2 adds `PrebuiltComponentsSettings.svelte` in the owning Svelte
settings composition. It reuses Toggle/Button/Card and AssistantApprovalCard;
terminal outcomes stay in approval history. Its new test file uses existing
Testing Library/userEvent and UI axe helpers (searched those names in settings,
ConnectAi and onboarding tests). No new model, transport, store or test helper.
Preview and pending decisions receive native focus and instant scroll; step
progress uses UI Progress. ConnectAi accepts `headingId` to reuse its parent
heading. Greetings use the public pure workspace `applyShellLayout` projection
so lead lists follow the actual cookbook section ordering and wording, with
short sentences limited to offered actions. Backgrounds fill 100dvh with tokens.

## Native workbook first run

Workbook-capable hosts use the same revisioned owner/tenant onboarding row.
The welcome step shows appearance using the persistent AppShell theme context
(same browser profile and origin). The AI step mounts the inference settings
controller's key-free defaults and provider inventory and its usual settings
actions. Connect AI discovers only supported choices from the fixed
loopback model inventory. Selecting Ollama probes the inventory again, preserves
an already chosen model if present (missing models are refused), or selects the
first confirmed local model and pins the saved preference revision. The model
inventory and credentials stay server-side. Unselected or changed local
preferences cannot resolve an inference client until explicitly accepted.
An explicit configured engine permits Continue; Skip advances without
selecting an engine or sending workbook data to it. Start creates an empty or
locally inspected workbook composition. Designer renders the persisted proposal,
evidence and editable installed recipe and mapping choices; going back to Start
clears this staged proposal. Revision edits always require a new preview.

Workbook inspection works locally and creates a draft without contacting AI.
When an eligible, explicitly selected engine is available, the owner can ask
AI to interpret the workbook or describe a design change in their own words.
The designer shows the selected model and route, whether the request leaves
the device, and exactly which messages the provider would receive. The owner
confirms each request separately. The one-use receipt expires and binds the
owner, workspace, current draft and source, request, and accepted selection.
Changes during inference prevent the draft update. Restarting the process or
retrying a failed request requires a fresh review.

Native text and workbook requests use the owner's stored engine. A native
API connection needs a single resolved provider and model. ChatGPT uses its
own sign-in and the model available for the requested tier. Native workflow
runs keep that route pinned and stop when the selection changes. Earlier
unbound native workflow runs require a fresh request. Claude Code and Codex
answer chat and workflow steps in profiles with protected native models too:
their own file and terminal tools stay off unless the owner turns protection
off, so the app's MCP tools, each checked against the owner's permissions, are
their only access. Workbook proposals still need another AI or manual design.

Design requests use bounded proposal metadata and structural workbook evidence.
Workbook row samples and app records stay out of the messages. AI suggests
validated recipe and mapping edits. Manual design, app approval, and typed
workbook import remain separate actions.

App approval remains separate from typed workbook import. Typed review receipts
show stored linked product and nonzero movement counts, historical sale
transaction and source line counts and totals against the reviewed plan; they
do not claim a readback of on-hand stock quantity. A denied or unavailable
review leaves the existing application and typed data unchanged.
