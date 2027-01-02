# `smrt cookbook validate|apply` (#3748)

Code: `src/commands/cookbook.ts` (registration), `src/commands/cookbook/`
(`recipe-index.ts`, `validate.ts`, `apply.ts`). Contract of the document:
[`core/agents/cookbook.md`](../../core/agents/cookbook.md).

## Recipe index

Recipes and the objects policies point at come from each package's published
manifest (`recipes[]`, `objects`), found through its `package.json`
`exports['./manifest']` (`dist/lib/manifest.json` for SvelteKit-library packages such as
products), falling back to `dist/manifest.json`, `dist/lib/manifest.json`, `manifest.json`. Read in order:

1. `--manifests <file|dir>` (repeatable): a manifest, a dir of manifests, or a dir of package dirs.
2. The SMRT workspace around the target (`packages/*`).
3. `node_modules/@happyvertical/smrt-*` walking up from the target.
4. The package's registry, resolved as npm does (`@scope:registry` from the `.npmrc` chain or `npm config`,
   then `npm_config_registry`, then npmjs; an `_authToken` for that host is sent). `@happyvertical` resolves to
   npm.happyvertical.com, since npmjs lags. Only for
   packages still unresolved: `@happyvertical/smrt-<recipe-id prefix>` and the
   packages named by `features`/`policies`. The tarball is fetched and only
   the manifest is extracted; nothing is installed. `--no-registry` skips it.
   A cookbook cannot choose what is fetched: only names matching
   `@happyvertical/smrt-<name>` are looked up (a package of another scope must
   already be installed locally), the fetched manifest must name the package that
   was asked for, the registry version must be a plain semver, the token is sent
   only to the registry's own origin (a foreign tarball host gets none; foreign
   plain-http is refused), `dist.integrity` is verified when given, and a tarball
   is capped at 300 MB (a cookbook URL at 2 MB).

`validate` fails (exit 1, `--json` for machines) on: structural errors (core's
`validateCookbook`), unknown recipe ids, a `requires` id missing from the
cookbook, a `requiresAny` group with none present, a `features`/`policies`
object that is not in its package's manifest, or a policy field the object lacks.

## Generate an application

`smrt cookbook apply <file|url> [dir]` copies the bundled SvelteKit starter
into a new or empty directory. It adds dependencies for the selected recipes,
features and provider manifest dependencies and writes
`src/lib/application.ts` with the title, description and links. It adds the
consumed package names and qualified model API allowlist as literal arrays in
`smrt.config.ts` so the normal package commands can update them. The generated allowlist is limited
to the selected recipes and features. Each provider's API configuration and the
verified session's permissions and tenant still apply.

Use the original blueprint when implementing custom models, field policies,
theme, layout, and overview pages in the generated app. Those design inputs
need application-specific implementation. The generated project builds and
runs with ordinary SvelteKit and SMRT runtime packages after the blueprint
has been removed.

- `--dry-run --json` previews dependencies, output paths, API exposure, and
  warnings. It leaves the project directory untouched.
- `--no-install` defers install and build. Run `pnpm install`, `pnpm app:setup`,
  and `pnpm app:start`, then open the app with `pnpm app:open`.
- `--template` accepts a local path, `github:owner/repo[#ref]`, or a Git URL for
  a new project. Custom templates can import the generated module to adopt
  the generated configuration.
- The CLI pins direct SMRT packages to its release and drops a lockfile whose
  dependency ranges changed. A local git template contributes tracked and
  unignored files. Template repository metadata stays out of generated projects.
- The bundled starter routes `@happyvertical` packages through the primary
  registry in `.npmrc`. The scaffold carries REST exposure into application
  source. Declare the application's tool allowlists in code before adding
  MCP or CLI model surfaces.
- `SMRT_ROOT` opts into the checkout-only pnpm hook when testing development
  builds. The default scaffold resolves packages from their registry.

## Move an existing hosted app to source

The template's `./host/*` exports and cookbook overlay are retired. The CLI
also retires `cookbook prepare`, `cookbook graduate`, and the `--into` and
`--runtime-composition` apply options.

Build a new scaffold in a separate directory and use its source as a
reference for your own application. If your live configuration differs from
the original blueprint, use `smrt cookbook export --output <file>` on the
existing app as a design-time recovery step. Record your current routes,
active field policies, model identities, authentication settings and tenant
permission behavior. Stop writers and take a consistent backup before
testing the new app against a copy of its data.

Move each route, model extension, field policy and product workflow into
your app before cutover. Retain qualified names, tenant IDs and the
installation's storage root where you need to reuse existing records.
Compare generated schema and access against the baseline before running
migrations. Rehearse restoring the previous source, dependency lockfile, and
matching data backup. Generation does not change an existing app or migrate
its data.
