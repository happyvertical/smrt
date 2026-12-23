# Upgrading for input hardening

This release tightens what several packages accept and what they return in
errors. Check each item that applies to your application.

## Tenancy `excludePaths`

In the Express and SvelteKit adapters, only `*` (any run of characters,
including `/`) and `?` (exactly one character) are special. Every other
character is literal and the whole path must match. Replace any pattern that
relied on regular-expression syntax such as `(a|b)`, `.*` or `\d+` with one or
more `*` / `?` patterns.

## Testing an inference endpoint needs `inference.customize`

The `testConnection` and `testCandidate` actions of the inference settings page
now require the same permission as saving.

Apps generated from the SvelteKit template import these actions from
`@happyvertical/smrt-template-sveltekit/host/settings`. Raise that dependency to
the release that carries this change; a `^0.x` range does not move to a new
minor version by itself.

If you copied the actions into your app, add the refusal to both
`testConnection` and `testCandidate`, using the same helper your save actions
use:

```diff
     testConnection: async ({ request, locals }) => {
       const session = requireSettingsSession(locals);
+      const refusal = customizeRefusal(session);
+      if (refusal) return refusal;
       const input = await readPayload<Payload<'testConnection'>>(request);

     testCandidate: async ({ request, locals }) => {
       const session = requireSettingsSession(locals);
+      const refusal = customizeRefusal(session);
+      if (refusal) return refusal;
       const candidate = await readPayload<Payload<'testCandidate'>>(request);
```

If you copied the settings page too, offer the two test controls only to people
who may edit:

```diff
-    onTestConnection={(request) => probe('testConnection', request)}
+    onTestConnection={data.canEdit ? (request) => probe('testConnection', request) : undefined}
-    onTestCandidate={(candidate) => probe('testCandidate', candidate)}
+    onTestCandidate={data.canEdit ? (candidate) => probe('testCandidate', candidate) : undefined}
```

## Length limits

| Value | Limit |
| --- | --- |
| Email address (users, sales lead intake) | 254 characters |
| Inference `baseUrl` (preferences, bindings, candidates, probes) | 2,048 characters |
| OIDC issuer (configured or advertised) | 2,048 characters |
| OIDC discovery and key-set responses | 1 MiB |

A longer value is refused. Check stored values and provider configuration before
upgrading.

## Chat stream errors

For an unexpected failure, chat clients now receive a generic message and a
`requestId`, both in the streamed `error` event and in the JSON 500 response.
The original error is written to the server log under that `requestId`.

Show the generic message, or your own, and keep the `requestId` for support.
Do not match on the previous error text. `ChatStreamError` messages and the
`ai_unavailable` response are unchanged.

## `normalizeCustomActionFailure` import path

`@happyvertical/smrt-core/generators/custom-action` no longer exports it. Import
it from `@happyvertical/smrt-core` or `@happyvertical/smrt-core/generators`.
