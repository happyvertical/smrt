# Generic smrt App (desktop example)

The first app packaged with `smrt-desktop` (smrt#4835): a generic smrt app
built from this repository's own SvelteKit template
(`packages/template-sveltekit`), with a placeholder product identity and the
wrapper's placeholder icons. It exists to prove the desktop path inside this
repository, not to be shipped: the bundle id `invalid.example.generic-smrt-app`
is a placeholder, so the signing path (`wrapper/scripts/release-preflight.mjs`)
refuses it, as it must.

What is here (the rest is the template):

| File | Role |
| --- | --- |
| `smrt-desktop.json` | Product configuration: `Generic SMRT App`, the placeholder bundle id, the health route and `sidecar.ownerClaimRoute` (`/api/_runtime/owner-link`) and the acknowledged lazy imports. The default features stay off: `@happyvertical/ai` 0.111.9+ loads `openai`, `@anthropic-ai/sdk` and `@google/genai` only when a provider is created, and `@happyvertical/smrt-inference` reads its constants from `@happyvertical/ai/types`, so the bundle omits the three SDKs |
| `overlay/src/routes/api/_runtime/owner-link/+server.ts` | Mounts app-runtime's `createOwnerLinkHandler`: the route the wrapper opens its window on |

## Build and bundle

The bundler installs production dependencies from the app's lockfile and takes
only registry packages, but this commit's workspace packages are not published.
`wrapper/scripts/build-desktop-app.mjs` therefore serves them from a throwaway
Verdaccio on a loopback port, copies the template (`copyTemplate`), applies the
overlay, resolves and builds the app (`smrt app build`, adapter-node) and runs
`smrt desktop bundle` per target:

```sh
pnpm turbo run build --filter='@happyvertical/smrt-template-sveltekit...'
node packages/smrt-desktop/wrapper/scripts/build-desktop-app.mjs \
  --out "$(mktemp -d)" --targets aarch64-apple-darwin --measure
```

`--out` must be outside the checkout; the app, its lockfile and the bundles are
written under it (`app/`, `bundle/<target>/`). Nothing is added to this
repository's workspace or lockfile and nothing is published anywhere else.
`--measure` starts the bundle on an empty data directory (the host target
only), which is the first-run check.

## Launch

`wrapper/scripts/launch-smoke.mjs` runs the unsigned wrapper against a bundle
from an empty data directory and checks the health route, the owner link
(`403` without the per-launch secret the wrapper keeps to itself, no secret in the log), the created data directory and a
clean quit with no sidecar left. CI runs it as `Launch generic app (<os>)`
(`.github/workflows/desktop-launch.yml`).

### Model bank smoke

Build this example with `--app generic --model-bank-smoke` in addition to the
normal `build-desktop-app.mjs` options. Only that explicit fixture bundle uses
the model-bank entry at startup. After the wrapper sets `SMRT_DATA_DIR`, the
companion initializes ownership of the data directory and starts the app.
The fixture then acknowledges a license, installs two tiny model shards,
resolves both verified files and checks that they live under the app data root.
`launch-smoke.mjs` waits for both app health and a fixture completion marker.

For a restart and removal check, run `launch-smoke.mjs --sidecar-only` against
the same fixture bundle with the [built-app smoke arguments](../../agents/built-apps.md).
That mode runs the installed sidecar twice against one isolated data directory.
The second start verifies the persisted pack, removes it and records completion.
Both smoke paths use a fixture transport and require no model download or
native inference runtime.

### Cookbook smoke

Use `--app cookbook` to create a real cookbook-template app through
`smrt cookbook apply` with `desktop-smoke.cookbook.json`. The generated
application uses the same desktop owner-link mount and placeholder product
configuration as the generic app. The macOS ARM64 and Linux x64 CI legs
require the signed-out `/` response to redirect to the checked `/setup` page,
then verify the wrapper log and clean quit.
