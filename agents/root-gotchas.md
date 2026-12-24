# Root gotchas

Moved verbatim from the root `AGENTS.md` to keep every AGENTS chain under the 32 KB cap.

## Tests and builds

Turbo global inputs cover authored package instructions and source configuration
under package roots, source/test/template directories, scripts and examples.
Keep generated `dist/` template copies outside those globs: their first build
would invalidate every task. Turbo 2.10 does not support negated global globs.
Vite-generated `src/types/virtual-modules.d.ts` is an output, not a build input;
package task overrides must preserve that exclusion and output declaration.

SMRT tests require `smrtVitestPlugin()`. Restart Vitest after adding decorated
classes. Rebuild core after scanner/schema-generator edits: the Vite plugin
consumes deterministic `dist/` artifacts. Vite 8 requires Oxc legacy decorators
(see core guidance). Svelte subpaths require `svelte-check`, not just `tsc`;
use named `$props()` interfaces to avoid recursive inline intersections.

## Workspace typechecks

Run `pnpm --filter <package> typecheck` after installing dependencies. The
standalone check resolves authored types for public workspace imports through
`tsconfig.workspace-source-paths.json`, so a sibling’s stale or absent declaration
output does not affect the result. SvelteKit sync and package generators still
produce their required inputs. Turbo typecheck retains its build dependencies
for those generators and for tooling that loads runtime package entry points.
Run `node scripts/generate-workspace-source-paths.mjs` when changing an export
or moving its source entry. The CI script tests check that the committed map
matches the current export declarations. Check published declarations with the
package’s normal build and `verify:pack`. The Svelte checker scopes the selected
check config across sibling source and keeps the package’s TypeScript inputs.
CSS checks use Vite’s transform with config discovery disabled. Running runtime
Vite plugins during a source check can publish stray manifests into UI packages.

## Build-time gates beyond Biome

- `pnpm build` runs `check:manifest-paths` after Turbo: a built manifest must
  not hold an absolute `filePath` (#4948). Rebuild the named package.
- `pnpm lint` runs `scripts/check-required-reasons.mjs` (#4923): a
  `required: true` field in `packages/*/src` states `requiredFor` or sits in
  `scripts/required-reasons-baseline.json`, which only shrinks
  (`--prune` drops fixed entries).
- `pnpm lint` also runs `scripts/check-hand-written-ddl.mjs` (#4930): a new
  hand-written `CREATE`/`ALTER`/`DROP TABLE` in `packages/*/src` outside the
  migrator, the schema code, core's `system/` tables and the code that builds
  a database it declares runtime-managed (the allow-list of
  `scripts/check-runtime-managed-databases.mjs`, today the app-shell engine)
  fails, naming file and line. Existing ones sit in
  `scripts/hand-written-ddl-baseline.json`, which only shrinks (`--prune`).
- `pnpm lint` also runs `scripts/check-permission-shortcuts.mjs` (#6470), the
  scan `smrt doctor` and the `smrt()` plugin run: server code that decides
  access by counting owners, an email list, a role table or an unset `NODE_ENV`.
  It warns; `// smrt-permission-ok: <reason>` excuses a line. Known findings sit
  in `scripts/permission-shortcuts-baseline.json`, which only shrinks (`--prune`).
  Declare the shape on a model instead.
- `pnpm lint` also runs `scripts/check-runtime-managed-databases.mjs` (#4927):
  only its allow-list may call `declareRuntimeManagedDatabase` (exported from
  `@happyvertical/smrt-core/migrations` only). The check sees only this
  repository; elsewhere the declaration is the app author's logged choice.


## Lint and format

`pnpm lint`/`pnpm format-check` run Biome directly (`biome ci`, CI-pinned,
#2710) plus the `--smrt-*` gate (#3822) and `scripts/check-tracked-ai-calls.mjs` (#5005; [rules](../packages/core/agents/ai-usage.md)), not through Turbo; no package defines
its own `lint`/`format-check` script.
