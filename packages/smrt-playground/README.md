# @happyvertical/smrt-playground

Shared playground discovery, runtime helpers, and host components for smrt UI packages.

## Purpose

`@happyvertical/smrt-playground` powers the shared `smrt playground` experience. It discovers package-owned playground modules and renders them in a common host without forcing those packages to share a single route tree.

This package is about previews, not app routing.

## Surface Model

smrt UI packages can expose three different surfaces:

- `./svelte` for reusable components
- `./playground` for preview metadata
- package-local page shells under `src/svelte/routes` and `src/routes` when needed

`@happyvertical/smrt-playground` consumes `./playground`, not package route trees.

For this release, most UI packages should stop at `./svelte` and `./playground`. Route/page shells can stay package-local until there is a concrete downstream need to standardize a public route contract.

For the full convention, see [docs/ui-surfaces.md](../../docs/ui-surfaces.md).

## Package-Owned Playground Modules

In the smrt workspace, packages opt in by defining `src/svelte/playground.ts`.
Consumer apps discover installed direct dependencies with an explicit
`./playground` runtime export, including packages under other scopes and
unscoped packages. Vite and `smrt playground list` resolve that export from
the consumer using their respective runtime conditions. Apps can also supply
their own entries in `src/playground.ts`.

That module should:

- export stable preview entry IDs
- point at real package components
- provide mock fixtures or live configuration
- stay importable from workspace source for `smrt playground list`

The shared host discovers these modules and renders them. Package pages do not need to be mounted into the shared playground.

`PlaygroundHost` accepts a qualified entry ID through `selectedEntryId`. When a
parent changes a non-null controlled selection to `null`, the host restores its
default module and entry. This keeps reactive route state aligned in both
directions without remounting the host.

### Phone-width preview

A 375 px wrapper does not exercise `@media` rules, so the phone preview is an
`<iframe>` with its own viewport. The host does not own URLs; the embedding app
supplies the address and renders the preview-only document there.

| Prop | Effect |
| --- | --- |
| `previewFrameHref({ qualifiedId, mode })` | Returns the frame address. Adds a "Full width" / "Phone (375 px)" control to the preview. |
| `previewOnly` | Renders only the preview of `selectedEntryId`. |
| `previewMode` | Mode shown when `previewOnly` is set; an unoffered value falls back to the entry's first mode. |

```svelte
<script lang="ts">
import { onMount } from 'svelte';

// Read after mount: `location` does not exist during SSR or prerendering.
let query = $state(new URLSearchParams());
onMount(() => {
  query = new URLSearchParams(window.location.search);
});
</script>

<PlaygroundHost
  modules={playgroundModules}
  selectedEntryId={query.get('entry')}
  previewOnly={query.has('preview')}
  previewMode={query.get('mode')}
  previewFrameHref={({ qualifiedId, mode }) =>
    `?${new URLSearchParams({ preview: '1', entry: qualifiedId, mode })}`}
/>
```

The frame carries the entry and mode through the address. Theme preset, colour
scheme, palette and density reach it only through what the frame's own theme
provider loads: the host's provider saves them to `localStorage`, which a
same-origin frame reads, and the host reloads the frame when they change. An
app-supplied provider that does not persist, a cross-origin address, the
caller's locale and any in-preview state are not carried over.

Routes made by an earlier `smrt playground init` keep working without the
control; rerun it with `--force` or copy the props above to add it.

## Relationship To `smrt playground`

The `smrt playground` CLI commands are the public entry point.

- `smrt playground init`
- `smrt playground dev`
- `smrt playground list`

This package provides the runtime and host implementation behind those commands.
