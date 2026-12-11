# Managed llama.cpp runtime

`@happyvertical/smrt-desktop/local-llama` is opt-in in the trusted Node
sidecar. It exports the curated two-shard `QWEN4_MODEL_PACK`, the Darwin
arm64 `LLAMA_DARWIN_ARM64_RELEASE` pins, and `createManagedLlamaProvider`.
Product hosts register the exact pack with their model bank and supply the
absolute path to the extracted pinned release. Use
`checkManagedLlamaRuntime(binaryDirectory)` from the model bank's
`checkRuntime` callback for this pack. This checks hardware qualification
and the runtime files before an install can be offered.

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
  private-socket protocol and native shard loading. Model quality and
  performance measurements require the Qwen4 pack itself.
- The test Mac had about 16 GB free on the local volume. The Qwen4 pack was
  unavailable for download and measurement on that machine. No supported
  host profile has been recorded, so the public provider and its catalog
  preflight both keep the pack unavailable. The manifest's memory value is
  only an early rejection floor. It says nothing about a machine's ability
  to load or run the pack.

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
