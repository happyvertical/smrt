# @happyvertical/smrt-app-mcp

App-runtime MCP server scaffolding for smrt apps. Provides:

- **Core** — `createMcpAppServer({ smrtOptions, serverInfo, allowedClassNames, publicToolPatterns?, toolListCache?, toolPolicy?, workflowAssertions?, workflowTools? })` returning `{ listTools, callTool }` wired to `@happyvertical/smrt-core/generators/mcp`.
- **SvelteKit adapters** (`./sveltekit`) — `mountMcpRoute` mounts a modern
  2026-07-28 stateless Streamable HTTP MCP endpoint. The REST-shaped
  `mountMcpToolsRoute` / `mountMcpCallRoute` aliases remain available for one
  release while applications migrate.

## One-call app route

Most applications need no server helper module. `mountMcpAppRoute` builds the
server from the app's own declared models, maps the request principal from the
SvelteKit session locals populated by `createSessionHandler`
(`@happyvertical/smrt-users/sveltekit`), and mounts the stateless endpoint:

```ts
// src/routes/api/mcp/+server.ts
import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { Item } from '#lib/objects/Item.js';
// The app's `createSmrtSvelteKitRuntime()` (@happyvertical/smrt-app-runtime/sveltekit).
import { runtime } from '#lib/server/smrt.js';

export const POST = mountMcpAppRoute({
  runtime,
  models: [Item],
  requiredScopes: ['items.read'],
  effects: ['read'],
});
```

