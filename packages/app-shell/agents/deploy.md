# Starting and stopping the published server (#5494)

For a deployment that installs `@happyvertical/smrt-app-shell` from the
registry instead of running from a checkout. Cloud-profile behaviour
(tenants, lifecycle policy, what must not exist there) is in
[cloud-profile.md](cloud-profile.md).

## What the package ships

| Entry | What |
|---|---|
| `smrt-app-shell` (`bin/smrt-app-shell.mjs`) | Starts the server. Same as `node build`. |
| `smrt-app-shell migrate-to-postgres --tenant <id> --user <owner id>` | One operator command (`build/operator.js`, #5193): moves a tenant's SQLite app into its PostgreSQL schema as the verified owner, then exits (0 done, 1 refused or the shell did not start, 2 usage). Hosted profile only; [cloud profile](cloud-profile.md). |
| `smrt-app-shell downgrade-to-sqlite --tenant <id> --user <owner id>` | The way back (`build/operator.js`, #5193): returns the app to its kept SQLite file as the verified owner, only while the hosted app has taken no writes since the migration (refused by name after any write). Same exit codes; [cloud profile](cloud-profile.md). |
| `smrt-app-shell migrate-schema [--json]` | Migrates the hosted shell's complete schema and exits (`build/migrate.js`, #5767; [Migrating the hosted schema](#migrating-the-hosted-schema)). 0 migrated or already current, 1 refused or failed, 2 usage. Hosted profile only. |
| `@happyvertical/smrt-app-shell/start` | `build/index.js`, importable as a start entry (importing it starts listening). |
| `build/` | The SvelteKit adapter-node output (`build/index.js` raises `BODY_SIZE_LIMIT`, then imports `server-start.js`). Published in `files`; a `turbo.json` output and the release workspace archive carry it (without them the published 0.62.1 to 0.66.1 had `dist/` only: the release job archived `*/dist/*` and prepack reused it). |
| `@happyvertical/smrt-app-shell/embed` | `build/embed.js`: `handler` (Node request listener, also Express/Connect middleware), `drain`, `getVerifiedSessionId`, and the cloud remote MCP and workbook retention controls. Importing it initialises the shell and listens on nothing (below). |
| `@happyvertical/smrt-app-shell/shutdown` | `installShutdown`, `shutdown`, `createDrain`, `resolveDeadlineMs` (below). |

`./start` is built on the two `./embed` pieces: `build/index.js` (from `tools/start-entry.js`) loads the handler, lets adapter-node start its listener (`build/server-start.js`), takes over adapter-node's SIGTERM/SIGINT handler as the drain's listener step, and exits with the drain's code. `build/embed.js` is `tools/embed-entry.js`; its types are `src/lib/server/embed.ts`. `hooks.server.ts` installs no signal handler: it publishes the drain (`registerEmbeddedDrain`, a `Symbol.for` slot, because the server bundle and the entries are separate module instances).

`pnpm verify:exports` (run by prepack, also on a reused CI build) fails when
any file `exports` or `bin` names is missing, so a package without its server
build is rebuilt, never published. `pnpm test:packed` packs, extracts into an
empty directory, starts the server from the tarball and checks health and
SIGTERM (`src/packed-start.test.ts`).

## Starting

```sh
npx smrt-app-shell        # or: node node_modules/@happyvertical/smrt-app-shell/bin/smrt-app-shell.mjs
```

Configuration is environment only. adapter-node reads `HOST`, `PORT`,
`SOCKET_PATH`, `ORIGIN`, `SHUTDOWN_TIMEOUT` (seconds, default 30). The profile
and storage come from app-runtime: `SMRT_RUNTIME_PROFILE`, `SMRT_APP_ID`,
`SMRT_DATA_DIR` (local; a dedicated directory outside the working directory and
its state root), `DATABASE_URL` and the provider settings (hosted). Hosted apps
on PostgreSQL optionally split the credentials: `DATABASE_URL` stays the admin and
`SMRT_APP_SHELL_RUNTIME_DATABASE_URL` is the unprivileged login user operations
run as (cloud-profile.md "User apps on PostgreSQL"); the shared pool and the
operation deadline have their own `SMRT_APP_SHELL_*` variables there. Hosted start
refuses a `DATABASE_URL` login that is a superuser or has BYPASSRLS (it would void
the shell tables' row-level security; opt-out `SMRT_UNSAFE_ALLOW_RLS_BYPASS=1`,
tests and local development only; cloud-profile.md). Liveness:
`GET /api/_runtime/health`.

## Error reporting (#5912)

No app code. When the app has an errors binding (`GLITCHTIP_DSN`, a
Sentry-compatible DSN), `hooks.server.ts` `init` calls
`installErrorReporting` (`src/lib/server/error-reporting.ts`), which initialises
`@happyvertical/smrt-product-kit/errors` (redacted exception only; privacy rules
in that package's AGENTS.md). Unset or blank: nothing runs and the SDK is never
imported.

- **SDK**: `@sentry/node` is an OPTIONAL peer (`peerDependenciesMeta`). Install it
  in the app to turn reporting on. It is loaded by a bundler-invisible dynamic
  import, so it is never in the server bundle (the bundle-boundary pattern,
  #1977); `registerOptionalDependency('@sentry/node', Sentry)` serves bundled
  deployments. Missing SDK with a DSN set: one stderr warning, the server still
  starts.
- **No double init**: the kit initialises once per process, so an app that calls
  `initServerErrorReporting` itself (before or after) shares the first reporter.
- **Crash**: the SDK's own `OnUncaughtException` / `OnUnhandledRejection` integrations are left out (an SDK rejection handler only warns, and `./embed` hosts own their exit). `./start` (which owns the exit) installs `installFatalErrorFlush`:
  uncaught exception, report, flush at most 2 s, exit 1. `./embed` installs
  nothing; the host owns its exit and may use the kit's `flush`.
- **Opt out**: leave `GLITCHTIP_DSN` unset (or blank), or do not install
  `@sentry/node`.

## Stopping: SIGTERM and SIGINT

Installed by `./start` (`build/index.js`) once the server has initialised; not under `vite dev`, and not by `./embed`.

One ordered sequence, owned by `shutdown.ts`; a step that throws or runs past
its limit makes the exit non-zero but never skips the later steps, and the
process exits only after all of them returned:

1. Open event streams (`/api/events`) are ended and new ones answered 503
   (`Retry-After`); an idle browser tab would otherwise hold the listener open.
2. The HTTP listener stops (adapter-node's handler) and every request already
   accepted runs to its end. This step gets at most half the deadline; requests
   still running then are cut at the exit.
3. Workbook imports stop (`stopShellImports`) and the jobs they are running
   finish (local profile; nothing on the hosted one). This replaces the old
   separate `sveltekit:shutdown` listener, which raced the drain.
4. `drainShell(remaining)` refuses new apps, waits for calls and wakes in
   flight, and closes every open app (workers, pools, the per-app claim).
5. Exit 0 when every step finished inside the deadline. Exit 1 otherwise (the
   apps are closed anyway), or when a step never returns (the process leaves
   1 s after the deadline).

`SMRT_APP_SHELL_PREDRAIN_MS` (whole milliseconds, default 0 = today's behaviour) keeps `./start`'s listener open and serving for that long after the signal, before step 1; the deadline below starts after it. Use it when a load balancer needs time to stop sending traffic (the shell's health endpoint stays 200 during the delay: readiness is the host's to flip, see Embedding).

A backup in progress (desktop, only if the owner chose a target) finishes in step 3; one that does not fit the deadline is made again at the next start.

The phone access listener (desktop, only if the owner turned it on) also stops in step 3; its open connections are dropped.

Deadline: `SMRT_APP_SHELL_SHUTDOWN_MS` (whole milliseconds, default 30000),
or `installShutdown({ deadlineMs })`. The listener gets at most half of it; set
adapter-node's `SHUTDOWN_TIMEOUT` (seconds) at or below the deadline, and the
orchestrator's termination grace period above it, plus
`SMRT_APP_SHELL_PREDRAIN_MS` and 1 s (Kubernetes `terminationGracePeriodSeconds`).

## Method runner settings (hosted)

Method code of a hosted app runs only in a method runner
([method runner](method-runner.md)), never in this process. Unset, every
method run answers `method_runner_not_configured` and the server serves
records, reports and formulas as usual (one warning at start). Set the URL and
the server needs all of:

| Setting | Meaning |
|---|---|
| `SMRT_APP_SHELL_METHOD_RUNNER_URL` | `http(s)://host[:port]` of the runner, nothing after the host |
| `SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE` | the runner's configured name (`SMRT_METHOD_RUNNER_AUDIENCE` on its side); part of every signature |
| `SMRT_APP_SHELL_METHOD_RUNNER_KEYS` | `id:key[,id:key]`: Ed25519 PRIVATE keys, base64url PKCS#8; at most two. A secret: mount it from a secret store, never an image or a log |
| `SMRT_APP_SHELL_METHOD_RUNNER_KEY_ID` | which key signs; default the first |
| `SMRT_APP_SHELL_METHOD_RUNNER_SLOTS` | method runs in flight in this process; default 2; never more than half the shared connection pool (clamped with a `method_runner_slots_clamped` warning), because a run waiting on the runner holds one pooled connection |

A missing, malformed or wrong-type value stops the start, naming the setting
and never its value. The server does not probe the runner at start and its
readiness does not depend on it: a runner outage is `method_runner_unavailable`
on method calls (503) and a metric (`methodRunnerMetrics()`), nothing more.
Run one engine replica per app owner as before: the per-tenant slot holds
fleet-wide because one process owns an app; several processes share a
runner's slots, and its 429 is normal load (retried inside the call's budget).

Make a key pair (the public half is the runner's `SMRT_METHOD_RUNNER_PUBLIC_KEYS`
entry, `id:raw key`):

```sh
node --input-type=module -e "import {generateKeyPairSync as g} from 'node:crypto';const k=g('ed25519');console.log('private (engine):',k.privateKey.export({format:'der',type:'pkcs8'}).toString('base64url'));console.log('public (runner):',k.publicKey.export({format:'jwk'}).x)"
```

Rotation with no dropped call: (1) give the runner both public keys, (2) give
every engine process the new private key (`..._KEYS` with both, `..._KEY_ID`
the new one, or just the new one), restarting them in turn: signatures made
with either key verify meanwhile, (3) remove the old public key from the
runner. Requests live at most 10 s, so nothing signed with the old key
outlives step 3 by more than that. A clock more than 2 s off the runner's
makes every signature `unavailable`: keep both on NTP.

## Migrating the hosted schema

`smrt db:migrate` cannot migrate the shell from a service built with `tsc`: it needs a project manifest only the Vite plugins write, and its discovery sees only the consumer's direct dependencies, so the shell's transitive packages (features, subscriptions, secrets, preferences, inference) would be missing. The shell's own server bundle already holds every model it uses and this build's schema stamp (the value the startup check compares), so the package ships the command inside it:

```sh
DATABASE_URL=postgres://<admin login>@<direct host>/<db> \
SMRT_RUNTIME_PROFILE=cloud \
  npx smrt-app-shell migrate-schema          # add --json for a machine summary
```

Run it as a pre-release job, before the new server version starts.

- **One migration engine.** `src/lib/server/migrate-schema.ts` calls core's `migrateSmrtSchemas` (the planner and executor `smrt db:migrate` and the local profile use) in one atomic batch (`db:migrate`'s default, not `--postgres-safe`), under core's migration advisory lock, then settles the framework's `_smrt_*` tables the way `db:migrate` does. It never creates schema at runtime, and a stop smrt raises (a data-losing change, a build package the run did not load) refuses the whole run, applies nothing and exits 1; resolve those with `smrt db:migrate` and the build manifest.
- **Complete set.** Every package in the shell build (`smrt.config.ts` `consumer.packages`, plus the shell's own models) and the system tables. The `NOT_IN_THE_BUILD` list in `migrate-schema.postgres.test.ts` records, with file references, the three production dependencies that declare tables the hosted shell never reads or writes (app-mcp, chat, reports); `smrt-prompts` is in the build because the shell resolves prompts through the shell database (`_smrt_prompt_overrides`). The migrate record is checked against the build's stamp before the command exits 0, so a database it reports as migrated passes the startup check. `migrate-schema.postgres.test.ts` fails when a production dependency that declares tables is neither in the build nor named, with a reason, in its `NOT_IN_THE_BUILD` list.
- **Startup gate.** It never starts the runtime (`runtime.ready()` refuses the unmigrated database this command migrates). `build/migrate.js` sets a process-private `Symbol.for` flag that `hooks.server.ts` `init` reads; the gate cannot be switched off by environment, and nothing listens or runs a job.
- **Credentials.** `DATABASE_URL` must be the admin/owner login on a DIRECT connection (not a transaction pooler: the lock is a session advisory lock). The server's own start applies row-level security to the shell tables, which needs the table owner, so the service's `DATABASE_URL` login must be that same role (or a member of it), NOSUPERUSER NOBYPASSRLS. Output is a fixed summary or a fixed failure sentence with the error's name and code: the URL and driver text are never printed.
- **No grants.** The command grants no table rights. The shell's own tables and its tenants' app schemas are one database and one role (cloud-profile.md "User apps on PostgreSQL"); the optional `SMRT_APP_SHELL_RUNTIME_DATABASE_URL` login must own nothing and hold nothing as itself (`assertRuntimeLogin`) and reaches app data only through the `<schema>_r` roles the shell provisions per app. Nothing in smrt reads a `DATABASE_RUNTIME_ROLE`; table grants to a separate runtime role are core's reviewed `smrt db:permissions` flow (a `postgresPermissions` contract and `--apply --expected-fingerprint`), not part of this command.
- **No filesystem writes**, so a read-only root filesystem works (`src/packed-start.test.ts` runs it from a read-only directory); production dependencies only (the same ones the server needs).

## Embedding: the host owns the listener, the signals and the exit

A host behind a load balancer wants the opposite of `./start`: keep listening,
answer its readiness endpoint 503 until traffic has moved away, stop the shell,
then close and exit. Use `./embed`:

```ts
import http from 'node:http';
import { drain, handler } from '@happyvertical/smrt-app-shell/embed';

let ready = true;
const server = http.createServer((req, res) => {
  if (req.url === '/ready') {
    res.statusCode = ready ? 200 : 503; // the load balancer's probe
    return void res.end();
  }
  return handler(req, res); // everything else is the shell
});
server.listen(3000);

async function stop() {
  ready = false; // 1. readiness 503: the balancer stops sending traffic
  await new Promise((r) => setTimeout(r, 5_000)); //    ...and drains its side
  const result = await drain(); // 2. end streams, finish imports, close apps
  if (!result.clean) console.error('shell drain', result.steps); // which step failed
  server.close(); // 3. only now close YOUR listener, and exit
  server.closeAllConnections();
  process.exit(result.code);
}
process.once('SIGTERM', stop);
```

- `handler(req, res, next?)` serves static files, then the app; `next` is only
  a fallback (default 404). Importing `./embed` raises `BODY_SIZE_LIMIT` for
  workbook imports unless you set it first.
- A desktop host that serves its own same-origin `/_desktop/support` page
  can call `enableDesktopSupportMenu()` after importing `./embed` and before
  serving requests. This adds a localized **Report a problem** document link
  to the local owner's account menu outside plugin views and the focused
  setup and welcome flows. The option defaults to off. A host can pass
  `{ hideFooterByDefault: true }` to hide the local shell’s bottom footer
  until the owner shows it in **Settings → Layout**.
- `drain(call?)` runs steps 1, 3 and 4 above (streams, imports, apps). It never
  closes a listener, installs a signal handler or calls `process.exit`. It
  returns the same promise on every call, never rejects, and resolves by the
  deadline plus 1 s (`SMRT_APP_SHELL_SHUTDOWN_MS`, default 30 s) even if a step
  hangs. The result is `{ code, clean, closed, busy, steps }`; `steps` maps
  `endStreams`, `stopAccepting`, `stopWork`, `drain` to `ok`, `skipped`,
  `failed`, `timeout` or `busy`. `stopAccepting` is `skipped` unless you pass
  `drain({ stopAccepting })` for a listener step of your own, which then runs
  second, as in `./start`.
- A step that outlasts the deadline is reported `timeout` and the promise
  resolves, but the sequence keeps going in the background (the later steps
  still run, so the apps still close).
- `drain` installs no signal handler. Importing `./embed` initialises the
  runtime, which, when `ORIGIN` is a loopback origin, installs its own
  SIGTERM/SIGINT handlers to remove the origin file; keep your own handler
  registered, or the process is re-killed when none exists.
- After the drain the shell refuses new app work; requests that still reach
  `handler` get errors. Close your listener next.

Hosts that build their own process around the engine-free sequence can use
`createDrain({ drain, endStreams, stopWork })` or `installShutdown`:

```ts
import { installShutdown } from '@happyvertical/smrt-app-shell/shutdown';
installShutdown({ drain: myDrain, stopAccepting: () => closeMyListener(), onExit: process.exit });
```

### What the drain does not cover

`drainShell` waits only on leases, and leases exist only for the `cloud`
profile with a `lifecycle` policy (`host.ts`, `lifecycleOn()`). On the local
profile, or an unconfigured cloud one, it has nothing to wait on and goes
straight to closing the apps. A publish or other app call is therefore protected
by step 2 (the HTTP request it runs in finishes before the drain starts, within
the deadline), not by step 4. Work that outlives its request is not waited for, except workbook imports (step 3); the assistant's change review is not. A request
still open at its limit is cut with exit 1.

## Remote MCP for a cloud embed (#6663)

The embedding host opts in once, before listening. Set adapter-node's
`ORIGIN` to the exact public HTTPS origin (or configure its trusted reverse
proxy headers), and route `POST /mcp/remote` and
`GET /.well-known/oauth-protected-resource/mcp/remote` to the embedded shell.
The resource and discovery are absent until configured.
Use a shared origin without a tenant-subdomain selection for a multi-tenant
connector. On a tenant-specific origin, a matching grant for the selected
tenant is required.

```ts
import { configureRemoteMcp, handler } from '@happyvertical/smrt-app-shell/embed';

await configureRemoteMcp({
  resource: 'https://workspace.example.com/mcp/remote',
  server,        // the SDK authorization server handling OAuth for this resource
  authorization, // the SMRT consent service whose identity the SDK server uses
  consent: 'durable',
  isEligible: ({ tenantId, userId, toolName }) =>
    marketplaceAccess.allows({ tenantId, userId, toolName }),
  workbookDownloadOrigins: ['https://files.example.com'],
});
// Mount the host's OAuth routes alongside handler, then start the listener.
```

Create the issuer using `createCimdAuthorizationServer` and
`SmrtOAuthAuthorizationStorage` from `@happyvertical/smrt-users`. Include the
exact resource and the sole scope `app-shell.remote` in the authorization
server, and map the scope to the appropriate consent permissions through
`SmrtOAuthAuthorizationService`. For CIMD, set
`clientIdMetadataDocuments.allowClientOrigin` to allow the approved client
document URL and origin, and leave guarded fetching enabled. The issuer reads
the client's exact public redirect URIs from that document. The embedding host
serves SDK discovery (including the path-inserted well-known URL for a
path-based issuer), token exchange, refresh and revocation. It also owns
browser sign-in, consent, approval and grant management. See the
[OAuth authorization guide](../../users/agents/oauth-authorization.md) for the
host's route contracts and secure client registration.

On a host-owned browser consent request, call
`await getVerifiedSessionId(req)` with the original Node `IncomingMessage`
from the listener. The packed `@happyvertical/smrt-app-shell/embed` export
shares the Shell's browser cookie and live membership verification and returns
the session row ID used by Shell `locals.sessionId`, or `null`. Keep the ID
in process for the current request and pass it to the OAuth authorization
service as session evidence. Let that service enforce consent and scope.
The resolver leaves the request body available to the host and refuses
bearer-only credentials, skipped session paths, foreign tenant hosts,
inactive tenants, and failed session lookups. `ORIGIN` fixes the request's
public host. To serve tenant subdomains, configure `HOST_HEADER` and any
protocol or port headers through a trusted proxy that overwrites client input.
Use canonical hostnames without a trailing dot.

Use `consent: 'durable'` only with an explicit durable-consent decision and
the issuer's exact client ID, resource and scope allowlist. The host supplies
the live authority generation for the user's direct membership. In the
default `session` mode, the grant stays bound to the active browser session and
its tenant. Both modes revalidate the grant, user and membership on each
request, then check the owner's role in the bound tenant. Remote eligibility
is the host's separate live per-tool decision. A denied or unavailable
decision excludes that tool from discovery and refuses a direct invocation.
Without a workbook download allowlist, the attachment tool stays unavailable.
See [Remote tools and workbook transfer](remote-mcp-tools.md) for the input and
transfer limits.

The trusted embedding host can run a retention job using the exact owner and
persistent app it provisioned:
`cleanupExpiredRemoteWorkbookSource({ tenantId, userId, appId })` from
`@happyvertical/smrt-app-shell/embed`. The shell verifies the current owner
and exact cloud PostgreSQL app before checking expiry. Both `cleared` and
`absent` confirm that the private source is absent for that binding.
`cleared` means this call erased it, and `absent` means it was already gone
or the app had no source. `unexpired` means the host should retry after
retention expires. A signed-in owner can also discard the import in browser
review before expiry. An invalid owner or app, unsupported runtime, or failed
lookup rejects the promise. The job can run while remote MCP is disabled.
Draft disposition and publication stay in the browser review workflow.

The focused discovery proof uses the actual mounted bearer adapter and tool
catalog with the SDK issuer, a synthetic CIMD client, PKCE exchange and consent
in a disposable database. Capture the authorized tool descriptors without
credentials by setting `SMRT_REMOTE_MCP_TOOLS_LIST_OUT` to an output file:

```sh
SMRT_REMOTE_MCP_TOOLS_LIST_OUT=/tmp/smrt-remote-tools.json \
  pnpm --filter @happyvertical/smrt-app-shell exec vitest run src/lib/server/remote-mcp.test.ts
```

The packed smoke starts the build through the public embed entry and checks
browser session admission on the host listener, tenant isolation, the exact
challenge and both discovery documents. Build the package first, then
run the smoke with `SMRT_TEST_POSTGRES_URL` set to a disposable PostgreSQL
server whose test login can create databases and roles:

```sh
pnpm --filter @happyvertical/smrt-app-shell build
pnpm --filter @happyvertical/smrt-app-shell test:packed -t 'packed cloud listener'
```

For a running embed, connect an MCP client using the existing stdio bridge
`smrt-mcp-bridge --env-prefix=REMOTE_SMRT --mcp-path=/mcp/remote`. Set
`REMOTE_SMRT_SERVER_URL` to the public HTTPS origin and inject the authorized
synthetic owner's short-lived OAuth access token via `REMOTE_SMRT_TOKEN` using
the operator's secret manager. Run `tools/list` through the client and inspect
the descriptors. Keep the token out of command arguments, output and saved
client configuration.

## Node version

`engines.node` is `>=26.0.0` (root and this package); CI runs 26.12.1 and the
worker bundle targets `node26` (`tools/bundle-worker.mjs`). That floor was
raised from 24 for the whole repository in #3340 (policy: CI and the template
image run 26). A search of this package found no API that only Node 26 has;
the shell uses `node:sqlite` (through app-runtime), which Node 24 also ships,
but nothing here is tested on 24. Supported: Node 26 or newer. The org standard
of 24 is not the supported runtime for this package.

## Desktop

The desktop wrapper stops the sidecar with SIGTERM, waits 10 s, then SIGKILLs
(`smrt-desktop/wrapper/src/shutdown.rs`, `graceful_timeout`). The default
deadline (30 s) is longer than that, so a shutdown that needs more than 10 s
(a long import) is killed by the wrapper; set `SMRT_APP_SHELL_SHUTDOWN_MS` at or
below 10000 there if an exit code matters.
