# @happyvertical/smrt-desktop

Shared implementation for the [Windows](../smrt-windows/README.md),
[macOS](../smrt-macos/README.md) and [Linux](../smrt-linux/README.md) targets.
Apps choose their platform package. Build and bundle commands select it from
`--target` or the host when omitted. The three peers share this runtime. The bundler (`smrt desktop bundle`) writes the sidecar manifest; the Tauri
wrapper (`wrapper/`) reads it before launching the packaged executable. The
root and bundler use only Node built-ins; the optional `./launcher` entry needs
`@happyvertical/smrt-app-runtime` (a regular dependency).

Owner sign-in is app-runtime's loopback onboarding URL and `claimOwner()`, and
local MCP credentials are app-runtime's token store (`openLocalMcpTokenStore`);
this package does not duplicate either.

## Shell capabilities and local connections

At build time use the OS package to report the available surface. Pass its
plain capability record to the shared client. All six desktop targets open
the app's packaged UI through its local Node backend. A local app can also
offer independently authenticated cloud services.

```ts
import { capabilities } from '@happyvertical/smrt-linux';
import { resolveShellCapabilities } from '@happyvertical/smrt-web';

const available = capabilities('x86_64-unknown-linux-gnu').shell;
const local = resolveShellCapabilities({ preset: 'standalone' }, available);
const both = resolveShellCapabilities(
  { preset: 'local-and-cloud', hostedUI: false },
  available,
);
```

