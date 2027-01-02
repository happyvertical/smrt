# Managed llama.cpp runtime

Use the target package's `/managed-inference` entry in the trusted Node
sidecar. For example, `@happyvertical/smrt-macos/managed-inference` exports
the managed model catalog, the Darwin pin and `createManagedLlamaProvider`.
See [public imports and migration](../README.md#managed-inference-migration).
New hosts register `LLAMA_MODEL_CATALOG` and choose
`DEFAULT_LLAMA_MODEL_PACK.target.id`. Without a model argument the earlier
Qwen4 binding is kept.
The packaged control fetches the b13016 Darwin arm64 archive named by
`LLAMA_DARWIN_ARM64_RELEASE` on first install (below). Other hosts pass the
absolute directory containing `llama-server` and its release dylibs as
`binaryDirectory`. Initialize the
app's data ownership before creating the bank under `SMRT_DATA_DIR`, and
register the exact model pack. From the bank's `checkRuntime`
callback, call
`checkManagedLlamaRuntime(binaryDirectory, { modelId, accelerator })` to check the
platform, the pack's fit and the runtime files before offering an install.

On a supported platform where the pack fits, expose named model-bank
operations through the app's existing owner context. The owner reviews and acknowledges the exact revision's
license before installing the pack, and can check progress, cancel, or retry.
Offer the provider for use once all pinned files verify and the runtime is qualified.
[Model bank operations](../README.md#opt-in-local-inference-and-model-bank)

### Packaged desktop connection

The installed macOS product can register the managed model control from
`@happyvertical/smrt-macos/managed-inference` after its launcher chooses
`SMRT_DATA_DIR`. Pass the verified-download SDK adapter to
`registerPackagedDesktopManagedLocalModel` before importing the web host.
Registration requires the reserved privileged wrapper signals and fixes the
binary directory to `llama-runtime` under the selected profile. It performs no
transfer, opens no model bank and starts no model.

### Runtime on first use

A missing or unverified runtime does not withhold the offer on a supported
platform: `checkManagedLlamaRuntime(..., { acquirable: true })` reports
`runtime-missing`, and the bank's `prerequisite` fetches the runtime inside
the owner's install, after the same licence acceptance and offer. The
availability then carries `runtime` (label, licence `MIT` with the LICENSE
link at the pinned commit, and download size), which the offer binds and the
UI shows beside the model's licence and adds to the total. Progress reports
phase `runtime` first, then `downloading`/`verifying`, with one byte count
for both. Cancel, retry and the one-download slot are the install's own.

`installLlamaRuntime` (`runtime-install.ts`) downloads through the host's
verified adapter into `<SMRT_DATA_DIR>/llama-runtime.staging/download`,
checks the exact length and archive SHA-256 itself, then reads the archive
in-process with the bundler's tar reader: no shell and no external `tar`.
Decompressed bytes (256 MiB) and members (4,096) are capped. Any absolute or
`..` member refuses the archive. Pinned names are taken from the directory
holding `llama-server`, as the qualification harness did with
`--strip-components=1`. A symlink alias resolves only to a bare sibling name
and a hardlink only into that directory; anything else, a device, or a
duplicate pinned name refuses it. Unpinned members are never read. Each
pinned file's bytes must match its SHA-256 before exactly those files are
written as regular files (`llama-server` 0500, the rest 0400) into a
private stage, read back through `verifyRuntimeFiles`, and renamed into
`llama-runtime`. A damaged previous directory is moved aside first and
restored if the rename fails. Every failure and cancellation removes the
stage; the partial download is kept for the adapter to resume, except after
an integrity failure. A second install for the same data root is refused.
Failures map to `integrity-failure`, `transfer-failed` or, when the runtime
still does not verify after install, `runtime-unavailable`; the pack and the
owner's AI settings are untouched. An installed pack whose runtime later
goes missing shows `not-installed` with reason `runtime-unavailable`, and
its install fetches only the runtime. On an unprivileged browser
sidecar the product can register informational planned model metadata with
`registerDesktopManagedLocalModelPlan`. It supplies no management capability.

Both hosts can mount `mountManagedLocalModelRoutes` at
`/api/connect-ai/managed-local-model`. Supply live owner, tenant and exact
session resolution plus a host-owned, idempotent selection write. Every
management action requires the same-origin request and a short-lived offer
for the displayed pack and its current operation state. Download requires the
displayed license and an explicit acceptance. Retry uses a new offer without
automatically resuming on restart. Poll for progress after starting a transfer.
Cancel stops the active transfer before atomic promotion. Use verifies the
pack and runtime before the host persists the choice. Only a separate explicit
text request can launch the provider. Call the control's `stop` during host
shutdown to cancel pending transfers and stop the worker.

### Several packs and hardware disclosure

`LLAMA_MODEL_CATALOG` lists every curated pack (Qwen3.5 4B, 9B
and 27B, then Qwen4);
`llamaModelPack(id)` resolves one and `ManagedLlamaSelection { modelId }` binds
a runtime to it. The routes' top-level `availability`, `offer` and
`blockedReason` still describe the owner's selected pack, else the first, with
the original three blocked reasons. The privileged response also carries
`availabilities[]`, one entry per pack: `availability` (target, license,
`expectedBytes`, an optional `runtime`, readiness with `progress.phase` of
`runtime`, `downloading` or `verifying`), `selected`, its own `offer`, a specific `blockedReason`
(`insufficient-memory`, `unsupported-platform`, `insufficient-disk`,
`memory-unreadable`, `runtime-unavailable`, `unavailable`), `memory`/`disk`
numbers, an optional `licenseTextUrl` (the licence text's page, outside the
offer and the installed pack's identity, so correcting it asks nothing of the
owner) and, on a supported platform, `fit` (below). `insufficient-memory`
with readiness state `unavailable` is a momentary shortage of available
memory; with `incompatible` the pack is estimated too large for the machine.
`memory-unreadable` is an available-memory reading that failed; it is
refused like a shortage. `runtime-unavailable` is a pinned runtime that is
missing or fails verification. `qualification-required` remains in the
types for published consumers and is never emitted: no allowlist gates the
offer. The app-shell MCP status reports the same
codes, and the Connect AI card words each one differently. The
numbers are read-only and are never part of an offer, so a change in the
disclosed numbers alone does not stale it. A pack in a download state whose
available memory falls below its floor (or cannot be read) changes readiness
to `unavailable`, so its offer goes stale and a pending download is refused;
an installed or running pack is not affected. An offer is bound to its pack. One download
runs at a time (`download_in_progress`), a license is accepted per pack, and
selecting another pack stops the running model.

Model status does not qualify a new profile. A previously verified 35 GB pack
must be rehashed after a sidecar restart before it is ready. Concurrent reads
share a verification in progress. A planned pack label and estimated size
describe future work and do not make that pack selectable.

Call the provider's asynchronous `start(signal?)` from trusted lifecycle
control. A start verifies the entire pack through the bank, then stages
only the pinned executable and its pinned release dependencies in a private
directory. llama.cpp receives the canonical first GGUF file path. For Qwen4 it
loads the second shard by its adjacent GGUF split filename. Concurrent starts join the first
attempt, whose caller owns startup cancellation. Stop the provider before
removing or replacing the installed pack. The host should call `stop()` on
shutdown.

For a text feature that starts the model on the first explicit request,
use `createOnDemandLlamaProvider` with the same options. Its read-only
`status()` checks whether the supported host, pinned runtime, and verified
pack can start. `complete()` starts the worker if needed and checks actual
readiness before submitting the user's request. Passing the selected
provider into a text feature does not start the model. A separate watchdog reaps llama.cpp when the host pipe closes,
including on abrupt host exit, and clears the private socket and key file.

The subprocess uses a private Unix-domain socket with no network listener,
a per-run bearer key passed by file, a minimal environment, and explicit
offline/local-model flags. The host checks the health response, exact model
alias and local path, configured context length, one slot, awake state and
the requested image capability. A successful completion probe completes startup.
Consumer calls use the existing OpenAI-compatible chat message, token-limit,
content and finish-reason mapping over `node:http` on the private socket.
The general SDK provider targets TCP URLs and cannot take a Unix-domain
transport. Consumer calls reject incomplete output and allow one active
generation per runtime. The sidecar admits one managed runtime allocation. Changing pack
waits for an answer in progress. A host calls the control's `unload(keep?)`
after the owner's choice changes to free the model's memory the same way,
without shutting the control down as `stop()` does. Lifecycle status and errors omit logs, filesystem
paths, keys, prompts and raw responses.

### Fit estimate

Any supported platform (one with a runtime pin: today Darwin arm64) gets the
offer. `fit.ts` is a pure estimator that takes only weight bytes and a
context, so it also serves a future user-supplied GGUF:

```
model    = weightBytes x 1.2 + contextTokens x 128 KiB + 512 MiB
required = model + 3 GiB system reserve
floor    = model / 2   (free memory needed at offer and start)
verdict  = too-large    if required > total memory
           comfortable  if required <= 2/3 of total memory
           tight        otherwise
```

Every constant is an estimate. It is calibrated against the one measured
configuration (Qwen3.5-4B Q4_K_M, context 8192, peak RSS 3.43 GB text-only;
the estimate is 4.90 GB) and against Qwen4-35B, which sat at warning memory
pressure on 64 GiB and comes out `tight` there. Weight bytes include the pinned
`mmproj-*` projector only for image requests. Each pin's
`minimumMemoryBytes` is the pack's `required` at the default context of
8192, so the bank refuses a too-large pack as `incompatible` /
`insufficient-memory`. Only `too-large` and insufficient disk block an
offer; `tight` is offered with a warning. The privileged route discloses
`fit` per pack: `verdict`, `estimatedBytes`, `requiredBytes`,
`availableFloorBytes`, `contextTokens`, `totalMemoryBytes`,
`availableMemoryBytes` (`null` when unreadable), `freeDiskBytes`,
`requiredDiskBytes` and, on a machine matching a measured configuration,
`verified: true`. These figures are never part of an offer.

`VERIFIED_CONFIGURATIONS` in `qualification.ts` is data, not a gate. Keyed
`<llama revision>:<pack revision>:<hw.model>:<Darwin release>` and matching
the exact total memory, it adds the `verified` badge and the measured launch
settings (device `MTL0`, context 8192). Elsewhere the runtime omits
`--device`, so llama.cpp picks the Metal device, and uses context 8192.

### Memory checks and where they apply

The host check has two scopes (`QualificationScope` in `qualification.ts`).
`host` checks the platform and the pack's estimated total-memory
requirement; status, `checkManagedLlamaRuntime` and the bank's
`checkRuntime`/`resolveInstalled` path use it, so a too-large pack is always
refused. `start` (the default) adds the estimate's available-memory floor
(`minimumAvailableMemoryBytes`). It is applied when the control
decides to offer a download (`availableMemoryShortfall` turns an offer state
into `unavailable` / `insufficient-memory` or `memory-unreadable`, and
`install` refuses the same way) and
when `LlamaRuntime.start` launches the model. It never flips an installed or
running pack on a status poll: the floor is an early rejection check, and a
loaded model itself consumes that memory.

On macOS, available memory is `(free + inactive + speculative + purgeable)`
pages from `/usr/bin/vm_stat` times its page size (`available-memory.ts`),
cached for five seconds. `os.freemem()` counts only free pages there and
swings by gigabytes on an idle Mac. Output that does not parse, a spawn error
or timeout, or a value above physical memory reads as `'unreadable'`, which
fails closed with its own reason, `memory-unreadable`. Other platforms keep
`os.freemem()`.

## Lightweight model and portable runtime archives

For 16–32 GiB desktops, the preferred managed candidate is
[Unsloth Qwen3.5-4B Q4_K_M](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523),
Apache-2.0. Its pinned publisher LFS objects are **2,740,937,888 bytes** for the
model and **672,423,616 bytes** for its F16 image projector. The complete pack
is 3,413,361,504 bytes. The fit estimate above decides which machines are
offered it. Keep the 35.2 GB Qwen4 pack as a
separate optional choice. Text Help launches with `--no-mmproj`. The managed
Qwen3.5 packs can load their own pinned projector for image chat.

Check `provider.vision === true` on the selected provider. Pass one prepared
JPEG or PNG of at most 512 KiB as `image: { mimeType, bytes }` to `chat()`.
Use a final user message and supply the image as a `Uint8Array`. The sidecar
encodes the bytes as an inline image for the private socket. Validate and
resize the image in the host before calling this API. A URL or path cannot
stand in for the bytes.

The on-demand provider switches modes between answers. For a manually
started provider, call `start(signal, true)` before an image request. Starting
in image mode checks memory including projector weights and verifies the
ordered pack files again. The text-only measurement badge never qualifies
an image run. Missing vision capability, insufficient memory or a failed
startup refuses the request without retrying with just the text. A response
cut at the output limit raises `LocalIncompleteReplyError`.

The shared implementation uses `selectLlamaRuntimeArchive(process.platform,
process.arch, accelerator)` to select one exact portable runtime archive pack.
The catalog contains these [b13016 publisher release assets](https://github.com/ggml-org/llama.cpp/releases/tag/b13016)
at source revision `fac2b1567e5ad734819fb2d30287d7e64721255d`:

| Target | Backend | Total archive bytes |
| --- | --- | ---: |
| Linux x64 | CUDA 12.8 | 824,325,066 |
| Linux x64 | Vulkan | 36,548,037 |
| Windows x64 | CUDA 12.4 | 767,276,384 |
| Windows x64 | Vulkan | 38,631,857 |

`createLlamaRuntimeArchiveBank` takes the existing verified-download SDK seam
and a trusted data root, just like `createModelBank`. It has its own curated
archive target IDs under the same bank lifecycle. Keep its archive inventory
out of the model provider list. Require explicit acceptance of the pack's
MIT and, for CUDA, NVIDIA CUDA Toolkit redistribution license notices. CUDA
packs include both the llama executable archive and CUDA redistribution
archive. The bank only marks the archive pack ready after all files pass exact
byte/digest verification and atomic promotion; interrupted downloads resume
through the supplied verified transfer. `resolveInstalled(id, { expected })`
returns verified archive paths to trusted setup code. This status does not
admit inference or execute extracted code. Reserve additional disk space for
extraction and the model. Unsupported architectures and combinations have no
automatic fallback.

Linux Vulkan and CUDA 12.8 have independently verified ELF dependency hashes
from the matching release archives for staging through the existing private
Unix socket lifecycle. CUDA setup extracts both verified archives into private
storage and copies `libcudart.so.12`, `libcublas.so.12` and
`libcublasLt.so.12` from the companion archive into the llama release directory.
Use this directory as `binaryDirectory`; the runtime stages its exact pinned
files and verifies the copied bytes in a bounded stream. The CUDA verification
preflight is bounded at 60 seconds to allow reading the large libraries. The
runtime requires the host NVIDIA driver (`libcuda.so.1`); record its identity
and compatibility when qualifying the hardware. The control does not
start a Linux runtime yet.

For Windows x64, `prepareWindowsLlamaRuntime(archiveBank, accelerator, signal?)`
derives a private runtime cache from the verified installed archive pack. The
cache is scoped to the bank's exact installed binding with no additional
revision directory. Archive, cache and staging-member paths must fit the
240 UTF-16-unit Windows runtime budget. It is reused only after all compiled
executable/DLL/notice pins reverify, and the bank's remove
operation retires its derived cache as well. The cache uses the OS-provided
`SystemRoot\System32\tar.exe` on Windows, reads only exact publisher ZIP
member names via stdout, bounds each streamed member by its pinned byte size
and verifies SHA-256 before atomically promoting a complete directory. No ZIP
member name is used to select its own destination path. A failed or interrupted
extraction has no promoted cache. Concurrent preparations share the first
attempt and its cancellation signal. The caller must have initialized the
app's private data custody before creating the archive bank. The extracted
Windows CUDA runtime includes the three verified CUDA companion DLLs; CUDA and
Vulkan still need the host GPU drivers, and both need the supported MSVC runtime
(these binaries stay as llama.cpp publishes them; our own builds use MinGW).
The desktop launcher's loopback status probe does not authenticate a listener's
server identity. The pinned b13016 Windows binaries include TLS server support.
The local inference HTTP mapping now supports a separate literal-loopback TLS
endpoint pinned to the server's per-run key using SMRT's existing connection
pin verifier. The TLS handshake must succeed before any HTTP request sends a
prompt or bearer key. A missing/wrong pin, invalid port or mixed transport fails
closed. Cancellation returns immediately and any pending handshake is reaped
within the three-second handshake bound. No plain TCP fallback is permitted.
Windows provider launch still requires verified per-run private credential and
executable DACL custody, process supervision/cleanup and actual native TLS
qualification on Windows. Neither a verified archive nor a downloaded projector
authorizes runtime activation. The
provider keeps every CUDA and Vulkan configuration unavailable. Record GPU,
VRAM, driver, OS, exact archive/model pins, runtime and idle memory pressure,
cold/warm completion, egress denial, cancellation, restart and sleep/resume
before admitting a matching configuration.

## Pins and measurements

- [Unsloth Qwen4-35B-A3B UD-Q4_K_M](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-Q4_K_M)
  is Apache-2.0 and totals **35,184,587,040 bytes**. The pinned Hugging Face
  revision lists both exact LFS byte counts and SHA-256 digests.
- [llama.cpp b13016 Darwin arm64](https://github.com/ggml-org/llama.cpp/releases/tag/b13016)
  is source commit `fac2b1567e5ad734819fb2d30287d7e64721255d`, a descendant of
  [Qwen4 support](https://github.com/ggml-org/llama.cpp/pull/33626). The
  downloaded archive matched GitHub's release asset SHA-256. Its binary
  reported `1.1.1-dev`, build `13016`, AppleClang `21.0.0.21000101`
  and Darwin arm64. The runtime separately verifies the staged executable
  and all release dylibs needed by its loader before process execution.
- The pinned executable loaded two small GGUF shards with Metal and returned
  a completion on a Mac16,9 (M4 Max, 64 GiB, macOS 26.6.2 / 25G83).
  That fixture ran with outbound IP traffic blocked. It exercises the real
  private-socket protocol and native shard loading.

### Qwen4 measurement on a 64 GiB M4 Max

The Mac16,9 (Apple M4 Max, 64 GiB RAM, macOS 26.6.2 build 25G83) resumed
the full 35,184,587,040-byte pack over HTTP 206, verified both committed
SHA-256 pins, and promoted the pack only after both shards passed.
With outbound IP traffic blocked, pinned b13016 Metal completed native
requests in 11.5–19.2 seconds from cold and 68–69 ms warm, at 68.6–74.2
tokens per second.

The packaged Tricia web UI selected Qwen4 under a supervised QA-only
override and opened a cited Help manual section. The cold end-to-end
response was 37.124 seconds. Three warm repeats were 114–128 ms. Apple
remained the default. The packaged web UI ran through a sandbox harness.
Signed installer and native-wrapper qualification are separate release
checks.

Every sample during a 16-second idle observation showed warning memory
pressure while the worker remained resident. Pressure returned to normal
after shutdown. The fit estimate therefore rates this pack `tight` on
64 GiB.
[Qualification handoff](https://github.com/happyvertical/smrt/issues/6136#issuecomment-7634967022)

To add a verified configuration, use an authorized Apple silicon host with private
local storage for the entire pack and headroom. Record interrupted/resumed
installation, rejection before both pinned shards verify, and completion
of the offline Help fixture with outbound network traffic blocked. Record
precise host and OS, the runtime and model revisions, backend, context
length, concurrency, disk bytes, loaded memory and pressure, cold/warm
latencies and output tokens/sec across repeated runs and sleep/restart.
Add an entry to `VERIFIED_CONFIGURATIONS` only after those checks pass; it
adds a badge and launch settings and never gates the offer. The narrow suite
also exercises a simulated insufficient-memory host.

## Reproducing the small native smoke

Use the verified b13016 archive and
[stories260K.gguf at TinyLlama revision 99dd1a73](https://huggingface.co/ggml-org/tiny-llamas/blob/99dd1a73db5a37100bd4ae633f4cfce6560e1567/stories260K.gguf).
Its SHA-256 is
`047bf46455a544931cff6fef14d7910154c56afbc23ab1c5e56a72e69912c04b`.
Run the extracted release's `llama-gguf-split --split-max-tensors 25 stories260K.gguf testpack`
to produce the two fixture shards. Set `SMRT_LLAMA_SMOKE_BINARY_DIRECTORY`
to the extracted release and `SMRT_LLAMA_SMOKE_FIXTURE_DIRECTORY` to the
directory of both outputs. Run the runtime tests from the repository root.

```sh
pnpm --filter @happyvertical/smrt-desktop exec vitest run src/local-llama
```

For the isolated native smoke, run the same command on macOS under
`/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network-outbound (remote ip))'`
with the fixture files already present.

## Background idle-sleep inhibition

For explicitly started installations or background inference, a trusted host
can acquire a scoped OS idle-sleep inhibitor through its wrapper or sidecar.
`withIdleSleepInhibition(acquire, job)` calls the host-owned asynchronous
acquisition function and awaits its release function when the job resolves,
fails or is cancelled. For example, the host can wrap
`withIdleSleepInhibition(acquireIdleSleepInhibition, () => bank.install(id))`.
The wrapper owns the platform-specific inhibitor implementation (macOS power
assertion, Windows execution state, or Linux login-manager inhibitor) and its
cleanup on process exit. The provider itself does not keep a permanent sleep
lease. A host must implement and measure that hook on supported operating
systems as part of its installed-system qualification.
