# SMRT & HappyVertical Application Design Standard (#6000)

Standing information-architecture, shell-chrome, responsive-layout, and Svelte 5
runtime rules for SMRT applications (`@happyvertical/smrt-svelte`,
`@happyvertical/smrt-ui`, `@happyvertical/smrt-core`, and consumer SvelteKit
workspaces). Derived from field validation across 60 production routes (`FN-01`
through `FN-35`).

Agents build toward the path of least resistance exposed by framework defaults
and `AGENTS.md`. Keep every rule below as an invariant—never revert to stacked
headers, monolithic "kitchen-sink" pages, viewport `@media` overrides inside
resizable panes, or synchronous Svelte 5 context mutations.

## 1. Shell & Navigation Law (`FN-01`, `FN-02`, `FN-07`–`FN-09`, `FN-17`, `FN-23`, `FN-29`–`FN-31`, `FN-35`)

- **Headerless workspace shell (`header={false}`):** Workspace applications with
  a left sidebar run headerless (`header={false}` on `<AppShell>` /
  `<CookbookApp>`). Sidebars and `#smrt-admin-shell-main` start flush at `y = 0`
  with the top edge of the viewport; phone viewports keep an accessible drawer
  opener or `phoneTabBar` (`FN-01`).
- **4–6 top-level domain icons:** Limit top-level sidebar navigation to 4–6
  primary business domains (for example `Projects`, `Sales`, `Marketing`,
  `Financial`, `Settings`). Move static sub-destinations (`Build`, `Support`,
  `Questions`, `Leads`, `Bookings`, `Invoices`, `Billing`, `Usage`, `Admin`)
  into each domain's sticky `<SectionBar>` tabs (`FN-04`, `FN-23`). In `palette`
  presentation, omit `groups` whose contextual `items` list is empty from
  `Context layers` while keeping their domain icon in the top palette bar
  (`FN-23`).
- **Chromeless resting icon targets:** Resting sidebar, rail, and palette icon
  controls stay chromeless (`background: transparent; border-color: transparent`)
  with a legible `22px` glyph inside a `2.5rem` hit target. Reserve surface
  background fills strictly for the active/selected item (and subtle hover
  feedback) rather than wrapping every resting icon in a pill border (`FN-29`).
- **Single-row compact sidebar footer:** Pass
  `accountMenu={{ compact: true, theme: true }}` so the account trigger renders
  only the avatar/icon in both expanded and collapsed sidebars (`FN-01`).
  `leftSidebar.footer` consolidates compact icon utilities—dock toggles such as
  Chat/Assistant (`tool: 'assistant'` or `'chat'` both resolve the chat icon,
  `FN-07`), Account Menu (`Settings`, `Edit layout`, `Theme`, `Sign out`), and
  the collapse chevron—onto one horizontal utility row when expanded, stacking
  cleanly in the collapsed rail (`FN-02`). Any full-width control placed above
  that row (such as a segmented `Tree / Palette` switch) must take
  `flex: 1 0 100%` so icons never wrap onto orphaned fragments (`FN-08`).
- **Headerless brand + workspace switcher harmony:** When `header={false}` falls
  back `item:brand` into `leftSidebar.header` beside a tenant or workspace
  switcher, allow `.smrt-admin-shell__slot--leftSidebar-header` to wrap
  (`flex-wrap: wrap`) or omit redundant brand chrome when the switcher itself
  identifies the workspace (`FN-17`).
- **Flush-left nested sublayers, default-collapsed, right-aligned chevron:**
  Keep parent and child rows in `TenantNav` flush-aligned on the inline-start
  edge (`margin-inline-start: 0; padding-inline-start: 0`) and place the
  expand/collapse disclosure chevron at the inline-end edge (`FN-30`). Keep
  top-level domain layers open while defaulting nested record sublayers
  (for example per-project child sessions) to **collapsed**
  (`isLayerExpanded(id, false)`) so `N` records never explode into `3N` rows on
  initial load (`FN-35`).
