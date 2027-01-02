# @happyvertical/smrt-product-kit

Product features delivered by configuration. A product that is given the
variables of a binding gets the feature; with them unset it is off. Each
feature is a subpath so you import only what you use.

Agent/developer guidance: [AGENTS.md](./AGENTS.md).

## Install

```bash
pnpm add @happyvertical/smrt-product-kit
```

## Support (`/support`)

In-app support for the product's server: the browser talks to the product's
own `/api/support/*` routes, and the kit signs and forwards to Work. The browser
never sees the Work secret.

Variables (provided by the `support` binding; nothing else is read):

| Variable | Meaning |
|---|---|
| `WORK_SUPPORT_URL` | Origin of the Work deployment |
| `WORK_SUPPORT_PRODUCT_KEY` | This product's key in Work |
| `WORK_SUPPORT_SECRET` | Shared signing secret |

SvelteKit hook example:

```ts
// src/hooks.server.ts
import { createSupportHandler } from '@happyvertical/smrt-product-kit/support';

const support = createSupportHandler({
  // Your session lookup; return null when nobody is signed in.
  authenticate: async (request) => {
    const user = await getUser(request);
    return user
      ? { externalUserId: user.id, displayName: user.name, email: user.email, isAnonymous: false }
      : null;
  },
  clientIp: (request) => request.headers.get('x-real-ip') ?? undefined,
});
// Supply `clientIp` for guest support: without it all guests share one
// rate-limit bucket. The Svelte client does not call `/claim`.

export const handle = async ({ event, resolve }) =>
  (await support(event.request)) ?? resolve(event);
```

Routes (under `/api/support`, configurable with `basePath`):

| Route | Purpose |
|---|---|
| `GET /status` | `{ enabled }` so a UI can hide itself |
| `POST /guest-session` | Mint a guest token for signed-out visitors |
| `POST /requests`, `GET /requests` | Submit and list the caller's cases |
| `GET /requests/:id`, `POST /requests/:id/messages` | Read and reply |
| `POST /transcribe` | Transcribe a short voice clip |
| `POST /claim` | Move a guest's cases to the signed-in account |
| `GET /admin/cases[...]` | Product-admin tier; 404 unless `authorizeAdmin` is passed |

Guests send the token as `Authorization: Bearer sg1....` or
`x-support-guest-token`. Request bodies are capped at 14 MiB. For tests use
`createInMemorySupportClient` from `@happyvertical/smrt-product-kit/support/testing`
with `createSupportHandler({ client })`.

### Signed-in hosts: REST, MCP, CLI and WebMCP (`/support/surface`)

```ts
import { createSupportSurface } from '@happyvertical/smrt-product-kit/support/surface';
import { parseOperationCommand } from '@happyvertical/smrt-core/operation-surface';

export const support = createSupportSurface({
  // Only `true` allows. Permissions: support.read, support.report.
  permit: ({ operation, context }) => can(context, operation.permission),
  // From the host's own records. Include the tenant when a person's requests
  // must not follow them between organisations.
  identify: (context) => ({
    externalUserId: `${context.tenantId}:${context.actor.id}`,
  }),
});
```

- REST: `support.rest(request, { path, context })` under `/api/support`;
  `context` is `{ tenantId, actor }` from the session, or null (401). The host
  keeps its own origin check. `createSupportApi({ allowGuest: false })` works
  unchanged.
- MCP: `support.mcpTools({ context })` with `support.toolScopes()`
  (`support_status`, `support_requests_{list,get,report,reply}`).
- CLI: `parseOperationCommand(SUPPORT_OPERATIONS, argv)` then
  `support.invoke(operation.name, context, input)`
  (`support status|list|get|report|reply`).
- UI and WebMCP: `SupportCenter` from `@happyvertical/smrt-svelte/support`.
- Navigation: `supportCookbookLinks(support.enabled)`.

The optional `around` audit hook receives `[omitted]` in place of any screenshot,
diagnostics, or log excerpt supplied with a report. The support request still
receives those fields through its normal validation and delivery path.

The three `WORK_SUPPORT_*` variables above configure it. Unset means disabled:
no link, no tools, an empty page, and every other call answers 503.

### Requester Attention

