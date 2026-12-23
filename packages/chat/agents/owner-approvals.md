# Durable assistant approvals

Read `src/assistant-approvals.ts` for policy and the adapter over app-runtime's
`OwnerApprovalAuthority`. Reuse the typed approval wire contract and existing
external driver callbacks, tool-loop execution seam, ChatService authoring gate,
route auth/origin/thread checks, HTTP transport and smrt-ui Button/Card/i18n.
No duplicate approval model, ledger, generated CRUD route or provider integration.

Default policy uses canonical manifest action / extra-tool slug; destructive
arguments on a multiplexed tool can only add a hold, never downgrade a destructive
slug. Host per-tool override precedes per-operation override. Client declarations,
engine-selected approval ids and summaries, or `approved` arguments never grant
permission. External requests are rebuilt from the pending, offered canonical
call and host summary. Explicit `waitForApproval` without `approvals` preserves the
legacy trusted host callback contract; it must itself supply durability/owner auth.
The default bridge uses the app-runtime authority, including across processes.

Built-in holds stop after the tool round (`approval`). The envelope saves the
original actor, tenant, allow-list, permission ceiling, session, thread and origin
message. Decide re-resolves offerings and permissions and intersects the saved
ceiling; it never substitutes the deciding owner as executor. It consumes once
before execution, completes before authoring, and writes a tool result/refusal to
the same thread. A tenant owner may decide another requester's hold without receiving their thread history. A crash after consumption cannot safely be retried automatically;
`executing` is an explicit unknown-outcome state for reconciliation. Pending
requests survive restart; external engine processes do not resume automatically.
A restored pending external hold may be denied/expire, but approval without its
live driver cannot restart that driver. The low-level engine/MCP adapter still
owns enforcement of live tool permissions for external effects.

`approvalTtlMs` sets how long the default authority keeps a request (15 minutes
otherwise). A host that lets requests wait for days gives its policy `replaces`:
the values a call would overwrite, as one opaque text, saved with the hold. An
approval whose values differ by then fails without running.

`withheldReplies` names earlier replies a turn's model must not be sent; a fixed
marker replaces them in the replayed history.

The SQLite default uses migrated smrt-approvals application schema plus a runtime
system envelope table. Do not create approval model schema on request. Other
storage engines require a host authority/store integration and its own tests.

## Test design

Commands: package `test`, `typecheck`, filtered dependency `build`; root `lint`,
`format-check`, `knowledge:check --strict`. All new tests are Node/SQLite plus
jsdom components, scripted models, fake external drivers, no provider/container.

| Behavior/invariant | Reachable trigger | Positive case | Negative/failure | Actor/context | Executor/transaction | Runtime/dialect | External edge | Level | Command |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Built-in hold | Model calls server delete | Persisted/streamed pending; no execution | Model approved flag cannot bypass | Original principal/owned thread | Existing tool-loop principal context + canonical authority | Node/SQLite | Tool call + SSE | Route integration | Package test |
| Decision/resumption | Owner posts decision | Original args/principal run once; result authored | Deny, repeat, malformed, foreign origin/tenant/non-owner | Owner × owned/foreign thread × tenant | Authority consume before executeAsPrincipal; ChatService author | Node/SQLite | HTTP decision | Route integration | Package test |
| Permission ceiling | Decision after grants/offer changes | Live intersection preserves allowed action | Revoked tool/permission cannot run | Original actor, never decider | Existing PermissionResolver + execution gate | Node/SQLite | Host extra tools | Route integration | Package test |
| External wait | Driver requests approval | Same durable authority releases wait | Denial/abort never grants approval | Bound driver principal/call | Canonical gate + live host execution contract | Node/SQLite | Driver callbacks | Route integration | Package test |
| UI projection | Persisted tool call mounted | Accessible translated controls/outcome; reload terminal status | No verified pending state: disabled; HTTP failure alert | Authenticated browser/owned thread | HTTP transport; no browser decision authority | jsdom | Transport optional methods | Component | Package test |
| Default regressions | Ordinary read/no driver | Existing suites remain green | Existing browser/loop failure gates | Existing fixtures | Existing transactions | Existing package runtimes | Existing SSE/driver contract | Regression | Full package test |

Reuse search evidence: MCP `review_smrt_project` on app-runtime and chat;
`build_context` architecture query for durable owner approvals/holds/cards; intent
index `Human approval steps`; name and purpose `rg` searches across smrt-ui,
smrt-svelte, chat, core, app-runtime, approvals and app-shell. Existing generic
`ApprovalService` and primitives were reused. ConfirmDialog is modal and cannot
represent a durable inline thread card; app-shell's ApprovalCard is tied to shell
object/action/draft types and shell styling, so the shared chat card composes the
existing primitives while shell remains untouched.

