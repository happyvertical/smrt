# Test home and state isolation

`smrtVitestPlugin()` prepends `test-home.global-setup` to root and inline-project
`globalSetup`. It installs HOME, USERPROFILE, XDG state/data/config/cache homes,
LOCALAPPDATA and APPDATA
before test modules and workers start. Both profile-relative AppData bases are
created before publishing the environment: Windows `SHGetKnownFolderPath` verifies
these directories ([Win32 verification contract](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/ne-shlobj_core-known_folder_flag)),
so a nonexistent redirected profile base makes Tauri's
`app_local_data_dir()` fail with `unknown path` before the wrapper reads resources.
Only directories within the newly owned test home are created; real OS bases and
the forbidden-state guard are preserved. The installed Playwright browser binary
cache is resolved before replacing HOME/XDG paths and retained through
`PLAYWRIGHT_BROWSERS_PATH`; an explicit caller path (including `0`) wins.
This preserves installed test prerequisites while app state stays isolated. Production-mode children inherit them,
including operator CLIs, launchers and sidecars. Do not drop these variables
when constructing a child environment. Do not use `userInfo().homedir` for
writable fixtures; `homedir()` reads the isolated HOME.

On POSIX the home is a unique directory in this package's
`node_modules/.cache/test-homes` when the package runs from a workspace
checkout. An installed copy (its path contains `node_modules`) sits inside the
consuming application, whose local runtime refuses state inside its source tree,
so it uses `~/.cache/smrt/test-homes` of the real account (`userInfo()`; #6020).
Both are outside
`/tmp` so custody tests that distrust
`/tmp` still exercise their original ancestry checks. On Windows it is a unique
directory directly under the OS `tmpdir()`: the checkout-relative profile on
GitHub Actions makes the generic wrapper's data root 136 UTF-16 units, exceeding
the runtime's unchanged 130-unit root budget (240 minus 110 reserved for derived
files). The shallow profile fits without relaxing path or DACL rules; AppData
bases still belong only to that disposable profile.
Teardown restores the caller's environment and recursively
removes only that owned directory. An exit hook is a fallback for normal process
exit; SIGKILL cannot run JavaScript cleanup.

`@happyvertical/smrt-vitest/test-home/global-setup` works in Vitest configs that
cannot use the manifest plugin, and in Playwright. `installTestHome()` from
`./test-home` provides the same lifecycle for another runner; call its returned
teardown after all children stop. The repository's Node script tests preload
`src/test-home-register.ts` under Node 26, so they work before building packages.

The coordinator records the replaced account/home platform bases and original
XDG_STATE_HOME, XDG_DATA_HOME and LOCALAPPDATA in `SMRT_FORBIDDEN_STATE_BASES`, a
JSON array of paths inherited unchanged by nested runners. The app-runtime state
resolver and default local-data custody refuse a matching base before creating
storage. Comparison uses existing platform path identity rules (case folding on
macOS/Windows and normalized separators). This opt-in refusal is inert when the
variable is absent; malformed configuration fails closed. Explicit resolver
`environment` options cannot hide the process-tree guard.

Use `testHomeEnvironment()` from `./test-home` to copy only the isolation settings
into a clean child environment, including official SDK stdio transports (whose
default inheritance is restricted). Keep test-owned HOME overrides within their
own lifecycle and supply the matching XDG/Windows homes. Native inference's
credential allow-list intentionally strips SMRT_*; the cookbook's fake CLI
restores the guard in its fixture prelude before spawning MCP; allowed home
settings already pass through the service.

There is no real-directory snapshot or cross-process filesystem comparison.
Other sessions' writes cannot fail this run. The guard covers runtime path
resolution, including production-mode descendants; arbitrary filesystem writes
that bypass these APIs are outside its scope. Never remove the guard from a
child that can resolve local application paths.

Coverage is shared across app-runtime, CLI, app-cli, desktop, local MCP,
MCP conformance/iolaus, template runtime-profile fixtures and e2e harnesses, as
well as ordinary plugin consumers. Non-plugin repository Vitest configs opt in
explicitly. A new runner must install the lifecycle too. Optional PostgreSQL
and browser suites retain their normal prerequisites.

Regression: `src/__tests__/test-home.test.ts` runs a real nested Vitest worker,
production-mode children and cleanup. Runtime operator regressions cover refusal,
platform rules, inherited children and unset behavior. Escape
fixtures use disposable mock state bases; they never deliberately pollute the
owner's real directories.
