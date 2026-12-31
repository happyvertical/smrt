# Package recipes in a packed worker

How an app worker started from the split worker bundle runs a SMRT package's
recipe (gap 11). The contract of package recipes themselves is in
[shared engine](engine.md) "Package recipes"; the batch call is in
[package operations](package-operations.md).

## Why a packed worker needs the packages inside

The bundle (`worker-bundle/`, `tools/bundle-worker.mjs`) holds the engine with
its own copy of `@happyvertical/smrt-core`. A package imported from
`node_modules` beside it would load a second copy of core and register its
models there: the worker would see half of them. So a packed worker never
imports a package from the install tree.

## How the packages get in

- `worker-bundle-recipe.ts` `workerBundlePackages(names, from)` reads each
  package's manifest (found from `from`, like any import) and lists the modules
  a worker imports for it: the module of every model class and of every
  recipe's `operationSurface`. It is the same reading `recipe-catalog.ts` does
  at run time (`packageFolder`, `packageExportFile` are shared).
- `workerBundleOptions({ entry, outdir, packages })` makes each of those
  modules one more entry (`package-<n>.js`) of the same split build. esbuild
  joins modules by real path, so core and every shared package is one copy in
  shared chunks.
- `writeWorkerBundleManifest({ …, packages })` records
  `packages: { "<name>": { version, modules: { "<package file>": "<output>" } } }`
  and refuses the build when a `@happyvertical/smrt-*` package entered from
  more than one folder (two installed versions): a worker needs one copy.
- Who calls it: the desktop bundler from the product's `shellPackages`
  (`packages/smrt-desktop`, "Worker bundle", "Packages"), and
  `node tools/bundle-worker.mjs --packages <names> --from <a file of the
  product> [--outdir <folder inside this package>]`. The package's own build
  bundles the engine alone: App Shell depends on no domain package.

## At run time

- `worker-select.ts` `packedPackages(workerUrl)` reads `packages` from the
  manifest beside the worker entry. A module counts only when its output is a
  file of the bundle whose bytes still have the recorded digest; a package
  with one that does not is left out whole.
- `AppHost` keeps that map. `assertPackageLoadable` lets a package recipe run
  in bundle mode only when every module of the recipe is in the bundle at the
  version installed here (the host read that version's manifest). Otherwise
  the refusal stays: "cannot run in this packed build of the app yet."
- `recipeCatalogFor(ids, packed)` hands the worker its recipes with each module
  URL replaced by the bundled file's. `importPackageModule` still imports only
  URLs in that list.
- Nothing else differs: operations, bindings, kept lists and record gates run
  on the host and in the worker exactly as with the source worker.

## Tests

`package-sale.test.ts`, "a packed worker with the packages in its bundle":
builds the bundle with Profiles, Products, Inventory and Commerce, turns the
recipes on, posts a sale that takes stock, and checks a bundle without the
packages still refuses. It needs the compiled engine (`dist/`).