Register `createSupportRequesterAttentionSource` when building Attention for a
signed-in person. The source reads the same signed My Requests list as the
product's support handler and projects that person's `waiting_on_you` cases.
Replying through My Requests clears the item on the next read.

```ts
import { listAttentionItems } from '@happyvertical/smrt-attention';
import {
  createSupportHandler,
  createSupportRequesterAttentionSource,
  resolveSupportConfig,
} from '@happyvertical/smrt-product-kit/support';

const supportConfig = resolveSupportConfig();
// Read the registration's stable owning tenant from server configuration.
const attentionTenantId = getConfiguredProductSupportTenantId();
const config = supportConfig && { ...supportConfig, attentionTenantId };

export const support = createSupportHandler({
  config: config ?? null,
  authenticate: async (request) =>
    (await resolveProductSession(request))?.supportCaller ?? null,
});

export async function loadSupportAttention(request: Request) {
  // The host verifies the session and its active tenant membership here.
  const session = await resolveProductSession(request);
  if (
    !session ||
    session.supportCaller.isAnonymous ||
    !config ||
    session.activeTenantId !== config.attentionTenantId
  ) return [];

  const scope = {
    tenantId: session.activeTenantId,
    recipient: { type: 'human' as const, id: session.personId },
  };
  return listAttentionItems(scope, [
    createSupportRequesterAttentionSource({
      scope,
      caller: session.supportCaller,
      config,
      myRequestsHref: '/help/requests',
    }),
  ]);
}
```

Build `scope` and `supportCaller` from the same verified product session used by
`createSupportHandler`. Set `config.attentionTenantId` from the registration's
stable server-side configuration. Work lists cases by product registration and
external user ID. Projects that share a single My Requests registration across
tenants can expose this source in its bound tenant. For tenant-specific queues,
configure each tenant with its own Work product registration and use that same
registration for the tenant's My Requests route. A tenant switch with a different
active tenant makes no signed read through the original registration.

Create the source for each request and mount `MyRequests` at the site-local URL
`myRequestsHref`. The projection includes case number, subject, and Attention's
identity and routing fields. The source reports an unavailable list if Work
continues past 20 pages, so callers can retry without showing partial results.

## Durable Attention (`/attention`)

Expose read-only pending items from your product to one configured OAuth
client. An interactive user approves a connection for their active company.
The connection has an absolute expiry and can be revoked in account settings
from any company. The producer keeps your native authorization in charge of
item reads and action links.

See [Mount durable Attention](./agents/durable-attention.md) for the server
factory, source adapter, OAuth and Svelte routes, and rollout checks.

## Errors (`/errors`, `/errors/browser`)

Error reporting to GlitchTip (Sentry protocol), lifted from the first hosted
product. Variables (provided by the `errors` binding; nothing else drives it):

| Variable | Meaning |
|---|---|
| `GLITCHTIP_DSN` | Server DSN |
| `PUBLIC_GLITCHTIP_DSN` | Browser DSN (`PUBLIC_<envPrefix>GLITCHTIP_DSN` with an `envPrefix`) |

With the variable unset the feature does nothing at all. With it set, reports
carry **only the redacted exception**: the error type and stack locations, plus
`route`, `method` and `status` tags. No request data, user identity,
breadcrumbs, traces or error text (`sendDefaultPii: false`). Owner decision:
for hosted and web products reporting is on whenever a DSN is configured; there
is no separate consent flag. **The product's privacy terms must match this.**

You pass in the SDK you already use (`@sentry/sveltekit`, `@sentry/node`,
`@sentry/browser`), so the kit adds no dependency.

`initServerErrorReporting` initialises at most once per process: a second call
(for example after another module already initialized the reporter from
`GLITCHTIP_DSN`) returns the first reporter and does not touch the SDK again.
`reporter.flush(timeoutMs = 2000)` sends queued reports, bounded, never rejects.
`installFatalErrorFlush(reporter)` answers an uncaught exception by reporting
it, flushing for at most 2 s, then exiting 1 like Node; call it only where you
own the process exit; it exits 1 even when the SDK's own crash handler is
present. `excludeIntegrations: ['OnUncaughtException', 'OnUnhandledRejection']`
leaves the SDK's crash handlers out when the host owns the crash path.

For Kit 3, declare the optional variables once in `src/env.ts`. The public
flag is explicit; the private DSN and server analytics variables stay server-only.
Returning `undefined` keeps the existing disabled-when-unset behavior:

