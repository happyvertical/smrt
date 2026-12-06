# Package interface localization (#5813 / #5876)

This train preserves canonical records, enum values, commands, report specifications,
IDs and generation digests. Only package-owned presentation defaults receive
catalog keys or explicit presentation hints. The integration review binds the
complete committed diff and reconciles independently reviewed package slices;
implementation test receipts are not independent code-review coverage.

## Integration behaviors and executable evidence

| Behavior / risk | Positive path | Negative or preservation path | Evidence / gate |
| --- | --- | --- | --- |
| Exact catalog source closure | Imported/aliased `defineMessages`, Svelte scripts, lazy paths, pure interface/field/model maps, mixed `src`/`src/lib`, native JS | Nonliteral defaults, collisions, orphan Spanish, stale English, empty templates, missing exact Spanish, placeholder mismatch fail | `scripts/message-catalogs.test.mjs`, `scripts/interface-localization-owned.test.mjs` |
| Server-safe public exports | Actual built JS/declarations for every catalog and production aggregate | Resolve hooks reject Svelte/components, SQL/AI executors and runtime roots; no component imports to discover defaults | `scripts/check-message-catalog-node.mjs`; published summary ledger |
| Dependency-isolated inventory | Required production edges only, direct dependency aggregate imports and diamond dedupe | Cycles/conflicting identities rejected; optional, peer and dev edges not automatically traversed | `scripts/message-catalogs.test.mjs`, `scripts/catalog-graph.mjs`; normal app-shell/template production graph |
| Source discovery ownership | Tracked/authored source and explicit generated UI inventories remain candidates | Ignored private data and non-UI REST producer output require their owning contracts; unknown UI, imported helpers and public data exports remain covered | `scripts/built-core/check-localization-closure.test.mjs`; excluded-output census |
| Complete source review | Original 1,625 interface + 341 metadata files, reachable model files and newly shipped sources have current hashes and explicit disposition | Missing, duplicate, unknown, stale source or unreviewed new file fails; empty evidence rejected | `scripts/built-core/check-localization-closure.test.mjs`, closure/candidate ledgers |
| Equal-language wording | Each equal en/es tuple has contextual neutral/same-word/domain-data rationale | Changed tuples, duplicates, omissions or blanket short rationales rejected | `scripts/check-equal-message-templates.test.mjs` and equal-template ledger |
| Generated field ownership | Actual source scanner and built public registry → policy → known exact Spanish label/help | Sensitive/system/hidden/nonaddressable filters explicit; tenant overrides including English-looking text clear origin hints; unknown host data preserved | `scripts/check-field-localization.mjs`; 4,643 isolated source / 4,623 shipped / 20 private fixture cases; reverse registry, Planner and generated-web ledgers must also pass the final canonical union |
| Generated enum captions | Actual owning manifest value → supplied per-value key → known active catalog | Literal captions including empty text, nullable hint clears, unknown values, canonical enum IDs and existing controls preserved | Exact public enum ledger; core web producer and shared/Planner consumer suites (including `packages/planner/tests/lexical-caption-review.test.ts`) |
| Generated model captions | Actual owning published manifest → stock factory → core nav hints → exact Spanish stock shell | Custom layout titles, unknown/foreign hints, missing docs and literal overrides preserved | `scripts/check-model-localization.mjs`; 323 actual exposed models / 148 sourced descriptions |
| Pure recipe and metadata projection | Module/slot/playground/nav/surface/widget/choice hints render through current translator | Unknown future metadata, IDs, provider references, option defaults and supplied labels preserved | Core recipe helper tests and package consumer suites |
| Live context and SSR | Four integration domains and published playground host switch en/es in mounted DOM; SSR es/en/es requests isolated | Nested providers inherit context unless explicitly overridden; no request-global mutation | Domain locale DOM suites; `packages/reports/e2e/ssr.test.mjs`; shared provider isolation tests |
| Playground defaults and mobile fixtures | Data Table conformance and empty sorting render in en/es; browser opens bundled `/r63-forms/` | Preserve case, emphasis and unchanged themed snapshots; require the accessible date control on the real route | SMRT UI preview locale suite, pinned Linux visual suite and Svelte date-form E2E |
| Owning caption lanes and portable compression | Standalone Sales catalog and Users recipe suites run with no built Planner. Planner validates Sales pipeline descriptions and OAuth consent presentation. | Preserve exact bilingual wording, host overrides, hidden/no-screen status, and the full compressed stream across input order and gzip host metadata | Sales catalog, Users recipe-help, and Planner section-pages, localization-captions and catalog-compression suites |
| Prompt Arena (#5828) | All 34 Arena definitions have Spanish peers; the panel renders Spanish controls and interpolated blind-side captions from its public catalog | A partial host catalog falls back to English defaults, and model output comes from the host | `packages/prompts/src/svelte/components/PromptArenaPanel.test.ts`; `node scripts/check-message-catalog-node.mjs prompts` |
| Dynamic failure copy | Manufacturing validation/mutation keys and original variables render after locale switch | Source regression comparison fails on frozen English validation state; numeric writes remain canonical | ProductionRunList locale suite; base-failure/head-pass receipt |
| Formats and plurals | Current-locale quantities, calendar dates (UTC), currency minor units and complete count messages | Explicit formatting locale wins; native input values, ISO payloads, canonical numbers and unknown statuses unchanged | HR date regressions, manufacturing cases, reports DOM suite and shared format tests |
| Ingestion reviewer hints | Handler label/description and static candidate caption use explicit known review-only keys | Original schema/candidate label/record/generation digest unchanged; missing/unknown hints use original content | Handler registration factory byte proof; ingestion extended digest regression; 14 mounted review tests |
| Provenance sidecar transport | Explicit public fetch params encode `smrt[presentation]=displayLabel`; strict boolean sidecar localized | Legacy URLs/response records unchanged; malformed/unknown opt-ins and same-looking user labels do not acquire provenance | smrt-web transport suite; shared record presentation tests; provenance public JSON suites |
| Workflow and report DTO seams | Actual template workflow producer + chat normalizer/controller/presenter compile together; report measure/warning hints render | Private tool errors and canonical summaries/spec hashes remain unchanged; unknown keys preserve caller content | Normal integrated template build; shell/chat workflow vectors; reports/commerce DTO tests |
| Shipped CLI probe | Actual packed MCP resource receives readonly host locale updates in two independent frames | Malformed locale falls back safely, instance isolation and protocol IDs/messages preserved | #5893 34 tests, real tarball stdio and browser resource byte proof |
| Narrow-width/RTL presentation | Four domains + published playground host at 360px with Arabic direction and longer Spanish copy | No horizontal overflow, hydration/page errors or changes to raw mode IDs/custom titles | `packages/reports/e2e/domains.spec.ts`; inspected phone screenshots |
| Zero markup budget | All original 2,024 signatures / 2,111 occurrences removed | No added allowances, hidden prose, path/text bypasses; only semantic decorative icon nodes excluded | `scripts/check-hardcoded-strings.test.mjs`, zero baseline and all89 scope gate |

Package-specific semantic receipts retain actual source anchors and owning narrow
validation. The portable merged ledger records their immutable source hashes and
explicit integration-only composition/export reconciliations. Terminal protocol
help, editorial/example records and custom application schemas are classified by
reachability, not by blanket package exclusions.

## Attributed integration microitems

| Issue | Commits / responsibility |
| --- | --- |
| #5876 | `56da0c2392`: additive metadata/recipe contracts and pure presentation helper; `2cf79926f7`: open readonly projection compatibility |
| #5876 | `0b14925f2f`: field metadata/scanner/web retention; `9d1dede0ba`: explicit nullable hint clears |
| #5876 | `4288d7efdb`: supported public get/list presentation opt-in transport |
| #5876 | `ed0eb89967`: qualified generated field fallback hints and literal/null precedence; `b1fb9cbccc`: finite enum caption hints without control changes |
| #5876 | `c578649395`: pure qualified plural model-key helper; explicit dictionaries supply Spanish plurals |
| #5876 | `4bb713bc38`: create/merge retains field presentation hints and nullable clears; `c18bd4ea44`: reports registry/memory/view metadata preserves canonical queries and aliases |
| #5876 | `bf7221a034`: Planner canonical stock/required-provider data snapshot and public aggregate; source-owner payloads remain separate from Planner chrome |
| #5876 | `5bbddf1b05`: complete bilingual Planner native-decoded catalog transport; exact canonical-owner roundtrip, corruption/size/cancellation/timeout gates |
| #5876 | `8b403cbb86`: Reports interface/catalog and actual registry-caption UI adoption; `f0bf2b10f9`: HR/manufacturing adoption; `d0f5c61878`: ingestion adoption |
| #5876 | `13faf18890`: reviewer-only ingestion hint contract/consumers; preserves generation digest |
| #5876 | `198f6876ea`: previously authorized workspace dependency lock importer refresh; `c9f6ca8010`: existing SDK chat edge promoted for public emitted workflow declarations |
| #5888 | `39dd6af612`: exactly HR/manufacturing/reports Vitest public setup resolution; original fields setup drive-by remains separate |
| #5876 | Final catalog adoption, generators, production aggregates, discovery/closure gates, empty baseline and documentation are the final integration delta |

The separate source-loader, registry normalization, provenance, static template,
field/model map and package implementation commits retain their owning issues.
The three authorized incidental fixes remain separately attributed: fields setup,
static forecast type assertion and packed archive discovery. No additional
incidental fixes are silently folded into this slice.

## Release validation boundary

Run narrow producers and owning package checks first. After all source and the
actual #5855 base are synchronized, the coordinator runs the documented full
repository validation and one integrated review cycle. The actual #5855 merge `7ae1a7bdfc2780e19850f1c55c80bb102441af7d` is an
ancestor of the integration candidate. Current validation must bind that ancestry
and the final source tree; earlier pre-merge receipts are supplemental only. No
migration, schema, container or validation workaround belongs here. Current supported workspace-pack consumers prove the owning workflow declaration
boundary and missing-direct-Chat negative. Historical #5899 packed-dependency
receipts do not replace those current proofs or assert a matching registry release. The historical #5886 static missing-routes failure does not reproduce on the
actual-base packed starter: normal check/build and configured Home/About/Contact
routes pass. This supported workspace-pack proof does not assert a matching
registry publication. The preexisting no-JavaScript narrow-screen sidebar overlay
is separately tracked by #5911, with desktop native and hydrated mobile recovery
verified.

## Final caption closure prerequisites

Directional field probes are supplemental evidence until both registry and actual
Planner/generated-web surface unions pass at the final committed integration
head. The canonical scope ledger currently separates qualified field identities
from the three synthetic Name projections; it does not infer completion by adding
counts. Source hashes, normal published manifest hashes and executed consumer
paths must agree.

The independent generic-caption audit owns the finite remaining consumer list.
Its actual model union includes 287 plural IDs and 48 selected parent/child
contexts. The initial 233-row plural authoring artifact stays immutable; explicit
follow-up commits record the approved EventSeries/OAuthState display corrections.
Unknown identities, supplied titles and custom labels remain literal. The final
raw-data and renderer gates must pass before these counts become coverage claims.


The public generated-web projection gate executes verified normal manifest
snapshots through `smrtConsumer` and `smrtPlugin`, imports the public virtual web
module and calls the shipped screen projection. It separately checks synthetic
Name captions. Timestamp metadata intentionally has no help row; that hidden
help is not counted as rendered translation. The Planner supplemental gate uses
its actual `hasScreen` projection, current owning dictionaries and explicit
custom/unknown-key fallbacks. Both record source/public artifact hashes and must
be rebound after the final source and catalog snapshot refresh.

The `ui.group` adjunct is a real stock grouping consumer, but the current normal
published package manifests contain no authored field group captions. The live
registry gate rejects a new reachable stock code group until its presentation
provenance and owning translations are reviewed. Host-supplied grouping text
remains literal. This is a finite source/producer observation, not a blanket
exclusion of grouping UI.


## Full-validation repair contracts

| Boundary | Required preservation and regression |
| --- | --- |
| Complete owning catalog assembly | Normalize the complete inventory after every supplement. Compare all exact keys, defaults, placeholders, duplicate multiplicity and optional owner metadata; generated-only expectations cannot omit authored model, enum or package maps. |
| Nullable field caption provenance | Explicit `labelKey: null` and `descriptionKey: null` survive the public inherited field projection. Omitted hints, literal labels, empty and same-English overrides, inheritance and STI keep their existing behavior; other nullable options are unchanged. |
| Generated route and registration compatibility | Projection serializer imports follow the same explicit opt-in as calls. Plain/STI source digests retain their original baselines. Current Assets/Content registrations must be stable under repeated typecheck, build → typecheck and typecheck → build; a stale committed epoch is regenerated normally. |
| Exact evidence quantities | Decimal-string duration evidence retains every source digit with localized units and digits. Zero remains zero; null, undefined, empty and invalid inputs retain their missing-value behavior. No binary-float conversion or arbitrary display precision cap may replace exact evidence. |
| Planner command and presentation seams | Import receipts count validated inputs consistently with canonical summaries, and feature summaries count non-system fields. Copy confirmations resolve owned messages at presentation while clipboard bytes remain raw. Kitchen public results preserve their legacy fields/status/errors; localized notices use the internal presentation boundary. |
| Native copied starter | Complete request URL/cookie/header/parent locale fixtures exercise localized anonymous errors without reading request bodies or Note data. The actual bakery consumer still installs, builds, typechecks and hydrates; its browser helper honors the existing optional executable setting. |

The finite published SDK scope is 62 pure catalogs and 66 production aggregates,
with 18,907 keys per locale. The copied application's 55 keys per locale are
separate ownership. The 54-owner Planner payload preserves 32,818 raw records;
normalization and compression must retain all record semantics and multiplicity.
Every actual widget build enforces the unchanged 5,500,000-byte ceiling; an older
size measurement never approves later source or payload changes.
