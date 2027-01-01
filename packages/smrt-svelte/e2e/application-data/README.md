# Application data in Chromium

Run from the repository root after building the workspace packages. Use Node
26.12.1 and an installed Playwright Chromium, or set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to the executable.

```sh
pnpm --filter @happyvertical/smrt-svelte exec playwright test -c e2e/application-data/playwright.config.ts
```

The fixture compiles separate Svelte server and client bundles with Vite
using the published `@happyvertical/smrt-web` and `@happyvertical/smrt-svelte/web`
entries. It removes the temporary build under `e2e/dist` after the run.
Each test starts a loopback server on an ephemeral port with a fresh SQLite
database. An HttpOnly cookie selects a signed service session. The service
checks the session and folder relationship before serving HTML, conditional
reads or the event stream.

The tests hold individual HTTP responses to check the original server node
before hydration, collection visibility before admission, pending speculative
reads and revocation. They also verify changed representations, rejected seeds,
scope isolation, diagnostic redaction, storage, and recovery after an SSE
disconnect. The reconnect case commits a change while the replacement stream
is held and sends no change frame for that write.
