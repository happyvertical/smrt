# SMRT Access Relay

Blind relay between a paired phone and a desktop app (#6446). [README.md](README.md)
is the protocol specification other implementations follow: change it with
`src/protocol.ts`, and a breaking change is a new `ACCESS_RELAY_PROTOCOL`.

- **Blind by construction.** Never parse, store or log forwarded bytes, never
  hold a key that phones pin, and never offer the host a hook that sees content.
  Phones trust the pinned TLS inside the stream, nothing this package says.
- **No plans, prices or accounts here.** The host injects `entitlement` and
  limits. A rejected callback is `unavailable` (retry), never `notEntitled`.
- **One answer for phones.** Every refusal that depends on a desktop id is the
  same 404. Do not add a reason, a header or a host call on the phone path.
- **Bound what a phone costs** before it is matched: no buffering, one pending
  stream inside the account's limits, a deadline.
- **Every WebSocket gets its `error` listener in the callback that hands it
  over** (`prepare` in `src/relay.ts`).
- A close code received from a peer may be unsendable (1005, 1006): never pass
  it to `close()` unchecked, it throws and would stop the process.
- `src/client.ts` (`./client`) must not import the server modules: desktop apps
  bundle it. `ws` is the only runtime dependency besides the ticket package.

```bash
pnpm --filter @happyvertical/smrt-access-relay build
pnpm --filter @happyvertical/smrt-access-relay test
pnpm --filter @happyvertical/smrt-access-relay typecheck
```

The end-to-end acceptance tests are in
`packages/smrt-desktop/src/remote/acceptance.test.ts`; they use this package's
`src/__tests__/fixtures.ts` and its built `./client`.

The tests here run from source. The packed files are run under plain Node by
`scripts/verify-packed-access-relay.mjs`, which `validate-publish-packages.js`
calls for this package: `ws` must stay an external import (its `browser` entry
is a stub that throws, and a bundled build picks it, #6481).
