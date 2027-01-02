# @happyvertical/smrt-ui

Domain-agnostic Svelte 5 UI runtime for SMRT. This is the **leaf** of the
Svelte stack: it depends only on `svelte` (peer) and `@happyvertical/smrt-types`
— no smrt domain package — so domain packages (assets, commerce, content, …)
can consume UI primitives, i18n, the theme system, and the module UI registry
**without** taking a dependency on the top-level `@happyvertical/smrt-svelte`
integration layer. Extracting this leaf is what breaks the domain ⇄ smrt-svelte
peer cycle (see happyvertical/smrt#1582).

## The UI split — primitive-adoption contract (#1589)

SMRT has one shared set of UI primitives, split across two packages by concern:

- **`smrt-ui` (here) owns the domain-agnostic VISUAL primitives** — `Button`,
  `Card`, `Modal`/`ConfirmDialog`, `Badge`, `Avatar`, `Chip`, `Dropdown`,
  `Tooltip`, `Skeleton`, `Tree`, `Pagination`, `DataTable`, `ContentList`, … — **plus the
  Provider-free base FORM primitives** under `./forms` (`Form`, `Input`,
  `Select`, `Textarea`, `Checkbox`, `Switch`, `RadioGroup`, `Slider`,
  `RangeSlider`, `Combobox`, `RelationInput`, `MultiSelect`, `TagsInput`, `FilePicker`,
  `FormGroup`), relocated here in #1589's
  deferred-forms phase so domain packages can adopt them without pulling in the
  smrt-svelte Provider or closing a build-graph cycle. These are dependency-free:
  no Provider or spoken-input logic. Built-in interface copy uses the standalone
  i18n context without requiring a Provider.
- **`smrt-svelte` owns the Provider-REQUIRED form primitives** — `CheckboxInput`,
  the rich `Form` (field registration + voice), `TextInput`, `MoneyInput`, and
  the specialized date/measurement/address/file inputs (they call `useAppState`
  / the AI hooks and carry i18n + spoken-input logic). It re-exports the base
  **input** primitives (`Input`, `Select`, `Textarea`, `Toggle`, `FormGroup`)
  from here so `@happyvertical/smrt-svelte/forms` stays the full barrel — but
  **not** `Form`: that barrel's `Form` is the rich Provider-backed one, so the
  Provider-free `Form` is only importable from `@happyvertical/smrt-ui/forms`.

**Domain packages import visual primitives from `smrt-ui` and form primitives
from `smrt-svelte`, and must not hand-roll raw `<button>` / `<input>` /
`<select>` / `<textarea>` / `<form>` markup** — re-rolling them re-introduces the
inconsistent a11y / focus / disabled-state behavior the primitives exist to fix.
Enforced by `scripts/check-raw-primitives.mjs` (report-only during the #1589
migration; flips strict per package as it adopts the primitives). smrt-ui's own
components are exempt — they *are* the primitives.

## What lives here

| Subpath | Contents |
|---------|----------|
| `.` | barrel re-exporting the primitives, registry, and theme system |
| `./playground` | shared-host previews for the complete foundation catalog; rendered inside the active preset and color scheme |
| `./ui` | `Button`, `Card`, `Badge`, `Avatar`, `Chip`, `Skeleton`, `Tooltip`, `Dropdown`/`Menu`, `Popover`, `Disclosure`, `Accordion`, `Tree`, `Pagination`, … |
| `./feedback` | `Alert`, `ToastViewport`, `Modal`, `Drawer`/`Sheet`, `ConfirmDialog`, `ConfirmGate` (a person allows an agent action), `LoadingOverlay`, `Progress`, `Meter`, `Spinner`, phone surfaces `PhoneSheet` / `WorkingStrip` and the `swipeDismiss` action |
| `./data` | `CollectionToolbar`, `CollectionList`/`ContentList`, `DataTable` (footer rows and column `summaries`: [agents/data-table.md](agents/data-table.md)) and their types — a **component barrel**: it re-exports `.svelte` files, so a plain Node `import()` of it throws `ERR_UNKNOWN_FILE_EXTENSION` |
| `./data-surface` | **Svelte-free**: registry contracts and shared protocol limits (`DATA_SURFACE_MAX_REQUEST_BYTES`, `DATA_SURFACE_IDENTIFIER_MAX_LENGTH`, …). Server adapters must import these from here, not from `./data` — a server entry that reaches the barrel breaks the `smrt` CLI's plain-Node `.smrt/register.js` load (issue #2924) |
| `./display` | `DocumentViewer` (touch PDF/image viewer reading through an injected `fetch`; pdf.js is an optional peer loaded lazily by `createPdfJsOpener()`), `CurrencyDisplay`, `DateDisplay`, `StatusBadge` (`case: 'capitalize' | 'as-is'`, default capitalize, controls the CSS text-transform), `Icon`; also re-exported from `.` |
| `./layout` | `Container`, `Grid`, `Header`, `Footer`, `PageHeader`, `EmptyState`, … |
| `./charts` | `Chart.formatValue(value)` optionally supplies host units/precision for values and axes. Pure `Chart` renderer (`bar`, `line`, `table`, `pie`, `stat`), structural `ChartData`, and minor-unit number formatting; `./charts/format` is Svelte-free |
| `./calendar` | `CalendarView` (time-zone-aware month/week grids + phone agenda) and its Svelte-free date model (`toEntries`, `layoutMonth`, `layoutWeek`, `dateKeyInZone`, …); deprecated `Calendar`, `DayView` |
| `./chat` | `MessageBubble`, `ReactionPicker`, `TypingIndicator` |
| `./forms` | Provider-free fields, choice controls, sliders/ranges, combobox/listbox/multiselect/tags, date/time/file controls, `CameraCapture`/`SignaturePad` capture, `NumericKeypad` (quantity/money keypad; money as integer minor units via the Svelte-free `numeric-keypad-logic.ts`), plus the transport-neutral control interaction registry |
| `.` permissions | `PermissionCheck` and the domain-agnostic `PermissionPicker` for grouped, searchable native role-grant forms over host-supplied catalog records |
| `./form-retry` | **Svelte-free** form retry (#3291): submission key, in-flight refusal, conditional reset, opt-in restore-after-reload, browser `runOnce()` digest. Also re-exported from `./forms`. Framework-free TS typed structurally against SvelteKit's `SubmitFunction` — never import `@sveltejs/kit` here. Guide: `docs/content/form-retry.md` |
| `./i18n/catalog` | **Svelte-free** explicit shipped message inventory, deterministic application assembly and placeholder helpers; authoring: [agents/i18n-authoring.md](agents/i18n-authoring.md) |
| `./i18n/server` | Pure registry API and snapshot type for Node consumers; no component or rune imports |
| `./i18n` | i18n **client**: `useI18n`, `<Trans>`, `defineMessages`, `renderTemplate` (no `smrt-languages` import — the server resolver stays in `smrt-svelte/i18n/server`) |
| `./analytics` | Optional provider-neutral Svelte context for static shared component outcomes; noop without a host sink. Its JavaScript export declares the `svelte` condition so SSR consumers compile it with their renderer/context instance (#4302). No Matomo dependency. Browser provider lives in smrt-analytics. |
| `./registry` | `ModuleUIRegistry` for cross-package component discovery |
| `./theme` | deprecated compatibility path forwarding to the canonical theme system |
| `./themes` | canonical `ThemeProvider`, context, preset token system (material/glass/studio/smrt/happyvertical), and CSS generation |
| `./themes/presets` | Node-safe preset data (ids, labels, palettes, `themePresets`, theme definitions); imports no `.svelte`; `./themes` re-exports it, so it is the single source |
| `./themes/styles/smrt.css` | static SMRT theme CSS (dark-first amber instrument-panel look) + signature `.smrt-*` flourish utilities |
| `./themes/styles/fonts.css` | optional self-hosted `@font-face` for the SMRT type stack (Space Grotesk / Inter / JetBrains Mono) |
| `./themes/styles/happyvertical.css` | static HappyVertical "Day Shift" brand CSS (enamel/faceplate calm instrument panel) + amber focus rule + `.hv-*` utilities |
| `./themes/styles/happyvertical-fonts.css` | optional self-hosted `@font-face` for the Day Shift type stack (Archivo / B612 / B612 Mono) |
| `./styles/tokens.css` | base token stylesheet |
| `./styles/layers.css` | cascade-layer declaration (`smrt.reset < smrt.structure < smrt.theme`) |
| `./styles/unstyled.css` | styleless mode: reverts component look to `smrt.structure`, keeps layout (see [agents/styling.md](agents/styling.md)) |

Also internal: `actions/` (`ripple`, `permission`), `display/`, `data/`,
`nav/`, `permissions/`, `utils/`, `test-support/`.

## Playground

The package publishes `./playground` and keeps its workspace source at
`src/svelte/playground.ts`. Previews inherit the shared host's active
Material/Glass/Studio/SMRT/HappyVertical preset and light/dark color scheme;
preview components must consume `--smrt-*` tokens rather than installing their
own theme provider or static preset stylesheet.

## Theme presets

Only a root `ThemeProvider` writes the document attributes (`<html>` `data-theme`,
`data-color-scheme`, `dark`, `data-contrast`, `data-density`). A nested one is
`scope="local"` by default and themes its own wrapper only; `scope="document"`
opts back in (#4485).

A nested provider whose colour scheme is `system` follows its nearest parent
provider's resolved scheme live (the host application's choice), not the OS
(#5025). An explicit `light`/`dark` on the nested provider wins, and a root
provider follows the OS. While following, it never loads a stored `colorScheme`
from its own key (preset, radius, density and contrast still load) and never
touches the parent's `storageKey`. Until mount it stamps no `data-color-scheme`
(nor inline scheme variables) so it inherits the host's through the cascade
instead of rendering a guess the server cannot check.

Adding or editing a preset touches four things that must stay in lockstep:
`src/themes/<id>/index.ts` (the `Theme`), the `ThemePreset` union in
`src/themes/types.ts`, the `registry.ts` entry, and the static
`src/themes/styles/<id>.css`. **The static stylesheet's `[data-theme="<id>"]`
blocks are `generateThemeCSS()` output verbatim** — regenerate them after any
token edit, never hand-patch a value. Two guards enforce this: the whole-block
comparison in `__tests__/happyvertical-theme.test.ts` (per-preset, strictest),
and the name-surface diff in `__tests__/token-aliases.test.ts` plus
`scripts/check-svelte-tokens.mjs` (repo-wide). A preset that tunes shadows per
scheme sets `darkElevation`; one whose type stack names its own monospace face
sets `fontFamilyMono` (#1586, #1431).

The **happyvertical** preset ("Day Shift", #2318) is the HappyVertical brand
identity and carries hand-authored light *and* dark palettes — never regenerate
its dark scheme from the light one. Its brand rules are executable in that test:
green is a lamp/marker/fill and never a text color, dark keeps a blue-graphite
cast with both accent hues, focus is a 2px amber outline with offset, and every
other text pairing clears WCAG AA in both schemes.

**Palettes (#6137)** are a third independent choice (preset, palette, scheme): a
complete role-colour set (`palettes.ts`; `blue` is exactly `role-colors.ts`), selected
by id (`ThemeProvider` `palette` prop = app default; context `setPalette`/`clearPalette` =
the user's pick, stored as `palette` in the preferences object). One generator
(`palette-tokens.ts`, `palette-css.ts`) feeds `styles/palettes.css` (generated, never
hand-edited), the provider's inline path and the style element for custom registered
palettes. `happyvertical` has `fixedPalette`. The order is preset < app default palette <
`primaryColor`/product accent < user pick (`data-palette-picked`); specificity numbers and
the app-shell accent guidance are in `src/themes/README.md` "Palettes". Never bake a role
hue into a literal: use `var(--smrt-color-*)`.

## Rules

- **Styling hooks are public API.** Every exported component's root carries
  `data-smrt-component="<Name>"` (enforced by `pnpm check:component-roots`, run
  from `pnpm lint`). Internal elements use role-named `data-smrt-part` values;
  never encode state in a part name. See [agents/styling.md](agents/styling.md).
- **Every consumed token is theme-required.** `pnpm lint` checks that
  `src/themes/required-tokens.generated.json` is current (regenerate with
  `node scripts/generate-smrt-required-tokens.mjs` after adding a token
  consumer); `src/themes/__tests__/required-tokens.test.ts` requires every preset
  and `createTheme()` output to define each one. Do not add `var(--smrt-*, <literal>)`
  fallbacks for theme tokens. Component-private `--smrt-<component>-*` names are
  excluded. Style literals (`#hex`, `px`) in `.svelte` style blocks are ratcheted by
  `scripts/smrt-style-literal-allowlist.json` via `check-smrt-token-vocabulary.mjs`.
- **No smrt domain imports.** A `@happyvertical/smrt-*` import other than
  `smrt-types` reintroduces the cycle. Components consume `var(--smrt-*)` CSS
  tokens directly and accept identity data via `smrt-types` contracts.
- **Identity-data UI is fine; domain-*importing* UI is not.** The line is "does
  it import a domain package," not "is it identity-related." Components that only
  render identity records through the `smrt-types` contracts are domain-agnostic
  and live here — including `RoleBadge` / `RoleSelector` / `MembershipCard` /
  `MembershipList`. Composites that actually import a domain package — admin
  shells (`@happyvertical/smrt-agents/ui`) or forms wired to `smrt-svelte`'s AI
  hooks / browser-ai — live in `@happyvertical/smrt-svelte`, which depends on
  this package.
- Built with `svelte-package`; consumed via the `svelte` export condition.
- Form controls expose stable `formId` + `controlId` identity through the
  interaction registry. Keep chat/voice transports outside this package;
  mutations must retain sensitivity checks and the stage → confirmed apply
  policy.
- Agent-originated form values remain proposals: the registry records their
  provenance, timestamp, and revision, while `StagedControlReview` is the shared
  review/apply surface mounted by both base and rich Forms. Agents can stage but
  cannot self-confirm; only a local human handler submits confirmed apply,
  discard, clear, or undo commands after the registry validates a trusted DOM
  gesture while its event is actively dispatching. Retained events are rejected,
  and the complete command or batch is snapshotted synchronously before gesture
  consumption. Serialized or programmatic `source: 'user', confirmed: true`
  input is not confirmation.
  `StagedControlReview` marks its complete edited Apply value with
  `reviewedValueIsCanonical: true`, but the marker grants no authority and is
  honored only for a current staged entry under the registry's exact local
  gesture proof. A control with proposal-relative preparation implements
  `prepareReviewedValue` to validate/canonicalize the complete displayed value;
  without that hook, marked edits still pass through ordinary `prepareValue`.
  Only an unchanged value exactly equal to the stored staged canonical value can
  reuse that trusted stored value without either hook.
  Secret controls never accept staging, and sensitive/secret
  values stay redacted in snapshots, events, policy callbacks, and review UI.
  Batch execution is ordered best-effort and returns one result per command;
  review-surface batch actions exclude stale and invalid proposals, which remain
  visible with per-field feedback.
  `executeBatch` is additive and optional for injected legacy registries; the
  framework falls back to ordered `execute` calls without weakening the private
  one-shot gesture proof on factory-created registries.
  Rejecting async custom setters and clear handlers roll back by default;
  controls that accept concurrent direct edits expose a monotonic revision and
  user value from `getUserEditSnapshot()` so rollback restores newer human input;
  fallible async setters expose an infallible `restoreValue()` path. Async hooks
  issue nested commands through their optional final `ControlExtensionContext`;
  same-control mutations are rejected there without timing out unrelated queued
  commands. Context-aware setters implement the additive `setValueWithContext`
  hook; legacy `setValue` is always invoked with exactly one argument.

## Gotchas

- **Calendar dates are `YYYY-MM-DD` keys in the view's `timeZone`.** Project
  instants into the zone once (`dateKeyInZone`) and do all grid/span math on
  keys; never `new Date(y, m, d)` / `getDay()` in the browser zone. Months are
  1-12 in the public API (`CalendarMonth`), unlike `Date#getMonth`.
- **Capture controls post natively.** `CameraCapture` and `SignaturePad` fill
  a hidden named file input via `DataTransfer`, falling back to a `formdata`
  listener (`native-file-field.ts`). Keep camera lifecycle in the
  framework-free `camera-capture-session.ts` and the pointer gate in
  `signature-pad-logic.ts`; their effects must not read rendered state. The
  `<input capture>` path stays opt-in (`fileInputFallback`), off by default.
  A form `reset` empties a native file input, so both clear their capture on
  their form's reset (`attachFormResetListener`), even while `disabled`;
  otherwise the UI shows a file the next submit no longer posts.

- **Touch viewers and keypads (#3463).** `DocumentViewer` never puts the API
  URL in an `<img>`/`<iframe>`: it reads through `fetch` and shows blobs, and
  revokes them on cleanup. `pdfjs-dist` is an *optional peer*: only
  `display/pdf-opener.ts` imports it (dynamically, itself loaded lazily), so a
  missing engine shows the `unsupported` state and nothing else breaks. Keep
  zoom/scale rules in `document-viewer-logic.ts`. `NumericKeypad` money mode is
  integer minor units end to end (string math, never floats); entry rules stay
  in `numeric-keypad-logic.ts`. Keys use `max(4rem, --smrt-touch-target-min)`.

- **i18n split**: the client (here) is dependency-free; the Node-only server
  resolver (`buildI18nSnapshot`, → `@happyvertical/smrt-languages`) stays in
  `@happyvertical/smrt-svelte/i18n/server`. Package string catalogs register via
  `defineMessages` imported from `@happyvertical/smrt-ui/i18n`.

- **Consumers type-checking a local checkout** hit "two different types with
  this name" on `Snippet` when two Svelte copies meet (svelte2tsx's
  `/// <reference types="svelte" />` in compiled sources ignores `paths`). Keep
  every Svelte export's `types` condition first and pointing at built
  `*.svelte.d.ts`; the consumer recipe is
  [docs/development/svelte-consumer-linking.md](../../docs/development/svelte-consumer-linking.md).