The integration rebase audit repeated MCP package-specialist context for
`approvals` and the architecture query for a reusable Svelte decision card,
then inspected package exports and all approval/decision/confirmation Svelte
sources. `smrt-approvals` exports the gate/ledger and no Svelte UI.
Projects' ApprovalActions/PreviewApprovalPanel require project workflow states
or preview identities; timesheets' queue requires time-entry rows; commerce's
PricingVersionDecision requires a pricing version; reports' ReportConfirmation
requires a report proposal and save operation. Those domain contracts cannot
represent a server-tool hold without fabricating domain data. Card/Button remain
the reusable UI layer for AssistantApprovalCard.

| New production file | Reuse search and result |
| --- | --- |
| `app-runtime/src/owner-approvals.ts` | MCP review/context + intent index; `rg` approval/hold/owner/decision in runtime, approvals, users, core and shell. Extends ApprovalService with tool execution envelopes; uses canonical owner-role membership APIs. No new approval model. |
| `chat/src/assistant-approvals.ts` | MCP review/context; `rg` approval/policy/destructive/wait in chat, runtime, shell and inference. Adapts the existing tool/driver callbacks to OwnerApprovalAuthority; no existing host-neutral durable tool adapter fit. |
| `chat/src/svelte/components/assistant/AssistantApprovalCard.svelte` | MCP review, architecture and approvals specialist context; `rg` by approval/decision/confirmation names and purpose across packages. Reuses smrt-ui Card/Button/i18n; domain widgets above do not accept tool holds. |

The browser-free `./assistant-approvals` entry exports `observeAssistantApproval`
for hosts that already execute approved actions. It observes the same authority
until completion, with abort/timeout cleanup, without consuming or executing.
`AssistantApprovalCard` optionally accepts a host-authorized `presentation` and
`detail` snippet for an existing decision endpoint and server-loaded view.
Tricia supplies its builder/draft preview through that snippet; the shared card
owns headings, status, controls and messages. The normal transport-verified card
keeps its existing behavior and polling.
## Holds outside a thread

Pass `approvalContinuations` alongside the same `approvals` authority to
`mountAssistantRoutes`. The existing owner approvals list includes persisted
non-thread records and outcomes. Its same-origin decision route delegates only
records with a trusted continuation binding; ordinary thread holds retain their
existing thread/session checks. `AssistantApprovalCard` accepts no `threadId` for
this owner list, reusing the existing HTTP transport. No parallel approval route
or UI is added. The template host tests exercise the real decision route after
recreating the host and its authority, including an external MCP delete and a
native cookbook disable.

Authenticated thread message reads also project native continuation approvals
through the existing `AssistantApprovalCard` wire shape. The message and
approval-list routes share one owned-thread reader: tenant, requesting user,
trusted human profile and thread must all match, and the authority rechecks
live ownership. Missing/malformed principal bindings are excluded. A revoked
owner can still read their ordinary conversation, without native hold projections.
Synthetic message ids are `approval:<public approval id>`; timestamps come from
the canonical record. Persisted cards are deduplicated by approval id. Native
public views use that same public id for `callId` and omit arguments, recovery
context/keys and raw results; decisions still use the existing continuation rail.
Generic tool presentation uses a fixed safe caption unless the trusted async
`presentApproval(record)` callback derives a business preview from the canonical
hold. That caption appears in both the public summary and explicit presentation;
the generic card never promotes a raw stored/model summary. See
[turn presentation](turn-drivers.md) for private pass provenance and public paging.
Projection is enabled by either an explicit approval authority or configured
continuations using the default database-backed live-owner authority. Ordinary
chat without either option does not query the owner ledger.

The existing message route has no cursor: it loads at most 200 persisted messages.
Recent terminal native references share a 200-item historical bound with those
messages and are excluded when older than the persisted page. Unsettled native
holds remain visible even when older, then the merged response is chronological.
The underlying owner authority list remains unbounded; this projection does not
introduce a second store or claim storage pagination. Route recreation and thread
switches reconstruct the same ids and current canonical status without writes.

The existing route suite covers real SQLite native holds, malformed/foreign
user/profile/tenant/thread bindings, revoked owner access, persisted-card dedupe,
reload, safe succeeded/denied outcomes, and the 201-message boundary. Existing
built-in holds retain their correlation ids and authored transcript behavior.