- **Type-colored `data-nav-kind` glyphs & single numeric badge:** Differentiate
  nested session or item kinds (`planning`, `discussion`, `assistant`,
  `intake`/`question`) via `data-nav-kind` icon + accent color instead of
  repeating word pills (`FN-30`). Render at most **one** actionable numeric
  count bubble (`> 0`) per row—never stack a lifecycle state pill (`Draft`), an
  attention dot, and a count badge on the same sidebar row (`FN-31`).
- **Standalone-safe shell hooks:** Reusable settings or layout controls mounted
  outside `<AppShell>` in unit/SSR tests (`ShellLayoutEditor`, presentation
  switches) must read `tryUseAdminShell()` rather than throwing via
  `useAdminShell()` (`FN-09`).

```svelte
<AppShell
  {title}
  {i18n}
  {nav}
  currentHref={page.url.pathname}
  header={false}
  accountMenu={{ compact: true, theme: true }}
  edgeToggles={{ left: true }}
  config={{ left: { initial: 'expanded' } }}
  {user}
  {onSignOut}
  phoneTabBar
>
  {@render children()}
</AppShell>
```

## 2. Single-Job Route & Progressive Disclosure Law (`FN-04`–`FN-06`, `FN-10`–`FN-15`, `FN-19`–`FN-22`, `FN-26`)

- **Direct-child sticky `<SectionBar>`:** Every multi-view section and entity
  workspace mounts `<SectionBar>` as the **direct first child** inside
  `#smrt-admin-shell-main`—never wrapped in an intermediate `<div class="page">`
  or `overflow: hidden` container that breaks document-height sticky scrolling
  (`FN-13`), and never preceded by a giant `<h1>` banner or shortcut pill strip.
- **Two-tier `<SectionBar>` anatomy:**
  1. **Primary subsection tab bar flush at `inset-block-start: 0`**
     (`.smrt-section-bar__bar`): `flex-wrap: wrap` with `flex: 1 1 20rem` on the
     tab nav so tabs stay single-row on desktop and wrap onto a visible second
     row on narrow panes instead of clipping mid-word behind `overflow-x: auto;
     scrollbar-width: none` (`FN-19`, `FN-21`).
  2. **Compact context strip directly underneath** (`.smrt-section-bar__context`,
     `flex: 0 0 auto`): ancestor breadcrumbs (`Projects / jobgeni.us`) +
     optional status pill, never stealing horizontal width from the primary tab
     row or crushing labels (`FN-19`, `FN-21`).
- **Stacking isolation & landmark uniqueness:** `#smrt-admin-shell-main`
  establishes `isolation: isolate` and `<SectionBar>` uses
  `z-index: var(--smrt-z-index-raised, 2)` so sticky page bars never paint above
  shell overlay drawers or popovers (`FN-26`). Breadcrumb `<nav>` and section
  tabs `<nav>` carry distinct accessible labels from shared i18n keys so `axe`
  landmark uniqueness holds on every page (`FN-05`, `FN-10`).
- **Tab matching, intra-page sub-tabs & action restraint:** Use
  `SectionBarItem.matchPaths` for sibling child routes outside a tab's URL
  prefix (`FN-14`), and keep `currentHref` / intra-page `?tab=` or `onclick`
  switching safe when `$app/state` is absent in isolated SSR tests (`FN-11`).
  Keep `<SectionBar>` `actions` strictly to **at most one** primary section CTA
  (for example `+ New project` on an index); never pack secondary entity links
  into the bar (`FN-22`).
- **`<SectionPage>` horizontal containment:** Pair `<SectionBar>` with
  `<SectionPage>` (`display: grid; grid-template-columns: minmax(0, 1fr);
  min-inline-size: 0`). Never use an implicit `auto` grid column, which lets
  wide data tables blow out viewport width instead of scrolling inside their own
  `overflow-x: auto` table wrapper (`FN-20`).
