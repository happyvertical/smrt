# Cookbook command engine (#3753)

The Cookbook engine serves the planner and hosts that explicitly choose runtime composition. Add production pages and navigation in application source and publish their models through the app's explicit hosting configuration.

`@happyvertical/smrt-core/cookbook/engine` (`src/cookbook/engine/`) is the one
place the rules for changing a [cookbook](cookbook.md) live. A planner UI, a
local Kitchen MCP server, the CLI and a website all call it; each is an adapter.
It imports only relative modules, pure `./cookbook` validators, pure
`ui-metadata` convention helpers, and `@happyvertical/smrt-types`, so it runs
in Node and in a browser. No SvelteKit, storage, `ObjectRegistry`, `node:*`,
singleton, or inference. Per [ADR 0006](../../../docs/adr/0006-extract-cookbook-engine-and-app-models-from-smrt-core.md)
(#6628), `SMRT_COOKBOOK_ENGINE_BOUNDARY` guards this zero-ORM boundary ahead of
standalone `@happyvertical/smrt-cookbook-engine` publication while
`@happyvertical/smrt-core/cookbook/engine` remains a semver-safe transition entry.

## API

```ts
import { createCookbookEngine } from '@happyvertical/smrt-core/cookbook/engine';
const engine = createCookbookEngine({ catalog, cookbook?, state? });
engine.run({ id?, name, input, expectedRevision? }) // CommandResult, never throws
engine.batch({ id?, commands, expectedRevision? })  // BatchResult, atomic
engine.snapshot() / .cookbook() / .state() / .subscribe(fn)
engine.tools / engine.batchTool                      // JSON Schema tool definitions
```

- **Catalog is data** (`EngineCatalog`): `recipes` (manifest `RecipeDefinition`
  fits), `models` (`id, name, packageId, exposed?, fields?`), optional
  `cookbooks` (a library), `themePresets`, `themePalettes`, `currencies`, `settingTargets`.
  Nothing is bundled. Build it from published manifests or `smrt-knowledge.json`.
- **Commands** (20, `COOKBOOK_COMMANDS_VERSION = 1`): `apply_cookbook` (select),
  `import_cookbook`, `add_cookbook`, `remove_cookbook`, `add_recipes`,
  `remove_recipes`, `add_features`, `remove_features`, `set_settings`,
  `set_policy`, `set_theme`, `reset_theme`, `set_name` (name, description and `specs`, free-text requirements beyond
  the recipes; internal newlines are kept), `rename_section`,
  `rename_item`, `hide`, `show`, `validate`, `export_cookbook`, `undo`. Navigation
  and focus are not commands: they are an adapter concern.
- **`set_theme`** takes `preset`, `palette` (an id from `themePalettes`, default the shipped
  six; independent of the preset and a brand colour, so neither clears it; `null` returns to the
  app default palette; its receipt part is `cookbook.receipts.theme.palette` or
  `.palette_default`), `primary` (a brand colour that replaces the
  preset, see cookbook.md), `colorScheme`, `fontFamily` (`null` restores the
  preset font), and `borderRadius` (`none|sm|md|lg|xl|full`), `density`
  (`comfortable|touch`), `contrast` (`auto|standard|more`). Each is optional and
  only the fields given change; repeating the same input is an unchanged
  receipt. Values outside the enums are `invalid_input`. `snapshot().theme`
  reports `palette` and the three shape fields (`null` when unset); `reset_theme` clears them.
- **Errors** are typed (`CommandError`: `code`, `message`, `path?`, `details?`):
  `unknown_command`, `invalid_input`, `not_found`, `confirmation_required`,
  `conflict`, `id_reuse`, `batch_failed`, `failed`.
- **Result** carries the `receipt` (`name, id?, summary, changed, revisionBefore,
  revisionAfter, undoId?, changes?, warnings?`), the compact `snapshot` and
  optional `data` (`validate`, `export_cookbook`).

## Execution contract

- **Revisions** count applied changes (a no-op does not move it), so equal
  histories give equal revisions. `expectedRevision` that is not current fails
  `conflict` with `details.{expectedRevision,currentRevision}`: an older model
  action cannot overwrite a newer manual edit. Send it on every model action.
- **Command ids**: a repeated `id` with the same command returns the first
  result with `replayed: true` and applies nothing (failures replay too: take a
  new id after re-reading). The same id with a different command is `id_reuse`.
  The journal keeps `maxJournal` (500) ids and is part of `state()`.
- **Atomic batches** run on a working copy; one failure leaves the state
  byte-identical and returns `batch_failed` naming `details.index`. A batch that
  changes n times advances the revision by n, as n runs would, and has one undo.
  `undo` and per-command ids/revisions are not allowed inside a batch.
- **Commit order**: a run, batch or undo builds its result snapshot from the
  candidate state before committing it, so a state that cannot be projected
  fails with the live state untouched. Subscribers are notified after the
  commit, each isolated: a throwing subscriber neither turns a committed result
  into a failure nor hides the revision from later subscribers. Layout section
  and item `label` must be text or `null` (validator and v1 schema); the app
  model editor drops any other label value when it reads a stored journal
  document, so such a journal still opens.
- **Undo** restores the document from before the change; it is a `conflict`
  while the plan differs from what that change left, unless `force`.
- **Recovery**: `state()` is plain JSON (revision, applied library id, document,
  journal); `createCookbookEngine({ catalog, state })` resumes it, retries
  included. Undo entries are not persisted.
- **Canonical document**: ids sorted, policies sorted, empty sections absent,
  key order fixed, so two engines export identical text. Recipe/feature ids the
  catalog lacks stay in the document and show as `snapshot.unavailable`.

## Deliberately not here

Package or starter version pinning (`smrt cookbook apply` pins `@happyvertical/smrt-*`
dependencies at scaffold time). Deep overview-widget and nav-id checks
(`smrt-svelte` owns widget schema checks; `import_cookbook` carries `overviews`
and `layout` through unjudged, while `validate` flags layout ids the menu lacks
and surfaces typed `CookbookDiagnostic` entries from `validateCookbook`).

## Becoming an adapter: what smrt-planner changes (after the smrt release)

Parity to hold: the planner's `tests/headless-planner.test.ts` scenario is
ported in `__tests__/engine.test.ts` (`SCRIPT`) over a data catalog.

1. Depend on the released `@happyvertical/smrt-core`; build `EngineCatalog` from
   its catalog data (`recipes.json`/`catalog.json` -> `recipes`, `models`,
   `cookbooks`: the library wrapper keeps id/icon/keywords planner-side).
2. Delete `commands/execute.ts`, `commands/runner.ts`, `commands/snapshot.ts`,
   `commands/schemas.ts` (keep `checkSchema` only if still used), `recipes/
   plan-data.ts`, `recipes/resolve.ts`, `settings/app-settings.ts` rules,
   `assistant/change.ts` apply* helpers, `cookbook/assemble.ts` and the
   `createPlainHost`. `createHeadlessPlanner` becomes `createCookbookEngine`
   behind the same `run/snapshot/subscribe/cookbook` names.
3. The browser controller keeps: `focus` and the planner tab/section cells
   (snapshot `focus` is added by the adapter), reactive wrapping of
   `engine.subscribe`, `onReplaced` (regenerate sample data after
   `apply_cookbook`), and the `cookbookStore` <-> `engine.state()` sync
   (`engine.cookbook()` to persist; rebuild with `cookbook`/`state` on load).
4. Command differences to absorb: `apply_cookbook`/`import_cookbook` report
   `changed` by content; `rename_*`/`hide`/`show` need the catalog `models`
   `packageId` for item ids; undo is whole-document (the old per-slice undo goes);
   `unsupported` is gone (the engine always has every slice); new `set_name`,
   `validate`; receipts gain `revisionBefore/After`; `expectedRevision` moves
   into the command (the option form still works).
5. Overview customisation stays a planner/smrt-svelte concern; hold `overviews`
   in the document via `import_cookbook` and write them with a planner-side
   command until an engine command is agreed.
6. MCP/Kitchen (#3752, done): `smrt kitchen mcp` holds one engine per plan id and
   serves `engine.batchTool`'s schema as `run_commands`; the plan reaches disk
   as `smrt.cookbook.json` through `cookbook apply` (`cli/agents/kitchen.md`).

## Installed app server tools

[Cookbook tools](cookbook-tools.md) adapts this engine to tenant-scoped owner
operations, durable approval holds and audited host storage, with one shared
schema set for MCP and assistant tools. The engine remains transport-independent.

## Receipt presentation (#5879)

Changed deterministic receipts optionally carry `summaryPresentation.parts`
(`key`, English `fallback`, primitive `variables`). These are presentation hints,
not command data. `formatCommandReceipt(receipt, t)` renders them for the current
locale; call it again after a locale switch. Missing, malformed or unknown hints
retain the complete canonical `summary`. Persist/send the original result and
cookbook, including original user names and labels; never infer provenance by
matching an English string. The adapter owns catalogs for `cookbook.receipts.*`.
Recipe/model labels, cookbook names, app names, menu labels, payment terms, fonts,
colors and preset names remain domain variables. Tax rounding and color scheme
are explicit engine enum keys. No-op receipts carry no hints. Retry and journal
restore preserve the original hints.

Bounded test design (Node, pure in-process engine; no SQL or schema change):

| Behavior / trigger | Positive | Negative | Actor / executor | Contract / test | Evidence |
| --- | --- | --- | --- | --- | --- |
| Receipt rendered in planner conversation | Key + original name variables, rerender FR then DE | User name equals canned `Hidden.` remains literal variable | Planner / pure engine | Public formatter integration | `receipt-presentation.test.ts` |
| Open receipt metadata | Valid parts render | Unknown key, missing or malformed parts/variables retain canonical text | Adapter / no transaction | Public input unit | same |
| Retry/restored journal | Same receipt and canonical history | No-op has no hints | Command caller / in-memory journal | Existing engine regression + integration | same + `engine.test.ts` |
| Settings receipt | Currency and user payment terms remain exact | Unchanged settings emit no hints | Command caller / pure document transformation | Integration | same |

Validation: focused engine and receipt tests; dependency prerequisite build and
TypeScript test-project check. Base regression must fail the new receipt tests
without presentation hints. SQL dialect, rollback, ownership/auth and external
service rows are N/A: this slice changes no database execution or authority.
Linked display fallback translation remains separate: its existing public string
projection loses fallback provenance; translating by equality would corrupt a
real linked name equal to the fallback. No speculative fallback keys or SQL
markers are added by this receipt slice.

Overview generated titles use the separate cookbook widget hints `titleKey` and
`titleVariables` (finite string/number values). Sparse widget changes may set
both to `null` to clear generated provenance on an explicit custom title,
including a custom title equal to the generated fallback. Validation and v1
schema retain valid hints and reject malformed values; overview adapters own
reactive rendering and override resolution. Canonical title/options remain
unchanged. `cookbook.test.ts` covers valid hints, null clears and malformed
variable rejection against both the validator and JSON Schema.

The engine's generated feature section carries `labelKey:
'ui.cookbook.features_label'` from its code factory through navigation and the
snapshot. The canonical `label: 'More'` remains unchanged. Consumers render the
key at their presentation boundary and keep labels literal when a catalog lacks
the key. Imported/custom section labels and explicit nonblank layout overrides
have no active key, including an override equal to `More`. The internal
`defaultLabelKey` keeps the factory provenance after a rename so later edits do
not mistake custom copy for a reset. Undo, removing the layout override, or the
internal blank-label reset intentionally restores the generated key. Existing
unkeyed sections retain their default-label reset contract.

`nav-presentation.test.ts` covers factory→snapshot propagation, canonical document
preservation, same-English custom override, undo/reset, imported/custom labels;
the existing engine suite protects unkeyed rename behavior. These pure navigation
changes add no SQL, transactions, authority, or external service calls. Locale
switching belongs to the consuming guide's reactive presentation.

Model caption hints use actual qualified model identity. The browser-safe
`modelLabelMessageKey(objectRef)` and `modelDescriptionMessageKey(objectRef)`
helpers in `ui-metadata` define shipped npm-package key conventions; matching a
convention does not prove catalog availability or provenance. Manifest catalog
factories attach optional `EngineModel.labelKey` and `descriptionKey`; only
models with actual sourced descriptions receive description hints. Hosts check
message availability and retain the canonical caption/help when a key is absent.

The feature navigation factory copies a nonempty string `labelKey` only from
its known catalog model and carries it into snapshot items. It never guesses a
hint from a bare class name, package alias, item id, or English caption. Missing,
malformed and host/unknown model hints keep existing literal/humanized captions.
A custom cookbook list label suppresses the generated hint, even when equal to
the default. Explicit imported layout labels also suppress it. `rename_item`
preserves explicit same-English copy for keyed defaults; its existing `null`
reset or undo restores factory provenance. Unkeyed items retain their existing
reset-by-default-name behavior. These presentation hints never enter the
canonical cookbook/model records, and no translated text is persisted.

`model-caption-presentation.test.ts` checks the 323 actual qualified model keys
and 148 sourced description keys against a fixture pinned to dictionary commit
`29cd81178964336876858d6d333d76ab5384edf3`, then tests factory/snapshot identity,
custom/imported/same-English/null-reset/undo controls and unchanged legacy
unkeyed behavior. This is pure catalog/navigation projection: SQL, transactions,
authority and external-service tests are N/A; rendering/locale-switch tests
belong to the consuming catalog and shell.

Receipt formatting validates the complete hint before invoking a translator.
Recognized stock template keys carry a core-owned required-variable contract:
names/labels/model/field/color/settings values are strings and import counts
are finite numbers. Missing, partial, wrong-type or malformed variables, unknown
keys and translator failures retain the complete canonical summary. A malformed
later part cannot produce a partially translated receipt. Extra scalar variables
remain compatible; template-free fixed messages require none. User values are
never interpreted by matching their text. Receipt regressions cover absent and
empty maps, partial multi-variable parts, count types, multipart atomic fallback,
valid stock templates, user copy equal to stock copy and callback exceptions.