D1 second-rebase compatibility: transport mode also works without `threadId`,
using the existing transport's owner-list endpoint. It still verifies persisted
state before enabling controls and reports failures. Presentation/detail mode
keeps precedence, exact legacy labels and no transport polling. The card's
parameterized DOM cases cover thread and owner-list success/refusal; restoring
the old thread-only render/poll guards makes both owner-list cases fail. The
unchanged app-shell suites exercise Tricia's presentation/detail and connection
contracts. No duplicate card or decision route is introduced.

Overlapping browser reads use the public browser-safe
`reconcileAssistantApprovalView(current, next)` beside the existing wire type.
Same-hold presentation advances pending → approved → executing → terminal; equal
or forward active views take current canonical data, while the first terminal
view is retained. Different hold ids never merge. AssistantApprovalCard, cookbook
client completion observation and Settings reuse this one policy so a delayed
pending poll cannot re-enable buttons after a newer decision. Verification and
execution authority remain server-owned. Tests release an actual deferred card
poll after approved/executing/terminal decision responses and preserve the
newer caption, status and disabled decision state.

## Owner removal preference

`AssistantApprovalPolicy.allowRemovalsInChat` is trusted host input, resolved per authenticated turn, never from model arguments. Default is a hold. A true value waives only a canonical manifest `delete` with a nonempty single-record `id` and trusted host `annotations.recordDeletion: true`. The host may declare this only for an app-data record, never identity, credentials, roles, tenants, settings or installation objects. Names and model arguments cannot supply this classification; unclassified manifest tools, extra/custom tools, design-class tools, purge/drop/truncate/destroy and unknown destructive hints remain held. Canonical security/control package identities (including registered ancestry and replacement provenance) and declared `sensitive` models cannot receive the setting waiver even if incorrectly marked. The cookbook host marks only canonical deletes for its placed app-data lists. Other hosts must explicitly classify their data tools or retain the hold. Native cookbook tools retain their own authority and independent design-preview checks. The host must never pass the opt-out for an outside MCP/plugin/local-credential request. The normal dispatch and change-history paths still execute; the preference is not an approval decision. Tests cover forged tool flags, purge effects and the CLI host's chat/outside distinction.

In-flight removal settings: the MCP boundary honors both the current owner preference and the running turn's existing `requiresApproval` gate. Tightening can add a hold immediately; relaxing never waives a hold already bound to that request. This prevents an effect from running and then being rejected by result authoring. CLI host tests flip the preference just before MCP execution and still require the original owner decision exactly once.

Review regression evidence: before the fix, name-only security/custom deletions with the opt-out failed the negative test. Head tests cover explicit record metadata with destructive hints, missing/invalid ids, forged argument metadata, design metadata, security/unknown names and bulk/custom operations. Real SQLite built-in turns prove the opt-out deletes a declared business record and emits the existing principal audit event, while the default preserves the record and ledger hold; route tests preserve a hold for unclassified extra-tool deletion. The existing real CLI host cases cover both engines/modes, audited chat deletion, outside MCP holds and mid-turn policy tightening/relaxing.

| Review behavior/invariant | Reachable trigger and positive case | Negative/failure case | Actor/context | Executor/transaction; runtime | External edge and level | Validation |
| --- | --- | --- | --- | --- | --- | --- |
| Structural approval floor | Call removeField/removeList/undo/recipe disable on either surface or durable Apply; native pending hold | Four setting combinations and permissive host policy cannot mutate or append history | Existing live owner, tenant-bound native context; existing suites retain non-owner/foreign-tenant refusal | Existing editor/approval executor and journal; SQLite (same regression file supports optional PGlite) | MCP/assistant/native Apply; integration | core full test |
| Record-only waiver | Opted-out owner deletes one explicitly classified business record | Default on, unknown/security/control/sensitive/derived model, design metadata, invalid id, bulk/custom tool or forged classification stays held | Original in-app principal; trusted tool metadata, never model args | Existing principal dispatch and audit sink; real SQLite | Built-in turn + canonical policy; integration/unit | chat full test |
| CLI/outside parity | Existing real host fixture deletes app record and records change feed with opt-out | Outside MCP and policy change while a turn runs still hold and execute once after decision | Same live owner/grant ceiling; protected/native engine states | Existing host MCP, scoped token, approval continuation and SQLite | Both stub CLI engines; host integration | template-sveltekit full test |

Token exposure documentation was verified against command construction, credentials, the host's offered/scoped binding and the local-token verifier. No live CLI/provider call or credential read was needed for this review.
