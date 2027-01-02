# Mobile authentication

Read for `src/services/MobileAuthService.ts` and `/sveltekit` mobile handlers.

`createMobileAuthHandlers(options)` (from `/sveltekit`) returns the mountable
server side of the mobile contract with `authStart` (`POST auth/start`,
server-brokered PKCE via `OidcLoginService`), `authComplete`
(`POST auth/complete`, code + echoed `state`/`codeVerifier` → bearer
session), `session.GET`/`session.DELETE` (bootstrap/logout), and
`guard`/`withSession` — the bearer middleware for app-owned mobile routes.
Core logic lives in `MobileAuthService` (framework-agnostic; exported from
the package root).

- **Bearer = session token** (returned once; the database holds its SHA-256,
  and a session row id is refused); 401
  bodies are `{ error, code }` and drive the mobile client's re-auth flow.
- **Stateless handshake**: the OAuth `state` is an HMAC-signed token
  (secret: `stateSecret` ?? provider `clientSecret`) carrying
  nonce/provider/createdAt — full ID-token nonce verification with no
  server-side pending state. The `codeVerifier` never enters a URL: it is
  client-held per the frozen contract.
- **Wire DTOs** come from `@happyvertical/smrt-mobile-contract`
  (`MobileAuthStartRequest` etc.) — one owning package for the Kotlin,
  Swift, and TypeScript shapes (compile-checked descriptors + parity test).
- **Tenant options** honor `Role.inheritsToDescendants` (#1867): direct
  ACTIVE memberships plus descendants of flagged memberships (nearest
  flagged ancestor labels the option; any direct row pins; inactive direct
  rows exclude). Session binding defaults to the first DIRECT tenant —
  override with `resolveTenantId`.
- **Hooks**: `resolveUser` (invite-gating; default provisions via
  `getOrCreateFromOidc`), `resolveTenantId`, `buildExtras` (bootstrap
  `extras`; model JSON must use `toPublicJSON({ permissions })` — #1822).
  `buildExtras` is the only app-domain bootstrap extension point. Never emit
  app fields such as `dashboard` at the response top level: they are outside
  `MobileSessionBootstrap` and the Kotlin decoder ignores them.
- **Guard** wraps `withSessionPermissionContext`, so
  `assertOperationPermission`, tenancy context, and Postgres RLS all see the
  bearer caller; `OperationPermissionError` maps to 403 with a
  machine-readable `reason`.
- **Uploads**: `resolveMobileUploadDedupKey` + the documented contract in
  `docs/content/architecture/mobile-upload-contract.md` (`clientCaptureId`
  field, `Idempotency-Key` header fallback); domain ingestion stays
  app-side. Framework-model writes ride `sync/apply`, not this path.
- **Bundled-app CORS** (#6569): `allowedOrigins` defaults to
  `DEFAULT_MOBILE_ALLOWED_ORIGINS` (`https://localhost` only). Configure exact
  HTTPS or loopback HTTP origins. Custom schemes, `*` and `null` are rejected.
  Responses omit `Access-Control-Allow-Credentials`. `mobile.OPTIONS` and
  `createMobileCorsHandle` handle preflight and cross-origin write/multipart
  bearer checks strictly under the mobile route prefix.
- Configure `redirectUris` in production — RFC 8252 scheme rules always
  apply, but the allow list is the defense against redirecting authorization
  responses to attacker-controlled URIs.

## Password sign-in for bundled connections

Hosts that already provision person passwords can pass `passwordSignIn` to
`createMobileAuthHandlers` and mount `mobile.authPasswordSignIn` at `POST
/api/mobile/auth/password/sign-in`. Add that exact path to the mobile CORS
handle's `publicPaths`, along with any mounted OIDC sign-in routes. In an app
that also serves browser sessions, set `refuseCookieSessions: true` on the
users cookie handler or `session.refuseCookieSessions: true` on the app
runtime. Skip the browser session hook for the mobile API prefix and use
`mobile.guard` for authenticated app routes.

Configure the same password policy, pepper and login budget as the browser
password handler. `passwordSignIn.tenantId` accepts a fixed tenant id,
`'unique-active-membership'`, or a host callback receiving the verified
`{ userId }`. The callback must return an active direct membership's tenant
id. Returning `null` or an unavailable tenant refuses sign-in.

Send `application/json` with `{ identifier, password }`. `email` is also
accepted as an identifier. Success is a no-store response containing
`{ authenticated, accessToken, tokenType, userId, tenantId, expiresAt,
mustChange }`. Send the token in `Authorization: Bearer …` and keep it in
native secure storage for the verified connection and actor. An account
that must change its password retains the empty permission ceiling.
Missing or incorrect credentials return `401 invalid_credentials`, and
exhausted login budgets return `429 rate_limited` with `Retry-After`.
Set the mobile CORS `exposeHeaders` option to include `Retry-After` if the
WebView reads that header.
Logout uses `DELETE /api/mobile/session` with that same bearer. Device
pairing, when required, remains a separate transport check.