- **One primary job per `+page.svelte` (<= 400 lines, <= 3 POST actions):**
  Never smash index tables, chat docks, settings panels, and multiple creation
  forms onto one route (`design/kitchen-sink-route`):
  1. **Cross-stage `Overview`:** Read-only pulse across lifecycle stages and
     active work, linking into stage tabs—zero embedded chat panes, editors, or
     multi-field mutation forms.
  2. **Resource index:** Filterable table/list of one resource. Many-to-many
     resources (such as repositories, deployments, or sites shared across
     projects) belong both on the top-level domain `<SectionBar>` (showing all
     linked parent badges plus `Unlinked` filtering) and scoped inside the
     entity `<SectionBar>` (`FN-04`). Canonicalize M2M join tables rather than
     minting parallel link tables, and project explicit view DTO columns in
     index loaders—never `SELECT *` on rows holding `database_url`, credentials,
     or secret refs (`FN-06`).
  3. **Focused stage or settings sub-page:** One coherent workflow per sub-route
     or `<section role="tabpanel" hidden={activeTab !== ...}>` (`FN-12`).
- **Progressive-disclosure creation & rich empty states:** Place creation flows
  on `/new`, behind `<SectionBar>` modal/drawer triggers, or inside collapsed
  `<details>` disclosures—never permanently expanded above or below an index
  table (`FN-12`). Use `EmptyState` (`iconComponent` and `actions` snippet)
  rather than hand-rolling one-off empty cards (`FN-15`).

## 3. Detail Overview & Responsive Container Law (`FN-24`, `FN-25`, `FN-27`, `FN-28`, `FN-32`)

- **1-per-line full-width polymorphic object cards on detail overviews:** Do not
  create dedicated sub-tabs or `"None linked"` empty sections for low-cardinality
  child objects (`1–3` repositories, deployments, or sites), and do not cram
  dense domain metadata into `2–3` narrow card columns. Render linked object
  cards directly on `Overview` **only when present**, with zero section heading,
  stacked **1 per line** (`grid-template-columns: minmax(0, 1fr)`), distinguished
  by per-kind icon and accent palette, spreading telemetry columns horizontally
  at `@container (min-width: 34rem)` and collapsing secondary detail into
  tap-to-expand summary cards on narrow containers (`FN-24`, `FN-32`).
- **Live work-in-progress attribution:** Entity overviews surface active work
  items directly with three concrete facts per row: **what** is in flight
  (`key` + `title`), **who** holds it (human assignee or active agent
  runtime/session), and **where** it lives (workflow state + repository +
  branch/PR) (`FN-25`).
- **`@container`-only component responsiveness:** Sidebars and docked assistant
  panels resize `#smrt-admin-shell-main` independently of the browser viewport.
  Establish `container-type: inline-size` on `<SectionPage>` / overview sections
  and drive responsive component layouts **exclusively with `@container`
  queries** sharing aligned sibling breakpoints (`34rem` and `58rem`). In
  2-column summary grids, span `:only-child` and trailing odd cards
  (`:last-child:nth-child(odd)`) across `grid-column: 1 / -1` (`FN-27`).
- **Never place `@media (max-width: ...)` after `@container` rules:** A trailing
  viewport `@media (max-width: ...)` rule in the same `<style>` block overrides
  active `@container` multi-column layouts in split-screen panes and docked
  workspaces (`FN-28`, enforced by `design/container-media-override`).

```css
.overview-section {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--smrt-spacing-3);
}

@container (min-width: 34rem) {
  .object-card__body {
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) auto;
  }
}
/* NEVER append @media (max-width: ...) overrides below @container rules. */
```

## 4. Svelte 5, Interactive Queue & Vite Dev Law (`FN-03`, `FN-16`, `FN-18`, `FN-33`, `FN-34`)

