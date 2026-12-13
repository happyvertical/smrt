# @happyvertical/smrt-prompts

Typed prompt definitions, tenant-aware prompt overrides, and runtime prompt resolution for s-m-r-t applications.

## Installation

```bash
pnpm add @happyvertical/smrt-prompts
```

## Quick start

```typescript
import { definePrompt, resolvePrompt } from '@happyvertical/smrt-prompts';

// 1. Register a prompt's defaults at startup
definePrompt({
  key: 'projects.issue.incorporateFeedback',
  template: 'Rewrite the issue body incorporating this feedback: {feedback}',
  ai: {
    // An inference tier (`cheap | good | great | best | auto`) or a profile
    // named in config. With no `inference` config every tier runs on the
    // app's configured AI client.
    profile: 'great',
    params: { temperature: 0.4 },
  },
});

// 2. Resolve at runtime (auto-uses tenant context from AsyncLocalStorage)
const resolved = await resolvePrompt('projects.issue.incorporateFeedback', {
  vars: { feedback: '...' },
});

// resolved.template — the merged template with overrides applied
// resolved.ai     — the merged AI configuration (profile, model, params)
```

## What this package provides

- **`definePrompt()`** — code-first prompt registration in a global process registry
- **`resolvePrompt()`** — layered resolution: code default → config override → stored app override → stored tenant override → scoped ambient override (`withPromptOverrides()`, host opt-in via `allowScopedOverrides`, does not follow jobs) → explicit `override`
- **`PromptOverride`** — model for app-level and tenant-level prompt settings, stored in `_smrt_prompt_overrides`
- **`PromptOverrideService`** / **`PromptSettingsService`** — the authorized write path and the read/write helper for a management screen (see "Management UI" below)
- **Named AI profiles** loaded from `packages.prompts` config — prompts select profile names, profiles resolve to provider/model in config
- **Tracked calls and effort** — every model call carries a prompt key: `trackedPromptCall(resolved)` turns a resolution into the argument of core's tracked client, and `ai: { effort }` sets the prompt's reasoning effort (`low` to `max`). Concepts: [AI runs](../../docs/content/ai-runs.md)
- **TTL cache** keyed by `(key, tenantId)`, invalidated on override save/delete

Stored overrides support partial fields, so applications can override only the template, profile, model, or AI params without forking the rest of a prompt.

## Generated surfaces

`PromptOverride` ships with generated REST routes, MCP tools, and CLI
commands closed (`api: false`, `cli: false`, `mcp: false`). Override rows are
authorization state for every scope, so write them only from server code
through `PromptOverrideService`, which asks an authorizer you bind to the
current caller before every write and fails closed:

```typescript
const service = new PromptOverrideService(overrides, (request) =>
  request.scopeType === 'tenant' && request.scopeId === session.tenantId &&
  session.permissions.has('prompts.manage'),
);
await service.setTemplateOverride(key, 'tenant', session.tenantId, 'New text.');
```

## Management UI

The package ships the settings screen so consuming apps do not each rebuild
it: `PromptSettingsService` (root export) produces the rows, and
`PromptSettingsPanel` (the `./svelte` subpath) renders them. The root export
stays Svelte-free, so a server-only consumer is unaffected; `svelte` is an
optional peer dependency.

### Consumer recipe

**1. Register the prompt in code** (see Quick start above), including
`editable` if you want tenants or the app-wide default to be overridable:

```typescript
definePrompt({
  key: 'projects.issue.incorporateFeedback',
  template: 'Rewrite the issue body incorporating this feedback: {feedback}',
  description: 'Rewrites an issue body from reviewer feedback.',
  editable: { template: true },
});
```

**2. Load the rows in your server load.** The load is where *your* permission
check lives — the package makes no authorization decision:

```typescript
// src/routes/settings/prompts/+page.server.ts
export async function load(event) {
  const auth = requirePermission(event, APP_PERMISSIONS.tenantAdmin);
  const settings = await PromptSettingsService.create({ db });
  return {
    tenantId: auth.tenantId,
    prompts: await settings.listPromptSettings({ tenantId: auth.tenantId }),
  };
}
```

`listPromptSettings()` returns one `PromptSettingsRow` per registered
key — the effective template for the requested tenant, the raw override text
at each scope (`appTemplate`/`tenantTemplate`), what reverting each scope
produces (`appDefaultTemplate`/`inheritedTemplate`), and `supplyingLevel`. The
row is structurally assignable to the panel's `PromptSettingsView`, so no
mapping step is needed.

**3. Render the panel:**

```svelte
<script lang="ts">
  import { PromptSettingsPanel } from '@happyvertical/smrt-prompts/svelte';
  let { data, form } = $props();
</script>

<PromptSettingsPanel
  prompts={data.prompts}
  contextKey={data.tenantId}
  formAction="?/savePrompt"
  message={form?.message}
  error={form?.error}
/>
```

