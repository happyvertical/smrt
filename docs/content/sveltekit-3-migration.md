# Migrating a smrt application to SvelteKit 3

smrt's SvelteKit templates and generated routes target SvelteKit 3. Existing
applications must migrate their configuration and imports before updating smrt.
The upstream minimum is Node 22.17, Svelte 5.57.1, TypeScript 6, Vite 8.0.12
and `@sveltejs/vite-plugin-svelte` 7. Generated smrt applications retain the
repository's stricter Node 26 and pnpm 11.25.0 baseline.

Follow the [official SvelteKit 3 migration guide](https://svelte.dev/docs/kit/migrating-to-sveltekit-3)
for application-specific breaking changes. `npx sv migrate sveltekit-3` can
perform many of the upstream transformations; review its diff before building.

> **Breaking peer dependency bump (`0.62.x`/`0.70.x` → `0.80.x`):**
> `@happyvertical/smrt-app-runtime` bumped its optional `@sveltejs/kit` peer
> dependency from `^2.20.0` to `^3.4.1` (verified by `pnpm test:kit-peer`).
> Applications upgrading from `0.62.x` or `0.70.x` to `0.80.x` that use the
> SvelteKit runtime integration must migrate to SvelteKit 3 (`^3.4.1`) before
> updating `@happyvertical/smrt-app-runtime`.

## Move configuration to Vite

Upgrade `@sveltejs/kit` to `^3.4.1` and choose a compatible adapter:
`@sveltejs/adapter-node` `^6.0.6`, `@sveltejs/adapter-static` `^4.0.1`, or
`@sveltejs/adapter-auto` `^9.0.0`. Move all options from `svelte.config.js` into
`sveltekit()`, flattening the former `kit` property, and delete that file:

```ts
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { smrt } from '@happyvertical/smrt-core/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({ adapter: adapter(), preprocess: vitePreprocess() }),
    smrt(),
  ],
});
```

Retain your application's adapter options, compiler options and deployment
configuration. A remaining `svelte.config.js` causes Kit 3 to reject the build;
it is not a fallback. Libraries using `svelte-package` should also use a
Kit 3 compatible packaging version that reads Vite configuration.

## Update application imports and TypeScript

Add Node subpath imports to the application's `package.json`:

```json
{
  "imports": {
    "#lib": "./src/lib/index.js",
    "#lib/*": "./src/lib/*"
  }
}
```

Replace `$lib` imports with `#lib` and specify file extensions, for example
`import { runtime } from '#lib/server/smrt.js'`. TypeScript resolves `.js`
imports to their `.ts` sources. Runes modules such as `live.svelte.ts` use
`live.svelte.js` in these imports. Regenerate smrt routes after upgrading; custom
routes and scripts need the same import migration.

Change `tsconfig.json` to extend `$app/tsconfig`, with explicit includes and
excludes, preserving your existing compiler options:

```json
{
  "extends": "$app/tsconfig",
  "include": ["src", "test", "*"],
  "exclude": ["src/service-worker"]
}
```

`svelte-kit sync` remains supported and generates the `$app` tooling package
and route types. Run it before `tsc` and `svelte-check`. Service workers need
their own configuration extending `$app/tsconfig/service-worker`.

Move parameter matchers from `src/params/*.ts` into a single `src/params.ts`
exporting `params = defineParams({ ... })` from `@sveltejs/kit/params`. Matcher
functions now return the accepted parsed value or `undefined` to reject a
parameter, rather than returning a boolean. Kit loads this module directly
in Node during builds, so keep it free of `.svelte` imports. The smrt settings
allowlist is available from the pure
`@happyvertical/smrt-svelte/app/settings-sections` export.

Replace `goto` options `keepFocus: true` and `noScroll: true` with
`reset: false` to preserve focus and scroll during pagination.

The `page.url` snapshot also has read-only search parameters. When constructing
another URL, pass `page.url.href` as the base so it uses the standard URL
constructor's string contract.

Kit 3 makes `RequestEvent` fields such as `request` and `params` readonly.
Test fixtures and custom event adapters must construct their final values
up front (for example `{ ...event, request: new Request(event.request, options) }`)
instead of assigning those fields afterward. Keep production request handling
on SvelteKit's supplied event and retain the `RequestEvent` type.

Move hook types such as `Handle` and `HandleServerError` to
`@sveltejs/kit/hooks`. Replace `$app/environment` with `$app/env`, and replace
removed `$app/stores` imports with Svelte 5 state from `$app/state`. Review
`$app/paths` imports: `base`, `assets` and `resolveRoute` were removed; use the
upstream `asset` and `resolve` helpers. `error` now takes a message string as
its second argument, with any custom fields in its third argument. Enhanced
form failures now expose their actual failure HTTP status (for example 400,
403 or 409), while the JSON action result retains its failure status. Custom
action clients must parse failure results from non-2xx responses instead of
assuming that every enhanced action returns HTTP 200. External redirects
must explicitly opt into external navigation.

Canonical trailing-slash redirects can now use a relative `Location` header.
Custom HTTP clients and in-process `Server.respond` tests must resolve that
header against the full requested URL, preserving the query and the HTTP 308
method/body semantics. Resolving it against the origin alone can turn a valid
nested model page into a request for the wrong root path.

## Validate the migrated application

Install dependencies, then run the application's check/typecheck and build
scripts. Start the Node build with its intended deployment environment, or
serve the static build directory, and verify a known route and a missing
route (404). Exercise session setup, signed-in pages, permission failures,
form actions and any cookbook routes your app uses. Regenerate routes and
runtime artifacts through `pnpm build`; keep database migrations separate
unless the application's object schemas also changed.