- **Svelte 5 child-to-parent registration strictly inside `$effect`:** When a
  parent layout holds reactive `$state(...)` read by a sibling surface (such as
  `<AssistantDock>`) and child routes register scope/context entries, **never
  mutate parent `$state` synchronously during component initialization**. SSR
  passes (`200 OK`, because `$state` is inert during SSR), but browser hydration
  throws `state_unsafe_mutation` (`500` client boundary). Perform registration
  mutations strictly inside `$effect` with an equality guard so unchanged reruns
  no-op, and clean up on teardown (`FN-16`).

```ts
// Correct Svelte 5 child-to-parent context registration (FN-16)
export function registerSurfaceScope(getScope: () => SurfaceScope): void {
  const registry = tryUseSurfaceRegistry();
  if (!registry) return;
  const id = Symbol('surface-scope');
  $effect(() => {
    const next = getScope();
    registry.upsert(id, next); // must no-op inside upsert when shallow-equal
    return () => registry.remove(id);
  });
}
```

- **Never swallow local `500` errors in `handleError`:** Custom `handleError`
  hooks forwarding `status >= 500` to remote error trackers (Sentry/GlitchTip)
  must always `console.error` locally when no remote DSN is configured so
  hydration and load failures remain immediately visible (`FN-18`).
- **Unified human-input attention queues:** Any surface or badge representing
  "waiting on human input" must aggregate structured questions, unclaimed intake
  drafts, and open planning/review interviews into one unified queue and count
  so sidebar badges and review queues never disagree (`FN-33`).
- **Per-item idempotency keys & immediate `invalidateAll()` in review decks:**
  Sequential multi-item review modals/queues must never reuse a single
  page-level `idempotencyKey` (`requestKey`) across multiple items—item #2+ in
  the same tenant will silently replay item #1's idempotency record (`200 OK`
  with zero state mutation). Derive keys per `(sessionKey, itemId,
  retryAttempt)`, await `invalidateAll()` immediately on every resolved
  mutation (not only on modal close), and refresh counts on window
  focus/visibility (`FN-34`).
- **Vite `.smrt/` watcher ignore (`**/.smrt/**`):** `smrtPlugin` and
  `smrtConsumer` write `.smrt/manifest.json`, `.smrt/register.js`, and
  `.smrt/build-schema.js`. Under Vite 8, watching `.smrt/` causes infinite
  dev-server restart loops (`FN-03`). `smrtPlugin` and `smrtConsumer`
  auto-inject `server.watch.ignored: ['**/.smrt/**']` in their Vite `config()`
  hook, and consumer `vite.config.ts` files should preserve `**/.smrt/**` in
  `server.watch.ignored` (enforced by `design/smrt-vite-watch-loop`).

## 5. Automated Static Review Guardrails (`smrt-dev-mcp review`)

Run `smrt-dev-mcp review --directory . --format summary` (or MCP tool
`review-smrt-project`) to check downstream SvelteKit apps against the automated
Design Standard rules:

| Rule code | Trigger | Remediation |
| --- | --- | --- |
| `design/kitchen-sink-route` | `+page.svelte` exceeds `400` lines or mounts `> 3` distinct `<form method="POST"` action blocks | Decompose into single-job sub-routes under a shared `<SectionBar>`, and move creation forms to `/new`, modals, or `<details>` disclosures |
| `design/container-media-override` | `<style>` block declares `@media (max-width: ...)` after an `@container` rule | Remove trailing `@media` overrides and size component layouts exclusively with `@container` breakpoints (`34rem` / `58rem`) |
| `design/smrt-vite-watch-loop` | `vite.config.*` invokes `smrtPlugin` / `smrtConsumer` / `smrt` without `**/.smrt/**` in `server.watch.ignored` on an unguarded runtime | Add `server: { watch: { ignored: ['**/.smrt/**'] } }` in `vite.config.ts` or upgrade `@happyvertical/smrt-core` |
