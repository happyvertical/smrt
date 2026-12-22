# Managed llama.cpp runtime

`@happyvertical/smrt-desktop/local-llama` is opt-in in the trusted Node
sidecar. It exports the managed model catalog, per-platform runtime archive pins,
and `createManagedLlamaProvider`. New hosts should register
`LLAMA_MODEL_CATALOG` and choose `DEFAULT_LLAMA_MODEL_PACK.target.id`
explicitly as their lightweight managed candidate. The existing no-model
argument retains the earlier Qwen4 target binding. An Apple system model may
still be the app's first Help choice. No managed model is yet qualified.
Acquire the b13016 Darwin arm64 archive named by `LLAMA_DARWIN_ARM64_RELEASE`.
Compare its byte length and SHA-256 with the committed pins before extracting
it into a private directory. Pass the absolute directory containing
`llama-server` and its release dylibs as `binaryDirectory`. Initialize the
app's data ownership before creating the bank under `SMRT_DATA_DIR`, and
register the exact model pack. From the bank's `checkRuntime` callback, call
`checkManagedLlamaRuntime(binaryDirectory, { modelId: target.id, accelerator })`
using the selected compiled target ID and the host-selected accelerator. Use
that same selection when creating the provider. This checks the hardware
qualification and runtime files before offering a model install.

On a qualified host, expose named model-bank operations through the app's
existing owner context. The owner reviews and acknowledges the exact revision's
license before installing the pack, and can check progress, cancel, or retry.
Offer the provider for use once all pinned files verify and the runtime is qualified.
[Model bank operations](../README.md#opt-in-local-inference-and-model-bank)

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

## Lightweight model and portable runtime archives

For 16–32 GiB desktops, the preferred managed candidate is
[Unsloth Qwen3.5-4B Q4_K_M](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523),
Apache-2.0. Its pinned publisher LFS objects are **2,740,937,888 bytes** for the
model and **672,423,616 bytes** for its F16 image projector. The complete pack
is 3,413,361,504 bytes. The 16 GiB floor is a candidate filter. It does not
establish safe loaded memory or GPU capacity. Keep the 35.2 GB Qwen4 pack as a
separate optional choice. Text Help still launches with `--no-mmproj`; the
projector is available for later vision qualification and no image requests
are enabled by the local text contract.

Trusted setup code can call `selectLlamaRuntimeArchive(process.platform,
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
and compatibility when qualifying the hardware. Activation still requires a
measured Linux GPU/driver identity probe and an added host qualification record.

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
authorizes runtime activation. The current
qualification check keeps all these configurations unavailable. Record GPU,
VRAM, driver, OS, exact archive/model pins, runtime and idle memory pressure,
cold/warm completion, egress denial, cancellation, restart and sleep/resume
before admitting a matching configuration.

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
