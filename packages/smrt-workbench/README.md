# @happyvertical/smrt-workbench

Standard smrt package workbench.

`pnpm workbench` launches the aggregate workspace host from this repository.
Use `pnpm workbench --package @happyvertical/smrt-content` to focus it on one
workspace package. Consumer projects add `"workbench": "smrt workbench dev"` to
their package scripts after installing `@happyvertical/smrt-cli` and
`@happyvertical/smrt-workbench`.

Yarn consumers must use `nodeLinker: node-modules`. The workbench browser host
is served from the installed package directory and is not available through
Yarn Plug'n'Play's virtual filesystem.

- workspace root: aggregate view of all workspace packages
- package directory: aggregate host focused to that package
- consumer project: installed smrt package metadata plus local project knowledge

V1 is read-only for command execution. Scripts and validation commands are shown
as copyable commands; the browser UI does not run package tasks.

Package-owned workbench modules can export route modules and metadata:

```ts
import { defineWorkbenchModule } from '@happyvertical/smrt-workbench';

export default defineWorkbenchModule({
  packageName: '@happyvertical/smrt-content',
  routeModules: [CONTENT_ROUTE_MODULE],
});
```

Workbench interface defaults ship in the pure `/i18n/catalog` export. A host
provides its active `smrt-ui` snapshot; mounted labels and authored metadata
update with that snapshot. Modules may supply `displayNameKey` and
`descriptionKey`, commands `labelKey`, and examples/documents `titleKey`, keeping
English fallback strings. `localizeWorkbenchModules` creates presentation copies;
package IDs, commands, paths, example code and document Markdown remain literal.
Generated API explanations carry `descriptionKey`/`descriptionVariables`, and
README example captions carry `titleKey`/`titleVariables`. The immutable
`localizeWorkbenchProject` projection formats numeric variables for the active
locale while retaining route paths, flags, model names and example source.

## Kit 3 host smoke check

`pnpm test:kit-host` exercises the actual Vite host: loopback route rendering,
remote-bind rejection, explicit remote opt-in, and environment-file denial.
The check uses an ephemeral port and closes every server it creates.

## Verification

Run these commands from the repository root after building the workspace:

- `pnpm --dir packages/smrt-workbench exec vitest run --coverage` measures the
  shipped library, including the Svelte SSR render and Vite virtual module.
- `pnpm --dir packages/smrt-workbench test:consumer` builds the packed host
  against a consumer with an installed Workbench extension.
- `pnpm --dir packages/smrt-workbench verify:pack` checks the tarball's public
  type and runtime export targets.
- `pnpm --dir packages/smrt-workbench test:kit-host` checks the live dev server.
- `pnpm --dir packages/smrt-workbench/host test:e2e` checks the private host in
  Chromium, including keyboard navigation and 390px layouts.