- **Runtime** — `runtime` (any `McpAppRouteRuntime`; the smrt SvelteKit
  runtime satisfies it) supplies three bindings, each still overridable:
  `smrtOptions` defaults to `() => ({ db: runtime.databaseConfig() })` (under
  RLS, the request's transaction-bound database), `bindPrincipal` to
  `runtime.runAsPrincipal`, and `auth` to
  `createHostedMcpResourceAuth({ profile, runtime })` for the profile resolved
  on each request (after the origin check), so the module has no top-level
  `await`. It fails closed: a runtime missing a binding throws at mount; an
  unresolvable or unknown profile, or a hosted profile without its
  `SMRT_MCP_*` configuration, rejects the request (HTTP 500) before any
  dispatch rather than serving it without the profile's bearer adapter. An
  explicit
  `auth` (including `null`), `bindPrincipal` or `smrtOptions` is used as
  given. Without `runtime`, pass `smrtOptions` (and optionally `auth` and
  `bindPrincipal`) yourself, as before.

- **Allow-list** — exactly the `models` listed (registered `@smrt()`
  constructors; anything else throws at construction). Other registered
  models are never enumerated; direct calls to them return the unknown-tool
  error (404 semantics).
- **Principal** — `principalFromSessionLocals` reads only `locals.user.id`, the
  session-authorized `locals.tenantId`, and `locals.permissions` (as sorted
  `scopes`, `kind` from `locals.principalKind` as classified by the app
  runtime). An absent or unclassifiable kind is unauthenticated, so a session
  hook that never sets it (for example `smrt-users` `createSessionHandler`
  without the app runtime) is denied; a host that knowingly asserts one kind
  opts in with `defaultPrincipalKind`, unset by default. Missing or malformed fields mean unauthenticated.
  URL-selected tenants, headers and bodies are never identity inputs. Override
  with `resolvePrincipal`.
- **Policy** — `requiredScopes` is required: every authenticated principal must
  be an accepted kind (`principalKinds`, default `['human']`) with an id, a
  tenant, and every listed scope, for every tool and resource. Unauthenticated
  callers keep the base rule (only `publicToolPatterns` read-only tools; none by
  default) and mutating tools always need a principal. A supplied `toolPolicy`
  or `resourcePolicy` is composed with this default and can only narrow it;
  for a wider policy, call `createMcpAppServer` and `mountMcpRoute` directly.
  Because the default is principal-aware, `tools/list` stays `private` even
  with a public-cache attestation. `requiredScopes` applies uniformly to every
  published tool, so a read scope such as `items.read` must be paired with
  `effects: ['read']` (below) unless the app adds per-operation policy. For
  OAuth tokens that consent narrowed to a subset of the advertised scopes (#5110),
  keep `requiredScopes: []` and map each tool with `toolScopes`: the resource
  accepts a token carrying at least one advertised scope (none is 403
  `insufficient_scope`) and each mapped tool needs only its own scopes. A tool
  with no mapping requires every advertised scope (fail closed), so map them all.
  Migration: an app that kept `requiredScopes` equal to all advertised scopes
  now sees every tool 404 for narrowed tokens (it was 403 `insufficient_scope`);
  switch to `requiredScopes: []` plus a complete `toolScopes` map.
- **Model permission** — a generated tool also needs, in the principal's
  `scopes`, the permission its generated route needs: `<collection>.read` for
  list, get and a read-only custom tool; `<collection>.create`, `.update` or
  `.delete` for those; and `<collection>.<methodName>` (or the action's
  `operationPermissions` alias) for any other custom tool, called directly or
  started as a durable task. `requiredScopes` and `toolScopes` only narrow
  this. An app that listed its own scope names there must also grant tokens and
  roles the model's slugs, and for hosted OAuth advertise them in
  `SMRT_MCP_SCOPES`; using the slugs in `toolScopes` hides a tool from a caller
  who could not run it. A caller without scopes reaches only what a model
  declares `api: { public: true }` or, for reads, `public: 'read'`.
- **Effects** — `effects` (also on `createMcpAppServer`) limits the catalog to
  tools whose effect is listed: `'read'`, `'write'`, `'destructive'`, the
  WebMCP vocabulary. `mcpToolEffect` classifies with the existing read-only
  detection (canonical `readOnlyHint`, else the `_list`/`_get` name rule); any
  other tool is `destructive` unless it declares `destructiveHint: false`.
  Excluded tools are absent from `tools/list`, and a direct call gets the same
  unknown-tool error as a nonexistent name, so they cannot be enumerated.
  Omitted, every allow-listed tool is published (unchanged behaviour).
  Durable task lifecycle calls (`tasks/get`, `tasks/update`, `tasks/cancel`)
  re-apply the allow-list and `effects` filter to the task's originating
  action, the generated tool for the class (simple or qualified name) and
  method its job persists; a task whose action is excluded, or maps to no
  allow-listed generated tool, is answered exactly like an unknown task. So is
  one whose action the principal could not start now: its scopes must hold the
  action's model permission (`<collection>.<method>`, its `operationPermissions`
  alias, or `<collection>.read` for a read-effect action), and the subtype's own
  for a subtype's row. This covers a task an application workflow created, so
  grant a workflow's callers that permission.
  `toolPolicy` is not re-applied to lifecycle calls: a task created by an
  application workflow does not record which workflow created it, and such
  workflows often front a policy-hidden generated task tool. Owner and tenant
  scoping apply to every lifecycle call. Principal-level authority is checked
  first, before the task store is touched: `createDefaultMcpAppServer` (and so
  `mountMcpAppRoute`) gates every lifecycle call on its principal scope policy
  — accepted kind, id, tenant and every `requiredScopes` entry, evaluated on
  the *effective* bound principal — so a bearer whose live permissions were
  revoked cannot read, resume (supply input to) or cancel an existing task;
  restoring the permission restores access. A custom `createMcpAppServer`
  supplies the same gate with `taskPrincipalPolicy({ principal })`; without
  it, a custom `toolPolicy` is not applied to lifecycle calls. A denial or a
  thrown predicate is answered as an unknown task.
- **Server** — `serverInfo` defaults to `{ name: 'smrt-app', version: '0.1.0' }`;
  every other `createMcpAppServer` option (`workflowTools`, `resources`,
  `workflowAssertions`, `toolListCache`, …) passes through. The handler's
  `server` property exposes the policy core. The same defaults are available
  without SvelteKit as `createDefaultMcpAppServer` from the root entry.

- **Origin check** — on by default (`checkOrigin`). Before bearer
  authentication, principal resolution or any dispatch, a request whose
  `Origin` is present but is not the request URL's own origin (exact scheme,
  host and port) or one of `trustedOrigins` — including `Origin: null` and
  sibling subdomains — gets HTTP 403 with the JSON-RPC error data
  `{ code: 'mcp_origin_denied', retryable: false }`, naming no origins. With
  no `Origin`, a `Sec-Fetch-Site` of `cross-site`/`same-site` is also
  refused. Clients that send no browser origin signals (server-side MCP
  clients, the `smrt-app-cli` bridge) are unaffected; a browser-hosted MCP
  client must be listed in `trustedOrigins`. Bearer requests are checked too:
  the token is not ambient authority, but the MCP Streamable HTTP transport
  requires origin validation and server-side remote clients send no `Origin`.
  "Own origin" is `event.url`, so behind a rewriting proxy configure the
  SvelteKit adapter's origin (adapter-node `ORIGIN`, or its
  `PROTOCOL_HEADER`/`HOST_HEADER`) or add the public origin to
  `trustedOrigins`; this package never reads `X-Forwarded-*`.
  `checkOrigin: false` opts out. `mountMcpRoute` accepts the same options,
  off unless set.

