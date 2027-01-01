# Native media uploads

The Android shell can send a durable media file from the app's private store
using a resumable multipart protocol. Android schedules the transfer independently
of the WebView. The app decides whether to offer uploads and which server accepts
them. The engine and loopback tests were adapted from [SMRT PR #6667][port] by
Will Griffin.

## Enable uploads

Configure media capture or file picking and native authentication, then opt
into uploads in `smrt-android.json`. These are the upload-related fields.

```json
{
  "auth": {
    "upload": {
      "scope": "evidence.upload",
      "origin": "https://api.example.test"
    }
  },
  "uploads": {
    "scope": "evidence.upload",
    "createUrl": "https://api.example.test/uploads",
    "statusUrl": "https://api.example.test/uploads/{uploadId}",
    "signPartsUrl": "https://api.example.test/uploads/{uploadId}/parts",
    "commitUrl": "https://api.example.test/uploads/{uploadId}/commit",
    "abortUrl": "https://api.example.test/uploads/{uploadId}/abort"
  }
}
```

The trusted token endpoint must return the required `scope`, an `audience`
equal to the exact configured HTTPS origin, and a stable opaque `upload_owner`
for the granted account and any active tenant. A missing owner leaves uploads
unavailable. The queue stays private to that owner and packaged configuration.
After reauthorization as the same owner, call `uploads.resume` to retry
records that needed sign-in. A different owner receives a separate queue.
The scheduler retries when the server is still verifying a committed
upload at the end of a polling window.

## Offline capture

A [packaged client](README.md#build-a-packaged-client) can capture before
it has an upload grant. Save the file ID and a stable capture ID with the
local draft. Keep drafts separate from disposable read caches. When a
file has no owner, its first enqueue requires native confirmation of the
destination under the current account. Changing users, tenants or servers
does not transfer ownership. A trusted document must check
[`auth.status` and its upload binding](NATIVE-SESSION-RELEASE.md#authorization)
before enqueue or resume and recheck it after a grant change, sign-out or
page navigation. Require the original owner and destination before retrying.
Signing in to the cloud browser alone never starts the queue.

Use the same capture ID when the device misses an acknowledgement. The
server must deduplicate that ID within the authorized destination and
account so retries produce one submission.

### Adding a client to a standalone installation

On the first upgrade keep the native sign-in settings and the serialized
upload protocol unchanged, including the order of any custom fields. With
the original account and tenant authorized, call `auth.status`, then
`uploads.list` from the trusted page. Android moves that owner's previous
queue into the new destination. Capture IDs, server upload IDs and part
progress survive. Only files referenced by matching upload records can
recover their grant this way. A sign-in alone cannot adopt other local files.

Call `uploads.resume` to continue transfers. Old scheduled jobs cannot start
the recovered queue. If interrupted, open the same destination with the same
owner and list again. Restore the original settings with a higher-version
build if they changed before recovery. Keep application data intact.
Conflicting or unreadable records remain private on disk and never replace
newer work.

## Call from the app

Use the capability from the trusted main frame with an opaque `fileId`
obtained from the native media store. Use a stable `captureId` to deduplicate
a submit or retry. Native code reads file size, MIME type, and modification
time from the store. It streams a bounded buffer while hashing and sending
each part.

| Method | Input | Result |
| --- | --- | --- |
| `uploads.enqueue` | `{ fileId, captureId?, capturedAt? }` | `{ upload }` |
| `uploads.list` | `{}` | `{ uploads }`, including progress snapshots |
| `uploads.resume` | `{}` | `null`, schedule unfinished jobs for this session |
| `uploads.retry` | `{ id }` | `null`, try the named nonterminal or failed upload |
| `uploads.cancel` | `{ id }` | `null`, persist cancellation and request server abort when available |
| `uploads.remove` | `{ id }` | `null`, forget a terminal queue record |

Poll `uploads.list` while showing progress. A fully transferred file can
remain in `verifying` until the server confirms it. Removing an upload
record leaves the durable media file in the app's store.

## Server protocol

Each authenticated API operation stays on the configured origin. The
presigned `PUT` goes directly to the storage service and carries only the
storage request's headers and part bytes. Native code strips bearer and
cookie headers from the signed request and rejects redirects.

| Call | Request | Response |
| --- | --- | --- |
| `POST createUrl` | `{ captureId, sha256, sizeBytes, contentType, fileName, capturedAt? }` | `{ upload: { uploadId, partSize, status } }` |
| `GET statusUrl` | | `{ upload: { status }, receivedParts: number[] }` |
| `POST signPartsUrl` | `{ parts: [{ partNumber, sha256 }] }` | `{ expiresInSeconds?, parts: [{ partNumber, url, headers? }] }` |
| `PUT` signed URL | Part bytes | 2xx |
| `POST commitUrl` | `{}` | `{ upload: { status } }` |
| `POST abortUrl` | `{}` | 2xx |

Use one-based part numbers and lower-case SHA-256 hex. `createUrl` must
return the same upload for the same active capture and file. When a server
marks an attempt permanently failed, `retry` relies on create to open a
fresh attempt. The client uses the server's received-part list when
resuming. Optional `createFields` adds fixed app-owned request metadata.
Optional `statuses` maps server words to `uploading`, `verifying`,
`complete`, and `failed`. The defaults are those names with `aborted`
also treated as a failure. Expire abandoned server uploads, including
when a network failure prevents an abort from reaching the server.

## Android lifecycle

Android 14 and later use a user-initiated data transfer job. Android 10–13
use a foreground data-sync service. Enqueue and resume while the app is
visible so the system can schedule the transfer. Open the app to continue
after reboot or when the system leaves a transfer paused. The OS may hide
the upload notification if the app lacks notification permission. The
bridge never prompts for that permission.

The JVM regression suite exercises the upload engine, persistent queue,
scope and URL policy, and loopback server protocol with JDK 21.

```bash
pnpm exec vitest run test/uploads.test.mjs
```

[port]: https://github.com/happyvertical/smrt/pull/6667