```ts
// src/env.ts
import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  GLITCHTIP_DSN: { schema: (value) => value },
  PUBLIC_GLITCHTIP_DSN: { public: true, schema: (value) => value },
  MATOMO_URL: { schema: (value) => value },
  MATOMO_SITE_ID: { schema: (value) => value },
  PUBLIC_MATOMO_URL: { public: true, schema: (value) => value },
  PUBLIC_MATOMO_SITE_ID: { public: true, schema: (value) => value },
  PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT: { public: true, schema: (value) => value },
});
```

If using `envPrefix`, declare the corresponding exact prefixed names too.
See [Kit's environment-variable contract](https://svelte.dev/docs/kit/environment-variables).

```ts
// src/hooks.server.ts
import * as Sentry from '@sentry/sveltekit';
import * as env from '$app/env/private';
import {
  createHandleServerError,
  initServerErrorReporting,
} from '@happyvertical/smrt-product-kit/errors';

const reporter = initServerErrorReporting({ sdk: Sentry, env });
export const handle = Sentry.sentryHandle();
export const handleError = createHandleServerError(reporter); // 5xx only

// src/hooks.client.ts
import * as Sentry from '@sentry/sveltekit';
import * as env from '$app/env/public';
import {
  createHandleClientError,
  initBrowserErrorReporting,
} from '@happyvertical/smrt-product-kit/errors/browser';

const reporter = initBrowserErrorReporting({ sdk: Sentry, env /*, envPrefix */ });
export const handleError = createHandleClientError(reporter);
```

The kit reads only the binding's DSN variable. Pass `release` and
`environment` as options (default environment `production`, no release);
`SENTRY_*` and `NODE_ENV` are never read.
Tests pass a fake `transport` so nothing leaves the process.

## Analytics (`/analytics`)

Page views to Matomo, built on `@happyvertical/smrt-analytics/browser`.
Variables (provided by the `analytics` binding; nothing else drives it):

| Variable | Meaning |
|---|---|
| `MATOMO_URL` | Matomo base URL |
| `MATOMO_SITE_ID` | Matomo site id (positive integer) |

With both set the kit reports page views; with either unset it does nothing at
all. The browser only sees public variables, so either pass them as page data
(`publicAnalyticsVariables(env)` in a server `load`) or expose them as
`PUBLIC_MATOMO_URL` / `PUBLIC_MATOMO_SITE_ID`; both forms are read.

One call in the root layout, no per-app tracker code:

```svelte
<script>
  import { dev } from '$app/env';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import * as env from '$app/env/public';
  import { enableAnalytics } from '@happyvertical/smrt-product-kit/analytics';

  enableAnalytics({ env, afterNavigate, routeId: () => page.route.id, development: dev });
</script>
```

Only static route templates such as `/blog/[slug]` are reported, never the
visitor's path, query string or fragment, and no cookies are used. Absolute,
off-origin, query-bearing and fragment URLs are refused. Development reports
nothing unless `PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT=true`. For tests pass a fake
`fetch` in place of Matomo.

## Svelte client (`/svelte`)

Svelte 5 components for web apps. They talk only to the kit's `/api/support/*`
routes (mount `createSupportHandler` from `/support` first) and never hold the
product secret: identity is your session cookie, or a guest token the kit
mints. `svelte` is an optional peer dependency (`^5.57`).

```svelte
<script lang="ts">
  import { ReportProblem, MyRequests, createSupportApi }
    from '@happyvertical/smrt-product-kit/svelte';

  // One client shared by both; basePath matches the handler's (default /api/support).
  const api = createSupportApi({ basePath: '/api/support' });
</script>

<ReportProblem {api} clientInfo={{ version: '1.2.3', platform: 'web' }} />
<MyRequests {api} />
```

- `ReportProblem`: category (the contract's categories: bug, feature request,
  question, account, other; narrow with `categories`), a description, an
  optional PNG/JPEG/WebP screenshot, a voice note, and auto-gathered diagnostics (user agent,
  language, time zone, viewport, page path; no cookies, storage or query
  string) shown to the person before sending and switchable off. Add product
  fields with `diagnosticsExtra`. `onsubmitted` receives the case number.
- `MyRequests`: the person's cases with status, the conversation, and a reply
  box with text and voice notes. The history shows attachment summaries and
  transcripts when available. "Support replied" reflects `lastOutboundAt`.
- Not signed in (401), the client starts a guest session and retries once; pass
  `allowGuest: false` to require sign-in. The guest token lives in
  `localStorage` (or pass `tokenStore`). Pass `fetch` to inject one in tests.
- Record up to 60 seconds with the microphone or choose a WebM, MP4, Ogg or WAV
  audio file up to 2 MiB. Preview or remove the clip before sending, with or
  without text. For an empty draft, **Add transcript to draft** sends the audio
  to the relay for transcription. Work may also transcribe any audio
  attached to a report or reply and save the resulting text in the support
  case or conversation. The note remains attached if transcription is
  unavailable. Custom clients opt into report audio with
  `supportsVoiceReports: true`. They may implement `transcribe` and
  `replyWithVoice` to enable draft transcription and audio replies.

- If your host recreates custom `SupportApi` wrappers on render, give
  equivalent wrappers the same opaque `retryScope` object so an unchanged
  draft keeps its ID after a lost response. Replace that object whenever the
  caller or support destination changes. With no `retryScope`, the API object
  itself identifies the retry scope.

### Drop-in support panel

Mount `SupportPanel` on a Help page or inside your product's own dialog. It
packages the Report a problem and My requests views with the BoxBones black,
crisp-white and crimson palette. It preserves an unsent report when someone
opens their history, stops active recording and refreshes history when selected.
The report categories default to Bug and Suggestion. If a host dialog keeps
its contents mounted, pass its visibility as `<SupportPanel open={dialogOpen} />`
so closing it releases the microphone and discards pending capture. For
standalone views, pass the same visibility as `active`.

```svelte
<script lang="ts">
  import { SupportPanel } from '@happyvertical/smrt-product-kit/svelte';
</script>

<SupportPanel report={{ clientInfo: { platform: 'web' } }} />
```

Use the same support binding and handler as the standalone forms above. Pass
`api={createSupportApi({ allowGuest: false })}` for a signed-in-only host. The
product's identity controls My requests. Work owns triage and case actions.
Work can surface cases that need a support operator in its Attention stream.
The native game supplies its own frame capture, push-to-talk and diagnostics.

## Desktop client (`/desktop`)

For installed apps (Electron, Tauri, anything with a JS runtime).

```ts
import {
  createDesktopErrorReporter,
  createDesktopSupport,
  createUpdateAwareness,
} from '@happyvertical/smrt-product-kit/desktop';

const update = createUpdateAwareness({
  currentVersion: app.getVersion(),
  platform: process.platform,
  getLatestVersion: () => myUpdateSource(), // injected; the kit has none
});
const support = createDesktopSupport({ relayUrl: 'https://relay.example.test', update });
await support.report({ category: 'bug', description: 'It broke' });

const errors = createDesktopErrorReporter({
  optIn: { isEnabled: () => settings.get('sendErrorReports') === true },
  sink: (report) => deliver(report), // your DSN delivery; the kit holds no DSN
});
await errors.captureException(error);
```

- Report a problem goes to a hosted relay: a product backend (a `HostedApp`)
  that mounts this kit's `./support` routes and holds the Work secret. The
  desktop piece has no option for a secret, signing key or product key and
  sends none; the binary holds only the relay URL.
- Error reporting is off until the person opts in, checked on every capture
  (opting out stops it at once). The payload is the redacted exception only,
  reusing `./errors` redaction, with file names reduced to base names: no
  request data, user identity, breadcrumbs, release or app state.
- Update awareness compares the running version with an injected latest-version
  source and adds app version, platform and update status to report diagnostics.

Still open (not decided by the kit): how a build obtains the error DSN and
where the sink delivers; the relay `HostedApp` and its `support` binding
(operator); the update source; and each product's privacy terms must say that
reports are sent only after opt-in.

The Svelte support forms consume the active `smrt-ui` i18n context. Compose
`@happyvertical/smrt-product-kit/i18n/catalog` into the request inventory to ship
English and Spanish for loading, empty, validation and support status states.
User report text and case numbers remain unchanged. `MyRequests.timeZone`
explicitly controls timeline formatting (UTC by default).