Bearer authentication for hosted profiles is an `auth` option on both
`mountMcpRoute` and `mountMcpAppRoute`. When its source yields an adapter,
every request must carry a valid bearer token and the adapter's principal
replaces the session principal; `null` (the `local` profile) keeps the session
principal. Pass `bindPrincipal` (for example `runtime.runAsPrincipal` from
`@happyvertical/smrt-app-runtime/sveltekit`) so that, after bearer
authentication, the `smrtOptions` database thunk, task handling and tool
execution all run inside a context bound to that principal: under
`database-rls` the runtime opens a fresh RLS transaction publishing the bearer
user, tenant and its live membership permissions capped by the token's scopes,
instead of the anonymous (or a cookie user's) request transaction. The binder
hands dispatch the principal's effective scopes (`runAsPrincipal` passes the
token scopes still granted by live permissions), and the tool policy
authorizes with those, intersected with the token's: a revoked permission
denies the tool before dispatch even under `application` isolation, while the
principal keeps the tools its remaining permissions allow. A binder can never
widen scopes or change the principal's id or tenant. A binder
that fails before dispatch answers HTTP 403 with the safe
`mcp_tool_access_denied` error; the response is materialized inside the
binding. `createHostedMcpResourceAuth` from `./auth` builds that source from
`SMRT_MCP_RESOURCE`, `SMRT_MCP_ISSUER`, `SMRT_MCP_JWKS_URI` and
`SMRT_MCP_SCOPES`, caching one adapter and retrying a failed construction.

Set `allowAnonymous: true` only for an intentionally public endpoint. It lets
requests with no `Authorization` header reach the normal anonymous policy:
only declared public, read-only tools and `public: true` resources are visible.
It does not make protected tools or resources public, and any supplied bearer
is always authenticated first. A malformed, expired, revoked, or otherwise
invalid bearer returns the adapter's 401 challenge and never falls back to
anonymous or session access. `allowAnonymous` also ignores session locals and
custom principal resolvers for headerless requests; local-token adapters retain
their separate `sessionFallback` behavior.

`mountMcpAppRoute({ runtime })` and
`mountMcpProtectedResourceMetadataRoute({ runtime })` build it for you, one
shared adapter per runtime and profile:

```ts
// api/mcp/+server.ts
export const POST = mountMcpAppRoute({
  runtime, models: [Item], requiredScopes: ['items.read'], effects: ['read'],
});
// .well-known/oauth-protected-resource/api/mcp/+server.ts
export const GET = mountMcpProtectedResourceMetadataRoute({ runtime });
```

The hand-wired equivalent, still supported (and the way to pass
`resolvePrincipal` to override the hosted identity mapping), is:

```ts
import { createHostedMcpResourceAuth } from '@happyvertical/smrt-app-mcp/auth';
const { profile } = await runtime.resolvedRuntime();
const auth = createHostedMcpResourceAuth({ profile, runtime });
export const POST = mountMcpAppRoute({
  models: [Item], requiredScopes: ['items.read'], effects: ['read'],
  smrtOptions: () => ({ db: runtime.databaseConfig() }),
  auth, bindPrincipal: runtime.runAsPrincipal,
});
export const GET = mountMcpProtectedResourceMetadataRoute(auth);
```

`createHostedMcpResourceAuth`'s `runtime` option takes any object with the
optional `verifyLocalMcpToken(token)` and `resolveMcpPrincipal(identity)`
methods; the smrt SvelteKit runtime has both.

- **Local profile.** With `verifyLocalMcpToken`, the source yields the
  `createLocalMcpTokenAuth` adapter for owner-minted tokens
  (`smrt app token --scopes items.read`). A request with no `Authorization`
  header keeps the session principal, exactly as before. A presented bearer
  must verify: an unknown, revoked or expired token is a bare 401
  (`WWW-Authenticate: Bearer error="invalid_token"`) and never falls back to
  the cookie. The origin check still runs first. Without the runtime the
  source yields `null`, as before.
- **Hosted profiles.** Without `resolvePrincipal`, the runtime's
  membership-backed `resolveMcpPrincipal` maps the verified issuer/subject to
  a user linked through `oidc_identities` with exactly one active tenant
  membership, and denies anything else. Pass `resolvePrincipal` when users
  belong to several tenants.

- **The app as its own issuer.** A runtime that sets `mcpSelfIssuer` (the
  smrt runtime's `mcp.authorizationServer` option) makes hosted auth verify
  tokens in process, re-check the grant's liveness on every call (revoked
  grant, inactive user or tenant: 401), and advertise its own issuer; no
  `SMRT_MCP_ISSUER` / `SMRT_MCP_JWKS_URI` is read. The default mapping is
  `sub` to the principal id and the live grant's tenant to `tenantId`
  (`kind: 'human'`); claims never select a tenant. An explicit
  `resolvePrincipal` still overrides the mapping, not the liveness check.