The panel is presentational: it takes rows and callbacks, fetches nothing and
authorizes nothing. Each row renders the key, description, effective text, and
which level supplied it, plus a checkbox + text editor for the tenant scope
(and, when `showApp`/`appEditable` are set, the app scope). Unchecking the box
reverts that scope — the preview text next to it shows exactly what reverting
produces. Supply `onSave` instead of `formAction` to drive it from a client
handler.

**4. Wire the write with your own permission check.** `setPromptOverride()`
refuses any key without a definition and any field the definition's
`editable` config disallows, then delegates to `PromptOverrideService`, which
asks your authorizer and fails closed:

```typescript
export const actions = {
  savePrompt: async (event) => {
    const auth = requirePermission(event, APP_PERMISSIONS.tenantAdmin);
    const form = await event.request.formData();
    const settings = await PromptSettingsService.create(
      { db },
      {
        // Your decision, bound to this caller. Returning anything but `true` denies.
        authorize: (request) =>
          request.scopeType === 'tenant' && request.scopeId === auth.tenantId,
      },
    );

    try {
      await settings.setTenantPromptOverride(
        String(form.get('key') ?? ''),
        auth.tenantId,
        form.has('tenantOverride') ? String(form.get('tenantTemplate') ?? '') : null,
      );
    } catch (error) {
      if (error instanceof UnknownPromptKeyError) return fail(400, { error: 'Unknown prompt.' });
      if (error instanceof PromptFieldNotEditableError) return fail(400, { error: 'Not editable.' });
      if (error instanceof InvalidPromptScopeError) return fail(400, { error: 'Invalid scope.' });
      if (error instanceof PromptOverrideAuthorizationError) return fail(403, { error: 'Not permitted.' });
      throw error;
    }
    return { message: 'Prompt overrides saved.' };
  },
};
```

Constructing the service **without** an `authorize` option makes it
read-only: every write then fails closed with
`PromptOverrideAuthorizationError`. That is the right shape for a load
function.

### What the consumer still owns

- the route, its navigation entry, and the page shell;
- the permission check on both the load and the action;
- the `authorize` callback (this package never decides who may write);
- resolving the session's `tenantId` — a tenant id from the URL or a form
  field is a selector, not authorization;
- registering prompts with `definePrompt()` at startup.

### Prompt keys are persisted identifiers

Overrides are stored keyed by the exact `key` string and resolved by that
string at runtime. **Renaming a key orphans every existing override**,
silently reverting all tenants to the registry default — the change looks
harmless in a diff and shows up as prompt text mysteriously resetting. Treat a
key as immutable once shipped. A rename needs a data migration that rewrites
`_smrt_prompt_overrides.key`, not an edit.

## Documentation

- See [`AGENTS.md`](./AGENTS.md) for package-internal patterns
- See [`docs/content/standards.md`](../../docs/content/standards.md) for monorepo conventions
- See related: [`@happyvertical/smrt-languages`](../languages) (mirrors this package for language strings), [`@happyvertical/smrt-features`](../features) (feature flags — same management-UI treatment, #3052)

## Developer prompt arena

`PromptArenaService` runs one current resolved template and one edited draft
through a host-registered **in-process application operation**. It is opt-in:
construct it with `enabled: true` only on a development deployment and enable
`packages.prompts.allowScopedOverrides` in configuration. Keep one instance per
host database. There are no generated arena HTTP, CLI or MCP endpoints.

The [server integration example](examples/arena-host.ts) shows registration,
fixtures, input validation, request-local authorization and handler adapters.
The host authenticates requests, establishes the active tenant, protects writes
against CSRF, and bounds request bodies. Actor/tenant values come from the host
session; never accept them from request JSON. Every operation calls the host
`authorize` function and fails closed; reads and writes also enforce the active
tenant and the experiment's tenant. App/global scope is explicit `null`, never
an omitted tenant filter. Promotion additionally passes through the existing
`PromptSettingsService` authorizer and editable-template guard.

The registered runner validates JSON input, then invokes the **same application
method** used by ordinary traffic with the supplied tracked AI client. That
method resolves its prompt normally. The arena opens a scoped override per
variant and injects a client with one fixed host provider configuration and the
baseline resolved model/parameters/effort. Tracking binds the supplied provider
configuration or client directly so both variants use the intended comparison
provider regardless of tier routing. An arena using the configured default
continues to use that default. Model options (including tool/schema options, when needed) must live in
the prompt's AI params: the injected client replaces call-site options with
this snapshot, preserving only cancellation signals. A supplied `label` fills in
provider or model attribution when the comparison client lacks that information.
An answering model reported by the provider takes precedence for usage.
Runners must await their model calls and use the injected client; detached
work, job queues and runners that secretly call another client are unsupported.
The two variants receive independent copies of equivalent JSON input. The host
runner is trusted server code and must not embed template identity in outputs.

Each pair retains its exact original JSON input, and each input/variant gets
its own service-owned tracked run. Usage is read through
core's public `listAiUsage` with that exact run id and explicit tenant; another
experiment or ordinary call with the same prompt/model/hash never enters the
scoreboard. An execution failure is visible and an incomplete pair cannot be
judged. Blind responses expose only opaque pair ids, sides A/B and output text;
run ids, usage ids and current/draft identities are revealed only after judgement.
`results()` returns an empty array until every completed pair has been judged:
per-variant token totals could otherwise reveal identity from output length.
After judging it reports wins, judged-pair count, win rate, summed usage duration,
tokens and estimated USD cost per variant, with an explicit uncosted-call count.
Ties count as judged pairs and award neither variant a win. Promotion requires
a strict winner by wins and can target the app or the experiment's tenant.

Judging uses core's current `recordAiEvaluation` API (the successor to
`recordAiUsageOutcome`), targeting each exact run with the metric
`prompt-arena.preference`. Both evaluations commit on the same transaction
executor. Duplicate/concurrent votes replay the first decision; conflicting
votes return 409. A failed second write rolls back the first and permits retry.
The service requires a **root connection outside caller-owned transactions**.
It refuses SDK transaction handles, registered transaction handles and active
framework transactions that share an embedded root connection. Hosts using
opaque transaction wrappers must never supply those wrappers to the arena.

