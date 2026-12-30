# Connected bundled apps

Install the UI with the app. A saved connection selects a data authority for
that UI. The user can return to a product cloud, another HTTPS installation or a
paired desktop. Offline shows the selected destination with its current status.
The runtime has no local data authority or automatic replay.

## Server contract

Register `GET /api/mobile/connection` and return JSON such as:

```json
{
  "serverId": "a-persistent-id-for-this-installation",
  "product": "family-app",
  "apiVersion": 1,
  "capabilities": ["records", "capture"]
}
```

Keep `serverId` stable through restarts and unique to each independent
installation. Serve the document without an app session, including through the
device gate when the transport is paired desktop. The bundled runtime checks
the product, version, required capabilities and pinned identity before sending
an app credential or returning private data. A cloud configuration can include
a built-in `serverId`. A self-hosted configuration uses platform HTTPS trust and
pins the application identity on its first successful discovery. Use
`probeHost` to present the identity for confirmation before passing its ID to
`addHost`. Credentials and CORS for HTTPS use the
[SMRT mobile bearer handlers](../users/src/sveltekit/mobile-handlers.ts) and
the bundled app's exact WebView origin. The server and any native transport
must refuse redirects for API requests.

The app's registered sign-in endpoint issues the existing mobile bearer
session. Register `GET /api/mobile/session` to return
`MobileSessionBootstrap` and `DELETE /api/mobile/session` to revoke the
session. Return credential and session data with `Cache-Control: no-store`.
Every app operation must independently check the current session, actor,
tenant and resource grant. The connection document and a desktop pairing
each establish connection trust. App sessions establish person authority.
Use the [desktop phone access gate](../smrt-desktop/README.md#phone-access)
for pinned transport and explicitly approved bundled routes that preserve
the person's bearer and require the independent device credential. There
are no bundled route grants for generated CRUD. Register only application
operations with a host-owned authorization path.

For JSON routes, return an application JSON media type and an appropriate HTTP
status. For binary routes, `request` returns the `Response` so the app can
read the intended bytes and check their media type. Treat response fields as
data. Cache entries and private files belong to the full actor scope of the
response. Remove data from the visible view when the runtime clears its scope.
Use text rendering for labels and do not navigate the WebView to response URLs.

## Bundled application example

```typescript
import {
  CLOUD_CONNECTION_ID,
  createConnectedAppRuntime,
  createSecureTokenStore,
} from '@happyvertical/smrt-capacitor-app';

const runtime = await createConnectedAppRuntime({
  product: 'family-app',
  apiVersion: 1,
  requiredCapabilities: ['records'],
  cloud: { origin: 'https://cloud.example.test', serverId: 'family-app-prod' },
  store: createSecureTokenStore(),
  signInPath: '/api/mobile/auth/password/sign-in',
  operations: {
    record: { path: '/api/mobile/record', capability: 'records' },
    capture: {
      path: '/api/mobile/capture',
      method: 'POST',
      capability: 'capture',
      idempotent: true,
    },
  },
});

const stop = runtime.subscribe((snapshot) => renderConnection(snapshot));
if (runtime.snapshot().selectedId) await runtime.reconnect();
else await runtime.select(CLOUD_CONNECTION_ID);

// When the user confirms a self-hosted installation:
const preview = await runtime.probeHost('https://family.example.test');
await runtime.addHost('https://family.example.test', preview.serverId);
await runtime.signIn({ identifier, password });
const record = await runtime.invoke('record');

// Stop observing when the screen unmounts.
stop();
```

For desktop, supply a platform `ConnectedDesktopTransport`, then call
`addDesktop(ticket, deviceName)`. A descriptor is an opaque ID for native
Keystore-backed material. The native transport owns ticket verification through
pinned TLS, endpoint selection within the same pinned desktop including a relay
if supported, the device credential header, and removing the stored pairing.
A trusted gate answers revoked devices with HTTP 401 and
`X-Smrt-Phone-Pairing: none`. A 401 from an app session requires the person to
sign in again. A sleeping or unreachable desktop leaves the selection offline. A new pairing
can recover the saved destination when it authenticates the same desktop key
and installation ID. The person signs in again before retrying retained work.

`disconnect` drops the active selection and aborts its requests. `select`
restores a saved selection after discovery and a fresh session bootstrap.
`signOut` clears the selected app bearer locally and attempts server revocation.
`forget` erases saved access. Clear associated app-owned private files, cached
records and pending descriptors when the user forgets a connection. The
browser and native live-site shells can keep their existing configuration. The
connected runtime requires native secure storage, with an explicit memory-only
option for executable tests.

## Interrupted writes

The app may keep a `prepare` descriptor for a JSON write, or retain its own
private file reference, original `scope`, and `Idempotency-Key` for a binary
upload. Use a fresh unpredictable key for each logical mutation and preserve it
across attempts. Retrying a prepared descriptor keeps its operation, route,
actor, tenant, server, connection and key. For raw uploads, call
`request(operation, { body, contentType, scope, idempotencyKey })` with the
same captured scope and bytes. Always check the active scope again before
displaying data from a response stream.

Register an operation as `idempotent` only when the host performs the access
check and idempotency check for the current actor and tenant and commits the
receipt atomically with the authoritative mutation. For the same key and
payload, return the committed result. A reused key with different content
must fail. The app can explicitly retry after reconnecting and reauthorizing.
A broken response can mean the mutation committed, even when the phone saw an
offline error.

## Verification

The client contract tests use two independent origins with overlapping IDs
and an ambiguous write outcome, a selectable paired transport, and the public
secure-store interface. They exercise restart, actor and destination mismatch,
host replacement, unsafe redirects, malformed media, a switch during sign-in,
sleeping desktop, app-session loss and pairing revocation.

`pnpm --filter @happyvertical/smrt-capacitor-app exec vitest run src/__tests__/connections.test.ts`

The host owns records, sessions, grants and mutation receipts. The runtime
extends the existing bearer fetch and secure token store and owns only the
saved connection registry and selected app-bearer scope. The native paired
transport owns its device keys. SQL dialects are inapplicable to these
transport tests. Android installer and real host/pairing verification are
separate from the mocked transport checks.