The second configuration permits a cloud service in the trusted packaged UI.
It grants no access, performs no replication and never promotes remote pages.
The only hosted window today is a separate [Apple silicon build](#cloud-window-apple-silicon-macos-14-or-later).
Use its `cloudWindowShell` offer with the hosted preset. Other targets return
`null` for that offer. The hosted page has no local execution privileges.
Desktop cannot yet launch a packaged UI without Node or act as a paired
phone. Serving a paired phone is a separate [host feature](#phone-access).
A local database works without Internet. The `offline` flag additionally
requires capture when the local backend cannot start.

After [local owner onboarding](../app-runtime/README.md#desktop-owner-link),
the **trusted server** can derive a connection for the signed-in tenant.
The local single-user path requires no cloud identity or tenant picker.

```ts
import { readDesktopConnection } from '@happyvertical/smrt-linux/host';

const admission = await readDesktopConnection({
  runtime, appId, sourceRoot, sessionToken, contract: 'v1',
});
```

Use the sidecar's app ID and source root, and the session token from the
authenticated local request. Never pass these options to a page. An absent
admission or a failed check must deny access. Bind a successful
`admission.connection` to the shared client's `createShellConnections`.
Repeat the server check in `authorize` for each selection and resume. Return
the fresh `scope` and `expiresAt` with `target: 'local'` and the local service.
Recheck the actor, tenant and operation in that service. Use `restore()` to
enter a sole local tenant and `signOut` to revoke the credential.

The connection ID follows the installation, principal and tenant across
restarts and new ports. A session renewal retains that ID and changes the
authorization handle. An unclaimed copy cannot impersonate the installation.
No origin URL, filesystem path or bearer belongs in the handle.

After building the desktop packages and `smrt-web`, run
`node scripts/verify-packed-shell.mjs` here for the [consumer example](scripts/testing/shell.mjs)
and an offline check of all six target contracts against a real SQLite owner.

## Generic example app

[`examples/generic-app`](examples/generic-app/README.md) is the first app
packaged with this package: a generic smrt app built from the repository's own
SvelteKit template with a placeholder identity (`Generic SMRT App`,
`invalid.example.generic-smrt-app`), used to prove the desktop path end to end
(first-run schema, the owner link, unsigned launch on each OS).

## Node 26 and adapter-node example

This [manifest](examples/node26-sidecar.json) describes a stock Node 26 sidecar
and a SvelteKit adapter-node build, in the layout `smrt desktop bundle` writes:
the sidecar is product-scoped (`<productId>-node`, never a bare `node`), the
app sits under `app/` in the resource directory, and `env` empties the
`NODE_OPTIONS` and `NODE_PATH` the wrapper would otherwise inherit from the
parent process. Mount the app-runtime health handler at `/api/_runtime/health`
and use the local runtime profile.

```json
{
  "version": 1,
  "executable": "smrt-notes-node",
  "args": ["app/build/index.js"],
  "healthRoute": "/api/_runtime/health",
  "dataDirectory": "runtime",
  "env": { "NODE_ENV": "production", "NODE_OPTIONS": "", "NODE_PATH": "" }
}
```

```ts
import { readFile } from 'node:fs/promises';
import { parseSidecarManifest } from '@happyvertical/smrt-desktop';

const sidecar = parseSidecarManifest(
  await readFile('node26-sidecar.json', 'utf8'),
);
```

## Version 1 fields

- `version` is the number `1`. The five fields `version`, `executable`,
  `args`, `healthRoute` and `dataDirectory` are required; `env` and
  `ownerClaimRoute` and `workingDirectory` are optional. Unknown fields and versions are errors. A
  future incompatible contract requires a new version.
- `executable` is the logical Tauri `externalBin` basename: exactly one
  portable segment with no `/`, such as `smrt-notes-node`. The launcher owns the
  `-<target-triple>` and `.exe` suffixes and resolves the file from the
  packaged `externalBin` mapping. It never searches `PATH`.
- `args` is an ordered array of literal strings. Empty arrays and empty strings
  are valid. NUL and unpaired UTF-16 surrogates are rejected. The supervisor
  passes the array directly as process arguments. The argument strings receive
  no shell expansion, token substitution, or path rewriting. Their
  interpretation belongs to the chosen executable.
- `workingDirectory: "app"` optionally runs from `resources/app`; absent keeps
  the resource root. Pair it with `args: ["build/index.js"]`.
- `healthRoute` is a path on the supervisor-selected loopback origin.
  It begins with one slash and can be `/` or have nonempty segments containing
  only ASCII letters, digits, periods, underscores, tildes, and hyphens.
  A trailing slash is allowed. Dot segments, URL origins, network-path
  references, backslashes, percent escapes, queries and fragments are invalid.
  The probe stays on the selected loopback origin and rejects redirects.
- `ownerClaimRoute` (optional) is the path on the supervisor-selected origin
  the wrapper opens its window on (origin plus this path, never an absolute
  URL). It follows exactly the `healthRoute` grammar and loopback rules. A
  smrt app declares app-runtime's `/api/_runtime/owner-link`
  (`createOwnerLinkHandler`), only for a request that carries the per-launch
  `?launch=<secret>` the wrapper adds (403 otherwise). With `autoClaim` (the
  generic app and the shell opt in) it creates the local owner on the first
  launch, signs the sole owner back in when the session cookie is lost, sets
  the cookie and redirects to `/`, so there is no owner form; without it, it
  redirects to the one-time `/setup?token=` page while the owner is unclaimed.
  The wrapper never sees or logs a token or session; the runtime owns both.
- `dataDirectory` is a portable path relative to Tauri's stable
  `app_local_data_dir` (the per-app, machine-local OS data root; see
  [Data root and roaming](#data-root-and-roaming)). The supervisor supplies its
  resolved absolute path to the local runtime as `SMRT_DATA_DIR`. The
  app-runtime retains ownership of directory custody.
- `env` (optional) is a JSON object of string names to string values added to
  the sidecar environment. Names match `[A-Za-z_][A-Za-z0-9_]*`, must be unique
  ignoring case, and must not be reserved. Values may not contain NUL or
  unpaired surrogates. The empty object is valid.

### Directory layering

Three locations are never conflated:

1. Executable lookup: the `executable` basename resolves through Tauri
   `externalBin`, with the target suffix added by the launcher.
2. App root: the packaged app/resource root is the sidecar's working
   directory, so relative `args` such as `app/build/index.js` resolve against it.
3. Data root: `dataDirectory` resolves under `app_local_data_dir`, outside the
   app root, so app updates never touch runtime data.

#### Data root and roaming

> **Decision D7 (owner-confirmed 2026-11-10).** The wrapper resolves the
> sidecar data directory (`SMRT_DATA_DIR`) and its own log
> (`<app_local_data_dir>/.desktop-wrapper/supervisor.log`) under Tauri's
> `app_local_data_dir` on every platform, the same root the installed-product
> contracts already use for private state, never Tauri's `app_data_dir` (the
> roaming `%APPDATA%` profile on Windows). Users get their data back through
> encrypted backups and restore (smrt#4668), not through a roaming profile.

Reason: the runtime keeps SQLite files, a writer lease and process state in the
data directory, and none of that may follow a user to another machine through a
roaming profile. On macOS (`~/Library/Application Support/<identifier>`) and
Linux (`${XDG_DATA_HOME:-~/.local/share}/<identifier>`) the local and roaming
roots are the same directory, so nothing moves there. Only Windows changes:
`%APPDATA%\<identifier>` becomes `%LOCALAPPDATA%\<identifier>`. No released
product exists yet, so there is no migration; a build that ran before this
change on Windows leaves its old directory behind in the roaming profile.

### Supervisor-supplied environment

`HOST`, `PORT`, `ORIGIN`, `SMRT_DATA_DIR`,
`SMRT_DESKTOP_OWNER_LINK_SECRET`, `SMRT_DESKTOP_KEYCHAIN`,
`SMRT_DESKTOP_APPLE_BRIDGE` and `SMRT_DESKTOP_HOST_CHANNEL` are exported as
`RESERVED_ENV_KEYS`. The
supervisor sets `HOST=127.0.0.1`, `PORT` to the selected port,
`ORIGIN=http://127.0.0.1:<port>`, `SMRT_DATA_DIR` to the absolute resolved data
directory and `SMRT_DESKTOP_OWNER_LINK_SECRET` to a fresh per-launch secret
(32 bytes from the OS random source as 64 lowercase hex characters, drawn on
every sidecar start, passed only in the sidecar's environment and in the
window's first URL as `?launch=`, never logged); the owner link route answers
403 without it. The wrapper also sets `SMRT_DESKTOP_KEYCHAIN=1` (no secret), which
makes the app runtime keep its vault key material and secrets master key in
the OS keychain-wrapped store (see `@happyvertical/smrt-app-runtime`
"Secrets master key"); `buildSidecarEnv` reserves the name but never sets it.
`SMRT_DESKTOP_HOST_CHANNEL` (no secret, set only by the wrapper) says that stdin
and stdout carry the [host channel](#idle-sleep-folder-picker-and-wrapper-exit). A manifest `env` naming any of them, in any
letter case, is rejected at parse time with a value-free diagnostic.
`buildSidecarEnv(manifest, { port, dataDirectory }, baseEnv)` composes the
final environment: it drops reserved names from `baseEnv` (case-insensitively),
layers the manifest `env`, then applies the reserved values last so they always
win (the secret only when the optional `ownerLinkSecret` is supplied; the Rust
wrapper always supplies one). `port` must be an integer from 1 to 65535 and `dataDirectory` a nonempty
absolute path (POSIX, `C:\`, or UNC form, checked lexically); otherwise it
throws a fixed diagnostic. Variables of `baseEnv` with value `undefined` are
omitted.

### Paths and JSON

Portable paths use forward-slash-separated nonempty segments, each starting
with an ASCII letter, digit, underscore or hyphen. Subsequent characters may
also include periods. Trailing periods and Windows device names (`CON`, `PRN`,
`AUX`, `NUL`, `COM0` through `COM9`, and `LPT0` through `LPT9`, including
extension forms) are rejected. The same lexical rules apply on each target.
`executable` is a single such segment; `dataDirectory` may have several.

The parser throws a fixed diagnostic on malformed JSON or invalid fields and
returns a typed snapshot on success; absent optional fields are omitted from it.
Duplicate JSON object keys at any depth, including inside `env` and compared
after unescaping, are rejected because `JSON.parse` would silently keep the
last one. Names such as `__proto__` are plain data and cannot alter prototypes.
The bundler serializes the snapshot to write the artifact, so consumers
receive one occurrence of each field. The manifest is trusted package content.
The bundler and supervisor enforce executable provenance and filesystem
containment, including symlink handling. Argument policies belong to the
packaging tool and runtime being launched.

## Versioning

Each artifact carries `version: 1`. A parser accepts a declared set of
versions; an unknown one is `unsupported_contract`. An incompatible change is a
new integer, never a silent reinterpretation. Optional additions within v1 are
not made: unknown fields are errors, so every addition is a version decision.
## Plugin launcher

`@happyvertical/smrt-desktop/launcher` (Node only) is the command an assistant
plugin runs to talk to the app's local MCP endpoint. `runLauncher(options)`
resolves with an exit code; set `process.exitCode` from it.

1. Reads the running app's `origin.json` from its state root with app-runtime's
   `readOriginFile` and requires exactly `http://127.0.0.1:<port>` (see the
   app-runtime README, "Origin file"). The file is written when the supervisor's
   `ORIGIN` is set, removed on a clean exit, and ignored when its `pid` is gone.
2. Probes `GET <origin><healthRoute>` over a literal `127.0.0.1` connection of
   its own (`node:http`, not `fetch`: an environment proxy never sees it; no
   redirects; 2xx required; 5 s).
3. Only then takes a token with app-runtime's
   `openLocalMcpTokenStore(...).issue({ holder: 'plugin-launcher:<productId>', scopes })`.
   A holder has one active token, so each launch rotates the previous one and
   two launchers of one product at the same time revoke each other. An app that
   sets `ownerTenant.slug` passes the same `ownerTenant` to the launcher.
4. Spawns the app's bundled Node (an absolute path, no `PATH`, no shell, inside
   `resourceRoot` after `realpath`) running the bundled `smrt-mcp-bridge` with
   `--env-prefix --mcp-path [--name --version]`, working directory
   `resourceRoot`, and an environment of exactly `<P>_SERVER_URL`, `<P>_TOKEN`
   and `<P>_CLI_CONFIG` (the null device). The token is never in argv, files or
   logs.
5. Forwards stdin to the bridge and its stdout and stderr back, with the token
   (even split across chunks) replaced by `[REDACTED]`. When stdin closes the
   bridge gets a grace period, then SIGTERM, then SIGKILL. The launcher exits
   with the bridge's status.

A failure writes one fixed line to stderr, `smrt-desktop-launcher: <code>: <text>`,
with no path, origin, token or provider message, and one exit code:

| Code | Exit | Meaning |
| --- | --- | --- |
| `origin_unavailable` | 10 | no origin file, or stale, or not exact loopback |
| `unhealthy` | 11 | the health route did not answer 2xx |
| `token_unavailable` | 12 | the token store refused or failed |
| `bridge_start_failed` | 13 | the bundled Node could not be started |
| `bridge_exited` | 14 | the bridge exited non-zero by itself |
| `invalid_options` | 15 | a malformed option, or a binary outside `resourceRoot` |

A signal ends the bridge and exits `128 + signal`. `appId`, `dataDirectory` and
`sourceRoot` must be the values the app itself runs with (they select the state
root and the token store). `issueToken` is a test seam, not for production use.

## Runtime bundler

`smrt desktop bundle` (or the target package's `runBundle(plan, seams)`)
turns a built smrt app into the runtime half of
a desktop bundle: a pinned Node binary for the Tauri `externalBin`, the
adapter-node build, a pruned production `node_modules`, the MCP bridge, the
two contract manifests above and a provenance report. It does not run the app
build (run `smrt app build` first), does not sign, and does not package; item
4 of epic #4663 (the packaging matrix) consumes its output.

```sh
smrt app build
smrt desktop bundle --app . --out dist/desktop/aarch64-apple-darwin \
  --target aarch64-apple-darwin --bridge dist/smrt-mcp-bridge.mjs
```

`--out` must not exist (or be empty) unless `--force`, and its parent must
exist. `--force` replaces only an empty directory or the output of an earlier
bundle run (the five names below with a `bundle-report.json` that parses); any
other directory, a symlink or a file is refused (`destination_exists`) and left
alone. Everything is built in a staging directory beside `--out` and published
by one `rename`; on any failure the staging directory is removed and `--out`
is untouched. Progress goes to stderr; with `--json` stdout carries only the
canonical report (or a failure document), so it pipes cleanly.

| Flag | Meaning |
| --- | --- |
| `--app <dir>` | application root with `package.json` and `pnpm-lock.yaml` (default `.`); a standalone app, not a workspace member |
| `--build <dir>` | adapter-node output inside `--app` (default `<app>/build`) |
| `--config <file>` | product configuration inside `--app` (default `<app>/smrt-desktop.json`) |
| `--target <triple>` | Rust triple (default: this machine); see Targets |
| `--out <dir>` | output directory (required) |
| `--bridge <file>` | the **pre-bundled** single-file MCP bridge (see Bridge) |
| `--product-id`, `--bundle-id`, `--display-name`, `--product-version`, `--channel` | product identity; flags win over the configuration; the version defaults to the app's `package.json`, the channel to `stable` |
| `--node-version`, `--node-archive`, `--node-cache` | exact pinned Node version (default: newest pinned 26.x), an offline archive (still checked against the pin), the download cache |
| `--require-verified-pins` | the release and signing path: refuse a Node pin whose provenance is not `gpg-verified` (`node_pin_unverified`, exit 4) before any work; without it an unverified pin only warns (see Node pin provenance) |
| `--features <a,b>` | feature groups to keep in addition to the configuration's defaults |
| `--max-size <MiB>` | installed-size budget; exceeding it exits 6 and publishes nothing, but still prints the report |
| `--measure` | start the bundle on this machine, from an empty data directory (the app creates its own schema on first start), and record installed size and cold start (host target only); this **runs the app's dependency code**, see Measuring runs the app |
| `--offline` | `pnpm install --offline` and no Node download (needs the pnpm store and the Node cache) |
| `--keep-sourcemaps`, `--force`, `--json` | keep `*.map`; replace an earlier bundle (or empty directory) at `--out`; JSON on stdout |

### Measuring runs the app

Everything the bundler does on the build host is inert (nothing is compiled
and no package script runs) **except `--measure`, which starts the bundled
sidecar**: the app's own code and every dependency it loads run as the build
user, with the build host's network and `HOME` (and the other location
variables of the child environment allowlist: `USERPROFILE`, `APPDATA`,
`XDG_*`, temp directories, and the proxy variables, which may embed
credentials) passed through, so the app can read what that user can read,
including `~/.npmrc`. `NODE_OPTIONS`, `NODE_PATH` and every other variable are
not passed. Only measure bundles of apps and locks you would run
anyway, preferably in a disposable build environment, and never measure a
bundle whose dependencies you have not reviewed.

Stopping the measured process is part of the guarantee that the bundle is
unchanged when it is signed. On POSIX the sidecar is started as a **process
group leader**; stopping it sends SIGTERM to the whole group and to every
descendant seen in the process table (including one started `detached`, which
is in another group), waits, then SIGKILLs what is left, and the bundle fails
(`measured_process_survived`, exit 5) if any process of the group or tree is
still running. The digests of `binaries/` and `resources/` are checked after
that. Because the sidecar leads its own session, Ctrl+C or SIGTERM of the CLI
does not reach it: while a measured child runs, the bundler also handles
`exit`, `SIGINT` and `SIGTERM` by SIGKILLing its group and descendants
synchronously, then exits `128 + signal` as before (the handlers are removed
once the child is stopped). Only SIGKILL of the CLI itself cannot be handled. Limits: a process that double-forks away and leaves the group is not
found; and **on Windows only the direct child is stopped and nothing is
verified** (a job object is a tracked follow-up), so do not measure untrusted
apps on Windows. The cross-target case is not measurable at all.

### Node pin provenance

The Node binary is trusted through the SHA-256 pins in
`src/bundler/node-pins.ts`. Each pinned version also has a provenance record:
`verification` (`gpg-verified` or `unverified`), the `SHASUMS256.txt` URL, the
retrieval time, the SHA-256 of the `SHASUMS256.txt` the hashes came from and,
for a verified pin, the primary-key fingerprints that signed it. Only
`scripts/update-node-pins.mjs`, run by a maintainer with `gpg` and the public
Node.js release keys from `https://github.com/nodejs/release-keys`, can write
`gpg-verified`; the header of the script lists the exact commands. A record
that says `gpg-verified` without fingerprints or digest counts as unverified,
and the repository tests fail on it.

**Node 26.12.1 is pinned and `gpg-verified` for all six supported targets.**
It is the default (the newest pinned Node 26 release); select it explicitly
with `nodeVersion: '26.12.1'` in the bundler API. Node 26.8.1 remains available
for existing callers, with its original `unverified` provenance:

- every bundle records the provenance it used in `bundle-report.json`
  (`node.pin`: `verification`, `source`, `retrieved`, `shasumsSha256`,
  `signerFingerprints`), and an unverified pin adds a `WARNING:` line to the
  warnings the CLI prints on stderr (and returns in `BundleResult.warnings`);
- `--require-verified-pins` (`requireVerifiedPins` in the API) refuses an
  unverified pin before any work: `node_pin_unverified`, exit 4. Use it for
  every bundle that will be released or signed. Packaging and signing (item 4)
  can also call `assertVerifiedNodePin(report)` on an existing report.

#### Standalone Node for a worker

If you already have a worker, replace direct imports of the internal bundler,
target table and pin data with `acquireNodeRuntime` from the worker's target
package. It needs no app manifest, installer, signing inputs or bundle seams.
For example, package the runtime for an existing report generator:

```js
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireNodeRuntime } from '@happyvertical/smrt-linux';

const { executable, license, target, version, provenance } = await acquireNodeRuntime({
  target: 'x86_64-unknown-linux-gnu',
  version: '26.12.1',
  outDir: join(await realpath('.'), 'report-worker-runtime'),
});
const acquisitionRecord = { target, version, ...provenance };
```

Choose a triple from the package's `supportedTargets`. Each of
`@happyvertical/smrt-linux`, `@happyvertical/smrt-macos` and
`@happyvertical/smrt-windows` accepts only its own targets. The call requires
a verified release pin, rechecks the distribution SHA-256 on every use and
checks the executable format and CPU. It publishes `node` (Windows
`node.exe`) and `LICENSE` together by directory rename. The returned paths are
absolute. Use an absent or empty output directory under an existing canonical
parent, separate from the cache. A nonempty destination is preserved.

Save `acquisitionRecord` in your application's audit log after the call
succeeds. The following evidence is identical for fresh downloads and verified
cache hits.

- `pin` identifies the release checksum list by source URL, retrieval time
  (`retrieved`), `shasumsSha256`, verification status (`gpg-verified`) and
  `signerFingerprints`.
- `distFile` and `archiveSha256` identify the verified distribution.
  `binarySha256` covers the executable as acquired, before your own signing.
- `licenseSource.distFile` and `licenseSource.archiveSha256` identify the
  archive containing `LICENSE`. They match the distribution on Linux and
  macOS. On Windows the distribution is a bare executable and the license
  source is the corresponding Linux archive.

Record any later signing, notarization and final artifact digest separately.
The platform writes only the executable and license into the output directory.

Pass an absolute `cacheDir` to override the desktop bundle cache. With
`offline: true`, a missing file fails with `offline_cache_miss`. An invalid
cached digest removes that entry and fails with `cache_tampered`. For Windows,
cache both `<version>/win-<arch>-node.exe` and
`<version>/node-v<version>-linux-<arch>.tar.gz`, with `arch` set to `x64` or
`arm64`. The bare EXE contains no license file. The standalone operation reads
only `LICENSE` from the separately verified archive of the same release and CPU.

Copy [the report worker fixture](examples/standalone-node.mjs) into a consumer
with all three target packages installed. Run
`node standalone-node.mjs --check-only` to exercise refusals without a network
or cache. Run `node standalone-node.mjs ./cache` to populate all six targets
and compare acquisition evidence with offline results. Add `--offline` for
cache-only use. The fixture checks archive and executable hashes, both Windows
license sources and license contents, then removes its temporary outputs.
After building the packages, maintainers can run
`node scripts/verify-packed-inference.mjs --check-node-online` from this package
to run the same checks on isolated tarball installs with an empty cache.

#### Build-only archive transfer

`createBundleSeams({ nodeArchiveTransfer })` lets a build tool provide an
archive transfer for an online cache miss. The transfer receives a fixed HTTPS
URL, the committed SHA-256, the 128 MiB ceiling, a deadline, a strict
no-redirect policy, and an attempt-specific private staging directory. It
must enforce those transport restrictions and write the archive to the
requested relative path. The bundler checks the staged bytes independently, places
the file at the usual cache path atomically, and removes the staging
directory, including any failed transfer state. It then reads the cache via
the same bounded, no-follow file descriptor as an offline build and extracts
from the exact bytes it verified. Cache hits, local archives, and offline
misses skip the transfer.

The installed CLI lazily uses `downloadVerifiedFile` from the aligned
`@happyvertical/files/download` SDK entrypoint. The pin-update script measures
the exact archive lengths under the existing size ceiling and records them
only after matching the release digest (use `--dist-dir` for local copies).
The CLI supplies the generated length, SHA-256, deadline and strict redirect
policy. Existing signature provenance and the independently checked SHA-256
remain authoritative. The desktop package root and bundler retain their
built-ins-only dependency boundary. SDK 0.124.3 and 0.124.4 publish the same
transfer implementation; the repository-wide 0.124.4 pin is tracked separately
in [#6359](https://github.com/happyvertical/smrt/pull/6359).

### Output

```
<out>/
  binaries/<productId>-node-<triple>[.exe]   Tauri externalBin (tauri-build requires the triple suffix)
  resources/                                 Tauri resource root and the sidecar's working directory
    package-executables.sha256               optional list of package programs and their SHA-256 digests (macOS and Linux)
    sidecar-manifest.json                    v1; executable "<productId>-node", args ["app/build/index.js"]
    app/package.json                         {name, version, private, type: "module"}
    app/build/**                             adapter-node output
    app/node_modules/**                      hoisted production dependencies, pruned
    bridge/smrt-mcp-bridge.mjs               the bridge, byte for byte as supplied
    licenses/node-LICENSE                    Node's LICENSE (macOS and Linux archives)
  tauri.bundle.json                          {"bundle": {"externalBin": ["binaries/<productId>-node"], "resources": {"resources/": "./"}}}
  bundle-files.sha256                        "<sha256>  <path>" for every file under binaries/ and resources/
  bundle-report.json                         provenance and verification record (not a resource)
```

The bundler records executable files from the pruned production dependencies
only if they are verified native programs or scripts with a shebang. It hashes
this list as a resource in `bundle-files.sha256`. Both the unsigned builder and
release staging restore mode `0755` only for matching package helpers and the
Node sidecar. Other resources retain mode `0644`. Older bundles without this
list keep their existing behavior and must be rebuilt to include helpers.
When the unsigned macOS app passes through artifact storage, the signing job
verifies each helper's bytes again in the app and restores its mode before
importing the certificate. It never runs a helper.

The three top-level files are written after `--measure`'s start, never before:
the started app runs from the bundle and must not be able to change them. The
report records the hash of `tauri.bundle.json` (`files.tauriBundleSha256`), and
a measured start that leaves anything in the output root, or changes a file
under `binaries/` or `resources/`, fails the bundle
(`bundle_changed_while_measuring`).

`smrt desktop build` (below) merges `tauri.bundle.json` into the packaged
wrapper's Tauri configuration and builds with `tauri build --target <the same
triple>`; to do it by hand, merge it and build. The sidecar manifest always carries
`NODE_ENV=production`, empty `NODE_OPTIONS` and `NODE_PATH` (the wrapper passes
the parent environment through), `SMRT_APP_ID=<productId>` (the app runtime
otherwise reads `package.json` from its working directory, which is the
resource root and holds none) and `SMRT_APP_SHELL_NAME=<displayName>` (the app
shell shows it in the header and on Home instead of its placeholder). The
build overlay's `productName` also becomes the main window's title. Because the sidecar is named per product, a
`.deb` or `.rpm` never installs `/usr/bin/node`.

### Product configuration (`smrt-desktop.json`)

One strict-JSON file at the app root (closed schema; unknown or repeated keys
and out-of-grammar values are errors, and no error echoes a value):

```json
{
  "version": 1,
  "productId": "smrt-start",
  "bundleId": "com.happyvertical.smrt-start",
  "displayName": "SMRT Start",
  "bridge": { "envPrefix": "SMRT_START", "mcpPath": "/mcp" },
  "sidecar": { "healthRoute": "/api/_runtime/health", "dataDirectory": "runtime" },
  "features": { "default": ["ai-anthropic"], "custom": {} },
  "exclude": [],
  "maxSizeMB": 350,
  "workerBundle": false,
  "shellPackages": [],
  "nativeExceptions": [],
  "requiredNativePackages": {},
  "acknowledgedDynamicImports": [
    { "from": "@happyvertical/ai", "specifier": "openai" },
    { "from": "@happyvertical/ai", "specifier": "@google/genai" },
    { "from": "@happyvertical/sql", "specifier": "@duckdb/node-api" },
    { "from": "@happyvertical/smrt-core", "specifier": "tsx" },
    { "from": "@happyvertical/smrt-core", "specifier": "oxc-transform" }
  ]
}
```

`icons`, `updaterPublicKey` and `updaterEndpoint` are owner inputs for
`smrt desktop build` (see "Building an installer"). `icons` lists up to eight
app-relative `.png`, `.ico` or `.icns` paths. `updaterPublicKey` is the
base64 public half of the Tauri updater key. The runtime bundler validates
these fields when present and leaves installer settings to the builder.

`accent`, `accentDark` and `manual` configure the app shell. `accent` is one
`#rrggbb` colour for primary buttons, links, focus rings, the selected nav item
and the attention count; `accentDark` is an optional dark-mode variant (it needs
`accent`). The bundler sets `SMRT_APP_SHELL_ACCENT` and
`SMRT_APP_SHELL_ACCENT_DARK` for the sidecar; the shell keeps its neutral
backgrounds, surfaces, text and borders and ignores a colour that cannot meet
text contrast in its mode. `theme` configures the product defaults, for example
`"theme": { "preset": "native", "palette": "blue", "scheme": "system", "density": "comfortable", "windowMaterial": "auto" }`.
Presets: `smrt`, `material`, `studio`, `glass`, `happyvertical`, `native`;
palettes: `blue`, `violet`, `teal`, `green`, `orange`, `rose`, `charcoal-gold`; schemes:
`system`, `light`, `dark`. Owner appearance preferences take precedence.
The bundler writes `SMRT_APP_SHELL_THEME`, `SMRT_APP_SHELL_THEME_PALETTE`,
`SMRT_APP_SHELL_THEME_SCHEME`, `SMRT_APP_SHELL_THEME_DENSITY`, and
`SMRT_DESKTOP_WINDOW_MATERIAL` into the
sidecar manifest. The legacy `"theme": "glass"` shorthand still parses.
`windowMaterial` defaults to `none`; options are `none`, `auto`, `vibrancy`,
`mica`, `acrylic`. The native wrapper receives the same preference in its
build overlay. See the wrapper README for platform and distribution limits.

`manual` is an app-relative directory of Markdown chapters (one `.md` file per
chapter) that is the product's Help; list its files in `runtimeFiles` so they
ship. The bundler sets `SMRT_APP_SHELL_MANUAL_DIR` relative to the sidecar's
working directory. A product with no `manual` has no Help.

`relay` is the relay phone access may use, for a product that has one:

```json
"relay": { "url": "wss://relay.example/", "caFile": "certs/relay-ca.crt" }
```

`url` is `wss://` only, in serialized form and ending in `/`, with no
credentials, query or fragment. `caFile` is optional, for a relay signed by a
private CA: an app-relative `.crt` or `.cer` file also listed in
`runtimeFiles` (a `.pem` name is refused by the secret deny-list). The bundler
sets `SMRT_APP_SHELL_RELAY_URL` and `SMRT_APP_SHELL_RELAY_CA_FILE` for the
sidecar; the app shell offers the relay only to an account that includes it.
With no `relay`, the bundle sets neither.

`vault` is the relay for vault backup, for a product that has one:

```json
"vault": { "url": "https://vault.example" }
```

`url` is an `https://` origin (`http://` on `localhost`, `127.0.0.1` or `[::1]`
only) with no path, query, fragment or credentials; the bundle keeps its
normalized origin. There is no CA file setting. The bundler sets
`SMRT_APP_SHELL_VAULT_URL` for the sidecar; the app shell offers the vault only
when the product also installs its account host and the account includes it.
With no `vault`, the bundle does not set it.

`serviceAccount` is the hosted service where an owner may connect this computer
with a one-time code, for a product that has one:

```json
"serviceAccount": {
  "origin": "https://service.example",
  "entitlementKeys": {
    "key-1": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n"
  }
}
```

`origin` follows the rule of `vault.url`. `entitlementKeys` holds 1 to 8 public
Ed25519 keys (SPKI PEM) by key id: they sign what a plan includes. The bundler
sets `SMRT_APP_SHELL_SERVICE_ACCOUNT` for the sidecar. The app then is the
vault's account host itself, so a product installs none. Without the field
nothing about a hosted service is shown; with it, nothing is sent until the
owner enters a code. Backup also needs `vault`, and phone access away from home
`relay`: their addresses come from here, not from the service.

`sidecar.args` (default `["app/build/index.js"]`; see below), `sidecar.ownerClaimRoute`,
`exclude` (extra package patterns to drop), `nativeExceptions`
(`{path, reason}` globs from the bundle's `resources` folder, such as
`app/node_modules/x/lib/x*.node`; a matching foreign native is **deleted**, never
shipped, and recorded in the report), and `maxSizeMB` (MiB) are optional.

Use `requiredNativePackages` to declare the prebuilt Node addons the product
loads on a particular desktop target. Each key is a supported target triple.
Each value lists up to 19 exact npm install names, including scoped names.

```json
"requiredNativePackages": {
  "aarch64-pc-windows-gnullvm": ["@example/win32-arm64"]
}
```

Install the required binding as a top-level production dependency or platform
optional dependency. The bundle must retain at least one verified `.node`
addon within that package's top-level directory. An addon in another package
or a differently targeted addon deleted by `nativeExceptions` does not satisfy
this check. If the bundle lacks the binding, it fails at `natives`
(`required_native_package_missing`, exit 5) and lists the target and missing
package names. Use this setting for packages the product actually needs on the
target. Other unresolved optional imports remain in the import scan report.

`sidecar.args` is what the wrapper passes to the bundled Node binary, so it ships
to every end user. Node flags are an **allowlist**, not a denylist (Node has too
many options that load code or change trust, such as `--conditions`/`-C`,
`--security-revert`, `--insecure-http-parser`, `--experimental-config-file` and
`--env-file-if-exists`, and a release adds more): the only flag accepted is
`--max-old-space-size=<MiB>` (10 to 999999, spelled exactly like that, at most
once, before the script), the V8 heap ceiling. Anything else beginning with `-`
(including abbreviations, the `--flag value` form, `-C`, `--` and
`--node-options=...`) fails with `config_invalid_field`. The first argument that
is not a flag is the entry script (a portable relative path ending in `.js`,
`.mjs` or `.cjs`); after it come only plain values (portable paths or digits)
for the script, never flags. To allow another Node flag, add it to
`SIDECAR_NODE_FLAG_ALLOWLIST` with a reason. This guards the product
configuration; the sidecar manifest parser the wrapper uses accepts any valid
text arguments, so the wrapper must treat `sidecar-manifest.json` as trusted
build output.

### Targets

| Triple | Node distribution | pnpm filter | Native check |
| --- | --- | --- | --- |
| `aarch64-apple-darwin`, `x86_64-apple-darwin` | `node-vX-darwin-{arm64,x64}.tar.gz` | `--os darwin --cpu {arm64,x64}` | Mach-O (thin or fat with the target slice) |
| `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu` | `node-vX-linux-{x64,arm64}.tar.gz` | `--os linux --cpu … --libc glibc` | ELF64 LE, machine, glibc (musl is refused) |
| `x86_64-pc-windows-gnu`, `aarch64-pc-windows-gnullvm` | `win-{x64,arm64}/node.exe` | `--os win32 --cpu {x64,arm64}` | PE32+, machine |

Not supported: musl, `universal-apple-darwin` (Node ships no universal
binary), 32-bit anything, and MSVC (see "Windows and MinGW").
Cross bundling works: the install is
`--frozen-lockfile --prod --ignore-scripts --ignore-pnpmfile` with
`--os/--cpu/--libc`, `--config.node-linker=hoisted` and
`--config.pm-on-fail=ignore`, and natives come from prebuilt optional
packages. pnpm applies `--libc` only on Linux, so on another host the bundler
itself drops optional packages declared for musl. No package script, no pnpm hook and no other pnpm version runs on the
build host, and nothing is compiled there; the only code that runs is the host's
own pnpm and, with `--measure`, the bundled app.

### What the install takes from the app

The install runs in a staging directory that gets files from the app, not the
app's directory itself:

- `package.json` without `scripts`, `packageManager` and `devEngines`. The
  last two make pnpm 10 and 11 download and run another pnpm than the host's;
  the report's `host.pnpm` is the version probed from a bare directory, so
  it is the pnpm that really ran, and a differing `packageManager` only warns.
- `pnpm-lock.yaml`, `patches/` and a `pnpm-workspace.yaml`: the app's own
  (verbatim, hash recorded) after the key allowlist below, or a generated
  `packages: []` when the app has none. A workspace file is always present
  because pnpm looks for one in the install directory and then in every parent
  directory; staging sits beside `--out`, normally inside the app and often
  inside a monorepo, so without it an ancestor's `pnpm-workspace.yaml`
  (`overrides`, `catalog`, `pnpmfile`, `configDependencies`) would apply. The
  version probe runs in a sibling directory with the same stop file and a bare
  `package.json`, so an ancestor's `packageManager` cannot switch the probed
  pnpm either. (`--ignore-workspace` is not used: it also stops pnpm reading
  the directory's own `overrides`, `catalog` and `patchedDependencies`, and
  the frozen install then fails with a lockfile config mismatch.) Nothing of an
  ancestor's `package.json` or `.npmrc` reaches the install: the staged
  `package.json` is the nearest project manifest, and only the filtered
  `.npmrc` below is staged.
- `.npmrc` **filtered**: only `registry=`, `@scope:registry=` (an `https` URL
  without credentials and without `${...}`; plain `http` is accepted only for
  `localhost`, `127.0.0.1` and `[::1]`, and a plain-http registry on any other
  host fails the bundle with `unsafe_install_config`) and the booleans `auto-install-peers`,
  `dedupe-peer-dependents`, `exclude-links-from-lockfile` and
  `strict-peer-dependencies` are staged; the SHA-256 of what was staged is
  `inputs.npmrcSha256`. Every other line is dropped with a count in the
  warnings. **Credentials are not read from the app**: for a private
  registry, put the `_authToken` line (a literal token; a line containing
  `${...}` is dropped, never staged, and the child environment is an
  allowlist) in the build user's own `~/.npmrc`, which pnpm reads.

**Trust model for `pnpm-workspace.yaml`.** The app author supplies this file
and is trusted for dependency resolution only, not for pnpm's own behaviour.
pnpm 10 and 11 honour many more settings from it than the lockfile needs
(`storeDir`, `virtualStoreDir`, `modulesDir`, `lockfileDir`, `cacheDir`,
`stateDir`, `strictSsl`, `registries`, `ca`, `proxy`, ... and the code-loading
`pnpmfile`, `globalPnpmfile`, `configDependencies`), and the command line flags
the bundler passes do not override them. So the file is checked against a
**top-level key allowlist** by a small line scanner (no YAML parser): the
allowed keys are `packages`, `overrides`, `catalog`, `catalogs`,
`patchedDependencies`, `packageExtensions`, `peerDependencyRules`,
`allowedDeprecatedVersions`, `supportedArchitectures`, `onlyBuiltDependencies`, `allowBuilds`,
`neverBuiltDependencies`, `ignoredBuiltDependencies`, `autoInstallPeers`,
`dedupePeerDependents`, `excludeLinksFromLockfile` and
`strictPeerDependencies` (camelCase only; a kebab-case spelling is not on the
list and is refused). Any other key fails the bundle, as does anything that
makes the top-level keys hard to read statically: a second YAML document, a
flow-mapping or sequence root, an indented root, a tab, an anchor, alias, tag or
merge key, a quoted key, a duplicate key, a backslash. The indented content
under an allowed key is not interpreted, except that a non-registry specifier
(`link:`, `file:`, `portal:`, `workspace:`, git or `http(s)://`) under
`overrides`, `catalog` or `catalogs`, and a `..` or absolute path under
`packages` or `patchedDependencies`, are refused.

A `pnpmfile` or `global-pnpmfile` line in `.npmrc`, a `pnpmfile`,
`globalPnpmfile` or `configDependencies` setting under the `pnpm` field of
`package.json`, or any workspace-file problem above fails the bundle before
anything is installed (`unsafe_install_config`, exit 3). The error lists only
setting or key names and fixed labels, never values. `--ignore-pnpmfile` is
passed as well, so a `.pnpmfile.cjs` or a hook in the build user's global pnpm
configuration is not loaded either.

The build-step audit recognizes the published `@sentry/cli@2.58.6`
`node ./scripts/install.js` postinstall as unnecessary for importing its
JavaScript API. This lets a bundled SvelteKit server load the Sentry SDK when
its server entrypoint also re-exports the Vite plugin. The postinstall
remains disabled. Run release and source map uploads during the app build.
Additional lifecycle hooks and node-gyp requirements still go through the
regular build-step audit.

### Features and the size budget

A production closure of a real app is mostly packages a desktop product does
not use. Segmentation **removes** packages, never adds: a package goes when
every path from the app's direct dependencies to it passes through a disabled
root (or an `exclude` entry). Missing optional peers are permitted, including
packages also listed in `dependencies`, only when the same package is declared
in `peerDependencies` with `peerDependenciesMeta[name].optional: true`. Present
optional peers remain graph edges; the import scan still rejects unresolved
runtime imports. The catalog:

| Feature | Removes unless enabled |
| --- | --- |
| `toolchain` (cannot be enabled) | `vite`, `rolldown`, `esbuild`, `lightningcss*`, `typescript`, `tsx`, `oxc-*`, `@oxc-parser/*`, `@oxc-transform/*`, `@oxc-resolver/*`, `@oxc-minify/*`, `@oxc-project/types`, `@types/*`, platform packages of these |
| `google-apis` | `googleapis`, `googleapis-common` |
| `duckdb` | `@duckdb/*` |
| `browser` | `@happyvertical/spider`, crawler and browser automation SDKs |
| `documents` | `@happyvertical/documents`, Kreuzberg and document parsers |
| `local-ml` | transformer, WebLLM and ONNX runtimes |
| `vector-sqlite` | `sqlite-vss*` |
| `images` | `@happyvertical/images`, `sharp`, `@img/*`, `@resvg/*`, `@mediapipe/*`, `jimp`, `@jimp/*`, `satori` |
| `ai-providers` = `ai-anthropic` + `ai-openai` + `ai-google` | `@anthropic-ai/sdk`, `openai`, `@google/genai` |
| `ocr`, `pdf` | `@happyvertical/ocr`, `@gutenye/ocr-models`, `tesseract.js*`, `onnxruntime-*`; `@happyvertical/pdf`, `@happyvertical/ocr` (its loader, no engines), `pdfjs-dist` |

`@oxc-project/runtime` is deliberately **not** in the toolchain: compiled smrt
models import its decorator helpers at run time. A product may add features
under `features.custom`.

Removing a package is only safe if nothing that stays loads it, so the bundler
follows the module graph from the sidecar entry script (relative paths,
package `exports` with the `node`/`import`/`require`/`module-sync`/`default`
conditions and `*` patterns, `main`, `#imports`) and checks every removed
package it meets:

- imported at **load time** (a chain of `import`, `export … from` and top-level
  `require` from the entry): the sidecar would crash at start, so the bundle
  fails (`removed_package_imported`, exit 5), and no setting excuses it;
- imported **lazily** (`import()`, a `require` inside a function, or any file
  only reachable that way, which includes every SvelteKit route module):
  the bundle fails (`dynamic_import_unacknowledged`) until the product lists
  `{from, specifier}` in `acknowledgedDynamicImports`, which the report
  records, so the owner confirms the lazy path is not on the desktop path.
  A first-party package (installed under `@happyvertical/`) can declare its own
  intentional on-demand loads in its `package.json`, for example
  `"smrtDesktop": { "lazyImports": ["sharp", "@happyvertical/images"] }`
  (`@happyvertical/smrt-images` does). A lazy load of a removed package that
  the importing package declares needs no product entry; the report still
  lists it under acknowledged imports. A declaration in any other package is
  ignored, a load-time import is never accepted, and every other lazy load
  still fails with `dynamic_import_unacknowledged` (exit 5).

The same walk also checks that the files the sidecar loads are still there.
A **relative** import (`./x.js`, `../lib`) whose target does not exist in the
pruned bundle, whether pruning removed it or the package never shipped it,
fails the bundle (`relative_import_missing`, exit 5), in the application build
as well as in kept packages. It has the same two tiers: a load-time one is a
crash at start, and a lazy one (or one the lexer cannot tell from a guarded
`try { require('./x') } catch {}`) can be listed in
`acknowledgedDynamicImports` with its `{from, specifier}`, which the report
records. A relative `.node` specifier is left to the native check. A bare
import that resolves to nothing installed (typically an optional dependency)
is not a failure; it is counted in the report (`importScan.unresolvedBareImports`,
with `filesReached`, `loadTimeFiles`, `nonLiteralImports` and `unscannedFiles`)
and adds one warning.

Files that nothing loads (for example `@sveltejs/kit`'s Vite plugin, which
imports `vite`) are not findings. The scan is a heuristic over a hand-written
lexer: it cannot see `import(variable)` (counted in
`importScan.nonLiteralImports` and as a warning), `readFileSync` of a computed
path, or an import of a package that is only reached that way.

**A bundle built without `--measure` has no runtime check.** Nothing starts the
sidecar: the scan above is static, and only a start on this machine (host
target only) shows that the bundle really runs. Cross-target bundles can never
be measured here, so run the product's own smoke test on the target before you
ship one. Even with `--measure`, only the health route is exercised, not every
route or feature.

File pruning inside kept packages removes `*.map`, `*.d.ts`, `*.ts`, docs
(except `LICENSE*`, `NOTICE*`, `COPYING*`), tests and examples at a package
root unless `main`/`exports`/`bin` points into them, tooling config, static
libraries and prebuilds for other platforms. Pruning never removes a file that
a reached module refers to: before pruning, the same walk runs over the
unpruned install tree and the targets of relative imports of any kind, plus
literal `new URL('./x', import.meta.url)`, `join(__dirname, 'a', 'b')` and
`readFileSync('./x')` paths that exist, are kept together with the directories
that hold them (a removed package or a foreign-platform native directory is
still removed). A reference to a **directory** keeps that directory and those
on the way, not what is inside it: `resolve(__dirname, '..')`,
`new URL('./', import.meta.url)` or `readdirSync('./')` name a package root, and
its tests, docs, types and fixtures (a fixture `key.pem` included) are still
pruned. Only an explicit asset directory, a literal ending in `/` that names a
directory (`new URL('./assets/', import.meta.url)`), keeps its whole contents.
Paths built at run time are invisible to this. A secret deny-list (`.env*`,
`.npmrc`, `*.pem`, `*.key`, `.git`, `.smrt`, `*.sqlite*`, …) **fails** the
bundle wherever it matches, and the application build is scanned for private
keys and common token shapes (GitHub, Anthropic, OpenAI `sk-`/`sk-proj-`, Google
`AIza`, npm `npm_`, Stripe `sk_live_`/`rk_live_`, Slack and AWS access keys). The installed size is the sum of every file
under `binaries/` and `resources/`; above 400 MiB without a `maxSizeMB` the
bundler warns.

### Determinism

Identical inputs (lockfile, configuration, Node pin, pnpm version, build tree,
bridge file) give a byte-identical `binaries/`, `resources/`,
`bundle-files.sha256` and `bundle-report.json`. The report has no timestamp or
absolute path. `host` and `measurements` can vary by machine. Old v1 reports
can also carry a machine-specific compressed worker size. Every modification time is `SOURCE_DATE_EPOCH` (default 1980-01-01).
File lists are sorted by UTF-16 code unit order whatever the OS. The report
schema is closed (`parseBundleReport` rejects unknown keys, duplicates,
unsorted lists and bad hashes). The build output itself is only as
deterministic as the app build; its hash is recorded, not rebuilt.

### Exit codes

| Exit | Category | Examples |
| --- | --- | --- |
| 0 | ok | bundle published, every check green |
| 1 | `internal` | a bug; the message never carries a path or a secret |
| 2 | `usage` | bad flag, unsupported target, unpinned Node version, `--measure` for a cross target |
| 3 | `invalid_input` | missing app files, bad configuration, a non-registry dependency, a pnpmfile, config dependency or a `pnpm-workspace.yaml` key outside the allowlist, no `--bridge`, `--out` not empty |
| 4 | `provenance` | Node checksum mismatch, redirect or HTTP error from nodejs.org, lockfile drift, integrity failure, an unverified Node pin under `--require-verified-pins` |
| 5 | `verification` | wrong-architecture native, symlink, secret, removed package imported, a process left running after `--measure`, a relative import whose target is not in the bundle, install script, `gypfile` or `binding.gyp` without a prebuilt addon for the target, manifests that do not round-trip |
| 6 | `budget` | `--max-size` exceeded |
| 7 | `child_failed` | pnpm failed, the measured start did not answer its health route |
| 8 | `io` | a file operation failed |

`bundleExitCode(error)` is the single mapping; errors carry a closed `code`, a
`stage`, and bundle-relative `subjects`, never an absolute path or file
content.

### Bridge

The bridge must be a single self-contained file that imports only Node
built-ins (`node:` or bare names); the bundler verifies that, hashes it,
copies it unchanged and records its hash. Without `--bridge` it fails with
`bridge_missing`.

`@happyvertical/smrt-app-cli` ships that file, built from its
`smrt-mcp-bridge` bin entry, as the `./mcp-bridge` export. Add the package to
the app's `dependencies` and pass its path:

```sh
--bridge node_modules/@happyvertical/smrt-app-cli/dist/bin/smrt-mcp-bridge.mjs
```

Releases up to 0.72.0 do not ship it. With one of those, produce the file
yourself and commit it, with `esbuild --bundle --platform=node --format=esm`
over `@happyvertical/smrt-app-cli/dist/bin/smrt-mcp-bridge.js` and a
`--banner:js` that defines `require` from `node:module`'s `createRequire`.

### App-owned worker builds

Compile workers with the application and include them in its adapter-node
output or declared runtime files. Exercise worker startup, fallback and
app-specific operations in the product's smoke tests.

The optional `shellPackages` array in `smrt-desktop.json` names up to 32
distinct packages offered by the product. Each must be a direct production
dependency installed at the top level and retained after feature segmentation.
The sidecar receives their comma-separated names in `SMRT_APP_SHELL_PACKAGES`.
An absent or empty list omits this variable. This works with an app-owned
worker without installing a separate shell package.

`"workerBundle": true` opts into the `worker_bundle` stage between pruning and
the import scan. Exactly one retained direct production dependency must export
`./worker-bundle-recipe` and ship `dist/engine/app-worker.js`. The stage loads
that recipe, checks it imports only Node built-ins and runs
it with the CLI's pinned esbuild. This executes trusted package code on the
build host. The recipe must support `workerBundlePackages` when the product
offers packages. It reads their manifests from the staged tree and builds
their modules alongside the worker in one split build.

The stage verifies the manifest's schema, versions, input digest, file hashes
and offered packages before publication. Every package must name modules
inside the bundle. The import scan treats the worker entry as a load-time
root and scans every chunk, attributing lazy imports using esbuild's metafile.
The 32 MiB ceiling includes the manifest. The report's `workerBundle` records
the path, file count, bytes, gzip bytes, digest and esbuild version. The
sidecar receives `SMRT_APP_SHELL_WORKER=auto` only when this stage runs.

### Threat model and closing tests

| # | Threat | Mitigation | Closing tests |
| --- | --- | --- | --- |
| B1 | Node binary provenance: tampered download, redirect, poisoned cache, wrong version or architecture, a pin that was never checked against the release signature | committed SHA-256 pins (produced by `scripts/update-node-pins.mjs`), constant HTTPS URL, redirects refused, size caps, hash on every use including cache hits; per-pin provenance recorded in the report, a loud warning for an unverified pin and a hard refusal under `--require-verified-pins` | `fails the suite when a pin says gpg-verified without its evidence`; `keeps the unverified pins to the one known, tracked entry`; `refuses the release and signing path while the pin is unverified, before any work`; `refuses a pin that claims gpg verification without its evidence`; `records the provenance of the pin it used and warns loudly while that pin is unverified`; `rejects a Node archive whose sha256 differs from the pin`; `re-verifies a cached archive and refuses a poisoned cache entry`; `refuses an unpinned Node version before any network or file access`; `refuses any redirect from the dist host`; `aborts a download larger than the cap`; `refuses to run with TLS verification disabled`; `rejects a Node binary built for another architecture` |
| B2 | Archive extraction: tar slip, link members, pax overrides, bombs | one-member reader, output name is ours, header checksums, gzip and member caps | `extracts only the named member and writes nothing else`; `rejects a symlink or hardlink member with the wanted name`; `ignores ../ and absolute member names (they never match)`; `stops a gzip bomb at the expansion cap`; `rejects a header with a bad checksum`; `honours a pax path record for the Node member` |
| B3 | npm integrity, lockfile drift, dependency confusion | `--frozen-lockfile`, only registry specifiers and resolutions, lockfile and manifest hashes recorded, failure output never echoed | `builds the exact pnpm argv for each target`; `rejects link:, file:, git and tarball production dependencies`; `rejects production dependencies that are not registry packages`; `rejects a lockfile package resolved from a tarball URL or git`; `records lockfile and package.json hashes`; `classifies a failed install by its output without echoing it`; `fails when package.json drifts from the lockfile` (opt-in end to end) |
| B4 | Code running on the build host during the install: lifecycle scripts, pnpm hooks, a different pnpm | scripts never run (host or cross), staged manifest has no scripts, `packageManager` or `devEngines`, `--ignore-pnpmfile` and `pm-on-fail=ignore`, `pnpmfile`/`globalPnpmfile`/`configDependencies` and every other `pnpm-workspace.yaml` key outside the allowlist fail the bundle, a workspace file in the install and probe directories stops pnpm reading an ancestor's, only registry lines of `.npmrc` are staged (none with `${...}`), side-effects cache off, install-script, `gypfile` and root `binding.gyp` packages without a prebuilt addon for the target fail outside the closed build-step exceptions (the addon is looked for in what survives pruning, so one for another platform does not count) | `never passes a flag that enables scripts for any target`; `never runs scripts: the staged package.json has none and argv is the frozen form`; `always ignores pnpmfile hooks and never lets pnpm switch versions`; `removes packageManager and devEngines so pnpm cannot switch to another version`; `probes the version from a bare directory outside the install directory`; `gives the install and the version probe their own workspace file when the app has none`; `ignores pnpm configuration in an ancestor of --out` (opt-in end to end); `refuses the path, TLS or network key %s and reports only its name`; `fails closed on %s`; `refuses the non-registry specifier %s under overrides and catalogs`; `drops a registry URL that expands an environment variable`; `fails on pnpmfile, global-pnpmfile and config-dependencies keys without echoing values`; `stages only registry and boolean lines of .npmrc and records their hash`; `fails on a registry that is plain http to a remote host, without echoing the URL`; `accepts https registries and plain http only for a loopback host`; `fails a package with an install script and no prebuilt binary`; `fails a package whose only addon is for another platform (checked after pruning)`; `accepts a package whose prebuilds include the target next to foreign ones`; `fails a package that builds only from a root binding.gyp`; `accepts a binding.gyp package that ships a prebuilt addon for the target, and ignores one in a removed package`; `allows the closed list of harmless postinstall packages`; `allows the audited Sentry CLI postinstall for the published JS entrypoint`; `starts a bundled server importing Sentry SvelteKit` (opt-in end to end) |
| B5 | Path traversal and symlink escape while copying | lstat walk, `O_NOFOLLOW` open with identity check, validated segments, `O_EXCL` writes, real containment | `rejects a build directory outside the application`; `rejects a symlink anywhere in the tree without following it`; `rejects FIFOs and, under policy, skips them`; `refuses a file replaced by a different inode between lstat and open`; `refuses a file swapped for a symlink after the walk (O_NOFOLLOW)`; `refuses an ancestor swapped for a symlink during the walk`; `refuses a file opened through a symlinked ancestor even if its identity matches`; `refuses to write through anything already at the destination` |
| B6 | TOCTOU on the output directory, and `--force` deleting something that is not a bundle | private staging next to the output, single `rename`; an existing output must be empty, or with `--force` empty or the output of an earlier bundle run (checked when planning and again on the directory after it is moved aside), and only then is it deleted | `replaces an empty output directory but refuses a non-empty one`; `refuses an output that is a symlink or a file`; `publishes by rename and leaves no staging behind`; `moves a previous bundle aside before deleting it when replacing`; `refuses a directory holding unrelated files and leaves it untouched`; `refuses a bundle layout whose report does not parse, or with extra names`; `refuses a bundle-shaped directory with no report and one whose parts are links`; `refuses a symlink at the output`; `accepts an empty directory and a real earlier bundle`; `checks again after moving the directory aside and puts it back`; `refuses --force on a directory that holds unrelated files`; `refuses a non-empty output directory that appears before publishing`; `removes staging and leaves the output untouched when the build fails` |
| B7 | Missing required addons and wrong-architecture or wrong-libc binaries | header parsers over every file by magic bytes, extension rule, libc from the ELF interpreter and `DT_NEEDED` (musl includes the unversioned `libc.so`; an addon naming no recognised libc and a library outside the glibc-companion list is `unknown` and refused), exceptions delete; each declared required package retains a verified addon for the target | `accepts thin arm64 and x86_64 addons (MH_BUNDLE and MH_DYLIB)`; `rejects a fat header whose slice header disagrees`; `rejects a Java class file mistaken for fat Mach-O`; `rejects a musl addon on a gnu target (DT_NEEDED)`; `rejects a musl addon that needs the unversioned libc.so on a gnu target`; `fails closed on an addon whose needed libraries name no recognised libc`; `keeps accepting addons that need only glibc companions or the GCC runtime`; `rejects PE32 (even with an x64 machine) and ARM64EC DLLs`; `rejects a .node file that is not a native binary`; `returns a fixed reason for every prefix of every sample`; `rejects a native binary for another architecture` |
| B8 | A `.node` that is a symlink or shares an inode with the store | links refused in source and output, outputs are fresh copies, natives need `nlink` 1 | `fails symlinks, special files and hardlinked natives`; `refuses hard-linked files by default and copies them as independent files when allowed` |
| B9 | Secrets in the bundle | deny-list fails the bundle, content scan of the build, maps dropped, only registry lines of `.npmrc` reach staging (no credentials) | `fails when the build output contains a .env file`; `fails on a private key in the build output`; `fails on a .smrt data directory inside the build`; `finds the OpenAI, Google, npm and Stripe token shapes and reports only ids`; `does not flag ordinary code or look-alikes`; `never copies the app .npmrc into the output`; `drops source maps unless asked`; `keeps a canary token out of the output, the report and the child environment` |
| B10 | Build-host environment leaking into children | child environment allowlist, forced `npm_config_ignore_scripts`, `NODE_OPTIONS`/`npm_config_*`/`LD_*` dropped | `passes only allowlisted environment names to pnpm`; `drops NODE_OPTIONS and npm_config_* from the child environment`; `forces ignore-scripts in the child environment`; `never leaks a canary token, whatever the variable name` |
| B11 | Environment and option injection into the sidecar at run time | the manifest empties `NODE_OPTIONS` and `NODE_PATH`; the product configuration may pass Node only the allowlisted `--max-old-space-size=<n>`, before a script that must be `.js`, `.mjs` or `.cjs` | `writes a sidecar manifest that neutralises NODE_OPTIONS and NODE_PATH`; `documents the one flag a product may set, exactly and only before the script`; `rejects NODE_OPTIONS-style smuggling through the arguments`; `rejects the -- terminator wherever it stands`; `needs a script, and no argument may be empty or non-text` |
| B12 | Manifest reproducibility and validity, and a measured app altering the bundle's own metadata | canonical serializers, re-parsed with the contract parsers, byte round trip, cross-check, no timestamps; `tauri.bundle.json` and the file list are written after the measured start and the output root is checked afterwards; the measured process group and its descendants are stopped and verified gone before the digests are re-checked (POSIX) | `writes manifests the contract parsers accept and that round-trip byte for byte`; `produces identical files and report for identical inputs`; `orders the file list independently of readdir order`; `sets every modification time to the epoch floor or SOURCE_DATE_EPOCH`; `writes tauri.bundle.json and the file list only after the measured start`; `fails when the measured start plants or changes a file in the bundle root`; `does not take the exit of the child for the end of its group`; `fails the bundle when a process is still running after SIGKILL`; `leaves no grandchild running, grouped or detached`; `leaves no grandchild running even when everything ignores SIGTERM`; `kills the sidecar, its group and a detached grandchild on %s, and the CLI still exits %i` |
| B13 | Bridge not self-contained, swapped or a link | verified regular file, size cap, imports limited to built-ins, hash recorded | `rejects a bridge bundle that imports a bare package`; `rejects a bridge that is a symlink`; `records the bridge sha256 and byte count` |
| B14 | A removed package, or a file pruning removed, is still needed (availability) | reachability scan, relative imports checked against the pruned tree, files reached modules refer to protected from pruning, acknowledgements recorded, host start (a bundle built without `--measure` has no runtime check) | `fails when a reached file imports a relative path that is not in the bundle`; `fails on a missing relative import in the application build, and lets a lazy one be acknowledged`; `keeps a file a reached module imports from a directory that pruning removes by name`; `keeps data files a reached module reads by a literal path, and still prunes docs nobody names`; `does not let a reference to a package root keep its tests, docs and fixtures, so a fixture key is pruned instead of failing the bundle`; `keeps everything under an explicit asset directory a reached module names`; `records what the import scan covered, including bare imports that resolved to nothing`; `fails when the build statically imports a removed package`; `requires acknowledgement for a dynamic import of a removed package`; `ignores a build-time file of a kept package that nothing loads`; `bundles, verifies and measures a fixture app for the host triple` (opt-in end to end) |

The tests live in `src/bundler/*.test.ts`; the end-to-end file is skipped
unless `SMRT_DESKTOP_BUNDLE_E2E=1` (it needs network, pnpm and nodejs.org).

**Residual risks.** The lockfile is trusted reviewed input (a lockfile with
valid integrity for malicious tarballs is out of scope). The Node pins in
`src/bundler/node-pins.ts` were copied from nodejs.org over HTTPS and the
downloaded archive matched them, but **the release signature has not been
verified** (blocked on a machine with `gpg`; the pin's provenance says
`unverified`, the report records that, and `--require-verified-pins` refuses
it): run `scripts/update-node-pins.mjs` with `gpg` and review its diff before
shipping. Non-literal `import(x)` is invisible to the scan. The
glibc symbol-version floor of Linux natives is not checked. Windows ACLs of the
output directory are not checked. Windows bundles carry no Node LICENSE file
(the standalone `node.exe` has no archive to take it from). macOS signing and
notarisation of every Mach-O under `resources/` is item 4: `natives[]` in the
report is the list to sign.

### Known gaps found while bundling a real app

- **First-run schema (smrt#4835, resolved).** The local runtime creates the
  app's schema itself on the first start of an empty data directory, inside
  the initialization lock and writer lease, through the framework migration
  path (`migrateSmrtSchemas`), and then serves. Upgrades take the same path.
  The wrapper needs no prepare step. A failure rolls the database back (a
  database that start created is removed) and exits non-zero with
  `schema_creation_failed` (the framework step), `schema_migration_refused` (the
  framework step stopped, with the reason in the message; a package removed
  on purpose is confirmed in the app's code with `confirmRemovedPackages`) or `migration_failed` (the
  app's own `prepareDatabase` step) in the sidecar's output, so the wrapper
  sees an ordinary startup failure with a stable, path-free code; see
  `@happyvertical/smrt-app-runtime` "First start". Deployed profiles still
  fail with `DB_SCHEMA_MISSING`. `--measure` therefore starts from an empty
  data directory and its first-run series includes schema creation; there is
  no pre-migrated directory to prepare.
- **App identity.** The runtime reads the application id from `package.json`
  in its working directory unless `SMRT_APP_ID` is set; the bundler sets it.
- **Dependency hygiene** drives the size more than any bundler setting; see
  the breakdown below.

### Bundle size and cold start

Measured with `smrt desktop bundle --measure` on a real app. "Cold start" is the wall time from `spawn()` of the bundled
Node binary (working directory `resources/`, environment from the written
sidecar manifest through `buildSidecarEnv`, a free loopback port) to the first
2xx answer of `GET /api/_runtime/health` (polled every 20 ms, 500 ms per
request, no redirects). Three timed runs per series; the child is stopped
between runs. `firstRun` starts every run from a new, empty data directory,
so it includes the app creating its schema; `warm` reuses one directory after
an untimed priming start (which creates the schema once). It is a **new
process, not a cold OS file cache** (dropping caches needs root). Compressed
installer size is item 4's number.

The row below was recorded before smrt#4835, on a pre-migrated data
directory, so its first-run column excludes schema creation. Record a new row
(first-run now includes it) the next time the bundle is measured.

| Date (UTC) | Product | Target | Node | Machine | Features | Installed (apparent / on disk) | Files | First run median / max | Warm median / max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-09 | smrt-start 0.57.2 | aarch64-apple-darwin | 26.8.1 | Apple M4 Max, macOS 26.6.2, pnpm 11.25.0 | `ai-anthropic` | 238.9 MiB / 274.0 MiB | 12 641 | 560.0 / 584.1 ms | 516.6 / 516.7 ms |

Samples (ms): first run 584.1, 560.0, 540.3; warm 516.7, 516.6, 513.1.

Breakdown of the 250 556 856 bytes (238.9 MiB) installed:

| Part | Bytes | MiB |
| --- | --- | --- |
| Node 26.8.1 binary (official darwin-arm64 build) | 145 803 984 | 139.0 |
| `app/node_modules` (386 packages kept, 215 removed) | 91 939 009 | 87.7 |
| `app/build` | 11 178 090 | 10.7 |
| manifests, bridge, licenses, app `package.json` | 1 635 773 | 1.6 |

Segmentation removed 215 packages (663.4 MiB, 11 435 files) and file pruning
another 18 729 files (118.9 MiB). For comparison, the same app with every
enableable feature switched on (only the toolchain removed, files pruned) is
565 538 811 bytes (539.3 MiB, 567 packages, 8 native files besides Node:
DuckDB, sharp, libvips, libsql, resvg and sqlite-vss). The real app does start with the minimal feature set:
`/api/_runtime/health` answers 200 (`status: ready`, `profile: local`), `/setup`
and `/settings` answer 200, `/` redirects (303) and the authenticated routes
answer 401, with nothing on stderr. The Node binary is the largest single
part; the largest kept packages (`du`, on disk) are `@happyvertical/*` (24.0 MiB),
`date-fns` (16.4 MiB), `@libsql` (8.2 MiB), `@modelcontextprotocol` (7.6 MiB)
and `@aws-sdk` (5.4 MiB).

Reproduce: build the app (`pnpm install && pnpm build`), write
`smrt-desktop.json` as above, create the bridge file, then run the
`smrt desktop bundle` command with `--measure` (no data directory to prepare)
and read `measurements` in `bundle-report.json`. Per-OS rows from the CI matrix are item 4's.

Normal built apps, runtimeFiles, unsigned macOS packaging and headless smoke:
[Built-app packaging](agents/built-apps.md).

### Apple Foundation Models

Local desktop products can set `"appleFoundationModels": true` in
`smrt-desktop.json`. Building the Apple silicon installer with this option
requires Swift and the macOS 26 or newer SDK. The builder compiles the Swift
helper alongside the wrapper and Node in `Contents/MacOS`. The macOS release
signing job signs the helper as nested code. The wrapper still runs on its
normal minimum OS, and Intel Mac, Windows and Linux installers omit the helper.

The wrapper supplies the helper's absolute installation path to the Node
sidecar through its reserved `SMRT_DESKTOP_APPLE_BRIDGE` environment key.
Trusted startup code imports `createAppleFoundationModelsProvider` from
`@happyvertical/smrt-inference/local-apple` and exposes its named status and
text operations behind local-owner authorization. The browser receives
readiness and answer data through the host. The helper accepts a single
bounded request through private pipes, starts a fresh system model session
and exits after sending the result. Cancellation and deadlines terminate
that process.

The `apple-foundation-models` system target requires macOS 26 or later,
Apple silicon, and an enabled and ready Apple Intelligence installation.
macOS manages the model download and readiness. The provider reports setup,
model availability, and Apple refusal separately and stays on device.

The helper also reads PDF pages that have no text when started with the
argument `ocr`: standard input is one JSON line (`{"pages":[1,3]}`, at most 1,000)
then the PDF (at most 64 MiB), and standard output is one `{"page","text"}`
JSON line per page. PDFKit renders and Vision reads them on this Mac. Exit
status is 0, 2 (bad request), 3 (unreadable or locked PDF) or 4 (a page could
not be read). It is built for macOS 13 or later, with FoundationModels and
Speech weakly linked; the model and speech modes still need macOS 26.

The same helper writes down speech when started with the argument `speech`. It
reads one JSON line (`operation`: `speech-status`, `speech-install` or
`speech-transcribe`, and `language`), then 16 kHz mono 16-bit PCM, and answers
with one JSON object. It uses only macOS 26's on-device `SpeechTranscriber`,
never `SFSpeechRecognizer`, which may use Apple's servers. It opens no
microphone, writes no file, and downloads language files only for
`speech-install`. Apple Intelligence is not needed. A helper built before this
answers `invalid-request`. The cookbook host's `/api/dictation` is its caller.

## Building an installer

An app outside this repository builds its own installer from published
packages only: no copied Rust, no copied scripts. The tarball ships the Tauri
wrapper under `wrapper/` (the crate sources, `Cargo.lock`, icons placeholders,
`scripts/launch-smoke.mjs` with `scripts/smoke-support.mjs`, and
`scripts/release-preflight.mjs`, `scripts/release-feed.mjs`,
`scripts/minisign.mjs`, the two files of `signing-tools/` (package.json and
its lockfile, never an installed tree) and `src/bundler/node-pins.ts`, the
pin table the release preflight parses); it does not ship `target/` or tests.
The release legs of the reusable workflow below read those files from the
installed package; see `wrapper/README.md` for the pipeline.
`package-contents.test.ts` checks the tarball listing.

Prerequisites on the build host: the app's locked tree installed (it provides
`smrt`), a Rust toolchain for the target, and the exact Tauri CLI release
`2.12.4` (`TAURI_CLI_VERSION`; another version fails with
`tauri_version_mismatch`): `npm install --global --ignore-scripts
@tauri-apps/cli@2.12.4`. Linux also needs the Tauri system libraries
(`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`,
`librsvg2-dev`, `libssl-dev`, `libxdo-dev`, `patchelf`). Windows needs MinGW,
as described next.

#### Windows and MinGW

Windows builds use MinGW, not MSVC (smrt#6423). For x64, on a Windows build
machine:

- a MinGW-w64 GCC with `gcc` and `windres` on `PATH`;
- a Rust toolchain that itself runs on MinGW: `rustup default
  <version>-x86_64-pc-windows-gnu`. Adding only the target to an MSVC toolchain
  fails, because its build scripts call `rc.exe`, whose output the MinGW linker
  cannot read.

This covers what we compile, the wrapper. The official `node.exe` and npm's
prebuilt addons ship as their publishers built them.

The wrapper loads `WebView2Loader.dll` at start (MSVC linked it statically).
The build puts it next to the executable and the installer ships it; the build
fails if it is missing. GCC's own runtime is linked statically.

**Updating from an MSVC build.** The updater feed names the operating system and
CPU (`windows-x86_64-nsis`), not the compiler, and the product identity is
unchanged, so an installed x64 MSVC app should take the next MinGW release like
any other update. No one has run that update on a real computer yet. The
published file is now named `…_x86_64-pc-windows-gnu-setup.exe`; change any
link to the old name.

**Windows on ARM64** is `aarch64-pc-windows-gnullvm` (smrt#6429), the only such
target in Rust that does not need MSVC. It is cross-compiled on Linux, which
needs:

- [LLVM MinGW](https://github.com/mstorsjo/llvm-mingw) (UCRT) on `PATH`; the
  workflows pin release `20261215`;
- `rustup target add aarch64-pc-windows-gnullvm`;
- NSIS 3.09 or newer (Ubuntu 24.04 has it; Debian 12's 3.08 is too old);
- `libayatana-appindicator3-dev`, which `tauri build` wants on any Linux host.

`smrt desktop build --smoke` needs the target's own computer, so launch the
result on Windows ARM64 separately. The wrapper's `.cargo/config.toml` links the
C runtime helpers statically; a `RUSTFLAGS` variable replaces that setting, and
the build then stops and says so. The feed key is `windows-aarch64-nsis`.

An app with a native addon needs that addon built for Windows ARM64. When a
package ships only another CPU's addon, `smrt desktop bundle` stops at `natives`
(exit 5, `wrong_machine`) and names the file. If the product needs a separate
ARM64 binding package, declare it in `requiredNativePackages` to also catch
its absence. Node's built-in SQLite needs no separate addon. A product that
uses LibSQL on Windows x64 can declare `@libsql/win32-x64-msvc` for the
`x86_64-pc-windows-gnu` bundle.

The app is a standalone pnpm project: its own `package.json` and
`pnpm-lock.yaml`, not a member of a workspace (the bundler installs production
dependencies from that lockfile). In a repository that has a workspace, give the
app directory its own `pnpm-workspace.yaml` (a standalone one; the keys the
bundler accepts are under "What the install takes from the app") and its own
lockfile, and leave it out of the root's `packages`. It depends on
`@happyvertical/smrt-cli` for `smrt` and `@happyvertical/smrt-app-cli` for the
bridge. Install a target package directly if your app imports its build or
native host API. It has a health route and, for the
owner sign-in, `sidecar.ownerClaimRoute` mounted with app-runtime's
`createOwnerLinkHandler` (see `examples/generic-app/overlay`). The SvelteKit
template's `.gitignore` ignores `src/routes/api/**/+server.ts`; apps scaffolded
up to 0.72.0 must add `!src/routes/api/_runtime/owner-link/+server.ts`, or the
route is silently left out of the commit.

1. Write the owner inputs in `smrt-desktop.json`: product identity (as for the
   bundler), `icons` and, for anything that will ever be released,
   `updaterPublicKey`. Nothing is defaulted or generated: a missing `icons`
   fails with `identity_missing`; a missing `updaterPublicKey` only warns (an
   unsigned installer does not need it).
2. `smrt app build`, then `smrt desktop bundle --app . --bridge <bridge.mjs>
   --target <triple> --out <bundle>`.
3. `smrt desktop build --app . --bundle <bundle> --target <triple> --out
   <installer dir> [--smoke] [--json]`.

`smrt desktop build` uses the selected target's installer policy and verifies
the bundle (report, target,
product identity, `tauri.bundle.json` shape, every digest, no unlisted file or
symlink), refuses a wrapper whose `Cargo.toml` or `Cargo.lock` version differs
from the package version (`wrapper_version_drift`), copies the packaged wrapper
into a scratch directory beside `--out` (the installed package is never written
to), stages the bundle, copies the icons and writes one config overlay from the
product identity, the icons, the bundle fragment and updater configuration, then
runs `tauri build --no-sign --target <triple> --config tauri.build.json
--bundles <app|nsis|deb> -- --locked` with an allowlisted environment (no
`APPLE_*`, `TAURI_SIGNING_*` or token reaches a child). The installer is moved
to `--out` only after everything, including the optional smoke, passed. The
result is always unsigned (`signed: false`); signing, notarization and
publishing are handled by the release workflow.

To configure a feed, set `updaterEndpoint` to one static, canonical HTTPS URL
on a DNS host the consumer controls, such as
`https://releases.consumer.example/desktop/latest.json`. The URL cannot
contain credentials, a query, a fragment, or URL templates. The endpoint
requires a Tauri minisign Ed25519 public key in `updaterPublicKey`. Existing
configurations that supply only a key still parse as before.

The consumer build clears updater settings from the wrapper template. It
embeds the product key and either the one configured endpoint for macOS or
Windows. Linux uses an empty endpoint list by default; a consuming product
can set `linuxUpdater: true` with its approved endpoint and key to enable
updates for the installed Debian package. Updater artifact generation stays
off for unsigned builds. This configuration enables **Check for Updates…**
in the native tray for an installed app. A check compares the current version
with the HTTPS feed and asks before downloading an update. Update requests and redirects use HTTPS.
The feed is limited to 1 MiB and the download to 256 MiB, including responses
without a declared length. The updater verifies the package against the
product’s key and signed version, then checks that its bundle identifier,
version, and macOS executable match the installed app and its architecture.
The declared bundle and executable deployment requirements must support the
running macOS release. Malformed deployment metadata or a main entry point
outside a file-backed executable segment rejects the update before shutdown.
Archive validation allows 1 GiB decoded, 50,000 entries or staged paths,
128 path components per entry, and 64 KiB per extended tar record.
It stages path markers on the installation volume and reads at most 1 MiB of
bundle metadata and 64 MiB of the main executable.
On Windows, the signature must also bind the original Tauri NSIS filename
to the installed product name, advertised version and native target
architecture. The bootstrap executable must have a PE header.
On Linux, the wrapper checks the installed Debian package's version,
architecture and ownership of the running executable. It checks the signed
candidate filename and Debian control metadata for the same product and
architecture and the advertised version. The verified bytes are held in a
sealed memory file during installation. The product asks for consent, then
uses PolicyKit (`pkexec`) to run the system package installer. The candidate
must also be newer under Debian version ordering, and dpkg refuses downgrades
and skips an already-installed version. There is no password collection or
sudo fallback. Missing system tools, denied
authorization or failed package installation stop the update. An interrupted
package install requires repair through the system package manager.
The companion keeps running until these checks succeed. The updater then
stops it and hands installation and relaunch to the platform installer. Use a separate updater key per product.

Releases signed manually with the pinned Tauri CLI must use
`signer sign --app-version` with the version announced by the feed. Leave the
endpoint unset for apps without a feed. If a failed replacement cannot restore
the previous macOS bundle, the tray disables update checks. Quit and manually
reinstall the app from its normal distribution channel. Linux remains an
OS-managed .deb installation by default; the updater is opt-in and uses the
same package installation path.

`--smoke` additionally builds the wrapper in debug (`cargo build --locked`) and
runs `scripts/launch-smoke.mjs` against the bundle from an empty data
directory (health 200, owner link refusing without the launch secret, orderly
quit, no leftover process). The target must be the host's; on Linux run the
whole command under `xvfb-run -a`.

Exit codes are the bundler's table (0, 2 usage, 3 invalid input, 5
verification, 7 child failed, 8 io, 1 internal). Messages are fixed text; they
never carry a path, version or child output. Codes: `invalid_option`,
`unsupported_target`, `smoke_needs_host_target`, `app_invalid`,
`identity_missing`, `icons_invalid`, `bundle_invalid`, `bundle_mismatch`,
`wrapper_missing`, `wrapper_version_drift`, `tauri_version_mismatch`,
`output_exists`, `tauri_failed`, `smoke_failed`, `no_installer`, `io_failed`,
`internal`.

### Version drift

The wrapper crate version (`wrapper/Cargo.toml`, and its entry in
`wrapper/Cargo.lock`) equals the package version. `scripts/sync-desktop-wrapper-version.mjs`
(root) rewrites both and runs after `changeset version` (the root
`changeset:version` and `version` scripts); `version-sync.test.ts` fails when
they differ, and the build refuses a mismatch. The publish workflow runs the
sync after the final version is settled, puts both files in the versioned
workspace archive and stages them in the release commit, so the published
tarball and main stay in step.

### Selecting a runtime for a desktop profile

A product that ships two runtime handlers behind one sidecar HTTP entry can import the Node-only
`selectDesktopProfile` from `@happyvertical/smrt-desktop/profile`. Call it
before importing either host. Pass the application identity resolved by
`resolveApplicationId({ sourceRoot, explicitId: process.env.SMRT_APP_ID })`,
the supervisor's original `SMRT_DATA_DIR` as `legacyDataDirectory`, and the
absolute `sourceRoot` used by the application runtime. The desktop bundler
supplies the configured product ID in `SMRT_APP_ID`. For an on-disk runtime
layout change, keep the existing manifest data path and supply a distinct
`newDirectoryName` for its sibling. The default sibling appends `-next`.

Set `SMRT_DATA_DIR` to the returned `dataDirectory` before loading the host
chosen by `profile` (`legacy` or `new`). Maintain the same loopback health
and owner claim routes in both hosts. Tools that open local storage or read
runtime state must use the selected data directory and the same application
identity. Products with a single runtime continue to use the manifest path.

The selector recognizes existing app-runtime custody without opening SQLite.
It picks the new runtime only when there is no legacy data, vault or custody
evidence. It atomically records the choice beside both data directories on a
filesystem that supports hard links. Interrupted publication can be retried.
Conflicting, inconsistent or unreadable storage stops startup. A data root the
app runtime's own path rule refuses (on Windows a verbatim, UNC or 8.3 form, or
longer than 130 UTF-16 units, counting the sibling the selector derives) stops
it with the path-free reason `root-path-rejected` (smrt#6323).

A data folder copied by hand to another place is refused
(`custody-not-recoverable`). One exception lets the host start on data that is
not in custody yet, or missing: this location's own state root records a restore
of this very data root that was cut off (app-runtime's `interruptedRestoreOf`).
The host must settle that restore before it opens the data, and the runtime then
checks custody itself.

An older
executable continues to use only the original legacy path. If it creates a
legacy profile on a machine already using the new runtime, a later upgrade
stops with a conflict and both data directories are preserved.

### Phone access

The wrapper starts the sidecar on loopback only. An app can start phone
access when its owner enables it, using the Node-only
`@happyvertical/smrt-desktop/lan` library from its own sidecar entry
(`sidecar.args`, for example `["app/server.js"]`). Configure the relay,
if used, through [`relay`](#product-configuration-smrt-desktopjson) in
`smrt-desktop.json`.

```js
// server.js, beside build/
import { join } from 'node:path';
import './build/index.js'; // the loopback server, unchanged
import { handler } from './build/handler.js';
import { createPhoneAccess } from '@happyvertical/smrt-desktop/lan';

const phones = await createPhoneAccess({
  directory: join(process.env.SMRT_DATA_DIR, 'lan'),
  handler,
  port: 47110, // keep it fixed: paired phones come back to it
  // Both optional; what the app stored from the owner's choices:
  tailnetHost: saved.tailnetHost, // 'my-mac.example.ts.net', or null
  remoteEnabled: saved.remoteEnabled,
  // Only for a product with a relay:
  relay: relayUrl ? { url: relayUrl } : undefined, // 'wss://relay.example/'
  relayGranted: entitled, // the account includes it
  onStatus: (status) => show(status),
});

await phones.start(); // once the owner has turned phone access on
const { ticket, expiresAt } = await phones.createPairingTicket(); // QR text
phones.listDevices(); // [{ id, name, pairedAt, lastSeenAt, pairedBy }]
await phones.revokeDevice(id);
await phones.configure({ remoteEnabled: true }); // while on or off
await phones.stop(); // nothing listens beyond loopback, nothing connects out
```

**Three ways in, one switch.** `start()` opens the listener, and a pairing
ticket names every way to reach it, in the order the phone tries them:

| Way | Needs | `status()` |
| --- | --- | --- |
| Local network | nothing | `lan`: endpoints |
| The owner's tailnet | [their own tailnet](#reach-the-desktop-over-your-own-tailnet) | `tailnet`: endpoints |
| [Relay](#remote-access) | a `relay` the product configured, `relayGranted` and `remoteEnabled` | `relay`: `off`, `connecting`, `connected`, `waiting`, `refused` with a `reason`, or `failed` |

All three lead to the same listener, gate and pin, so a phone pairs once and
`revokeDevice()` stops it on all of them, open requests included. They fail
separately: a relay that refuses, is down or cannot be set up (`failed`, such
as a wrong URL) never stops the listener, and `start()` does not wait for it. `status()` is null while
phone access is off, and reads the network interfaces each time.

`relayOffered()` says whether to show the owner the relay choice at all. This
library knows no entitlements: the host passes `relayGranted`. `configure()`
applies a change at once without disturbing phones on the local network.
`retryRelay()` skips a wait, for example when the system wakes.
`relayDesktopId()` is the id to register with the service that grants access,
before the relay is first enabled. `relayRegistrationKey()` is that id with the
raw `publicKey` and a `sign` function, the shape `registerDesktop()` of a service
account client takes. `sign` accepts only that service's claim to this desktop
(`smrt-service-account-desktop-claim-v1`, origin, account id, desktop id) and
throws for anything else; the private key is never returned. A ticket holds 8 endpoints; beyond that the
last LAN addresses are left out first, never the relay. A phone knows only the
endpoints of the ticket it paired with: after adding a tailnet name or the
relay, pair it again.

Nothing listens on the network until `start()`. Listing and revoking also work
while access is off, and `stop()` keeps phones paired. Use one phone access
object per directory: the running sidecar owns its files. `createPhoneAccess`
rejects when the list of phones is damaged and `start` when the identity is;
catch both so that the desktop app itself still opens.

**Pairing.** `createPairingTicket()` makes a connection ticket
(`@happyvertical/smrt-connection-ticket`) with the scope `smrt.lan.pair`. It
lives 5 minutes (at most 15) and works once. The phone reads the endpoints
(`ticketEndpoints(claims)`) and `pin` from it, opens a TLS connection to the
first one that holds that key (`connectEndpoints`), and sends:

```http
POST /api/mobile/pair
{ "ticket": "<scanned text>", "deviceName": "Ana's phone" }

200 { "accessToken": "smrt_phone_…", "tokenType": "Bearer",
      "device": { "id": "…", "name": "…", "pairedAt": "…" } }
401 { "error": "…", "code": "pairing_ticket_expired" }
```

The other 401 codes are `pairing_ticket_used` and `pairing_ticket_invalid`.
The phone stores `accessToken` with the pin and sends it as `Authorization:
Bearer` from then on. It has no expiry and works until it is revoked. The
desktop keeps only its SHA-256, in the owner-only `lan-devices.json` beside the
identity.

Pass `createPairingTicket({ pairedBy: { userId, tenantId } })` to record who
showed the code. It is kept with the phone (`pairedBy`, null when not given) and
is never in the ticket or sent to the phone. In `bearerFor`, check that this
person may still be acted for, so that a phone does not pass to someone else
when the owner of the computer changes.

**Every other request** must carry the credential of a phone that is paired
now, or it gets a 401 (`missing_bearer_token` or `invalid_bearer_token`) before
the app's handler runs. The handler receives neither that credential nor any
`Cookie`. It learns who is calling in one of two ways:

- `pairedDeviceOf(event.platform.req)` returns the phone, and undefined for a
  request that did not come through the gate. No header can set it.
- The `bearerFor(device)` option returns the app session the phone acts as,
  for routes behind a bearer guard such as `createMobileAuthHandlers()` from
  `@happyvertical/smrt-users`. It replaces the phone's credential inside the
  desktop and is never sent out. Return a session that is live now, because a
  phone may treat a 401 on `/api/mobile/` as unpaired; return `null` to answer
  503 instead. While a request of the phone stays open, such as an event
  stream, it is asked again every `recheckMs` (30 seconds); `null` then drops
  the phone's open requests.

**Bundled mobile clients.** A host may configure `bundledRoutes` as the exact
`/api/mobile/` paths it supports. This reserves that API namespace for the
bundled protocol and ticket redemption, while existing page routes outside it
can keep using the legacy phone session.

The bundled Android transport uses the same one-time pairing ticket and
proves the same TLS pin. It sends `mode: "bundled"` in the pairing body and
keeps the returned device credential in Android Keystore-backed storage. On
an approved route, the gate checks `X-Smrt-Mobile-Device: Bearer <device>`,
then removes that header and cookies. It forwards the independently issued
app `Authorization` header, when present. The app owns sign-in and authorizes
the person and the operation. A revoked device receives `401` with
`X-Smrt-Phone-Pairing: none`; an app's own `401` leaves the pairing intact.

Bundled Android clients use the direct HTTPS addresses in the ticket over LAN
or a family-managed network. The native transport does not currently dial
the optional relay endpoint. Direct and relayed requests share the same
desktop gate.

**Uploads and `Origin`.** Nothing in the listener or the app depends on the
address a phone used, so a LAN, tailnet or relay address needs no trusted-origin
setting. `event.url` always has the `ORIGIN` the wrapper sets. SvelteKit does
refuse a form, an upload or a request without a content type whose `Origin` is
not the app's own; a phone cannot know that loopback origin. After it has checked
the credential, the gate therefore sets `Origin` to `ORIGIN`, or to the
`appOrigin` option for an app that renames that variable. The check protects a
browser's cookies, and the gate lets none through. adapter-node also limits
bodies to 512 KB: set `BODY_SIZE_LIMIT` for larger uploads.

**Pairing over the relay or a tailnet** is allowed, because it rests on nothing
the local network adds. The gate never looks at where a request comes from. The
phone checks the desktop's key before it sends the ticket, inside TLS that the
relay cannot open; the ticket is signed by a key that never leaves the running
sidecar, lives minutes and works once. What changes is reach: with a relay,
someone who photographs the code can use it from anywhere, not only from the
same network, until it is used or expires. The owner sees it either way, as an
unknown phone in the list or as a code that was already used.

**The listener**

- **Identity.** `loadLanIdentity` creates an ECDSA P-256 key and a
  self-signed certificate once, in one owner-only file, and reloads it after
  that. Clients trust the desktop by its `pin`, not by a name or a certificate
  authority, so the certificate names no address and never expires. A damaged
  file, a file others can read, or a directory others can write stops phone
  access instead of the key being replaced, because a new key would break
  every pairing.
- **Same handler, never loopback.** The listener runs the app's request handler
  in the sidecar process. It never forwards to the loopback server, where
  owner setup, the owner link and local MCP credentials trust loopback
  callers. `getClientAddress()` is the client's LAN or tailnet address, or the
  reserved address `192.0.2.1` (`RELAYED_CLIENT_ADDRESS`) when the relay or a
  tunnel on this machine carries the connection. The listener drops `Forwarded`, `X-Forwarded-*` and
  `X-Real-IP`, and any header the app names in `ADDRESS_HEADER`, `HOST_HEADER`
  or `PROTOCOL_HEADER` (with any `envPrefix`). `event.url` keeps the loopback
  `ORIGIN` the wrapper sets.
- **Allowlist.** Only `/api/mobile/` is served, and the [pages](#pages-on-the-phone)
  the host lists. Any other path, and any target a URL parser would rewrite
  (dot segments, backslashes, `//`), gets a 404 before the handler runs.
- **Address.** It binds every interface, a tailnet's included, also one that
  appears later. With `host` it serves that address only, and `status()` and
  tickets name nothing else: a LAN address leaves the tailnet out, a
  `tailnetHost` too, and a tailnet address leaves the LAN out. `0.0.0.0` leaves
  out IPv6. The relay does not depend on it.
- **Limits.** TLS 1.2 or later, 15-second header and 60-second request
  timeouts (15 minutes with `pages`, for uploads), 16 KiB of headers, 64 connections unless `maxConnections` says
  otherwise, and 100 paired phones.

`phones.listener()` gives the running listener and its identity to a transport
that brings phones in another way. Requests it puts on `lan.server` pass the
same gate. Each start makes a new listener.

`startLanServer`, `loadLanIdentity`, `lanEndpoints` and `tailnetEndpoints` are
also exported for an app with other clients. `startLanServer` alone has no gate: the app's own guard
decides who may use the routes in its `paths`.

**Threats tested**

| Threat | Result |
| --- | --- |
| An unpaired client, or one with a made-up credential | 401 before the handler runs |
| Any path outside `/api/mobile/` and the listed pages, paired or not, however it is encoded, dotted, doubled or cased | 404 before the handler runs |
| An app answer that sets a cookie, clears the phone's storage or redirects to another address of this computer | the header never reaches the phone |
| A pairing ticket used twice, or by two phones at once | one pairs, the rest are refused |
| A ticket that expired, is for another desktop, lacks the scope, or predates a stop or restart | refused, nothing paired |
| Another machine at the desktop's address | the phone refuses its key before sending the ticket |
| A revoked phone, also with a request open or in progress, on the LAN or the relay | open requests end, the next is refused |
| A phone's connection arriving through the relay or a process on this machine | the same gate and allowlist; the handler never sees a loopback address |
| A copied `lan-devices.json` | holds hashes, no usable credential |

**What remains**

- Whoever scans the code first within its lifetime is paired. Show it only
  while pairing, and show the new phone's name to the owner afterwards.
- A credential copied off a phone works until that phone is revoked.
- If the answer to a pairing request is lost, the phone is listed but holds no
  credential. Revoke it and pair again.
- A client on the network can hold the listener's connections open and keep
  phones out. The loopback app is unaffected.
- Restoring an old copy of the data directory restores the phones paired then,
  including any revoked since. Check the list after a restore.
- On Windows the files are as private as the directory's own access list.

#### Pages on the phone

By default a phone reaches `/api/mobile/` only. To let it show the app's own
pages, list them. Nothing else is served:

```js
const phones = await createPhoneAccess({
  // ...
  pages: ['/', '/approvals', '/m/', '/api/events', '/_app/immutable/'],
});
```

| Entry | Serves |
| --- | --- |
| `/approvals` | that path only, and SvelteKit's data request for it (`/approvals/__data.json`) |
| `/` | the home page only, and its data request |
| `/m/` | everything below `/m`, but not `/m` itself |

The phone app opens `/` first, so a list for it needs `/`. There is no way to exclude something below a listed prefix: list the parts
instead. A path must arrive in its plain spelling and exact case. Encoded
separators, dots and ordinary letters, also encoded twice, double slashes and
backslashes are a 404. An entry that reaches a route which trusts this computer
throws: `/setup`, `/mcp`, `/api/_runtime` and `/_app/remote`. The last runs any
remote function of a SvelteKit app, so list `/_app/immutable/`, never `/_app/`.

**What the app must do.** A page request carries no cookie. The app takes the
phone from `pairedDeviceOf(event.platform.req)`, or the session `bearerFor`
returned from `Authorization`, and gives the request that identity in its
`handle` hook. `getClientAddress()` is never loopback, but `event.url` still
names the loopback `ORIGIN`, so a check of the host name alone proves nothing.

**What happens to the answers.** With a list, and only then:

- `Set-Cookie`, `Clear-Site-Data` and `Refresh` are removed.
- A redirect to the app's own origin becomes a path. One to any other loopback
  address is a 502, because there it would name the phone. Other sites stay.
  Addresses inside a body are not changed: use paths in pages.
- `Content-Security-Policy` passes, with the app's origin written as `'self'`.
- An answer without `Cache-Control` gets `private, no-store`, or `no-cache` when
  it has an `ETag`.
- Streams and uploads pass unbuffered. Revoking the phone ends open ones.
- The gate's 401 for a phone that is not paired any more carries
  `X-Smrt-Phone-Pairing: none` (`PHONE_PAIRING_HEADER`). An app cannot send it.
  A phone showing pages forgets the computer only on that header, so a 401 of
  one page never unpairs it.

This allowlist is an example for a local app with attention, approval and
report routes. Use the paths your app exposes to paired phones.

```js
[
  // Files
  '/_app/immutable/', '/_app/version.json', '/_app/env.js', '/favicon.svg',
  // Pages
  '/', '/m/', '/attention', '/approvals', '/changes', '/history',
  '/reports', '/reports/', '/help', '/help/',
  // Their data
  '/api/events', '/api/shell/describe', '/api/shell/records/',
  '/api/shell/reports/', '/api/shell/attention', '/api/shell/limit-notices',
  '/api/shell/approvals', '/api/shell/approvals/',
  '/api/shell/changes', '/api/shell/changes/', '/api/shell/history',
  '/api/shell/undo', '/api/shell/undo-to', '/api/shell/sales',
  '/api/shell/sales/', '/api/shell/invoice-drafts/', '/api/shell/help/context',
  '/api/assistant/status', '/api/assistant/turn',
  '/api/assistant/threads', '/api/assistant/threads/',
]
```

| Left out | Why |
| --- | --- |
| `/setup`, `/mcp`, `/api/_runtime/`, `/_app/remote/` | Trust this computer, or run any function. Refused in code. |
| `/api/shell/phone-access`, `/settings/phone-access` | A phone could pair another phone, or keep itself from being revoked. |
| `/api/shell/backup`, `/settings/backup` | Shows the recovery code and replaces all data. |
| `/settings`, `/settings/`, `/api/shell/access`, `/api/shell/business-settings`, `/api/shell/appearance` | Change who may use the app, or this computer. |
| `/api/connect-ai/`, `/api/inference/`, `/settings/assistant`, `/settings/inference` | AI accounts, keys and transcripts, and large downloads. |
| `/welcome`, `/api/shell/onboarding`, `/import`, `/api/shell/import`, `/templates`, `/api/shell/templates` | First setup and moving a business in: work for the computer, with its files and command-line tools. |
| `/api/shell/app/`, `/auth/` | Hosted only. |
| `/sign-out` | A phone has no session to end. It is unpaired instead. |
| `/api/app/` | A second way to the same records, for other programs. |
| `/api/shell/help/ask`, `/api/shell/help/targets` | Start the local model of this computer. |

An app with no records redirects to `/welcome`. Do not redirect a phone there:
show it a page that says to finish the setup on the computer.

#### Reach the desktop over your own tailnet

For the person using the app. It needs a tailnet of your own (Tailscale, or a
compatible server) and nothing from us: no account, no service, no relay.

1. Put the desktop and the phone on the same tailnet, and allow the phone to
   reach the desktop in its access rules, on the phone access port. If the
   desktop has a firewall, allow the port there too.
2. Turn phone access on in the app. It finds the tailnet address by itself.
3. Optional: enter the computer's tailnet name, such as `my-mac` or
   `my-mac.example.ts.net`. Do this when the app does not find the address, or
   to have a name that stays the same if the address changes.
4. Scan the code with the phone, at home or away. A phone that was paired before
   the desktop joined the tailnet must be paired again to learn the address.

Away from home, keep the tailnet connected on the phone. At home the phone uses
the local network first.

- **Protected:** the same as on the local network. The phone accepts only the
  key from the code, so another device on the tailnet, or whoever runs its
  coordination server, cannot pose as the desktop. An unpaired device gets a 401
  and nothing outside the app's phone routes. Revoking the phone in the app stops
  it on the tailnet too.
- **Not protected:** the operator of the tailnet sees that the two devices talk.
  Everyone your access rules allow can reach the port and hold connections open.
  Removing a phone from the tailnet does not unpair it: revoke it in the app.
- **Not needed:** Funnel, `tailscale serve`, a public DNS name or a certificate.
  Do not publish the port with Funnel: that opens it to the whole internet.

Detection knows Tailscale's ranges, `100.64.0.0/10` and `fd7a:115c:a1e0::/48`
(`isTailnetAddress`). Some internet providers use the first one too; such an
address is listed as a tailnet one and only its place in the ticket changes. For
a server with other ranges, enter the address or name.

### Remote access

Paired phones can reach the listener from outside the home network without port
forwarding or a VPN. The desktop connects out to a relay
(`@happyvertical/smrt-access-relay`), which announces phones and forwards their
bytes. It needs a relay the product configures; everything else works without
it. `createPhoneAccess` does all of this when it is given a `relay`. An app that
runs its own listener uses the Node-only `@happyvertical/smrt-desktop/remote`:

```js
import { createRemoteAccess } from '@happyvertical/smrt-desktop/remote';

const remote = await createRemoteAccess({
  relay: process.env.MY_APP_RELAY_URL, // 'wss://relay.example/', or undefined
  identity, // from loadLanIdentity: the key phones already pin
  lan, // the running LAN listener (`{ server }`)
  onStatus: (status) => show(status),
});
remote.start(); // only once the owner has turned remote access on
remote.stop(); // drops the connection and every relayed phone
```

- **Opt-in.** Nothing connects out before `start()`. Without a `relay`, `start()`
  does nothing and the status stays `off`. The app stores the owner's choice.
- **One pairing.** Put `remote.endpoint` last in the ticket's `endpoints`, after
  the LAN addresses. The pin is the same, so a phone uses the home network when
  it can and the relay otherwise. A phone paired before remote access existed
  has to learn the endpoint: pair it again.
- **Same handling as the LAN.** A relayed connection ends its TLS here, with the
  LAN identity, and enters the LAN listener itself: the same path allowlist,
  dropped headers, gate and limits on time and size. It never reaches the
  loopback server. `getClientAddress()` is `192.0.2.1`
  (`RELAYED_CLIENT_ADDRESS`), a reserved address, whatever the phone or the relay
  claims, so a limit per client address treats all relayed phones as one. Relayed
  connections do not count towards the listener's `maxConnections`; `maxStreams`
  (32) limits them.
- **Use it only with a listener that checks credentials.** Anyone who knows the
  relay endpoint can open a connection. `startLanServer` alone has no gate.
- **Unattended.** After a network failure it retries within a second, then
  waits longer each time, up to a minute, with a random part. It pings every 20
  seconds, so a connection that died during sleep is replaced within about 35
  seconds of waking. It never stops trying; `retryNow()` skips a wait.
- **Refused.** `status()` is `{ state: 'refused', reason, retryAt }` when the
  relay says no: `entitlement` (the account does not include remote access),
  `limit` (too many desktops), `replaced` (a copy of this install is connected)
  or `unauthorized`. It tries again about every 5 minutes. A relay that is down
  or cannot decide is `waiting`, not `refused`. The app and the LAN listener
  carry on in every case.
- **Register `remote.desktopId`** with the service that grants access. It is the
  hash of a key derived from the LAN identity, and no secret: register it before
  showing the first ticket that contains it.

Phones are served only while the LAN listener is listening. After stopping and
starting it, create a new remote access object for the new listener. The
protocol, threats and what a relay can still see are in the
[relay's README](../access-relay/README.md).

### Idle sleep, folder picker and wrapper exit

`@happyvertical/smrt-macos/host` (or the matching Linux or Windows entry)
gives the sidecar access to native features of the wrapper that started it.
Opt in from the app's Node sidecar entry.

```js
// start.js: the first thing it does, on the main thread
import { connectDesktopHost } from '@happyvertical/smrt-macos/host';

const host = connectDesktopHost({ onHostExit: () => stop(0) });
```

Make the package a regular dependency of the app so that the bundle carries
it. Call `connectDesktopHost()` before deleting environment variables; it
removes its own marker, `SMRT_DESKTOP_HOST_CHANNEL`, so child processes do not
inherit it. Later calls, from any module of the process, return the same host.
Outside the wrapper `host.available` is `false` and both features reject with
`host-unavailable`.

**Wrapper exit.** When the wrapper process disappears without stopping the
sidecar (Force Quit, out of memory, `kill -9`), `onHostExit` runs once. The
default runs the registered `SIGTERM` listeners, so an app that already stops
on SIGTERM needs no option. As the wrapper would, the client then ends what is
left of the sidecar's process group: when the sidecar exits, or after ten
seconds if it does not. Without this call the sidecar outlives a force-killed
wrapper and keeps its data directory's lease. On Windows the signal is the
same closed pipe and the forced step is `taskkill /T /F`; that path has no
recorded run.

**Idle sleep.** `host.acquireIdleSleep` is the `acquire` that
`withIdleSleepInhibition` (`@happyvertical/smrt-macos/managed-inference`) takes:

```js
const release = await host.acquireIdleSleep(); // rejects if it cannot
try { await job(); } finally { await release(); }
```

Overlapping jobs may each hold a lease. The wrapper ends the OS inhibitor with
the last release, when the sidecar exits or crashes, and on quit; the OS ends
it if the wrapper dies. A sidecar crash is noticed within about a second. A
rejection is a `DesktopHostError` with `code` `unsupported` (this system has no
inhibitor), `failed` (the system refused), `timeout`, `host-unavailable` or
`host-gone`; show it, because the computer may then sleep during the job. The
wrapper logs it too.

| System | Mechanism | Limits |
| --- | --- | --- |
| macOS | `PreventUserIdleSystemSleep` power assertion | |
| Windows | `PowerRequestSystemRequired` power request | On battery, Modern Standby computers end it five minutes after the sleep timeout |
| Linux | The session's own power manager (`org.gnome.SessionManager`, otherwise `org.freedesktop.PowerManagement`) plus a systemd-logind `idle` inhibitor | A session with neither rejects with `unsupported`. Tools that suspend on their own timer without asking either, such as a `swayidle` command, are not covered. Some KDE Plasma versions also keep the screen on |

Only automatic sleep is blocked. The display may turn off, and closing the
lid, choosing Sleep or an empty battery still sleeps the computer.

**Folder picker.** The dialog opens only from a click in the app's window, so
the sidecar offers a pick and the page shows its link:

```js
// in an owner-only route or load function
const offer = await host.offerFolderPick({ title: 'Choose a folder to watch' });
offer.result.then((result) => {
  // { status: 'picked', path } or { status: 'cancelled' }
});
// give the page offer.href: <a href={offer.href}>Choose folder…</a>
```

Each offer works for one click; make a new one after `picked` or `cancelled`.
The page never receives the path from the wrapper: tell it what the owner
chose from the sidecar, for example by polling an owner-only route.
`offer.withdraw()` drops an unused offer, and only the newest 32 are kept
(`expired`). The link must be a real `<a>`; a scripted `click()` does nothing.
There is no picker in a [cloud window](#cloud-window-apple-silicon-macos-14-or-later)
(`unsupported`). Agents name a folder path through the app's own API, which
must check it as it checks a picked one.

**Who can use it.** The channel is the sidecar's own stdin and stdout pipes:
no port, socket, file or page IPC exists for a web page, an agent token or
another user of the computer to reach. Requests carry a token drawn at every
launch and sent only over that pipe, so text that reaches the log cannot forge
one. The app decides which of its routes call these functions: keep them behind
the owner session. Do not give a child process the sidecar's stdin
(`stdio: 'inherit'`), and do not read stdin elsewhere. In a worker thread,
`connectDesktopHost()` is unavailable; ask the main thread with a message.

### Reusable workflow

`.github/workflows/desktop-consumer-build.yml` is a `workflow_call` workflow
for a consuming repository (consumer apps call it). It
resolves the desktop scripts through the target packages in the caller's
installed CLI dependencies. Match the workflow pin to a CLI version that
includes the desktop target packages.

Without `release` (pull requests, the default) it checks out the caller,
installs the caller's locked tree (`pnpm install --frozen-lockfile
--ignore-scripts`), builds the app, runs `smrt desktop bundle` and `smrt desktop
build --smoke` per target on a hosted runner (macOS and Linux, each x64 and
ARM64, and Windows x64) and, outside pull requests, uploads the unsigned installer (one
`installer.tar` per target, so macOS `.app` modes survive). `contents: read`,
no secret, no environment.

The default app build is `pnpm --dir "$APP_DIR" exec smrt app build`.
Set `use_package_build_script: true` in the caller's `with` inputs if its
`package.json` has a `build` script that composes the desktop app before
bundling. The workflow runs that fixed script from `app_dir` after the frozen
install. The script must produce the build output consumed by `smrt desktop
bundle`. pnpm's automatic install and implicit `prebuild` and `postbuild`
scripts are disabled for this invocation. A missing or failed `build` script
stops the job before bundling. This option applies to the unsigned build job
in both pull-request and release runs.

On a GitHub-hosted Mac, `smrt desktop build --smoke` creates a temporary
login Keychain inside the smoke test’s private home directory. It contains
only test data. The smoke deletes it before removing the directory, even
after a failed launch. This exercises native Keychain storage independently
of the signing job. Local and self-hosted builds skip this setup.

With `release: true` (default branch only) it builds, signs, notarizes and
publishes. The table shows the default `desktop-release` environment.

If another workflow needs a different approval policy on `desktop-release`,
set `use_manual_release_environment: true` in the caller's `with` block.
This selects `desktop-release-manual` for preflight, every signing job and
publication. Create that environment in the caller's repository first, require
a reviewer, disable administrator bypass, restrict deployments to the default
branch alone and supply its signing secrets. Both environments have the same
checks. The option defaults to `false` and never enables a release by itself.
Unsigned jobs use neither environment.

| Job | Environment | Secrets | What it does |
| --- | --- | --- | --- |
| `tools` | none | none | installs the caller's locked tree (`--ignore-scripts`) and hands the packaged release scripts, signing-tools lockfile and Node pin table to the environment jobs as an artifact; the environment jobs never install the caller's dependencies, so no caller-controlled code runs next to a secret |
| `release-preflight` | `desktop-release` | all eight, one step, presence only | fail closed: the environment is protected (required reviewers, no admin bypass, deployment branch exactly the default branch; needs `actions: read`), every secret, a real `updaterPublicKey` in `smrt-desktop.json`, a non-empty `bridge_path`. Nothing builds until it passes |
| `build` | none | none | bundle (`--require-verified-pins`) and unsigned installer per target; uploads the bundle and the unsigned output as artifact directories |
| `sign` | `desktop-release` | three named steps (macOS and Linux) | re-verifies the bundle against the packaged Node pin table, signs and notarizes the macOS app and dmg, signs the updater archive, verifies it against the committed key; no cargo, no `smrt`, no app build |
| `publish` | `desktop-release` | none (`contents: write`) | serialized by a `desktop-release-publish-<repo>` concurrency group (`cancel-in-progress: false`); needs every leg; verifies every updater signature against the committed key, writes the `desktop-latest` prerelease and `latest.json` in the CALLER's repository |

Signed releases require a `smrt-desktop` pin that ships the rolling release
version guard. The tools job checks the pin before the release builds or signs
anything. Unsigned consumer builds do not use the packaged release tools.

The eight macOS secrets are `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`,
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. All are
required for a release; there is no unsigned-release switch. Linux builds are
signed as the exact final `.deb` bytes and listed under Debian-specific updater
keys on either architecture. The default installed Linux app continues to use
the system package manager without an updater endpoint.
The macOS signing step grants the hardened-runtime `allow-jit` entitlement only
to the verified Node sidecar, which needs it to execute V8-generated code.
Choose `x86_64-pc-windows-gnu` with `release: false` to build and smoke-test an
unsigned NSIS installer. It needs a `@happyvertical/smrt-desktop` that knows the
target; earlier versions know only the MSVC targets, which this workflow
refuses. `aarch64-pc-windows-gnullvm` is built on Linux, then installed and
launched on a Windows ARM64 runner by a job of its own (`smoke-windows-arm`). The default targets remain macOS ARM64 and Linux x64.

#### Windows releases (Authenticode through Azure Artifact Signing)

Adding `x86_64-pc-windows-gnu` or `aarch64-pc-windows-gnullvm` to a
`release: true` call signs that Windows leg. The ARM64 one compiles and packages
on Linux; only its signing uses Windows. It needs at least one macOS or Linux target alongside it, and a
`@happyvertical/smrt-desktop` that ships `sign-relay.mjs` and
`release-windows.mjs` (the `tools` job fails with "pin a version that signs
Windows releases" otherwise; macOS and Linux releases never read them).

Authentication is GitHub OIDC only; there is no client secret. Set these six
secrets in the caller's selected release environment (all are required once
Windows is a release target and the preflight names any that are missing):

| Secret | Value |
| --- | --- |
| `AZURE_TENANT_ID` | Entra tenant of the signing app |
| `AZURE_CLIENT_ID` | the app registration |
| `AZURE_SUBSCRIPTION_ID` | subscription holding the signing account (for `azure/login`) |
| `AZURE_SIGNING_ENDPOINT` | regional endpoint, for example `https://eus.codesigning.azure.net/` |
| `AZURE_SIGNING_ACCOUNT` | the Artifact Signing account |
| `AZURE_SIGNING_CERT_PROFILE` | the certificate profile (public trust) |

In Azure the app needs a federated credential with subject
`repo:<owner>/<repo>:environment:desktop-release` by default, or
`repo:<owner>/<repo>:environment:desktop-release-manual` when opted in.
Grant the `Artifact Signing Certificate Profile Signer` role on the account
or profile. The subject is bound to the environment, so a job without it
cannot sign even with
`id-token: write`. The calling job must grant `id-token: write` (GitHub checks
the caller's permissions even for skipped jobs, so every caller that picks up
this workflow version adds it). The optional `windows_publisher` input pins a
substring of the signer subject.

NSIS packs the executables into the installer, so each Windows leg is four hops
around the signing identity: `build` runs `smrt desktop build --sign-relay
record`, which routes every binary Tauri would sign (app executable, sidecars
that are not already signed, resource DLLs, NSIS plugins, uninstaller; not the finished installer, which `sign-windows` signs) through a
`signCommand` that only copies it out; `sign-windows-binaries` signs exactly
those files and checks each; `repack-windows` (no environment, no identity) runs
`smrt desktop build --sign-relay apply` to package again with the signed files
put back; `sign-windows` signs the installer, extracts it and requires `Valid`
and timestamped on every executable inside (the Node sidecar keeps its own
publisher signature) and a single signer for everything else, then signs the
updater payload over those exact bytes. `publish` takes the Windows entry
(`windows-x86_64`, `windows-x86_64-nsis`; `windows-aarch64` for ARM64) into `latest.json` like the macOS one
and still needs every target. The launch smoke runs on the unsigned pull
request build; the release pass cannot combine it with the relay.

Each hop exchanges target-qualified artifacts.

The relay also carries what Tauri's `signCommand` never sees on its own: the
`*.node` addons and DLLs shipped as resources (relayed before Tauri builds, in
sorted order) and the NSIS uninstaller (handed over by
`!uninstfinalize` as a `*.tmp` PE, or without an extension on Linux). Both are signed as `.dll`/`.exe` and put back by kind.

Known limits: the extraction check fails closed on any other executable that is
neither relayed nor signed. The apply pass finds each signed file by content, or
by name for what the second build makes anew, and fails when that is ambiguous
or a recorded file is left over. Neither has run against a real certificate
profile.

What the caller commits: `smrt-desktop.json` with the product identity,
`icons` and `updaterPublicKey` (the public half of the Tauri updater key; the
private half stays in the selected environment), the icon files,
the lockfile pinning `@happyvertical/smrt-desktop` (and `@happyvertical/smrt-cli`,
which provides `smrt`), and a `bridge_path`: the file in the installed
`@happyvertical/smrt-app-cli` (see "Bridge"), or a committed one.
What the caller creates in its repository settings: the selected release
environment (restricted to the default branch, required reviewers, the secrets
above). macOS signing uses the hosted `macos-15` runner and Windows signing
uses `windows-latest`. Linux staging uses the corresponding hosted Linux
runner. The reusable workflow accepts no runner override.

```yaml
# .github/workflows/desktop.yml in the consuming repository
name: Desktop
on:
  pull_request:
  push:
    branches: [main]
# The called workflow asks for contents: write (publish), actions: read (the
# environment check) and id-token: write (the Windows signing jobs), and GitHub checks that against the caller even for runs
# that never release. Every job in the
# called workflow narrows its own token again; pull requests from forks get a
# read-only token regardless.
permissions:
  contents: write   # publish
  actions: read     # the environment-protection check
  id-token: write   # Windows signing (OIDC); required even if no Windows target
concurrency:        # one release run at a time; never cancel one mid-publish
  group: desktop-${{ github.ref }}
  cancel-in-progress: false
jobs:
  desktop:
    uses: happyvertical/smrt/.github/workflows/desktop-consumer-build.yml@<commit sha>
    with:
      app_dir: .
      targets: aarch64-apple-darwin,x86_64-unknown-linux-gnu
      bridge_path: node_modules/@happyvertical/smrt-app-cli/dist/bin/smrt-mcp-bridge.mjs
      smrt_desktop_version: <the version the lockfile resolves>
      # Unsigned on pull requests; signed and published only from main.
      release: ${{ github.event_name == 'push' }}
    # The signing secrets live in this repository's `desktop-release` environment.
    secrets: inherit
```

Pin the workflow by commit SHA. `bridge_path` is relative to the repository
root, so prefix it with `app_dir` when that is not `.`.

Secrets: GitHub requires the caller to pass secrets to a called workflow
(`secrets: inherit` or by name), and a job that names an `environment` takes
that environment's secret over a passed one of the same name. Use `secrets:
inherit`: a `secrets:` mapping is written in the calling job, which cannot name
an environment, so it has no value for an environment-only secret. GitHub documents `inherit`
for callers in the same organization or enterprise as this repository. The
environment is the CALLER's; this repository's secrets are never involved.
Unsigned runs need none of it, and a pull request run reads no secret.

Inputs: `app_dir`, `targets`, `release`, `use_manual_release_environment`,
`smrt_desktop_version` (empty means the
lockfile's version; a different value fails the run), `bridge_path` (required: the bundler has no default, and on a release the
preflight refuses an empty value too), `node_version`, `pnpm_version`. Artifact names (`desktop-bundle-<target>`,
`desktop-unsigned-<target>`, `desktop-release-<target>`) are run-wide: call the
workflow once per run. Set your own workflow-level `concurrency` as in the
example; the called `publish` job also serializes itself.

A release needs these owner inputs in the consuming repository, and the
preflight refuses until each exists (nothing is defaulted or generated):

- the selected release environment, protected as the environment check demands:
  at least one required reviewer, admin bypass off, and a deployment branch rule
  of exactly `main` (selected branches);
- the eight secrets above in that environment;
- `updaterPublicKey` in `smrt-desktop.json` (the public half of the updater key
  whose private half is `TAURI_SIGNING_PRIVATE_KEY`), a real `bundleId`, and
  icons.

Proven from a repository outside this one (smrt#4965): the unsigned build and
launch smoke on macOS arm64 and Linux x64, on a pull request with no secrets,
and the release jobs skipped when `release` is off. The Windows MinGW and
ARM64 Linux release legs still need hosted-runner qualification.

Not proven by a real run: that environment secrets reach the called jobs as
written, the environment check's `actions: read` token permission (it fails
closed if GitHub refuses it), the `contents: write` publish, and the macOS
signing and notarization legs, which have only been exercised through this
repository's own release workflow structure, never with real Apple
credentials. A builder without `updaterPublicKey` writes an invalid
placeholder key into the installer (never the wrapper's own key), which the
release preflight rejects.

### Cloud window (Apple silicon, macOS 14 or later)

Set `cloudOrigin` in `smrt-desktop.json` to open a product's HTTPS UI while
the wrapper supervises its bundled local companion.

```json
{
  "cloudOrigin": "https://work.example"
}
```

Use a canonical lower-case HTTPS DNS origin. A nondefault port and a single
trailing slash are allowed. URLs with paths, queries, fragments, user
information, wildcards, IP address literals or localhost names are rejected.
Cloud mode is incompatible with `privateDocuments`. Omit `cloudOrigin` to
open the loopback UI with its existing owner-link flow.

The native wrapper starts the cloud window at the configured origin and applies
the same scheme, host and port check to every subsequent navigation target.
It denies popups, including same-origin popups. Reopening raises the existing
window with its navigation policy in place. Cloud mode uses a persistent
WebKit store specific to the product bundle identifier and cloud origin.
WebKit retains eligible cookies across launches. Changing the bundle
identifier or origin selects a different store.

The cloud window receives no Tauri command permissions, native document
protocol, companion owner link, launch secret or local session cookies.
The companion still starts on loopback and the supervisor controls its health,
restart and shutdown. Protect companion endpoints with the companion's own
authentication and request-origin checks. The native navigation policy does
not filter ordinary browser network requests to public endpoints.

`smrt desktop build --smoke` checks that the unsigned wrapper initializes the
configured window, supervises the companion on loopback and shuts it down
without logging secrets. The window log records native initialization. A
rendered HTTPS page, real navigation redirects and popups, authenticated
companion requests from the renderer, browser OIDC return links,
real account session replay across launches, tray lifecycle behavior and signed installers
or updates each require their own installed validation. See the
[wrapper verification guide](wrapper/README.md#cloud-window-verification).

### Private PDF windows and native Save (Darwin arm64)

Products opt in through `smrt-desktop.json` (the public
`PrivateDocumentsPolicy` type is exported from `./bundler`):

```json
{
  "privateDocuments": {
    "routes": ["/admin/resume-assets/:id/pdf"]
  }
}
```

This policy is carried by both `smrt desktop build` and the normal built-app
native packager. Omission disables private document windows. Only Darwin arm64
is supported; other platforms deny these actions. Routes are exact templates:
`:id` matches one nonempty ASCII alphanumeric, underscore or hyphen segment.
There are no wildcards or prefix grants. Routes have at least two segments,
are at most 256 characters, and cannot contain empty segments, dots, percent
escapes, query strings or fragments. Reserved auth, login, logout, setup,
owner (including compact/underscore spellings), sign-in/sign-out, OAuth,
callback, session, secret, credential, onboarding, proof, token, `_runtime` and MCP segments are
always denied, even if configured. The manifest's owner-claim route and its
children are also denied. Policy objects reject unknown fields, duplicates,
empty route lists and more than 16 routes.

A normal same-origin PDF anchor in the main app frame with `target="_blank"`
opens an independent
native document window. The opener receives no scriptable child. A host initialization script captures
trusted `_blank`/`download` anchor activations before WebKit can suppress them
and passes an untrusted requested URL through a native-intercepted action.
Primary pointer clicks and keyboard Enter are supported. Script-generated
popups and browser context-menu opening are unsupported; right-clicking these
anchors instead shows guidance to use the link and the preview Save action.
PDF viewer toolbar/context-menu saving is unsupported; use **Save PDF…**.
A random per-window action capability is kept in a main-frame-only closure
and checked natively; forged actions from foreign frames or other windows are
denied. The active native main-window URL must match the current supervisor
origin. The native policy and authenticated server retrieval decide access; no renderer
credentials, bytes or IPC capability are accepted. Native new-window requests without the main-frame action capability are denied
with guidance in the main-window title. The WebKit download delegate stays
unregistered, so WebKit cancels automatic downloads before issuing a request. Trusted main-frame `download` anchors use the same validated preview flow;
they never write automatically. Other WebKit download requests are cancelled.
Existing inline iframes stay in the application. The document window's explicit
**Save PDF…** link opens the native destination/filename panel. Close the window
to discard the preview. A product does not need renderer IPC or a downstream
wrapper modification.

Only the exact active supervisor HTTP origin (`127.0.0.1` and its allocated port)
is permitted. Userinfo, other hosts, ports and schemes are refused. For opted-in products, main-window
navigation is also restricted to that origin; products without the policy retain
their existing navigation behavior. The host reads the main WebView's
existing cookies, including HttpOnly cookies, natively, selects exact-host live
non-Secure cookies whose RFC cookie path matches the document route, and performs
one GET over the HTTP loopback origin. The preview window never receives these
credentials.
The server's existing resource/owner/tenant authorization still executes; this
policy grants no server access. Redirects are never followed, proxy environment
variables are ignored, and credentials/URLs/private bytes are never logged or
sent to an external browser. Responses must be HTTP 200 with `application/pdf`,
a PDF header and final EOF marker, and match the declared length when present.
Transfers have a 20-second deadline and a 20 MiB limit. Login HTML, partial
responses, failed authorization and invalid/truncated documents fail closed with
retry guidance.

Each preview uses an isolated incognito WebView and private in-memory bytes,
bound to its native WebView identity by the custom protocol. Other app/document
windows cannot read those bytes by guessing a URL. No preview file is created;
closing a window drops its stored bytes. At most four document windows and one
retrieval can exist at a time. Document windows deny external navigation,
new windows and automatic downloads.

Save rechecks the current native app session against the same resource before
opening the destination panel; a signed-out or newly unauthorized session is
denied. If the server PDF changed, close the preview and reopen it. Save uses
the exact validated preview bytes. Choose a new plain filename ending
`.pdf` (ASCII letters, digits, spaces, underscore, hyphen or dot; at most 128
characters; no leading dot). **Existing files are never overwritten**, including
symlinks, even if the native panel offers a Replace confirmation. Choose another
filename and retry. The destination's parent directory is pinned by a file
descriptor; a private exclusive sibling file is synced and published atomically
with macOS `RENAME_EXCL`, which moves the temporary without replacing anything. A concurrent destination creation
fails without replacing it. Direct symlink parent directories are refused.
Cancellation writes nothing; invalid destinations and native failures display
retry instructions. Open/preview/Save never approves or sends application data.

## Opt-in local inference and model bank

[Managed llama.cpp](agents/managed-llama.md) documents the optional Qwen4 pack,
the pinned runtime, the fit estimate, and sidecar integration.

### Managed inference migration

**Release notes for #6768.** Apps upgrading from 0.83.1 can replace the direct
desktop dependency for managed inference with their OS package. Use
`@happyvertical/smrt-macos`, `@happyvertical/smrt-linux` or
`@happyvertical/smrt-windows`. The table gives subpaths relative to the old
shared package and the new target package.

| Previous subpath | Public target subpath | Imports |
| --- | --- | --- |
| `/local-inference` | `/local-inference` (browser-safe) | `LocalInferenceReadiness`, `ManagedLocalInferenceAvailability`, request, reply and error contracts |
| `/model-bank` | `/managed-inference` (Node) | `createModelBank`, `ModelBankOptions`, `ModelBankCatalog`, `ModelPackManifest`, `ModelPackFile`, `ModelPackDisclosure` |
| `/local-llama` | `/managed-inference` (Node) | `LLAMA_MODEL_CATALOG`, `DEFAULT_LLAMA_MODEL_PACK`, `checkManagedLlamaRuntime`, `createOnDemandLlamaProvider`, `createManagedLlamaProvider` |
| `/managed-local-model` | `/managed-inference` (macOS Node) | `registerPackagedDesktopManagedLocalModel`, `desktopManagedLocalModel`, `mountManagedLocalModelRoutes` |

The OS package binds storage, runtime checks and provider creation to the
running platform. A different OS reports `unsupported-backend` at preflight
and refuses bank and provider construction. The existing hardware and file
checks still apply. Linux and Windows archive integrity alone cannot qualify a
runtime. Keep inference opt-in. The app decides which models to offer, enforces
owner access and license consent, and routes requests. Failed local requests
stay local. The separate `smrt-inference` package handles tier routing and
bindings without taking ownership of desktop files or child processes.

**No data migration is required.** Keep the same app profile, data root, model
IDs, revisions, file pins, license notices and runtime directory. This reuses
the verified inventory and license acknowledgments. Preserve any explicit
`modelId` and `accelerator`. Omitting the model still selects the legacy Qwen4
binding. Choose `DEFAULT_LLAMA_MODEL_PACK.target.id` explicitly for a new host
that wants the smaller candidate. Stop the provider when the sidecar exits.

### Model bank operations

The installed Node sidecar owns managed model transfers, verification and
storage. In a desktop build pass the wrapper's `SMRT_DATA_DIR` as `dataRoot`.
The bank keeps its files under `model-bank-v1` in that directory, which belongs
to the app and persists through installer updates. Run one sidecar for each
data root, as the wrapper already does. Native execution belongs to a backend
provider, which checks its own runtime provenance before use. Verifying a
model pack checks its data files and supplies no executable authority.

Apps declare a trusted `ModelBankCatalog` with `version: 1`. Each managed target
has a stable ID and one selected source revision. A pack includes a canonical
HTTPS origin, same-origin pinned source URLs, a license identifier and notice,
minimum memory, a backend and optional platform and architecture constraints.
Pin a byte length and SHA-256 for each file. Files use distinct portable
basenames so an inference backend can find its adjacent shards. Publish a new
revision when changing a pack or its license. Configure sources and the native
backend in server code.

Compose the bank with `createModelBank` from
`@happyvertical/smrt-macos/managed-inference` in a Node entry point. A host that
declares an SDK version exporting `@happyvertical/files/download` can pass
`downloadVerifiedFile` as `downloadFile`. To display accurately classified
integrity failures, pass `isDownloadIntegrityError` and check for
`VerifiedDownloadError` with its `digest-mismatch` or `size-mismatch` code.
`checkRuntime` reports whether the host can run the pack's backend: `ready`,
`unsupported-backend`, `insufficient-memory` (below a memory floor the backend
requires; the bank reports it as `incompatible`), `runtime-unavailable`, or
`runtime-missing`. With a `prerequisite` (label, licence, download size,
required disk and an `install` step), `runtime-missing` keeps the offer and
the install runs the step first as progress phase `runtime`; the status
carries `runtime` so its licence and size are shown with the pack's. A step
names its failure with `ModelBankPrerequisiteError`. Without one,
`runtime-missing` is `runtime-unavailable`. The bank also checks platform,
installed memory and available disk space, including the step's disk.

Use the existing local owner context for any interface that invokes the bank.
The browser-safe `@happyvertical/smrt-macos/local-inference` entry defines
named targets, readiness and the bounded text-provider interface. It can also
describe a system-managed provider without adding model-bank storage or a
download UI. Managed profiles expose the target ID, label, revision, notice,
size, readiness and download progress. Local target IDs are independent of
cloud tiers. The following operations are available to opted-in apps.

- List status with `list()` or `status(targetId)`. Acknowledge the license with
  `acknowledgeLicense(targetId, revision)` using the revision shown to the owner.
- Call `install(targetId)` to start or explicitly retry. Poll `status` for
  progress. Duplicate requests within the sidecar join the current install.
  `cancel(targetId)` requests cancellation while the transfer is active.
- After interruption or restart, retry reuses eligible partial transfers and
  verified shards. The disk check credits complete verified files. An
  unverified partial transfer can require additional free space before retry.
  Only a fully verified directory becomes selectable. A digest mismatch or missing shard makes an installed pack unavailable and
  eligible for repair by retrying.
- Use `resolveInstalled(targetId, { expected, signal })` only inside the
  trusted backend. It returns the verified absolute paths in manifest order.
  Backends with separately compiled pins should supply `expected` to ensure
  their pins match the bank's configured manifest. Stop a running backend
  using the pack before calling `remove(targetId)`.
- Removal retires the target's entire model data directory, including older
  versions and incomplete transfers. The acknowledgment remains valid for
  its original revision and exact license and file pins. Retrying a removal
  also clears files retired by an interrupted removal.

The trust boundary is the installed application and its private data
directory. The bank checks directory components and file links before use.
Processes running as the same operating-system user with write access to that
directory are part of the trusted host. UI calls should forward only named
target operations and their safe result fields. Keep source URLs,
credentials, filesystem paths and raw provider failures on the server.

For the fixture-backed installed-wrapper check, see the
[generic desktop example](examples/generic-app/README.md).
