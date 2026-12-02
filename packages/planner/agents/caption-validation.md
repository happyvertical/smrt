# Qualified Planner captions (#5869, #5896)

| Behavior/invariant | Trigger | Positive | Negative | Actor/context | Executor/transaction | Runtime/dialect | Contract edge | Level / command |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Model caption uses original qualified producer hints | Generated catalog/model workspace, feature or overview | en/es/en authored singular/plural | Unknown host, explicit equal-English/empty override, missing messages remain literal | Visitor locale | N/A read-only presentation | Browser/SSR; SQL N/A | Optional hints survive UI cloning | Unit + DOM / Planner test |
| Child captions retain independent singular/plural | Both catalog childModels and all recipe childLinks | Actual generated shortened parent-child contexts | No translated inflection; unknown parent/child key fallback | Visitor locale | N/A read-only | Browser/SSR; SQL N/A | Identity qualified by child and parent | Unit + DOM / Planner test |
| Package captions use npm identity | All actual package headings/dependencies/feature groups | 41 label and description keys | Custom same-English description and unknown/missing keys remain literal | Visitor locale | N/A read-only | Browser/SSR; SQL N/A | Explicit overrides win, raw package metadata unchanged | Unit + DOM / Planner test |
| Enum nonmembers remain exact | enumLabel called by native options/cells | Known qualified members translate | Unknown nonmembers raw; declared custom members retain humanize/acronym default; blank/null | Visitor locale | N/A read-only | Browser/SSR; SQL N/A | Stored values unchanged | Unit + DOM / Planner test |
| Report fields carry known hints | Catalog model-to-memory adapter | Actual qualified field labels in owning projection | Custom aliases/memory fields remain literal | Visitor locale | In-memory read only, no SQL | Browser/SSR | ReportSpec, digest and record data unchanged | Unit + DOM / Planner test |

Validation is owning-package narrow tests, typecheck, build and packed consumer checks via `hv-heavy --local`. No auth, mutation, persistence, retry, new controls, or schema changes. Canonical IDs/routes/tools/methods/ReportSpec remain exact. The two owner-authorized stock English display corrections are EventSeries plural `Event series`, and OAuthState singular/plural `OAuth state`/`OAuth states`; raw class/package data is unchanged. Description key provenance is attached only in the matched qualified package producer, and survives normal UI copies; equal text is never provenance.

The normal standalone layout creates its own request-local snapshot from the
public `packageCatalogs` aggregate. Embedded Planner keeps the host context;
bootstrap with the public assembler and `<Provider i18n={snapshot}>` as shown
in README. Provider tests cover English/Spanish switching, independent
contexts, and explicit equal-English/empty overrides. The no-install
`node scripts/test-packed-captions.mjs <tarball>` proof self-imports the actual
public packed aggregate and serves the packaged standalone route in Chrome,
using existing declared dependency ancestors. It supplements the release
pipeline's fresh dependency/isolation gate, and does not replace that gate.

The MCP iframe owns an explicit default-English Provider snapshot because its
public Kitchen bridge exposes plan subscriptions and tool calls, not locale.
Embedded HostPlanner continues inheriting its caller. Before iframe mount, the
public async compressed-catalog loader restores the complete bilingual owner
inventory through native gzip; the public assembler and pure snapshot selector
then resolve it. No keys/locales are pruned and no raw catalog arrays enter the
iframe bundle. Cancellation aborts the load, drops queued bridge payloads, and
prevents late mount; shutdown is idempotent. The browser gate checks a payload
cached before decode, canonical stock captions, and cleanup alongside the
existing theme/retry/conflict scenarios. The 5,500,000-byte widget limit stays
unchanged. Public packed proof compares decoded and raw catalogs exactly.

Field presentation hints distinguish absent from explicit `null`: absent stock
fields may infer their qualified key; null suppresses inference in extraction,
view projection and report adapters. Literal and empty host values remain
unchanged. Frozen public commerce manifests exercise direct and metadata null
overrides without changing fields, route data or canonical report records.

Review-cycle regressions mount browser providers with 0/1/2 options, pending
cookbook offers, real feature searches (`AdEvent`, `userId`, `kind`) yielding
0/1/2 hidden records, and the actual `#/ai/` route. Each switches en/es/en;
whole offer phrases preserve cookbook names and literal assistant replies.
`test-review-captions-browser.mjs` repeats these triggers in Chrome, including
the reactive document title. Three additional contextual pairs bring the own
catalog to 885 pairs; the full bilingual compressed snapshot must match it.

The runtime stock-caption index and headless English fallback use only the
finite owned `defineMessages` keys and public `getRegisteredDefault`; they
never import the generated English catalog or scan foreign defaults. A
test-only public 885-pair fixture proves every key/template and duplicate
English-template precedence, plus unknown/custom text, literal braces, empty
request overrides, absent registered defaults and existing null suppression.
