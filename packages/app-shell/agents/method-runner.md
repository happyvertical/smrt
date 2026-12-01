# Method runner (#5781)

A separate process that runs method code for a hosted engine: one signed HTTP
request per single-use child, no secret in it, nothing remembered. It is the
far side of the process boundary #5597 asks for. The engine's side (which
executor a host uses) is in `engine/`; this package part only runs and checks.

Source `src/runner/`: `wire.ts` (protocol, signing, verification; exported as
`./runner`), `frame.ts` (supervisor to child bytes), `supervisor.ts` (HTTP),
`slot.ts` (a child's life), `isolated-launcher.ts` (uids, rlimits, survivors),
`self-test.ts` + `probe.ts` (boot proof), `config.ts`, `limits.ts`, `main.ts`
(production entry), `child.ts` + `child-request.ts` (the sandbox side). Tests
beside them; `conformance.json` holds the vectors the in-process sandbox and
the runner must answer alike.

## Running it

`pnpm build` writes `dist/method-runner/` (`tools/bundle-method-runner.ts`):
`supervisor.mjs`, `child.mjs`, `probe.mjs`, `quickjs.wasm`, `package.json`.
It resolves nothing at run time; an image needs Node 26, that folder (root's,
read-only), and util-linux `prlimit` and `setpriv` in `/usr/bin`.

Start with `smrt-method-runner`, or:

```
node --disable-sigusr1 --no-addons --disable-proto=throw \
  --disallow-code-generation-from-strings --max-old-space-size=96 \
  dist/method-runner/supervisor.mjs
```

| Setting | Meaning |
|---|---|
| `SMRT_METHOD_RUNNER_AUDIENCE` | This runner's name; part of every signature. Required. |
| `SMRT_METHOD_RUNNER_PUBLIC_KEYS` | `id:key` or `id:key,id:key`: raw Ed25519 public keys, base64url. Required. Rotate with two. |
| `SMRT_METHOD_RUNNER_REQUIRE_GVISOR` | `1` or `0`. Required, no default. |
| `SMRT_METHOD_RUNNER_HOST`, `_PORT` | Listener; `0.0.0.0`, `8080`. |
| `SMRT_METHOD_RUNNER_READY_DELAY_MS` | Wait before readiness, for network policy to settle; 15000. |

Any other `SMRT_METHOD_RUNNER_*`, any `LD_*`, any `NODE_*` but `NODE_ENV` and
`NODE_VERSION`, an argument, or other Node flags: it does not start.

It must run on Linux as uid 0 with **exactly** SETUID, SETGID and KILL
(effective, permitted, bounding), `no_new_privs`, and a read-only root. uid 0
is why a kernel boundary around the whole process (gVisor) belongs under it:
inside, uids separate the calls; the sandboxed kernel protects the node.

## What it guarantees, and where

- **Verification order** (`wire.ts`, `Supervisor.admit`): header size, path and
  method, protocol (426), header forms (400), length (413), expiry and
  signature (401), readiness (503), a free slot (429), then exactly the
  declared bytes, whose digest must be the signed one (401). Nothing of a body
  is read before the signature holds. 429 proves nothing ran.
- **Signature** over protocol, audience, path, id, expiry, length, digest. At
  most 10 s of life, 2 s of clock skew. No nonce store: a run is a pure
  function, so a replay buys CPU and nothing else.
- **Bodies are opaque** to the supervisor both ways. No `JSON.parse`, no
  decoding, no QuickJS in its bundle (`bundle.test.ts`); status and headers are
  its own; only fixed words and numbers are logged.
- **Wire bodies.** Run: `{"code":"...",<members of the input>}`, the code
  FIRST and unspaced (`runBody`), so the child takes it out without parsing the
  rows; V8 never parses the rows, QuickJS does. Check: `{"codes":[...]}`, at
  most 200 and 200,000 characters. Reply: the sandbox's text,
  `{"ok":true,...}` or `{"ok":false,"error":...}`. It is UNTRUSTED: read it
  with `parseMethodReply(text, { forbidProto: true })`.
- **One child, one request, one uid.** uid = gid from 20000..59999, never
  reused (`uids.ts`); empty environment, cwd `/`, only stdio, own session,
  rlimits by `prlimit` (core 1 byte: at 0 Linux still feeds a piped core handler), Node's permission model. Killed at 750 ms from the last
  input byte, or after its reply; its slot is free only when no process of its
  uid, no System V object and no file in a shared folder is left. If that
  cannot be confirmed the runner exits.
- **Crash is suspicion.** A child that dies by a signal that was not ours, or
  leaves something behind, drains the runner, which exits 1 (also when it was
  already draining). A child's non-zero
  exit, junk or silence is only a 502 (504 at the deadline) and a fresh child.
- **Fresh starts**: after 2,000 calls or 12 h, once idle, exit 0.
- **Drain** on SIGTERM/SIGINT: unready, nothing new, at most 5 s for requests
  in flight, every child killed, exit 0 (1 after a crash). The listener stays
  open, answering 503, until no child is left (also after a child's crash), so
  the port is not free while a child lives. Any `fatal` stop (a child that
  cannot be killed or reaped, uids exhausted, a listener error, an error while
  serving) is the exception: the process exits at once and the container's
  teardown ends what is left.
- `GET /healthz`: the process is up. `GET /readyz`: self-test passed, not
  draining, and at least one slot has a working child (busy counts: full slots
  are normal load). `x-runner-version` and `x-runner-build` (SHA-256 of child
  and WebAssembly) are for alerting only.

## The boot self-test

Nothing is served until it passes; a check that cannot be made is a failure.
Wrong uid, capabilities, `no_new_privs`, flags or environment end the process;
the rest leaves it up, unready, with `event=self_test_failed`.

It proves, on the running kernel: the supervisor holds exactly its privileges;
bundle, Node and `prlimit` are root's and unwritable; the root is read-only; no
service account is mounted; no setuid or setgid file on a mount that honours
it; System V objects can be listed (not asked of gVisor); no process already
has a child uid. Then, as a child uid: own uid, gid and
groups; no capability; no environment; no inherited descriptor; the rlimits
hold; supervisor, init and a waiting sibling child: memory, environment, descriptors
unreadable, no signal to any of them; no way to another uid; no file content can be written
anywhere. Every folder of every writable mount is tried: those where an empty
file can be made (a shared `/dev/shm`) must be root's, sticky and empty, and
are swept after every child (an entry of no live child ends the runner); a file
others may write is refused, unless it is an empty mount of its own (a platform's
termination log), of which a child can change metadata only. With the
child's own flags: files, spawn, workers, inspector, `eval`, network refused
by Node, and `node:sqlite` absent (the child runs `--no-experimental-sqlite`:
the permission model does not cover the files it opens). Last, a child leaves a process in a session of its own: it must be
seen, killed and reported.

It does not prove: file capabilities are absent (an image build removes them;
`no_new_privs` voids them), that the kernel really is gVisor (the marker is a
belt; admission must require the runtime), that nothing is left in POSIX
message queues where `/dev/mqueue` is not mounted or in System V IPC where
gVisor does not list it, or what an unknown kernel bug allows.

## Development mode

`pnpm dev:method-runner --audience dev --public-keys <id>:<key>`: same wire,
framing, flags and deadlines, without uids, rlimits, survivor checks or the
self-test, on loopback. Never a stranger's code. It is a separate entry
(`development.ts`) in no published file; it refuses `NODE_ENV=production` and
root. No setting of the production entry reaches it.

## Tests

`wire`, `isolation`, `supervisor` and `bundle` tests run anywhere, without
privileges. `privileged.test.ts` runs the real supervisor with real uids,
capabilities and signals on an ordinary Linux kernel (`sudo unshare`, no
containers). It is mandatory on GitHub's hosted Linux runners, and elsewhere:

```
SMRT_RUNNER_PRIVILEGED=1 pnpm exec vitest run src/runner/privileged.test.ts
```