Experiments, outputs, metrics snapshots and idempotency are **process-local**.
Restarting the host loses them; persisted usage/evaluations remain. This first
release is a single-process developer tool: it provides no shared sessions,
retention policy or cross-worker routing. Hosts should restrict fixture size and
restart/discard the service when finished. Transcript replay, job runners,
model-setting variants and more than two variants are deferred.

## Matching REST, MCP and UI adapters

`createPromptArenaTransports()` exports real host-mountable Request handlers and
MCP registrations over one typed operation dispatcher. The
[server integration example](examples/arena-host.ts) returns `{ api, registerMcp }`.
Mount the six handlers at host-owned routes, for example:

| Handler | Method and example route | Parameters |
|---|---|---|
| `api.list` | `GET /api/prompt-arena/list` | none |
| `api.execute` | `POST /api/prompt-arena/execute` | JSON `{ key, draft, inputs }` |
| `api.read` | `GET /api/prompt-arena/read?id=...` | query `id` |
| `api.judge` | `POST /api/prompt-arena/judge` | JSON `{ id, pairId, decision: 'A' \| 'B' \| 'tie' }` |
| `api.results` | `GET /api/prompt-arena/results?id=...` | query `id` |
| `api.promote` | `POST /api/prompt-arena/promote` | JSON `{ id, scopeType: 'app' \| 'tenant' }` |

At host MCP startup call `registerMcp(mcpServer)` with core's `SmrtMCPServer`
(or an adapter implementing its existing `addTool(tool, handler)` interface).
It registers `prompt_arena_list`, `prompt_arena_execute`, `prompt_arena_read`,
`prompt_arena_judge`, `prompt_arena_results` and `prompt_arena_promote`, with the
same parameter schemas and the same service instance as REST. For a SvelteKit
route, exporting `const POST = ({ request }) => host.api.execute(request)`
mounts the execute adapter; GET handlers mount the same way. Neither surface
opens generated CRUD access to prompt-override authorization state.

The dispatcher obtains actor and tenant from `currentCaller()`, then invokes
its mandatory host-bound `assertOperationPermission()` before calling the arena
service. UI actions call the REST adapters; they share the exact same host
permission gate as MCP. For a host using `smrt-users`, bind its real operation
guard to the request-local authenticated session and permission catalog:

```typescript
import { assertOperationPermission } from '@happyvertical/smrt-users';

// Inside createArenaHost options. The host registers the prompt_arena actions
// in its permission catalog; smrt-users normalizes list/read to the read slug.
assertOperationPermission: ({ operation, caller }) =>
  assertOperationPermission({
    db,
    collection: 'prompt_arena',
    action: operation,
    userId: caller.actorId,
    tenantId: caller.tenantId,
    catalog: hostPermissionCatalog,
    permissionSet: currentSession().permissions,
    allowSystemContextBypass: false,
    allowSuperAdminBypass: false,
  }),
```

The host owns authentication, tenant context, route URLs, CSRF protection and
MCP session setup. Operation parameters cannot supply actor/tenant/provider
configuration: unknown properties, invalid enums and malformed input fail
closed. Request bodies are bounded; REST responses use `Cache-Control: no-store`.
The original arena authorizer and the independent override-write authorizer
remain mandatory. The judgement operation returns only the updated experiment;
fetching its scoreboard invokes the separate results permission.

The optional `PromptArenaPanel` from `@happyvertical/smrt-prompts/svelte` stays
presentational. The [browser integration example](examples/arena-ui.svelte)
shows callbacks using `fetch()` against the six REST adapters: execute posts an
experiment, judge posts the decision then gets results, and promote posts the
winning scope. `runners` comes from the list API via an authenticated host load.
Pass a stable user/tenant `contextKey` so the panel clears old drafts and results
and ignores responses from the previous context. The host chooses promotion
buttons; server authorization applies independently to every surface.
The panel reads `prompts.arena.*` messages from the host's i18n context
and falls back to its registered English defaults. Use
`@happyvertical/smrt-prompts/i18n/catalog` to include the shipped English and
Spanish Arena messages in the host's application catalog. The host supplies
prompt templates, fixture labels, and model output.