`mountMcpProtectedResourceMetadataRoute` serves the RFC 9728 document only at
the adapter's advertised `metadataUrl` path. It returns 404 for any other
path, and in the `local` profile (no adapter, or the local token adapter). This
route does not issue tokens.

For piping a deployed app's MCP surface to a local stdio MCP client, see `@happyvertical/smrt-app-cli` — the client-side runtime CLI exposes a `startMcpBridge()` default and a generic `smrt-mcp-bridge` bin.

For public deployments, follow the
[remote MCP authorization contract](../../docs/content/architecture/remote-mcp-authorization.md).
The server trusts the principal supplied by the application adapter. Validate
bearer tokens at an application gateway or with the server-only `./auth` JWT
adapter, then resolve fresh application membership and tenant authority on every
request. This package validates tokens; it does not issue them. Two issuer paths
are supported: the application as its own OAuth authorization server through
`@happyvertical/smrt-users` (authorization code with S256 PKCE, refresh,
RFC 8414 discovery, JWKS, revocation, RFC 8707 resource binding, RFC 9207 `iss`,
opt-in Dynamic Client Registration, opt-in Client ID Metadata Documents through
`createCimdAuthorizationServer` with a required `allowClientOrigin` policy,
host-owned login and consent), or an external issuer you operate. The contract
page above describes both, with the end-to-end app-as-issuer wiring (pass
`mcp: { authorizationServer: { server, authorization, resource, scopes } }` to
`createSmrtSvelteKitRuntime`), live per-call revocation, the default principal
mapping, client registration choices, webhook signing profiles for waking
agents and an ordered agent-ready app checklist.

```ts
// src/lib/server/mcp.ts
import { createMcpAppServer, McpAccessError } from '@happyvertical/smrt-app-mcp';
import { adminResources } from '#lib/admin/resources.js';
import { getDbConfig } from './db';

export const mcpServer = createMcpAppServer({
  smrtOptions: () => ({ db: getDbConfig() }),
  serverInfo: { name: 'my-app', version: '0.1.0' },
  allowedClassNames: adminResources.map((r) => r.className),
  publicToolPatterns: () =>
    (process.env.MY_APP_PUBLIC_MCP_TOOLS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  toolPolicy: ({ tool, principal }) => {
    if (!principal) return tool.name === 'application_get';
    if (principal.kind === 'human') return principal.roles?.includes('admin') ?? false;
    return principal.kind === 'service' && principal.scopes?.includes('mcp:applications') === true;
  },
  workflowAssertions: {
    application_update: (args, user) => {
      if (!user?.id) throw new McpAccessError(401, 'sign in first');
      args.approvedByUserId = user.id;
    },
  },
});
```

`workflowTools` composes explicitly declared application workflows into this
same catalog. Every workflow must declare its canonical `effect`,
`idempotent`, and `openWorld` values; title, icons, and a portable UI resource
association are host presentation metadata only. The configured `toolPolicy`
and `workflowAssertions` run for both discovery and direct calls before the
workflow handler receives the trusted principal and arguments.
Authored names must be lowercase snake_case strings of at most 64 characters;
input and output schemas must both have object roots. Invalid declarations fail
at server construction. Ordinary handler exceptions return a generic `isError`
result with text and structured error data; internal exception details are not
exposed. Intentional `McpAccessError` denials retain the transport's access-error
contract.

```ts
workflowTools: [{
  name: 'application_prepare',
  description: 'Prepare an application for human review',
  title: 'Prepare application',
  inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  outputSchema: { type: 'object', properties: { prepared: { type: 'boolean' } } },
  effect: 'write', idempotent: true, openWorld: false,
  ui: { resourceUri: 'ui://application/prepare.html', visibility: ['app'] },
  async execute({ arguments: args, principal }) {
    return { content: [{ type: 'text', text: 'Prepared for review.' }], structuredContent: { prepared: true } };
  },
}],
```

### Agent users

An agent is a user with a `bot` profile. `runtime.resolveMcpPrincipal` stamps
`kind: 'agent'` for it (app-issued or OIDC tokens); the default policy accepts
`human` only, so serve agents with `principalKinds: ['human', 'agent']`. With
`mountMcpAppRoute({ runtime })` the binder caps the token's scopes by the
agent's live role permissions, and `toolScopes` maps tools to permission slugs:
the agent lists and calls only what both its role and its token allow, and a
revoked permission removes the tool from the next list and call.

### Tool scopes, confirm gate and persistent audit

Scoped credentials for external agents need no app-local policy parsing:

