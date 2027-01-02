# Connect a packaged client to a selected HTTPS server

Keep the installed UI and its [Cloud configuration](README.md#build-a-packaged-client).
Add the following option to `smrt-android.json` for installations chosen at
runtime. Existing builds without this option keep their current behavior.

```json
{
  "serverApi": {
    "product": "journal",
    "apiVersion": 1,
    "requiredCapabilities": ["notes"],
    "routes": ["/api/mobile/login", "/api/mobile/session", "/api/mobile/notes"]
  }
}
```

Declare 1–64 exact API paths. Omit queries, the pairing path and the discovery
path. Only the trusted packaged main frame can use this bridge. Its WebView
keeps its original network and navigation restrictions. Android sends
`Origin: https://appassets.androidplatform.net` on native requests. Allow that
exact origin on the server. Check authorization on every operation.

## Discover and confirm

Expose `GET /api/mobile/connection` over HTTPS without authentication.
Return HTTP 200 and at most 64 KiB of JSON with an application JSON media type.

```json
{
  "product": "journal",
  "apiVersion": 1,
  "serverId": "north",
  "capabilities": ["notes"]
}
```

Use 1–256 printable ASCII characters excluding spaces for each product,
server and capability identifier. Give each installation a distinct stable ID.
A public ID detects replacements under normal HTTPS trust. It cannot prove
ownership if a server copies an ID.

```ts
import { connectNativeDevice, type NativeMessagePort } from '@happyvertical/smrt-android/media';
import { createServerApi } from '@happyvertical/smrt-android/server';
import { createShellServerDiscovery } from '@happyvertical/smrt-web';

const host = window as Window & { smrtNative?: NativeMessagePort };
const device = connectNativeDevice(host.smrtNative);
const servers = createServerApi(device.request);
if (!await servers.available()) throw new Error('Server selection unavailable');
const discovery = createShellServerDiscovery({
  product: 'journal', apiVersion: 1, requiredCapabilities: ['notes'],
  fetchFn: servers.discoveryFetch,
});
const pin = await discovery.probe(userEnteredOrigin);
const handle = await servers.confirm(pin);
```

`discoveryFetch` only transports the public metadata check. Android asks the
user to approve the canonical origin and installation, rechecks the document
and stores the binding privately. Persist the returned handle together with
the exact connection choice. Its `installation` is the public ID. Its
`serverId` is an opaque Android reference. A new confirmation at the same
origin replaces the previous handle. Reuse the saved handle on restart.
Discovery of another installation at that origin revokes the handle. Even
if the original server returns, confirm it again and sign in afresh.

## Authenticate the person

Register this HTTPS choice as `target: 'cloud'` in
[`createShellConnections`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-web/agents/application-data.md#shell-connections).
Give each installation, account and tenant combination its own stable choice
ID. The app supplies its own sign-in flow and validates the returned session.
Use the selector's `authorize(choice, signal)` callback for sign-in.

```ts
const saved = await app.loadServerForChoice(choice.id);
if (!saved || saved.installation !== choice.installation) return;
const { origin, installation } = saved;
await discovery.verify({ origin, installation }, signal);
const proof = await app.signInProofFor(choice, saved, signal);
const response = await servers.request(saved, '/api/mobile/login', {
  method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(proof),
});
signal.throwIfAborted();
if (!response.ok) return;
return app.verifyAndAdmit(choice, saved, response, signal);
```

The app checks the server's authenticated principal and current tenant
membership against the choice before admitting the session. Keep the
application bearer in memory or protected storage bound to that exact
origin, installation, account and tenant. Android verifies the saved handle
and current descriptor before sending each operation. It does not select
a bearer for you. Never reuse one from another connection.

Use [`createNativeAuth`](NATIVE-SESSION-RELEASE.md) for the fixed Cloud
origin and [`createPairedApi`](PAIRED-API.md) for a desktop ticket.
Each has its own login. Route by the explicit saved choice. For example,
these are the other two session checks in the same packaged app.

```ts
import { createNativeAuth } from '@happyvertical/smrt-android/auth';
import { createPairedApi, type DesktopPairing } from '@happyvertical/smrt-android/paired';

const cloud = createNativeAuth(device.request);
const paired = createPairedApi(device.request);

// These functions receive an account or pairing verified for that choice.
function checkCloud(expectedOwner: string, signal: AbortSignal) {
  return cloud.createFetch({ baseOrigin: fixedCloudOrigin, expectedOwner })(
    '/api/mobile/session', { signal },
  );
}
function checkDesktop(pairing: DesktopPairing, token: string, signal: AbortSignal) {
  return paired.request(pairing, '/api/mobile/session', {
    headers: { Authorization: `Bearer ${token}` }, signal,
  });
}
```

A hosted browser session, device pairing or confirmed server alone provides
no user authority. Validate the response for the selected account and tenant.

## Switch and recover

Mount [`createShellOutbox`](https://github.com/happyvertical/smrt/blob/main/packages/smrt-web/agents/offline-outbox.md#trusted-shell-drafts)
for each active owner and stable destination. Have the app verify the
full scope for each local read and recheck live authority before delivery.
Use the original handle and captured owner throughout each request.

```ts
// Inside the outbox transport, bound to the current owner and saved handle.
const grant = await app.currentGrantFor(bound, saved, signal);
if (!grant || sessions.owner !== owner || !sessions.matches(bound)) {
  return { status: 'rejected', reason: 'auth_required' };
}
const reply = await servers.request(saved, '/api/mobile/notes', {
  method: 'POST', signal,
  headers: {
    Authorization: `Bearer ${grant.token}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': command.idempotencyKey,
  },
  body: JSON.stringify(command.payload),
});
signal.throwIfAborted();
return app.verifyReceipt(reply, command.idempotencyKey);
```

- Register `owner.onDispose(() => outbox.dispose())`. Cancel other outstanding
  requests on owner disposal. A sent write can still commit. Deduplicate on
  the server using the original submission key and authenticated scope.
- Keep attachments and drafts private to the original owner and installation.
  On `server_unavailable`, keep the failed connection selected offline.
  Show the failure and retry explicitly. Never switch to another server
  or a writable local copy.
- A 401 requires a fresh login. On `server_identity_mismatch`, stop delivery,
  clear the stale grant and require explicit confirmation and fresh sign-in.
  Call `await servers.forget(handle)` to remove local approval. Revoke the app
  session separately. Keep pending work when disconnecting or forgetting.
- Requests accept the same methods, headers and 4 MiB payload limits as
  [paired requests](PAIRED-API.md#handle-retries-and-revocation).
  Redirects are refused. Treat remote content as data. Call `device.close()`
  when disposing of the packaged client.
