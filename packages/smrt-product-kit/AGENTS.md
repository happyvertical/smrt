# @happyvertical/smrt-product-kit

Features every HappyVertical product gets by configuration, instead of each
product copying code. Each feature is its own subpath, independent of the
others and framework-light, so a product bundles only what it enables. Nothing
here names a product: a product is configured entirely by the variables its
bindings provide, and a feature whose variables are unset is disabled.

## Subpaths

- `.`: shared environment helpers (`processEnv`, `readEnvValue`).
- `./support`: server half of in-app support. A web-standard
  `(Request) => Promise<Response | null>` handler for `/api/support/*` that
  proxies to Work's signed intake API through `@happyvertical/smrt-support-contract`.
  Also exports a requester Attention source bound to the product's authenticated
  session and the Work registration's configured product tenant.
- `./support/surface`: `createSupportSurface`, support for signed-in people only,
  with REST, MCP and CLI adapters over `./support/operations` (the one
  browser-safe operation list, also the source of the WebMCP tools in
  `@happyvertical/smrt-svelte/support`, and `supportCookbookLinks`).
- `./support/testing`: in-memory Work client for tests. Not for production.
- `./attention`: server-only `createDurableAttentionProducer` for one pinned
  OAuth client and the read-only v2 feed. See
  [Mount durable Attention](agents/durable-attention.md).
- `./errors`: server error reporting (`initServerErrorReporting`,
  `createHandleServerError`, redaction). `./errors/browser`: browser setup
  (`initBrowserErrorReporting`, `createHandleClientError`).

- `./analytics`: page-view analytics (`enableAnalytics`,
  `resolveMatomoSettings`, `publicAnalyticsVariables`), a thin mapping of the
  `analytics` binding onto `@happyvertical/smrt-analytics/browser`.

- `./svelte`: Svelte 5 support and durable Attention components plus
  `createSupportApi`, a browser client for the `/api/support/*` routes.

Planned subpaths (desktop) are added as new entries in
`vite.config.ts` and `package.json` `exports`; do not restructure existing ones.

## Support rules (secret and signing boundary)

- Reads exactly `WORK_SUPPORT_URL`, `WORK_SUPPORT_PRODUCT_KEY` and
  `WORK_SUPPORT_SECRET`. No product-key default. All three unset means
  disabled (routes answer 503); a partial set throws at start, naming only the
  missing variables.
- The Work secret signs requests to Work and, through a derived key, guest
  tokens. It never appears in a response body, header, error or log, and the
  browser never holds it. Upstream error text is mapped, never forwarded.
- Identity is the product's: `authenticate(request)` returns the signed-in
  person or null; the kit then accepts a guest token. The kit never decides who
  an admin is: admin routes answer 404 until the product passes `authorizeAdmin`.
- Request bodies are size-limited while streaming (`MAX_SUPPORT_REQUEST_BODY_BYTES`).
  The default rate limiter is per process; multi-replica products pass `rateLimit`.
- `source-hygiene.test.ts` fails if a product name appears in source or any
  other `WORK_*` variable is read. Keep it green.
- Contract changes belong in `@happyvertical/smrt-support-contract`, additively.
- Surface: identity comes only from the trusted context plus the host's
  `identify`; no input names a person. `permit` must answer `true`. Only user
  actors; no guests, claim, transcribe or admin routes (use the handler). Every
  adapter goes through one `invoke`, so a new operation is added to the list,
  never to one adapter. Voice notes stay handler-only.

## Durable Attention rules

- Pin the operator-configured client, callback, resource and `attention.read`
  scope. Dispatch to existing OAuth only when `protocol(request)` returns
  `null`. Keep the v1 Attention route mounted independently.
- Keep consent bound to the verified interactive person and active company.
  Keep server credentials out of discovery, view data and browser imports.
- Resolve a persisted, non-reusable authority generation that changes
  atomically with authority lifecycle events. Enforce native access when
  reading sources and again when opening company/project/item links.

## Errors rules (privacy boundary)

