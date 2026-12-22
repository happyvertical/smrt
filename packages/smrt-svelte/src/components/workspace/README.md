# workspace/

Canonical AdminShell family for smrt admin web apps.

`@happyvertical/smrt-svelte/workspace` now exports the four-edge AdminShell
contract:

- App scope on the top edge
- Tenant scope on the left edge
- Focus scope on the right edge
- System scope on the bottom edge

The shell owns geometry, keyboard behavior, settings deltas, responsive
presentation, focus tool registration, activity registry/watch components, and
optional smrt-fed content seams. It does not depend on jobs, users, tenancy, or
SvelteKit route APIs; apps pass data, endpoints, and permission-filtered nav in.

The explicit `@happyvertical/smrt-svelte/workspace/legacy` ToolsDock entry keeps
its polite status live region visually clipped and anchored inside its
positioning container. Mounting the dock at a flex container's trailing edge
does not let that hidden region add horizontal scrolling. The package browser
fixture checks its bounds and preserves announcement updates and Escape focus
restoration at mobile and desktop widths.

## Main Exports

- `AdminShell`
- `ShellState` / `createShellState`
- `ShellSettingsPanel`, `HotkeyInput`, `ShortcutsOverlay`
- `ShellCorner`, `ShellDockTool`, `TenantNav`, `WorkspaceAccountMenu`

A surrounding SMRT UI `ThemeProvider` can set
`comfortableControls="classic"` to retain the expanded TenantNav's classic
icon presentation on fine-pointer devices in comfortable density. Top-level
glyphs render at 18px with the normal active row or navigation-kind color.
Collapsed navigation and compact, touch, or coarse-pointer presentation keep
their current styles.
- `ActivityBadge`, `ActivityList`, `ActivityItem`, `ActivityToasts`
- `AppScopePanel`, `SystemStatusChips`, `SystemScopePanel`
- `tenantNavFromManifest`
- Responsive chrome: `ShellNavToggle`, `ShellTitle`, `PhoneTopBar`,
  `PhoneBottomBar`, the pure `mobile-shell` helpers (`ScrollChrome`,
  `shellPageTrailFor`, `phoneTopBarFor`, `bottomBarMode`, `keyboardLikelyOpen`, …) and their DOM
  installers (`installShellViewport`, `installScrollChrome`,
  `installKeyboardWatcher`, `watchFormActionBar`)

`AdminShell` takes `header`, `phoneTopBar`, `phoneBottomBar` and `overlays`
snippets plus `phone`, `pinChrome` and `path` props; edges take
`viewportDefaults`, `phone`, `resizable`, `persist` and `keepMounted`; nav
items take `attention`. See the package README
("Responsive chrome and resizable edges") for the contract.

Use `AdminShell`'s `tenantFooter` snippet with `WorkspaceAccountMenu` to keep a
single-line tenant/account control pinned below scrolling tenant navigation.
Tenant switching and sign-out stay app-owned callbacks, so the workspace core
remains independent of SvelteKit and `smrt-users` route conventions.

Spacing custom properties (set on the shell or an ancestor; defaults are the
current theme tokens): `--smrt-admin-shell-band-padding-inline` (top and bottom
band side padding, `--smrt-spacing-4`), `--smrt-admin-shell-left-rail-padding`
(expanded left rail, `--smrt-spacing-3`),
`--smrt-admin-shell-left-rail-padding-collapsed` (collapsed left rail inline
padding, `--smrt-spacing-2`) and `--smrt-admin-shell-tenant-gap` (gap between
tenant panel rows, `--smrt-spacing-3`). The tenant panel only spaces rows it
renders, so with no `tenantFooter` there is no empty footer-row gap.

Sizing: the shell is viewport-tall (`100svh`, `100dvh` with the phone bottom
bar) unless a host sets `--smrt-admin-shell-block-size` on the shell or any
ancestor, such as a container of its own height. The property is inherited, so
it crosses `AppShell`'s and `Planner`'s own theme provider root, which has auto
height (a bare `100%` would resolve against that root). Use a length, a
`calc()`, or `100cqb` on a `container-type: size` host; the phone branch
honours it too. Host code never targets the shell's class names.

Keep the `appBar` snippet for content in the center header band. Side-aligned
identity and action content belongs in `topLeftCorner` / `topRightCorner`,
wrapped in `ShellCorner side="left"` or `ShellCorner side="right"` so it follows
the corresponding shell track as that edge expands and collapses.

## AssistantDock recipe (#2904)

`ShellDockTool` also hosts `@happyvertical/smrt-chat/svelte`'s `AssistantDock`
— a route-aware assistant surface. This package has no runtime dependency on
`@happyvertical/smrt-chat` (only a devDependency, for tests); the composition
below is intentionally application code, not a `workspace/` export:

```svelte
<script lang="ts">
  import { ShellDockTool } from '@happyvertical/smrt-svelte/workspace';
  import { AssistantDock } from '@happyvertical/smrt-chat/svelte';
</script>

<ShellDockTool id="assistant" label="Assistant">
  {#snippet render()}
    <AssistantDock {transport} {registry} />
  {/snippet}
</ShellDockTool>
```

`registry` is the same `DataSurfaceRegistry` instance mounted routes register
their descriptors on; inside `AppShell` it is the argument of the `dock`
snippet (`{#snippet dock(registry)}`). `icon` takes a Svelte component. See
[`docs/assistant-dock.md`](../../../../../docs/assistant-dock.md) for the full
design.

## Migration

See [MIGRATION.md](./MIGRATION.md) for the first-generation workspace migration
map.
