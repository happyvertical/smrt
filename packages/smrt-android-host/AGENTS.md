# @happyvertical/smrt-android-host

Packages a `smrt-desktop` app as an Android app that works on its own: the
same server, run by Node inside the app, behind a WebView. Nothing is
reimplemented for the phone. Decision record:
[ADR 0005](../../docs/adr/0005-standalone-android-host.md).

## Layout

- `bin/`, `lib/`: the build tool (plain ESM, no build step).
  `lib/payload.mjs` turns a `smrt desktop bundle` output into the packaged
  server; `lib/build.mjs` adds Node, the native bridge and Gradle.
- `lib/launch.mjs`: ships **inside** the app and runs before its server.
- `lib/computer/`: "connect to my computer". Also ships inside the app, as one
  file that `lib/computer-bundle.mjs` makes (esbuild, `platform: 'node'`: `ws`
  gives other platforms a stub that throws). Apart from the packaged server.
- `project/`: the Gradle project, copied to the output folder for each build.
  Never build in place from an installed package.

## Rules

- **The server runs in its own process** (`ServerService`, `:server`). Node
  starts once per process and the app's server exits its process on a fatal
  error. The activity shows a retry screen after three failures.
  `ServerService` ends a start that is not ready in 90 seconds.
- **A covered app soon loses its network.** `HostActivity.onPause` makes
  `ServerService` a foreground "short service" (about three minutes) so a browser
  sign-in or a reply can finish. Anything longer needs another design, not
  another service type.
- **The session cookie stays in the server's process or the WebView.** Saving a
  file runs in `ServerService`, so nothing else can own the port meanwhile.
- **Readiness comes from inside.** Any app on the phone can listen on a
  loopback port and answer a health check, and the first page carries the launch
  secret. `launch.mjs` writes `run/ready` only when this process's own server
  listens on the assigned port and is healthy. Never replace that with a probe
  from outside, and never log the sign-in address.
- **Paths are canonical and inside `<data dir>/smrt`** (mode 0700, created by
  the host). It is exported as `SMRT_APP_PRIVATE_ROOT`, the custody boundary of
  `smrt-app-runtime` and `@happyvertical/sql`. Android's own `files/` is
  group-writable and is refused.
- **Server versions are unpacked beside each other** (`server/<content hash>`),
  flushed, then renamed into place. Data lives in `data/` and `state/`; an
  update never touches them.
- **No native addons.** `stagePayload` leaves out packages that hold native code
  and declare (`os`) that they do not support Android, and refuses any other
  native file. Android has no LibSQL; databases use `node:sqlite`.
- **The published package is not the checkout.** Only `bin` entries keep their
  executable bit, so never execute another packaged file directly.
- **A page crash must not end the app**: keep `onRenderProcessGone`.
- Only the exact `http://127.0.0.1:<port>` origin opens in the WebView.
- Node comes from a community build pinned in `lib/node-pins.mjs`, for test
  builds only. The tool builds debug APKs only until SMRT has its own.

- **Two modes, two of everything.** `NodeService` and `HostActivity` are shared;
  `ServerService` runs this phone's app and `ComputerService` the link to a
  computer. Each service has its own process, and `ComputerActivity` has one too,
  because Android separates WebView storage by process. Computer mode never reads
  or writes `<data dir>/smrt`.
- **Only the computer ends a pairing**: a 401 with `X-Smrt-Phone-Pairing: none`
  over a connection whose key was checked. Never clear it on any other failure.
- **The proxy has one destination.** Never add a way to name another, pass the
  credential, the launch secret or the control secret to a page, or drop the
  added content policy. An offline event stream is cut, not answered: a status
  would end it for good.
- Wrap a pinned socket in `Connection` (`dial.mjs`) before Node's HTTP client
  gets it. Recent Node drops a new socket that has unread TLS session tickets.
- `Place` is read and written in the main process only.
- Text is in `values` and `values-es`; Node reports codes, never text.

## Validation

```bash
pnpm test                       # build tool, launcher, and computer mode
                                # against the real desktop listener and relay
pnpm test:packed                # build an APK from the packed files (needs SDK, NDK)
cd project && ./gradlew :app:testDebugUnitTest :app:assembleDebug   # host alone
```

The storage, restart, page and file behaviour needs a device: package a real
app and use it.