```ts
createDefaultMcpAppServer({
  models, requiredScopes: [], principalKinds: ['agent', 'owner'],
  // glob pattern -> scopes the principal must hold (all of them)
  // use the model's permission slugs for generated tools
  toolScopes: { contact_list: ['contacts.read'], contact_update: ['contacts.update'], mail_send: ['mail.send'] },
  // refuse unless arguments.confirm === true (also: workflowTool.requiresConfirm)
  confirmTools: ['*_send', '*_publish', '*_pay', '*_delete'],
  auditSink: createSmrtMcpAuditStore({ smrtOptions }), // from '@happyvertical/smrt-app-mcp/audit-store'
  auditTenantId: ({ principal }) => principal?.tenantId, // host-supplied; the default
});
```

- **Scopes.** A workflow tool declares `requiredScopes`; the host may also map
  patterns with `toolScopes`. A tool whose scopes the principal (`principal.scopes`)
  does not hold is hidden from `tools/list` and refused on call exactly like an
  unknown tool (404, no existence oracle; the audit record keeps the real
  reason); this is ANDed with `toolPolicy`. An anonymous caller holds none, so a scoped tool is
  never public.
- **Confirm.** A gated tool is refused before any `workflowAssertions` or
  handler runs unless `arguments.confirm === true`: the result is `isError` with
  `structuredContent.error.code === 'confirm_required'`, audited `denied`.
  Discovery advertises a boolean `confirm` property. For generated tools the
  `confirm` flag is consumed by the gate and not forwarded. The flag is supplied
  by the caller: it stops an agent acting without asking its user, and is not a
  human sign-off (use `@happyvertical/smrt-approvals` for that).
- **Audit.** `onToolCall` events now also carry `tenantId`, `argumentKeys`
  and `occurredAt`; `auditSink.record(record)` receives the persistable
  `McpAuditRecord` (`principalId`, `principalKind`, `tool`, `tenantId`,
  `outcome: 'allowed' | 'denied' | 'error'`, `errorCode?`, `argumentKeys`,
  `occurredAt`, plus `identityIssuer`/`identitySubject`/`identityClientId` when the adapter stamped a verified identity): argument key names only, never values. Anonymous unknown-tool denials reach `onToolCall` but are not persisted to the sink. A throwing `auditTenantId` falls back to `principal.tenantId`. Task lifecycle calls re-check the originating tool's scopes. Patterns in `toolScopes`/`confirmTools` that match no tool log a one-time warning. A tool result with
  `isError` records `error`, or `denied` for `forbidden`, `confirm_required` and
  access-denial codes. Sink failures go to `onToolCallHookError`. Anonymous 401 calls are always persisted when a sink is configured, so hosts should rate-limit the endpoint; anonymous unknown-tool (404) denials go to `onToolCall` only. Scopes make `tools/list` principal-dependent, so its cache hint is forced `private` whenever any scope is declared.
- **Persistent store.** `createSmrtMcpAuditStore({ smrtOptions })` (subpath
  `./audit-store`, registers the tenant-scoped `McpCallAudit` model, table
  `smrt_mcp_call_audits`) is a sink with `list({ tenantId, principalId?, tool?,
  outcome?, limit? })`; `tenantId` is mandatory (`null` lists global rows).
  Run your schema bootstrap/migrations so the table exists. Implement
  `McpAuditSink` for any other store; `createInMemoryMcpAuditSink()` suits tests.

### Person-approved gated calls (`approvals`)

Set `approvals` to an `McpApprovalGate` (structural `{ check(request) }`) and a
`confirmTools`/`requiresConfirm` call stops being authorized by
`confirm: true`. `@happyvertical/smrt-approvals` ships the adapter, so neither
package depends on the other:

```ts
import { createApprovalMcpGate } from '@happyvertical/smrt-approvals';

createMcpAppServer({
  confirmTools: ['mail_send'],
  approvals: createApprovalMcpGate({ service: new ApprovalService({ db }) }),
  auditSink,
  // ...
});
```

1. First call: host assertions run, then one approval request is opened per
   binding (idempotent) and the call answers `isError` `approval_pending`
   (`details.approvalId`). Nothing runs.
2. A person (a `human` principal holding `approvals.approve-mcp-tool`, never the
   requester, never an agent or service) decides through the host's approval UI
   or `ApprovalService.decide`. This server exposes no decide path.
3. The identical retried call consumes the approval and runs once. The binding
   is SHA-256 over tool, canonical arguments (key order ignored, `confirm`
   excluded), tenant and principal id. Replays, changed arguments, another
   principal or tenant, rejection, expiry and an already-consumed approval
   answer `approval_refused` with a short reason.

