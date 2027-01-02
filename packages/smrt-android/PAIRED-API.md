# Calling a desktop API from a packaged Android client

Use this option when the installed app supplies the UI and each person signs
in separately on a paired desktop. The desktop admits the device and checks
the person's application session independently. The device credential stays
in native storage. This path gives the phone no desktop owner session.

## Enable the routes

Add `pairedApi` to an [existing packaged client](README.md#build-a-packaged-client)
with a configured execution target. On the desktop, set `bundledRoutes` to
the same exact paths on the [phone listener](https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/README.md#phone-access).
The app implements and authorizes each route. For example, the following
routes could handle a sign-in challenge, a session check and a note submission.

```json
{
  "pairedApi": {
    "routes": ["/api/mobile/login", "/api/mobile/session", "/api/mobile/notes"]
  }
}
```

Use 1–64 paths under `/api/mobile/`. Omit query strings and the reserved
`/api/mobile/pair` endpoint. The desktop reserves the mobile namespace for
the bundled protocol when configured this way. Check existing mobile clients
before enabling it.

The `computer` option and the `paired` build flag refer to the separate
desktop page viewer. API access alone adds no camera or barcode scanner.
Check `available()` for API access in the active
packaged main frame. Hosted pages, frames and paired browser pages have no
access. Use a fresh one-use ticket from the intended desktop. Direct LAN
and private network endpoints are supported. Relay-only tickets are refused.

## Pair and sign in

```ts
import { connectNativeDevice, type NativeMessagePort } from '@happyvertical/smrt-android/media';
import { createPairedApi } from '@happyvertical/smrt-android/paired';

const host = window as Window & { smrtNative?: NativeMessagePort };
const device = connectNativeDevice(host.smrtNative);
const api = createPairedApi(device.request);
if (!await api.available()) throw new Error('Paired API unavailable');

const pairing = await api.pair(scannedTicket, 'Study tablet');
const login = await api.request(pairing, '/api/mobile/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(signInProof),
});
if (!login.ok) throw new Error('Sign-in failed');
const session = await validateAppSession(login, pairing.pin);
const result = await api.request(pairing, '/api/mobile/session', {
  headers: { Authorization: `Bearer ${session.accessToken}` },
});
```

Here `scannedTicket`, `signInProof` and `validateAppSession` come from the
application. Android checks the desktop key against the ticket before
redemption. The desktop verifies the ticket. Store the returned `pairingId`
and `pin` together. They identify the native pairing across restart.
Authenticate separately for each account and tenant. Keep the resulting
app bearer private to that session and desktop. Never forward credentials
from a cloud session or another desktop.

## Handle retries and revocation

- `request` accepts a relative mobile route, optionally with a query, and
  returns a `Response`. Allowed methods are GET, HEAD, POST, PUT, PATCH and
  DELETE. Allowed headers are Accept, Authorization (Bearer), Content-Type
  and Idempotency-Key. Request bodies accept a string or Blob. Each direction
  is limited to 4 MiB. Redirects are blocked.
- A 401 with `X-Smrt-Phone-Pairing: none` means the pairing is gone. Remove
  its handle, clear application access and ask for a new pairing. An ordinary
  401 requires a fresh application sign-in. Keep the device paired.
- Pass an abort signal as the third argument to `pair` or in the `request`
  options. Cancellation or a lost response leaves the outcome of a sent
  mutation uncertain. Bind pending work to its original desktop, principal,
  tenant and destination. Recheck them before retrying with the same
  idempotency key. The server must deduplicate.
- Call `await api.forget(pairing)` to remove the local device credential.
  Revoke the device at the desktop separately. Preserve pending work for
  its original owner. Call `device.close()` when disposing the client.

## Verify the transport locally

After building `smrt-android` and `smrt-desktop`, run the following from
`packages/smrt-android` with Node 26, JDK 21 and the Android SDK.

```sh
sh project/gradlew -p project -PpairedDesktopTest :app:testDebugUnitTest --tests '*PairedDesktopTest'
```

This JVM test connects the built client and Kotlin transport to the desktop
listener over loopback HTTPS. It exercises a mismatched desktop key, login,
a lost write acknowledgement and device revocation. An in-memory store and
a message pipe stand in for Android Keystore and the WebView.
