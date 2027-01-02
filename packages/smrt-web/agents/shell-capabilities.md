# Shell capabilities

Use `resolveShellCapabilities` in the client to select a combination for
one application. The native build supplies its own configuration, including
the actual assets, endpoints and device permissions. Pass the flags for
that exact build as the second argument at startup. Omit this argument
only to inspect an application's requested configuration.

```ts
import { resolveShellCapabilities } from '@happyvertical/smrt-web';

// A field notebook with an installed editor and isolated hosted sign-in.
// Its native package has no local backend or paired desktop.
const installed = {
  packagedUI: true, hostedUI: true, local: false,
  cloud: true, paired: false, offline: true,
};
const notebook = resolveShellCapabilities(
  { preset: 'offline-capable' },
  installed,
);

// A standalone editor using a cloud API, with no remote pages.
const editor = resolveShellCapabilities({
  preset: 'local-and-cloud',
  hostedUI: false,
});
```

| Preset | Installed UI | Hosted cloud UI | Backend choices | Offline drafts without a running backend |
| --- | --- | --- | --- | --- |
| `hosted` | No | Yes | Cloud | No |
| `offline-capable` | Yes | Yes | Cloud | Yes |
| `standalone` | Yes | No | Local | No |
| `local-and-cloud` | Yes | Yes | Local and cloud | No |
| `paired` | No | No | Paired desktop with its own isolated UI | No |

The resolver returns a frozen set of six booleans. Override any flag
alongside `preset`. A plan needs a UI and an execution target. The `cloud`
flag allows a cloud connection through an API. Displaying the hosted
cloud app also requires `hostedUI`. The `paired` flag includes an isolated
view of the application on the paired computer. A pairing API alone
cannot supply this capability. An installed client offering a paired
desktop and cloud APIs can therefore set `paired: true`, `cloud: true` and
`hostedUI: false`. Such a build rejects the `hosted` preset.

Local execution and offline drafts
require packaged UI. An unavailable feature, incomplete host offer or
unknown option throws a `TypeError`. Report mutually exclusive builds
separately, never as a union of all features across platforms.

`packagedUI` includes installed pages served by the local runtime.
`offline` additionally requires a client that works when the runtime is
absent or stopped. A standalone database works without internet even when
this flag is off. Browser read caching and ordinary web outboxes are
separate opt-ins.

Use the resolved choices to constrain [connections](application-data.md#shell-connections).
The host must still verify the active top-level document and the grant for
each device operation. Keep hosted and paired content isolated even when
`packagedUI` is true. Remote content never inherits credentials, native
files or the ability to resume a queue. Keep
[unpublished work](offline-outbox.md#trusted-shell-drafts) bound to its
original destination. Selecting both local and cloud leaves their tenants
and databases independent.
