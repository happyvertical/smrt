# Managed llama.cpp runtime

`@happyvertical/smrt-desktop/local-llama` is opt-in in the trusted Node
sidecar. It exports the curated two-shard `QWEN4_MODEL_PACK`, the Darwin
arm64 `LLAMA_DARWIN_ARM64_RELEASE` pins, and `createManagedLlamaProvider`.
Acquire the b13016 Darwin arm64 archive named by `LLAMA_DARWIN_ARM64_RELEASE`.
Compare its byte length and SHA-256 with the committed pins before extracting
it into a private directory. Pass the absolute directory containing
`llama-server` and its release dylibs as `binaryDirectory`. Initialize the
app's data ownership before creating the bank under `SMRT_DATA_DIR`, and
register the exact `QWEN4_MODEL_PACK`. From the bank's `checkRuntime`
callback, call `checkManagedLlamaRuntime(binaryDirectory)` to check hardware
qualification and runtime files before offering an install.

On a qualified host, expose named model-bank operations through the app's
existing owner context. The owner reviews and acknowledges the exact revision's
license before installing the pack, and can check progress, cancel, or retry.
Offer the provider for use once both pinned files verify.
[Model bank operations](../README.md#opt-in-local-inference-and-model-bank)

### Packaged desktop connection

The installed product can register the shared managed model control from
`@happyvertical/smrt-desktop/managed-local-model` after its launcher chooses
`SMRT_DATA_DIR`. Pass the verified-download SDK adapter to
`registerPackagedDesktopManagedLocalModel` before importing the web host.
Registration requires the reserved privileged wrapper signals and fixes the
binary directory to `llama-runtime` under the selected profile. It performs no
transfer, opens no model bank and starts no model. On an unprivileged browser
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

`LLAMA_MODEL_CATALOG` lists every curated pack (today only Qwen4);
`llamaModelPack(id)` resolves one and `ManagedLlamaSelection { modelId }` binds
a runtime to it. The routes' top-level `availability`, `offer` and
`blockedReason` still describe the owner's selected pack, else the first, with
the original three blocked reasons. The privileged response also carries
`availabilities[]`, one entry per pack: `availability` (target, license,
`expectedBytes`, readiness with `progress.phase` of `downloading` or
`verifying`), `selected`, its own `offer`, a specific `blockedReason`
(`insufficient-memory`, `unsupported-platform`, `insufficient-disk`,
`qualification-required`, `memory-unreadable`, `runtime-unavailable`,
`unavailable`), and `memory`/`disk` numbers. `insufficient-memory` with
readiness state `unavailable` is a momentary shortage of available memory on
a qualified host; with `incompatible` the machine is below a total-memory
floor. `memory-unreadable` is a qualified host whose available memory could
not be read; it is refused like a shortage.
`qualification-required` is a host not in `QUALIFIED_HOSTS`;
`runtime-unavailable` is a qualified host whose pinned runtime files are
missing or fail verification. The app-shell MCP status reports the same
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
only the pinned executable and Mach-O dependencies in a private directory.
llama.cpp receives the canonical first shard path and loads the second shard
by its adjacent GGUF split filename. Concurrent starts join the first
attempt, whose caller owns startup cancellation. Stop the provider before
removing or replacing the installed pack. The host should call `stop()` on
shutdown.

For a text feature that starts the model on the first explicit request,
use `createOnDemandLlamaProvider` with the same options. Its read-only
`status()` checks whether the qualified host, pinned runtime, and verified
pack can start. `complete()` starts the worker if needed and checks actual
readiness before submitting the user's request. Passing the selected
provider into a text feature does not start the model. A separate watchdog reaps llama.cpp when the host pipe closes,
including on abrupt host exit, and clears the private socket and key file.

The subprocess uses a private Unix-domain socket with no network listener,
a per-run bearer key passed by file, a minimal environment, and explicit
offline/local-model flags. The host checks the health response, exact model
alias and local path, configured context length, one slot, awake state and
text-only modalities. A successful completion probe completes startup.
Consumer calls use the existing OpenAI-compatible chat message, token-limit,
content and finish-reason mapping over `node:http` on the private socket.
The general SDK provider targets TCP URLs and cannot take a Unix-domain
transport. Consumer calls reject incomplete output and allow one active
generation per runtime. The sidecar admits one managed runtime allocation. Lifecycle status and errors omit logs, filesystem
paths, keys, prompts and raw responses.

### Memory floors and where they apply

Qualification has two scopes (`QualificationScope` in `qualification.ts`).
`host` checks the platform, the pack's and profile's total-memory floors and
the exact qualified host key; status, `checkManagedLlamaRuntime`, the bank's
`checkRuntime`/`resolveInstalled` path and `qualificationBlocked` use it, so
the total-memory floor is always enforced. `start` (the default) adds the
profile's `minimumAvailableMemoryBytes`. It is applied when the control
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
`os.freemem()`. The
2 GiB floor of the admitted host was calibrated against `os.freemem()`; the
new reading is never lower, so re-measure it before admitting another host.

## Pins and qualification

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
after shutdown. Keep this configuration unqualified and unavailable for
production. The manifest's memory floor is an early rejection check.
Admitting another configuration requires measuring its loaded and idle
pressure with the actual pack.
[Qualification handoff](https://github.com/happyvertical/smrt/issues/6136#issuecomment-7634967022)

For Qwen4 qualification, use an authorized Apple silicon host with private
local storage for the entire pack and headroom. Record interrupted/resumed
installation, rejection before both pinned shards verify, and completion
of the offline Help fixture with outbound network traffic blocked. Record
precise host and OS, the runtime and model revisions, backend, context
length, concurrency, disk bytes, loaded memory and pressure, cold/warm
latencies and output tokens/sec across repeated runs and sleep/restart.
Add a measured host profile in `qualification.ts` only after those checks
pass. The narrow suite also exercises a simulated insufficient-memory host.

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