- Reads `GLITCHTIP_DSN` (server) and `PUBLIC_<envPrefix>GLITCHTIP_DSN`
  (browser, the product passes its public env in). Unset or blank means a
  complete no-op: the SDK is never initialised.
- Owner decision: a configured DSN turns reporting on for hosted/web products;
  there is no separate `enabled` consent flag for web. Product privacy terms
  must match.
- The payload is the redacted exception only: `sendDefaultPii: false`, no
  request data, user identity or breadcrumbs, no traces, exception messages and
  frame variables stripped, only `route`, `method`, `status` tags. Do not widen
  `sanitizeErrorEvent`; the golden-payload tests must stay green.
- Server init is once per process (a `globalThis` slot, `getServerErrorReporter`;
  `resetServerErrorReporting` is for tests): `smrt-app-shell` initialises it from
  `GLITCHTIP_DSN` and a product that also calls it gets the first reporter.
  `reporter.flush` is bounded (default 2 s, never rejects); `installFatalErrorFlush`
  is the crash path (capture, flush, exit 1) and belongs only to a process owner.
- The SDK is injected (`sdk` option), never imported, so the kit has no SDK
  dependency. Tests use `@sentry/node` with a fake `transport`; no network.
- Desktop reporting is the separate `./desktop` subpath with its own consent rules (below).

## Analytics rules (privacy boundary)

- Reads `MATOMO_URL` and `MATOMO_SITE_ID` (or the `PUBLIC_` forms the browser
  can see). Both set turns it on; either unset, blank or malformed is a no-op
  that registers no navigation hook.
- Reuses `resolveBrowserAnalyticsConfig`, `createBrowserAnalytics`,
  `createMatomoProvider` and `safeRoutePath`; do not reimplement them. Pages
  are static route templates (`page.route.id`) only: the visitor's path, query
  and fragment are never read, and absolute, off-origin, query or fragment
  inputs are refused.
- Development reports nothing unless `PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT=true`.
- Tests use a fake `fetch` standing in for Matomo; no network.

## Svelte rules (secret boundary)

- Source lives in `src/svelte/`, built by `svelte-package` after `vite build`
  (the `svelte` vite option externalises it). Props use a named `Props`
  interface with `$props()`; `pnpm typecheck` runs `svelte-check`.
- The browser code never references `WORK_SUPPORT_*`, signing headers or the
  secret, and imports the contract as types only (its runtime pulls Node
  `crypto`). `SUPPORT_CATEGORY_VALUES` mirrors the contract's categories; a test
  pins them together. `support-client.test.ts` runs the components against the
  real kit handler over a fake Work (injected fetch, no network); keep it green.
- Diagnostics are small and non-identifying (no cookies, storage, query string);
  do not widen them without the same review as the errors payload.

## Desktop rules (secret and privacy boundary)

- Owner decision: a desktop app reports nothing until the person opts in. The
  opt-in is an injected `ErrorOptInStore` read on every capture; no store or no
  sink means off. The payload is the redacted exception only (reuse
  `sanitizeErrorEvent`, file names reduced to base names); do not add release,
  version, request, user or breadcrumb data.
- Report a problem goes to a configured relay URL (https, or localhost) that
  mounts `./support` and holds the secret. The piece has no secret, signing or
  product-key option; `desktop.test.ts` asserts no such headers are sent and
  that its sources never mention them. It reuses `createSupportApi` from
  `src/svelte/api.ts` (plain TypeScript, no Svelte).
- Stay framework-neutral: no Electron or Tauri import, and nothing under
  `packages/app-shell`, `packages/cli` or `packages/smrt-desktop`.
- Open (issue #5773 stays open): DSN delivery to builds, the relay `HostedApp`
  and its `support` binding (operator), the update source, and product privacy
  terms matching opt-in only reporting.

## Commands

```bash
pnpm --filter @happyvertical/smrt-product-kit build
pnpm --filter @happyvertical/smrt-product-kit test
pnpm --filter @happyvertical/smrt-product-kit typecheck
```

Tests inject `fetch` and use the in-memory Work client; no network, no containers.