The approver reviews a server-built summary stored on the request (tool, principal kind and id, and the arguments as JSON with values under secret-looking keys such as password, token, apiKey, authorization or cookie replaced by `[redacted]`, at any depth; `approvalRedact(tool, args)` can mask more). It never contains agent-supplied free text outside that JSON, and arguments too large to review (3000 characters) are refused. The binding hash covers the real arguments, so changing even a redacted value needs a new approval. After a reviewer requests changes the call is refused with a hint to change the arguments. A consumed or expired approval never runs again, but the identical call later opens a fresh request (concurrent retries share one live request), so a failed or legitimately repeated call can be approved again; a rejected or changes-requested call stays refused until its arguments change. Any adapter error, missing principal id or tenant, or non-JSON
argument answers `approval_unavailable` and the call does not run. The approval
is consumed before the tool runs, so a tool that fails after consumption needs a
new approval. Audit records use `errorCode`: `approval_requested` (request
opened, `denied`), `approval_pending`, `approval_refused`, `approval_unavailable`
(all `denied`) and `approval_consumed` on the `allowed` record of the call that
ran; the approver and decision are in the approvals event ledger.

### Host operations, audit and typed errors

`@happyvertical/smrt-app-mcp/host-operations` (browser-safe, dependency-free)
defines one operation and projects it onto both agent surfaces:

```ts
const descriptor = { name: 'review_apply', description: '...', effect: 'write',
  idempotent: false, openWorld: false, inputSchema, outputSchema };
// server
const op = defineHostOperationTool({ ...descriptor, handler: ({ arguments: a, principal }) => apply(a, principal),
  mapError: (e) => (e instanceof ReviewNotCurrentError ? { code: e.reason, message: 'The review changed.' } : null) });
createMcpAppServer({ workflowTools: [toMcpWorkflowTool(op)], onToolCall: (event) => audit(event) });
// browser (descriptor only: the handler never ships)
useWebMcpTool(() => toWebMcpSpec(descriptor, createSameOriginSessionCaller({ url: '/api/operations',
  headers: () => ({ 'x-csrf': csrfToken() }) })));
```

- `onToolCall({ tool, principal, identity, outcome: 'ok' | 'denied' | 'error', error })`
  fires exactly once per `tools/call` and task-creating call, including policy
  denials, unknown tools and unauthenticated calls that never reach a handler.
  `principal` and `identity` (`issuer`, `subject`, `clientId`) are what the
  server authenticated (adapter-stamped from the verified token, carried as a non-enumerable principal property so the principal's shape is unchanged), never client
  input; `identity` is `null` for session principals. `error` is only the safe
  `{ code, message }` (stable codes for denials and failures appear only
  here, never on the wire). The hook is awaited, but a throw or rejection never
  changes the result (report via `onToolCallHookError`).
- Handler failures: a thrown `McpToolError(code, message, details?)` or a
  per-tool `mapError` result is opt-in and reaches the agent as
  `structuredContent.error` (`{ code, message }`). Any other failure, including
  a throwing `mapError`, keeps the existing generic result
  (`{ error: { message: 'Workflow execution failed.' } }`, no code). Unknown-tool
  and unauthenticated denials keep their existing wire shape (no `data.code`).
- The session caller `POST`s `{ arguments }` to `<url>/<name>` with
  `credentials: 'same-origin'` and the host's CSRF headers; tenant, role and
  user keys in arguments are dropped (the host endpoint derives authority from
  the session and should run `executeHostOperation`, returning `{ error: { code,
  message } }` on failure) and a typed `HostOperationError` is thrown.
- Declare each host tool name to the build with the `hostToolNames` option of
  `smrtPlugin` (or the `smrt()` preset in `vite.config.ts`): duplicates across workflow, bespoke and MCP tools fail the
  build.

The resulting descriptor preserves `_meta.ui.resourceUri` and optional
`_meta.ui.visibility` through SDK-v2 `tools/list`, while ordinary clients retain the text and structured result.
The resource implementation itself is staged separately; metadata neither
loads a resource nor grants an application permission.

```ts
// src/routes/api/mcp/+server.ts
import { mountMcpRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { mcpServer } from '#lib/server/mcp.js';
export const POST = mountMcpRoute(mcpServer);
```

`mountMcpRoute` is a modern-only (by default), fetch-style Streamable HTTP
endpoint. It serves `server/discover`, `tools/list`, and `tools/call` with the SDK's
2026-07-28 envelope. It advertises the optional
`io.modelcontextprotocol/tasks` extension only when an allowed object enables
MCP tasks (`mcp: { tasks: [...] }`); task-aware clients can then call
`tasks/get`, `tasks/update`, and `tasks/cancel`. Application deployments must
run a `TaskRunner` for the `mcp-tasks` queue. Mark every task action
`@backgroundEligible()` (from `@happyvertical/smrt-jobs`); an unmarked action is
not offered as a task, runs as an ordinary call, and is named in the server log. Task lifecycle operations require
a stable authenticated principal id; include its `tenantId` in the principal
when the application uses tenant-scoped objects. Tool discovery is deterministically
ordered by name. Stock MCP clients send the required
`Mcp-Method` header (and `Mcp-Name` for `tools/call`); the mount validates them
against the JSON-RPC body and returns the protocol `HeaderMismatch` error
(`-32020`, HTTP 400) for a missing or mismatched header.

Legacy (2025-era) JSON-RPC clients, such as Paperclip, send an `initialize`
handshake or a request naming no protocol version. By default the route
answers those with `-32022` (Unsupported protocol version). Pass
`legacy: 'stateless'` to `mountMcpRoute` or `mountMcpAppRoute` to opt in
(default `'reject'`; the SDK's own vocabulary; mount-time only, never read from
a request). Each legacy request is served by a fresh protocol server from the
same per-request factory with the same authenticated, bound principal, so
OAuth challenge, per-call grant liveness, `bindPrincipal`, scopes, tool policy,
role-filtered `tools/list`, 404 for unknown or forbidden tools, `confirmTools`
and approvals, and audit all apply unchanged. Legacy clients get stateless
semantics: no sessions, no `list_changed`, no subscriptions. Modern requests
are served identically either way (#5109).

`tools/list` emits the required cache metadata with a one-day, `private`
default. Shared (`public`) caching is intentionally exceptional: set
`toolListCache: { cacheScope: 'public', publicCatalog: true }` only for a
reviewed catalog where every allowed tool is unauthenticated, read-only, and
global. The server verifies that shape (including the absence of tenant-scoped
tools and principal-aware policy) and falls back to `private` otherwise.

The route constructs a fresh protocol server for every HTTP request. It relies
on no transport session state, sticky load-balancer routing, or held event
stream, so it is safe behind ordinary round-robin deployment. This
mount exposes no subscription capability; subscription requests are refused as
a JSON-RPC error before any SSE stream opens. Persist stateful workflow
progress in application objects, then pass their explicit smrt object id
back to the next tool call:

```ts
// `basket_create` returns an object with id "basket-123".
await client.callTool({
  name: 'basket_additem',
  arguments: { id: 'basket-123', productId: 'product-456' },
});
```

## Deprecated REST compatibility

Applications that have not moved their route path can retain the deprecated
handlers below while they migrate. They are REST-shaped compatibility aliases,
not an MCP transport. Direct calls to a tool outside the app allow-list
continue to receive the safe 404 behavior. They honor `auth` and
`bindPrincipal` like `mountMcpRoute`, so a bearer principal (including an
agent user) gets the same live-role-filtered list and the same refusals.

```ts
// src/routes/api/mcp/tools/+server.ts
import { mountMcpToolsRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { mcpServer } from '#lib/server/mcp.js';
export const GET = mountMcpToolsRoute(mcpServer);
```

```ts
// src/routes/api/mcp/call/+server.ts
import { mountMcpCallRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { mcpServer } from '#lib/server/mcp.js';
export const POST = mountMcpCallRoute(mcpServer);
```

`toolPolicy` is evaluated for every tool eligible under the allow-list and
base public/authenticated rule, on both discovery and a direct call. Return
`false` to hide the tool from discovery and deny a direct call with the safe,
non-retryable `mcp_tool_access_denied` code. Its HTTP response is the shared
structured failure envelope under `error` (`ok: false`, `code`, `message`,
`status`, `retryable`) and never includes tool, principal, scope, or
policy-error details. Policy errors also fail closed. The default remains unchanged:
unauthenticated callers only see/read tools selected by `publicToolPatterns`.

SvelteKit mounts resolve `event.locals.user` once as the principal for both
routes. Use `resolvePrincipal` when your app stores a human or scoped-service
principal elsewhere; `resolveUser` remains a legacy compatibility alias.
`resolveAuthenticated` is also retained as a deprecated legacy gate; when a
new `resolvePrincipal` is not supplied, it makes that same route principal
unauthenticated for both discovery and calls. If an older mount supplies only
`resolveAuthenticated: () => true` and no principal, discovery keeps its old
boolean behavior while calls remain user-less as before; migrate that mount to
`resolvePrincipal` for one identity across both routes.

## Prebuilt MCP Apps resources

Declare portable HTML resources alongside workflow tools. A URI must contain
its explicit version as a path segment; tool `ui.resourceUri` references must
resolve to a declared resource. The server snapshots UTF-8 bytes, a SHA-256
digest and portable MIME `text/html;profile=mcp-app` at construction time. It
never compiles source or inserts principal data into templates.

```ts
const server = createMcpAppServer({
  smrtOptions: () => ({ db }),
  serverInfo: { name: 'application', version: '1' },
  allowedClassNames: [],
  resources: [{
    uri: 'ui://application/v1/view.html',
    version: 'v1',
    name: 'Application view',
    html: prebuiltHtml,
  }],
  workflowTools: [viewWorkflow], // ui.resourceUri points at the declaration
  resourcePolicy: ({ principal }) =>
    principal?.id === ownerId && principal?.tenantId === activeTenantId,
});
```

Resources are private by default and require a stable principal id plus an explicit
`resourcePolicy`; an omitted policy denies both listing and reads. Only an
explicit `public: true` declaration permits anonymous reads of a static
artifact. `resourcePolicy` runs afresh for both catalog and direct reads; errors
fail closed. Every associated tool must also pass the ordinary tool policy.
Unknown and denied URIs return the same error. The resource policy owns tenant
and owner restrictions; static templates contain no candidate records, tokens
or sessions. Retrieve changing data through authorized tools instead.

Optional `metadata` carries extension JSON into catalog/read `_meta`, with a
64 KiB and 16-level limit. Non-JSON values, accessors, cycles and reserved `ui`
or `com.happyvertical.smrt/resource` keys are rejected. Metadata grants no access.

The raw HTML budget is 100 KiB. CSP connection, resource, frame and base origins
default to empty lists; permissions default to none. Origins must be exact HTTPS
origins (WSS is additionally accepted for connections). Unknown CSP/permission
fields are rejected. Bundle assets inline or use literal absolute references to
explicitly declared resource/frame origins. Relative asset references,
CSS imports/escapes and alternate image/source functions, base/object/embed/meta tags, srcset and srcdoc are rejected
by the conservative static validation profile. HTML is parsed before validation;
script raw text and inert comments are not CSS. Decoded attribute URLs must still
match declared origins. Raster data images are permitted.
Dynamic JavaScript networking requires host CSP enforcement; declarations are
not a JavaScript sandbox. Host rendering and enforcement remain M4/M8 gates.

`mountMcpRoute` exposes native `resources/list` and `resources/read`, with
private, zero-TTL results and no subscriptions or HTTP sessions. Missing UI
capabilities do not remove ordinary text/structured tool results. The app CLI
bridge now defaults to this modern `/api/mcp` endpoint; use explicit
`transport: 'legacy-rest'` (or the generic bin's `--legacy-rest`) only during a
migration from `/api/mcp/tools` and `/api/mcp/call`. The modern bridge uses SDK v2,
re-resolves credentials per request, refuses redirects, and forwards resource
and tool metadata without inventing UI or extension capabilities.

Generated tool allow-lists use the generator-owned original class identity, even
when the advertised name is a canonical alias. Core generates tools only for the
allow-listed classes, so a duplicate tool name among registered classes the app
does not publish (a consumed package's models, say) cannot fail `tools/list` or
`tools/call`; a duplicate within the allow-list still fails closed. The
model-based routes (`mountMcpAppRoute`, `createDefaultMcpAppServer`) allow-list
each constructor's registry-qualified name, so an app model that shares a
simple name with another registered class gets its own tools; a raw
`allowedClassNames` simple name that two classes share is refused. Guards keyed by either the alias
or original tool name run before both direct and task dispatch. Authored workflows
retain their explicit names and effect policy; catalogs containing authored
workflows keep private cache scope because they have no generated tenant identity.

## Remote JWT authorization

The server-only `@happyvertical/smrt-app-mcp/auth` entry exports
`createMcpResourceAuth` for protected-resource metadata, bearer challenges and
JWT verification against a configured existing issuer. A required application
callback rechecks actor and active tenant membership per request. See the
[remote authorization contract](../../docs/content/architecture/remote-mcp-authorization.md)
for route wiring, local/hosted profiles and the explicit JWT revocation limits.

#### Awaiting request-owned effects

Both SvelteKit mounts accept `awaitResponseCompletion: true` for finite,
stateless operations that mutate request-owned cookies or depend on a host
request context. It completes the SDK response before returning, after the
normal origin, authentication and protocol gates; headers and status are
preserved, including null bodies for 204/205/304. Session streaming remains the
default. Bound bearer responses always complete inside their principal context,
independently of this option. This is a mount option, never a caller argument;
do not enable it for an unbounded stream. The language management endpoint uses
it so its remote locale cookie is set before SvelteKit finalizes headers.
