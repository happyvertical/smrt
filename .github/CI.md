# Continuous integration architecture

All Linux CI, build, test, and publish jobs use the explicit GitHub-hosted
`ubuntu-latest` runner. The hosted Turbo cache is provided by GitHub Actions
through the `caching-for-turbo` shim (key prefix `turbogha_`), described below.
Raw GitHub Actions cache archives of `.turbo/cache` remain deliberately unused:
the archive model pays full upload/download for a mostly unchanged blob and
races on save. A cache outage performs a cold build; it never fails a job.

## Manifest generation

SMRT package builds scan each source tree once. The Vite plugin creates the
initial manifest during `configResolved`, reuses it for the first `buildStart`,
and rescans only on later watch rebuilds. Do not restore an unconditional first
`buildStart` scan; it doubles manifest work for every non-watch library build.

Vitest still generates one test manifest per package process so test-local
`@smrt()` classes remain discoverable. Core's exhaustive suite is different:
the build job seeds the cacheable `@happyvertical/smrt-core#generate:test`
task, and all three core shards restore that exact output before invoking
Vitest. A Turbo cache outage may make a shard regenerate the manifest, but must
never prevent the tests from running.

## Runner selection

- Every Linux `runs-on` declaration is the literal `ubuntu-latest`. Do not use
  ARC labels, `self-hosted`, or a conditional fallback selector. The inventory
  test in `scripts/ci-runner-inventory.test.mjs` protects this invariant.
- `postgres-tests.yml` and `test-suite.yml`'s `m5-postgres` (one of the M5
  gate's parts, see below) retain their PostgreSQL `services:` containers and their preflight and unprivileged-role
  behavior; GitHub-hosted Ubuntu supports those service containers.
- `mobile.yml`'s `gradle-macos` and `xcode-ios` remain on `macos-latest`
  because Kotlin/Native iOS compilation and Xcode require macOS.
- Every test matrix sets `max-parallel` to its shard count, so no shard waits
  for a slot: three for the core matrices, five for the package matrices and
  the PostgreSQL lane.

`CI_HOSTED_FALLBACK_ENABLED` no longer controls a workflow runner or matrix
cap. It is safe to remove if it has no external use.

The PR callers (`on-pull-request.yml`, `postgres-tests.yml`) run on
`pull_request` (#4881): GitHub blocks `pull_request_target` on public
repositories from 2026-12-02, after brownouts on 2026-11-09 and 2026-11-16
(16:00-18:00 UTC) in which every such run ended `startup_failure` with no jobs.
GitHub loads `pull_request` YAML from the PR merge commit, exactly as it
already did for `merge_group`, so a workflow change takes effect on its own PR.
A same-repository PR gets the declared token permissions; an external fork run
gets a read-only token and no secrets and waits for a maintainer to approve
it. The caller passes a PR head SHA to reusable general-CI workflows only when
the head repository equals `github.repository`. External fork PRs keep a
base-revision hosted control-plane check while the trusted validation call is
skipped; their `Required CI` and `postgres-required` run the maintainer
approval gate, checked out from the PR's base commit
(`github.event.pull_request.base.sha`), never from the fork-controlled merge
commit (see "External fork PRs").

Two workflows still use `pull_request_target`, because they need a write
token on fork PRs and must never run PR code: `fork-pr-approval.yml` and
`merge-queue-watchdog.yml`. From 2026-12-02 they run only if a repository
admin allows the event for exactly those files (Settings → Actions →
Policies, an event policy whose workflow-path targeting includes the two
files and whose allowed events are `pull_request_target`; REST:
`POST /repos/happyvertical/smrt/actions/policies`). Without that policy (and
during a brownout) fork approval fails closed, because the gate requires the
`fork-approval` status only Fork PR Approval writes, and dequeues go
uncommented. The Fork Workflow Change Guard goes dark too, so a missing guard
result is not clearance: check the fork PR's changed files for `.github/`
yourself before approving its workflow runs. Same-repository PRs, bots and
the merge queue are unaffected.
`scripts/fork-pr-approval.test.mjs` pins the set of `pull_request_target`
workflows to those two files.

### External fork PRs

Fork code never runs with trusted credentials before the merge queue (#4558).

1. **Fork Workflow Change Guard** (`fork-pr-approval.yml`, `pull_request_target`)
   fails on every fork PR push that touches `.github/` or whose changed-file
   list is incomplete (the files API stops at 3000). Such a PR could add its
   own workflow with a job named like a required context, so maintainers never
   approve its workflow runs and re-land it from a same-repository branch.
2. **Fork PR Validation** (`fork-pr-validation.yml`, `pull_request`) runs
   commitlint, the full `test-suite.yml`, and `postgres-tests.yml` for fork PRs
   only, with a read-only token, no secrets, and PR-scoped caches. Repository
   settings require a maintainer to approve each run. GitHub loads this file
   from the PR merge commit, so its result is advice: its check names are
   distinct from the required contexts.
3. A maintainer reviews the head commit, submits an **Approve** review on it,
   confirms the sandbox run passed, and applies `ci: fork-approved`. **Fork PR
   Approval** runs only `scripts/fork-pr-approval.mjs` from the base revision.
   It refuses a labeller without write, maintain or admin access and requires
   a write-access user's current review to approve that exact commit (GitHub
   records the reviewed `commit_id`). It then records a `fork-approval` commit
   status on the head and re-runs the `Required CI` and `postgres-required`
   jobs. If it refuses, fix the cause, then remove and re-add the label:
   re-adding a label that is already present fires no event.
4. For a fork PR, both required jobs run that script's `gate`. It passes only
   when the current head carries the `fork-approval` status from GitHub
   Actions, the label is present, the latest Fork PR Validation run for that
   head succeeded, and the guard's file checks pass.
5. Approval binds to one commit: a fork cannot write statuses here, a review
   names the commit it approved, and a new push is a new SHA, so its required
   checks fail until a maintainer reviews and approves again. The push also
   removes the label. The merge queue's trusted full validation is unchanged
   and gates every merge.
6. The required jobs run from the fork's merge-commit YAML on `pull_request`,
   so their gate holds only while the fork leaves `.github/` alone: never
   approve the workflow runs of a fork PR the guard flagged, or of one with
   no guard result whose changed files you have not checked. That is the same
   trust the guard already protected, since such a PR could add its own
   workflow with a job named like a required context.

Every job in the two fork workflows is skipped on same-repository PRs.

`CI_NODE_RUNNER_ENABLED` is gone from this tree — nothing reads it, and the
migration it was conditioned on is live. If the repository still defines the
variable it is inert and can be deleted.

The shared setup action points `TMPDIR` at the hosted runner temp directory so
SQLite fixtures and other temporary test files use a writable workspace-local
path. `CI_TEST_TMPDIR` remains an optional override for a bounded test scratch
directory.

### Historical self-hosted runner notes

The following runner-image details are historical context from the retired
self-hosted lane. They do not describe an active workflow route.

That volume was **disk-backed, not a tmpfs**. On the metal fleet it was a plain
`emptyDir` with a size limit and no `medium: Memory`, so writes land on the
node's state disk: 9.5 ms per synced write measured inside a runner Pod on
`metal-782bcb5e4e67`, 3.8 ms on `pxe-runner`. That latency is why
`packages/vitest` strips durability from file-backed SQLite test databases
(#2221) — before it did, catalog-seeding tests issuing roughly 41k fsyncs
took 200-400 s each against a 60 s timeout.

Do not "fix" that by making the volume memory-backed. Memory-backed volumes
were deliberately removed from this Pod shape because they are charged
against the container memory limit, and the runner's current memory figure
was settled only after a smaller shape measured an 18% merge-queue failure
rate; the reasoning lives next to the shape in `willgriffin/nixos-config`.
Making synced writes cheap belongs in the runner image instead
(happyvertical/iac#1329).

## Hosted Turbo cache

The shared setup action starts the `rharkor/caching-for-turbo` shim on eligible
non-`pull_request_target` hosted Linux CI runs: a
localhost server speaking the Vercel remote-cache API that stores one GitHub
Actions cache entry per Turbo task hash under the `turbogha_` key prefix. The
gate is `runner.environment == 'github-hosted'`. The `turbo-cache-shim` input
(`auto`/`on`/`off`) is the
per-call kill switch; `on` is debug-only because the shim's `GITHUB_ENV`
exports would shadow the pod-injected internal cache env. The step also
refuses `pull_request_target` events — those runs carry main's cache write
scope while executing PR-head code, so the shim there would hand unreviewed
code a write path into entries every other run restores — and it sets
`continue-on-error` so a shim that fails to start degrades the job to a cold
build instead of failing it. The pnpm-store `actions/cache` step in the same
action is skipped on `pull_request_target` for the same write-scope reason:
`pnpm install` runs PR-head lifecycle scripts, and the saved store would be
a main-scoped entry trusted runs restore. PR validation now runs on
`pull_request` (#4881), whose cache writes land in the PR's own
`refs/pull/<n>/merge` scope and are never restored by main, merge-group or
other PR runs, so PR jobs use both caches (reading main's entries) instead of
building cold.

Two properties of this pool differ from the internal server and matter for
trust in it. Entries are immutable: a save against an existing `turbogha_`
key fails, so the first write for a task hash wins until the entry expires
or is pruned. And Turbo only re-executes when a hashed input changes: a main
commit that changes a helper script outside a task's declared inputs keeps
the old hash, so the stale entry keeps winning — forcing the seed would not
replace it. The exposure is bounded (it requires a helper-only change, the
lane is emergency-only, and idle entries expire in seven days), and the
remediation is pruning `turbogha_` entries when activating the fallback
after a suspect change, not forcing builds. The durable fix for a recurring
case is declaring the helper in the task's `inputs` in `turbo.json`, which
benefits the internal cache equally.

GitHub Actions cache is branch-scoped: runs restore only entries written by
their own branch or by main. PR and merge-group runs cannot warm each other,
so `turbo-cache-seed.yml` (push to main, daily schedule as a 7-day-idle
eviction backstop, manual dispatch) seeds `build` and `typecheck` — the
latter pulling `generate:test` through its task dependencies — which are
exactly the task types `test-suite.yml` restores. `test` tasks are
environment-sensitive and deliberately not seeded. The scheduled and push
runs stay skipped until the repository variable
`CI_HOSTED_TURBO_CACHE_ENABLED` is `true`; manual dispatch bypasses the
variable so the lane can be validated first, mirroring the PostgreSQL lane.

Hits depend on task hashes being a function of the commit alone. Turbo
hashes every file an explicit `inputs` glob matches, gitignored or not, so a
glob that also matches the outputs of a dependency task makes a fresh
checkout and a built tree hash the same commit differently: the seed's
second invocation then re-executed and re-uploaded a duplicate set nobody
restored (#3118). Task inputs therefore exclude generated files — core's
`static-manifest.*` and `smrt-knowledge.json`, `smrt-generated` types, test
manifests, and for `typecheck`/`test` also `dist/` and `.svelte-kit/` — and
dependency hashes cover them instead. The Vite plugin's generated API routes
share `src/routes/api/` with hand-written ones, so `assets`, `content` and
`images` hash `$TURBO_DEFAULT$` in their package `turbo.json`: tracked plus
untracked-but-not-ignored files. Generated routes stay out only because the
plugin lists them in the package's managed `.gitignore` block, so that block
must stay committed and current; a generated route missing from it re-enters
the hash and brings the clean-tree/built-tree split back. Check a change to
these globs with
`turbo run build typecheck test --dry=json` on a clean tree and again after
`turbo run build typecheck`: every task hash must match.

The generated `src/types/virtual-modules.d.ts` is also a build output, not a
source input. The root generate/build/test/typecheck tasks exclude that exact
path, and build caching restores it. Otherwise the first build creates an input
that invalidates the next build and its consumers (#4306). Handwritten
declarations remain inputs; source and core generator changes still invalidate
the dependent tasks. `scripts/turbo-generated-inputs.test.mjs` exercises real
Turbo hashes and cache restoration in an isolated workspace.

The `turbogha_` pool shares the repository's 10 GiB Actions cache quota with
`mobile.yml`'s Gradle entries (about 3.8 GiB when this lane was added) and
the pnpm-store and Playwright entries of `setup-environment` under
least-recently-used eviction. The shim's built-in cleanup options apply only
to its S3 provider, so the workflows bound the pool themselves:

- `turbo-cache-seed.yml` prunes, after a successful seed, every `turbogha_`
  entry in its own ref that the run neither restored nor wrote. Those belong
  to superseded commits, so main holds roughly one commit's task closure
  instead of every commit's for seven days. It skips pruning when the shim
  did not start or the run touched no entry, since a cold run would
  otherwise make the whole pool look superseded.
- `merge-queue-cleanup.yml` deletes every cache entry of a
  `gh-readonly-queue/*` ref whose branch is gone. Jobs of a live merge group
  still share entries; a dead group's entries are unrestorable.
- `turbo-cache-seed.yml` also deletes main's `<os>-pnpm-store-*` entries
  whose key is not the current lockfile's, once the current entry exists
  (#3122). Each lockfile change leaves one such entry, so the count is small.

All three are best effort, the Turbo and queue prunes are capped per run to
respect the `GITHUB_TOKEN` rate limit, and none fails its job; anything left
idle for seven days expires on its own. Manual inspection remains `gh cache list --key turbogha_`.

## Job timeouts

### ONNX system-dependency provisioning

CI runs on GitHub-hosted `ubuntu-latest` runners, which never set
`CI_ONNX_DEPS_READY`, so jobs that run `pnpm install` provision ONNX system
dependencies through apt (#3653). Jobs with `install-deps: 'false'` skip the
step entirely: without an install they never load `onnxruntime-node`.

Before apt runs, `scripts/configure-ubuntu-apt-mirrors.mjs` routes the hosted
runner's standard Ubuntu mirror-list entries to the canonical Ubuntu HTTPS
archive/security endpoints. Azure mirror downloads exhausted the six-minute
visual-job budget before project installation on #4399. Only known Ubuntu
entries in `apt-mirrors.txt` and `apt-security-mirrors.txt` change; custom mirrors,
distribution suites, components, signing keys and required packages are preserved.
Missing mirror-list files leave other runner configurations unchanged. Unexpected
filesystem failures stop setup; the visual-job budget and apt retries stay intact.

If the canonical-archive `apt-get update` still fails after its retries (the
archive was unreachable from hosted runners on 2026-11-11, failing three Batched
Release runs), the step restores the runner image's original mirror lists from the
`.ci-original` backups written by the rewrite (`configure-ubuntu-apt-mirrors.mjs
--restore`) and runs a bounded update (two 90 s attempts) against them. The canonical phase is a single 45 s attempt so the fallback fits the 6-minute visual-regression job budget. If that also fails the
step fails closed as before; nothing is skipped.

Each `apt-get update` attempt is bounded (45 s once on the canonical archive,
then 90 s up to twice on the image mirrors, 10 s backoff); `apt-get install` gets ten minutes per
attempt and two attempts. A single slow mirror response therefore no longer
ejects a merge-queue run (#3638 and #3636 were ejected by one 300 s timeout
each). After the last attempt the stage still fails closed with its named error
(`ONNX system dependency apt-get update ...`) and exit status (124 for a
timeout, 1 otherwise), stopping the action before project dependencies run.
The helper (`scripts/run-bounded-command.mjs`, `--attempts`, `--backoff-seconds`)
runs the already-selected absolute Node interpreter under the existing `sudo`
boundary and terminates the command's owned root process group on every
timeout, escalating from `SIGTERM` to `SIGKILL`.
The update command sets `APT::Update::Error-Mode=any`, so partial index
downloads fail closed (and are retried) rather than allowing an install from
incomplete metadata. The verified `CI_ONNX_DEPS_READY=true` runner-image path
remains untouched.

Run `pnpm test:ci-scripts` locally to exercise successful, nonzero, and stalled
helper commands, including a SIGTERM-resistant descendant. This is an offline
boundary test; it does not establish availability of a live hosted apt mirror.

Linux job timeouts are execution ceilings on hosted runners. The heavy jobs in
`test-suite.yml` use 90 minutes, while bounded standalone and release work uses
the documented 45-minute ceiling unless a job records a narrower measured
limit.

The heavy jobs in `test-suite.yml` intentionally use 90 minutes. #2210 raised
them after healthy merge-group work was cancelled at the old 45-minute ceiling
(runs 30798553114 and 30832703730); this is execution headroom, not a response
to queue wait. Keep 45 for the standalone jobs below unless they have their own
measured reason to move.

`timeout-minutes` is measured from the moment a job starts executing, not from
when it is queued, so this ceiling does not govern queue wait and raising it
does not fix a job that is requeued while waiting. That behaviour is tracked
separately in happyvertical/iac#1282. Do not treat a change here as a fix for
requeueing.

These jobs deliberately sit below their otherwise applicable ceiling, with the
reason recorded next to the setting or here:

- GitHub-hosted jobs that set a timeout (`dependency-audit` at 10,
  `mobile.yml`'s two Linux Gradle jobs at 30, and `test-suite.yml`'s
  `affected-scope` and `lint` at 10). Hosted runners never enter the
  retired runner-pool queue, so their values can
  track observed runtime. The last two came down from the 90-minute heavy-suite
  ceiling when they were pinned to hosted (#2236); at 6 s and 18 s measured, ten
  minutes is a hang guard rather than a capacity budget.
- `test-suite.yml`'s M5 part jobs (`m5-template`, `m5-postgres`, `m5-browser`)
  at 60 and its `m5-reference-gate` aggregator at 15. Each part's work is
  bounded — one application build plus one vitest shard or one browser pass —
  and the gate sets its own 30-minute Playwright `globalTimeout`, so a run
  still going at 60 is stuck rather than slow. The value keeps a wedged docker-lane job from holding a
  merge-group entry for the full 90.
- The planner lanes (#4056): `planner-scope` at 10 (a checkout and a paths
  filter), `planner-browser` at 45 (one filtered build plus two short browser
  suites), and the `planner-release-gate` jobs in `publish.yml` and
  `publish-dry-run.yml` at 60, whose work is
  bounded the same way as `m5-reference-gate`'s: two browser suites, one
  consumer install, the consumer canary and one generated application, each tried at most twice,
  plus one control application when the generated one fails.
- `docs-scope` at 10 (#4846): a checkout and a paths filter, like
  `planner-scope`.
- `required-ci` and `test-packages-result`, which only read `needs.*.result`.
  Both finish in seconds, so failing fast is correct for a job that just
  reports other jobs' results.
- Publish Dry Run's `publish-dry-run-summary`, which only downloads and verifies
  artifacts before reporting upstream results. It runs on GitHub-hosted capacity
  with a ten-minute hang guard and skips cancelled workflows. Keeping it off the
  metal lane is required: an `always()` metal summary can be newly queued after
  an invalidated merge group is cancelled, preventing the run from becoming
  terminal and making queue-idle checks report phantom work.

`postgres-tests` remains at 45 because its real PostgreSQL suite needs cold
dependency installation and an isolated service container.

`publish-release` is at the standalone 45-minute standard, but that value is
load-bearing independently of it: 45 is the documented sequential-registry
recovery window below, and `scripts/publish-workflow-policy.test.mjs` asserts
the exact number. Changing the heavy-suite ceiling does not by itself license
moving that job.

Two related constraints are deliberately not per-job settings:

- Several jobs inherit GitHub's 360-minute default. That is a separate gap from
  this standard.
- A merge queue's timeout measures wall time, including queue wait. Tune it at
  the queue, not by shrinking a healthy job's execution ceiling.

The former synced `agent-policy.yml` lifecycle check was retired in
happyvertical/have-config#758 and no longer exists in this repository.

## Pull requests and merge groups

`CI_MERGE_QUEUE_ENABLED` selects which validation shape a pull request gets. It
is `true` on this repository; the unset/false branch is retained only as a
reversal lever.

- Unset/false: PRs run the historical full suite.
- `true`: PRs run lint and typecheck across the changed packages and everything
  that depends on them. Their selected test-task closure is split into five
  deterministic non-core shards; when Turbo's selected test-task closure also
  contains core, the existing three Vitest core shards run. The selectors read
  Turbo's dry-run task list, log selected/total package counts, and emit each
  selected non-core test task exactly once, so wide core closures use the full
  suite's parallel shape without silently changing coverage. The core and
  package matrices run concurrently. Generated knowledge pages are not committed in PRs: a push to main runs
  `knowledge-regenerate.yml`, which maintains one rolling
  `chore/knowledge-regenerate` PR, and `check-standards` fails a PR that edits
  them (#5705). Every PR also runs affected knowledge
  freshness (hand-written pages and generation inputs only): it has no paths filter, because the merge group always runs the
  check and a PR that skipped it was ejected there (#5045).
- Merge groups (#5364): `validation-scope` runs `scripts/merge-group-scope.mjs`,
  which wraps `scripts/ci-impact.mjs` against `merge_group.base_sha`. The
  suite runs `affected` (Turbo `...[base_sha]`, the PR shape) only when that
  plan is not full; any global or unowned input (root config, lockfile,
  `scripts/`, workflows, `docs/content`, `docs/knowledge`), any change to `core`, `scanner` or
  `vitest`, an unreadable base, or any failure to decide selects `full`.
  Turbo task-level edges (`pkg#task` dependsOn in `turbo.json`) count as
  dependencies. Coverage Gate, Test Integration, the seed build, Publish
  Dry Run, knowledge freshness and the control-plane regression run in every
  merge group in both shapes. PostgreSQL suites follow the same plan: the scope
  job passes the affected list to `postgres-test-shard.mjs`
  (`POSTGRES_AFFECTED`), `all` when full, and an empty list skips the shards
  while `postgres-required` still reports. The base is sound only because the
  queue uses `ALLGREEN` grouping: an entry merges only when every earlier
  entry did, so the diff against the base is exactly what the group adds. Do
  not switch the queue to `HEADGREEN` without reverting this.

All four test matrices — `affected-core-tests`, `affected-package-tests`,
`test-core`, and `test-packages` — set `max-parallel` to their shard count;
`scripts/ci-runner-inventory.test.mjs` fails a matrix that has more shards than
runners, which is how the fourth `test-packages` shard waited ten minutes for a
slot in every merge group (#5045).

Both package matrices share `scripts/test-shard-balance.mjs`. It gives
`smrt-template-sveltekit` the last shard to itself (#4990) and assigns every
other package to the shard with the least measured time so far, longest first;
assigning by name had put 39.7 minutes of tests in one shard and 10.6 in the
next. Its duration tables only steer balance: a stale or missing entry makes
shards uneven and never drops a package.

Integration suites (#6348): a test that boots a real worker or server, installs
and builds, or replays a pipeline is named `*.integration.test.ts`. The
package's `vitest.config.ts` excludes the suffix and
`vitest.integration.config.ts` includes only it. Where CI runs them: `smrt-cli`,
`smrt-bundle-gate` and `smrt-app-shell` list `test:integration` in
`SPLIT_TEST_UNITS`, so it is its own shard unit and runs whenever the package's
`test` is selected; `smrt-core` runs `test:integration:boot` in
`affected-core-integration` / `test-core-integration` (no coverage blob, so its
lines no longer count toward the core coverage gate); `smrt-template-sveltekit`
runs them as their own config run inside the M5 gate parts.

A package in `SPLIT_TEST_UNITS` (today `smrt-app-shell`) is scheduled as
separate unit tasks instead of one `test` task (#5647). Its `test` script
chained four Vitest configs for 1049 to 1462 s, longer than any shard's
balanced share, so it fixed the critical path of `affected-package-tests` and
`test-packages`. The units are hard-coded scripts, because Turbo hands `--`
args only to the last command of an `&&` chain and to every package in one
run: `test:unit:1of2` and `test:unit:2of2` (the default config, `vitest run
--shard=1/2` and `2/2`) and `test:configs` (the pglite, dom and packed
configs). Each is registered in `turbo.json` exactly like `test`. The selectors
print `<package>#<task>` ids (for example `@happyvertical/smrt-app-shell#test:configs`)
and both workflow steps run `xargs -r pnpm turbo run --concurrency=2`, so a
split package never runs its plain `test` beside its units. `pnpm test` in the
package stays the local aggregate. Splitting the default config with `--shard`
was safe because a shuffled-file run (`--sequence.shuffle.files`) of that
config passed; if files turn order-dependent, split by config only.
`scripts/app-shell-test-units.test.mjs` fails when a config in the `test`
script is run by no unit, when the `--shard` units do not cover `1..n`, or when
a unit is missing from `turbo.json` or the weight table. A unit with no test
files fails (`passWithNoTests` stays off).
The units run side by side and each begins with `svelte-kit sync`, so
`packages/app-shell/turbo.json` makes every one depend on `sync:kit`: one sync
writes `.svelte-kit` first and the units' own syncs find it unchanged (#6645).

`balanceShards` keeps units of one package on different shards while a shard
without a sibling exists. With fewer shards than units (a narrow affected
closure), siblings share a shard and `turbo run --concurrency=2` runs them at
once in the package directory. That is safe: running `test:unit:2of2` and
`test:configs` concurrently through Turbo passed locally with unchanged counts
(83 files and 760 tests, then 64 files and 617 tests), because each
unit uses its own temp directories and in-process databases, and
`svelte-kit sync` only rewrites the same generated files.

`Merge Group Fail Fast` runs for merge groups only. `Required CI` reports when
every job has finished, so a group that failed in its first minute used to hold
the one-entry queue for the rest of the run. The job polls its own run and
cancels it on the first job that did not succeed; `Required CI` then runs under
`always()` and fails, which removes the entry. It is not one of `Required CI`'s
needs and never fails the run itself. Jobs still running at that moment do not
report, so a group with several defects shows one per attempt; the PR run is
never cancelled this way.

`affected-package-tests` and `affected-test-scope` declare no `needs`: each
package shard recomputes its own Turbo dry run and reads nothing from the scope
job, so waiting on it (and on `affected-scope` behind it) only delayed the
shards by about 80 seconds (#5646). Only `affected-core-tests` keeps
`needs: affected-test-scope`, because it reads its `core` output. A failed
scope job or shard still fails the reusable workflow, and therefore `Required
CI`; `scripts/ci-control-plane-workflow.test.mjs` pins the graph and that
aggregate.

Coverage Gate is two jobs (#5648). `Coverage Gate` measures every touched
tiered package except core (`check-coverage.mjs --exclude core`) and starts as
soon as `build` finishes. `Coverage Gate (core)` does not re-run the core suite
(that repeat was 1063 s and 1205 s in two sampled merge groups, nearly the
whole critical path). The core shards run `vitest run --shard=i/3 --coverage
--reporter=default --reporter=blob --outputFile.blob=.vitest-reports/blob-i-3.json`
and upload the blob (`core-coverage-blob-full-N` from `test-core`,
`core-coverage-blob-affected-N` from `affected-core-tests`, the latter only in a
merge group, because pull requests never reach the gate). The gate job downloads
every blob into its own folder, and `scripts/core-coverage-merge.mjs` fails
unless there are exactly `CORE_SHARDS` blobs `blob-1-n` .. `blob-n-n`, each
once (missing, duplicate and mixed-count blobs fail). It then runs `vitest
--merge-reports --coverage --coverage.reporter=json-summary` in `packages/core`
after the same build and `generate:test` as the shards, on the same checkout
root so the absolute `include` paths match, and requires the merged run's test
files to equal an independent `vitest list --filesOnly` exactly, each once (a
blob missing a file fails). `check-coverage.mjs --only core --summary
core=packages/core/coverage/coverage-summary.json` then applies the floors,
interim floors, exemptions and the touched-source debt rule through the same
code path as every other package. `test-core` and `affected-core-tests` are
mutually exclusive, so one is always skipped; the gate's `if` is therefore
`!cancelled() && (inputs.mode == 'full' || github.event_name == 'merge_group')
&& needs.build.result == 'success'` (never the implicit `success()`, which a
skipped needed job would turn into a skipped gate, i.e. a pass), and it checks
the shard results itself: exactly one of them must be `success`. When core is
not touched the job ends after the scope probe, before install. Both gate jobs
are in the reusable workflow, so either failing fails `Required CI`;
`scripts/ci-control-plane-workflow.test.mjs` pins the graph, the `if`, the
shard count and the commands. `fork-pr-validation.yml` calls the same workflow
with `mode: full`, so it gets both jobs and the blobs unchanged. The `merge_group`
paths cannot run on a pull request; the first queue transit is their first
real execution. In a merge group the gate judges "core touched" against
merge-base with main, which can include an earlier queue entry's core change
that Turbo's `...[merge_group.base_sha]` selection does not; so
`affected-test-scope` also reports `core=true` when the gate's own probe
(`check-coverage.mjs --only core --list-checked`, same `BASE_REF`) says core is
gated, keeping the shard producers a superset of the gate. Artifact names do
not carry `run_attempt`: the gate's `core-coverage-blob-*` pattern would then
match attempt 1's blobs too and fail as duplicates, so a re-run of only the
failed shards is rejected and the whole workflow must be re-run.

The affected workbench browser lane also starts after its scope decision,
without waiting for package tests: it builds its own consumer fixture and
does not consume their outputs. The #4306 baseline measured only 2–3 seconds
of hosted runner queueing. Full mode still waits for the shared build cache.
This removes a serial dependency, not a validation requirement; both lanes
must still succeed when selected. The Workbench checks cover the packed consumer,
tarball exports, the Kit host dev server, and the private host browser suite.

`package-browser` (`Package Browser Tests` in `test-suite.yml`) runs the other
package `test:e2e` suites one at a time, on any change under `packages/` or to
the workspace manifests, and fails `Required CI` through the reusable suite.
`scripts/browser-suite-ci.test.mjs` fails when a package declares `test:e2e` and
no job runs it.

`CI Control Plane Regression` runs the root script tests and packed export
verifier tests on every trusted PR and merge group. It builds core's dependency
closure for the production-manifest regression first. `Required CI` rejects
a failed, cancelled, or unexpectedly skipped regression job. The job also
publishes an exact-base/head impact inventory for comparison with the existing
lanes. This inventory is diagnostic: it does not yet authorize skipping them.

Coverage Gate and Publish Dry Run are merge-group only (#2214 items 4 and 8).
Both used to run in both lanes while the merge group re-ran them in full
regardless, so the PR copies were duplicate fleet occupancy rather than the
binding gate — and Coverage Gate additionally paid a cold full build on PRs,
because the seed `build` job is full-mode only. Neither loses meaning in the
merge group: `check-coverage.mjs` resolves its diff base as `BASE_REF || 'main'`
plus `merge-base`, which is correct for the synthetic merge-group head. The
trade is that a coverage or packaging regression now ejects from the queue
instead of reddening the PR; authors can pre-check coverage locally with
`node scripts/check-coverage.mjs --packages <list>`.

Publish Dry Run's gate lives inside `publish-dry-run.yml`, not on its caller.
Every reusable job in `on-pull-request.yml` must carry the
canonical trusted-base admission expression byte-for-byte, so narrowing a lane
from the caller's `if:` is not available — gate the called workflow instead.

Both gates key off `CI_MERGE_QUEUE_ENABLED`, not off the event alone, because
clearing that variable is the documented rollback lever and it stops GitHub
producing `merge_group` events at all. Coverage Gate gets this for free: the
caller's `mode` expression falls back to `full` on the same lever, so it runs on
PRs again. Publish Dry Run tests the lever explicitly — without it, a rollback
would leave packaging unvalidated all the way into `publish.yml`, since
`on-merge-main.yml` runs test and build but never a pack validation.

`test-suite.yml`'s M5 gate (#5694) is five parallel part jobs — `m5-template`
(a three-shard matrix), `m5-postgres` and `m5-browser` — and an aggregator,
`m5-reference-gate` (`M5 Reference Fixture Gate`, the one result the rest of
the workflow knows). Each part builds the reference application closure itself
and uploads one sanitized `m5-part-*` result; the aggregator downloads them
without `merge-multiple`, needs only a checkout and node, and passes each job
group's `needs.<job>.result` to `gate.mjs verdict`, so a skipped, cancelled,
missing, duplicated or empty part fails it. Its `if` is `!cancelled()` alone
so it is never skipped with a part. `m5-postgres` is the only M5 job with a
`services:` block and runs PostgreSQL in both modes; the vitest shards and the
browser part run without it. Splitting the gate adds five hosted jobs to every
run that reaches it (affected PRs, merge groups and `fork-pr-validation.yml`,
which calls `mode: full`). The gate
carries no paths filter: the gate serves a real generated application, so its
blast radius is template-sveltekit's whole workspace closure, and a
hand-maintained list of that closure is a silent-skip generator. It therefore
runs in `affected` mode as well as in `full`, which is every merge group.

The generated Bakery regression includes a real Chromium hydration pass. Both
affected and full package-test shard `5/5`, and M5 `template-1`, therefore enable
the canonical Playwright setup. A cache miss installs Chromium with system
dependencies; a browser cache hit installs the runner's system dependencies
before the suite. Other package/template shards do not acquire browsers.

The gate runs template-sveltekit's whole Vitest suite across the parts: files
named `*.postgres.optional.test.ts` share one disposable database and run one
at a time in `m5-postgres`; every other file opens its own SQLite database and
runs two at a time inside its shard, the shape its dedicated `test` shard
already uses (#5045).
Every other lane in `on-pull-request.yml` and `test-suite.yml` is
PostgreSQL-free; the registered PostgreSQL suites live in
`postgres-tests.yml`, described under PostgreSQL isolation below.

The planner (`packages/planner`) is validated in three places (#4056). Its
unit tests, typecheck and lint run in the normal lanes above, and its tests
include validating every library cookbook against the catalog its build
generates from the workspace manifests. Every catalog source package is a
planner devDependency, so Turbo's affected filter selects the planner's tests
on any PR that changes one: a contract change that invalidates a cookbook
fails that PR, not a release. `on-pull-request.yml`'s `planner-browser` runs
its two browser suites when `planner-scope` sees planner or shell paths
change, and `Required CI` treats it like the playground visual lane. The
release-side gate is under Release artifacts.

The documentation site throws on a broken internal link (#4831), so
`on-pull-request.yml` builds it before merge (#4846). `docs-scope` selects the
`docs-site-build` lane when a PR or merge group changes `docs/**`, a workspace
`README.md` that `docs/scripts/copy-readmes.js` copies, `pnpm-workspace.yaml`
or `scripts/workspaces.mjs` (its workspace discovery), adds a workspace
manifest (a new workspace needs a README), or deletes any file (a README or
doc may link to it). The lane runs the same `pnpm --dir docs install
--frozen-lockfile` and `pnpm --dir docs build` as `publish.yml`'s
`deploy-docs`, which remains the only job that uploads and deploys the site.
The site needs no root dependencies. Do not run it through a root `pnpm`
script: pnpm's pre-run dependency check would install the whole monorepo first,
outside the retrying install in `setup-environment` (#6645).
`Required CI` treats it like the playground visual lane, and
`scripts/docs-site-scope.test.mjs` pins the filter against docs and code-only
changes.

`Required CI` is the aggregate repository-validation status; the PostgreSQL
lane's `postgres-required` is the second required context (#2659, #3068).
Seven jobs must
succeed for both PR and merge-group events; Publish Dry Run is required only for
`merge_group`, where it runs. The aggregator still fails if it reports anything
other than `skipped` or `success` on a PR, so re-enabling it there cannot
silently leave it un-gated.

Rollout status:

1. Done. #3317 moved every Linux workflow job to explicit `ubuntu-latest`.
2. Done. `CI_POSTGRES_ENABLED` is gone (#2659): `postgres-tests.yml` runs on
   every same-repository PR, every merge group, and nightly, ungated. If the
   repository still defines the variable it is inert and can be deleted.
3. Done. `CI_MERGE_QUEUE_ENABLED` is `true`.
4. Done. The required status list is `Required CI` and `postgres-required`
   (the latter added to the `Repository CI / required` ruleset on 2026-09-23,
   after the lane was proven green on `main`: run 35875902114).
5. Done. The repository merge queue uses squash merges and a 180-minute check
   timeout. Width is a throughput setting, not a release invariant: the
   [release window](release-window.md) drains every granted group head and
   revokes any untracked live grant before freezing, so `verifyFence()` in
   `scripts/release-admission.mjs` only requires that a `merge_queue` rule
   exists on main. Batching (several groups building, several PRs per group) is
   supported; a stacked group is admitted once the group beneath it has merged
   (reconciliation runs every 10 minutes).

When merge queue mode is enabled, the main workflow skips duplicate tests and
the standalone build. The versioned release build, exact-artifact publication,
and documentation deployment remain on main.

## PostgreSQL isolation

The shard runner registers packages by their `test:postgres` script. A
workspace with `*-postgres.test.ts` or `*.postgres.test.ts` files must
define that script. `scripts/check-standards.mjs` enforces registration in
Check Monorepo Standards and in the pre-push standards command. The wrapper
(`scripts/run-with-ci-postgres.mjs`) obtains the server URL from
`CI_POSTGRES_BASE_URL` or the read-only file named by
`CI_POSTGRES_BASE_URL_FILE`, creates a uniquely named database, exports all
supported PostgreSQL test URL variables plus libpq's `PG*` connection
variables, including supported URI query parameters, and drops the database
afterward. With `CI_POSTGRES_ADMIN_URL` (a superuser on the same server) it
also exports `SMRT_TEST_POSTGRES_ADMIN_URL` for that database; without it,
that variable equals the ordinary test URL.

`postgres-tests.yml` (#2659) is the lane. It triggers on
`pull_request` (like `on-pull-request.yml`, #4881), `merge_group`, a
nightly `schedule`, `workflow_dispatch`, and `workflow_call` from the
dispatch-only `on-demand-validation.yml` and from Fork PR Validation, which
passes `fork_sandbox: true` so the suites run on fork code there with a
read-only token. There is no enabling variable.

- **`scope`** (hosted) decides whether suites run: a same-repository PR runs
  them unless every changed file is Markdown or under `docs/`; merge groups and
  every other event always run them. External fork PRs never execute trusted
  PR-head code; Fork PR Validation calls this workflow in the sandbox instead.
- **Registered PostgreSQL Suites** uses five `ubuntu-latest` jobs, each with
  its own PostgreSQL 18 service: ingestion as two Vitest file slices
  (`ingestion:1/2`, `ingestion:2/2`) and every other registered suite in three
  duration-balanced groups (`remaining:1/3` to `remaining:3/3`). The selector
  discovers workspaces through pnpm and partitions the complete registry; it
  does not skip unaffected packages. A package's PostgreSQL files share one
  database and run one at a time, so ingestion's 22 minutes only shorten
  across jobs: the selector appends `-- --shard=<i>/<n>` and Turbo hands it to
  the package's Vitest run. Its 303-case proposal suite is four files per
  backend for the same reason. The selector prints `<package>#<task>` units
  for `turbo run`: `core` is two (#5649), `test:postgres:real` (its 100
  real-PostgreSQL files, one process, one database) and `test:postgres:pglite`
  (42 files, in-process PGlite, no shared database), balanced separately
  from `POSTGRES_TEST_SECONDS` in `scripts/test-shard-balance.mjs` and kept
  off one shard when more than one exists; `core`'s `test:postgres` stays the
  local aggregate (real PostgreSQL, then PGlite) and is never scheduled in CI.
  An affected list from a merge group matches units on their owning package,
  so an affected `core` runs both halves. `app-shell` is three units (#5664),
  `test:postgres:1of3` to `3of3`: its 12 files as three hard-coded file lists
  (`postgres-drafts` alone, 393 s of a 822 s run; `store-in-swap` and six
  small files; the other four), each through `run-with-ci-postgres.mjs` on its
  own database. Each file builds and drops its own schemas and roles, so none
  needs another's tables. `scripts/app-shell-postgres-units.test.mjs` pins that
  the lists are exactly `POSTGRES_SUITES` in `vitest.postgres.config.ts`, each
  file once: a new suite file must join a unit. Its `test:postgres` stays the
  local aggregate. Every job retains
  `--concurrency=2 --continue --summarize`,
  run every selected package even after one fails, and
  `scripts/postgres-lane-summary.mjs` writes a per-unit table (every Turbo run
  file in the step, the `test:postgres` and core's two half tasks) to the job
  summary.
- **`postgres-required`** (hosted) is the lane's single aggregate status and
  the context the ruleset requires. It always reports: it passes when `scope` skipped the suites for a
  docs-only PR, and fails when either matrix shard did not succeed or the PR is from a
  fork without maintainer approval (the gate `Required CI` applies; see
  "External fork PRs").

The suites connect as `smrt_ci`, created per run as `LOGIN CREATEDB CREATEROLE
NOSUPERUSER NOBYPASSRLS` and asserted before use. A superuser bypasses
row-level security, so running as one hid RLS defects (and cross-suite policy
leakage) from the users suites; `smrt_ci` can still create the per-package
databases and the roles the RLS fixtures log in as. The superuser URL reaches a
test only through `SMRT_TEST_POSTGRES_ADMIN_URL`, and only three fixtures use
it: forging an INVALID index (`core` live parity), re-enabling an RI system
trigger (`cli` `db:migrate-uuid`), and the cluster-administrator side of the
`core` permission-contract suite. Admin connections must pass
`__smrtSkipVitestSchemaPreparation: true` so smrt-vitest never provisions a
table the test role cannot then alter.

Tests share one database per package, so a suite that commits DDL — legacy
tables, RLS policies, altered catalog state — must confine it to a schema of
its own (`options=-c search_path=<schema>` in the URL, as the analytics,
agents and core #2649 suites do) or undo it on teardown, and the package must
run its PostgreSQL files serially (`fileParallelism: false`, or
`--no-file-parallelism` in the script, as `cli` does: two of its files running
`db:migrate` at once deadlocked on the shared `_smrt_*` tables). Never use a fixed
shared database name or remove the wrapper from a package script.
Interrupted jobs' databases are cleaned hourly after six hours.

### Running the lane locally

Any PostgreSQL 15+ server works; the CI image is `postgres:18-alpine`.

```bash
docker run -d --name smrt-pg -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:18-alpine
PGPASSWORD=postgres psql -h 127.0.0.1 -p 55432 -U postgres -c \
  "CREATE ROLE smrt_ci LOGIN PASSWORD 'smrt_ci' CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS"
export CI_POSTGRES_BASE_URL=postgresql://smrt_ci:smrt_ci@127.0.0.1:55432/postgres
export CI_POSTGRES_ADMIN_URL=postgresql://postgres:postgres@127.0.0.1:55432/postgres
pnpm turbo run test:postgres --concurrency=2 --continue   # every package
pnpm --filter @happyvertical/smrt-users test:postgres     # one package
```

Pointing `CI_POSTGRES_BASE_URL` at the superuser instead still works, but it
silently bypasses RLS, so a green result there is not the lane's evidence.

## Release artifacts

Routine releases are batched to avoid repeatedly invalidating merge-queue work.
Merging a pull request advances `main` once and does not invoke the publisher.
`.github/workflows/on-merge-main.yml` runs daily at 07:17 UTC and can also be
dispatched manually for an urgent release. Each run versions every eligible
commit since the previous release, so a group of merged pull requests produces
one release commit and tag. With `CI_RELEASE_WINDOW_ENABLED=true`, the
[bounded release window](release-window.md) closes durable admissions,
drains its finite admitted set, and reserves the source snapshot through
primary publication and ref recording. Activation requires the reviewed
App permissions and rules in that guide; the flag alone grants no authority.
Without that configured window, the workflow checks for active merge-group runs and
queue refs before starting and again before the irreversible registry and Git
release phase. An API error or non-idle queue fails closed and defers the
release. Once registry publication begins, the matching `main` and tag update
must complete so the registry and Git release cannot be stranded out of sync.
To publish a specific cohort immediately, let every pull request in the cohort
merge and the queue drain before dispatching `on-merge-main.yml`; in legacy mode do not enqueue
new work while that release is publishing.

Do not restore a `push` trigger on the batch workflow. A release commit changes
the base of every speculative merge-group branch; publishing after each merge
therefore cancels or restarts validation for entries still in the queue (#2174).

Each package is packed once. Pack shards verify that exact tarball and emit a
schema-versioned manifest containing package name, version, filename, and
SHA-256. Packed entrypoints that statically reach Svelte runtime or components
must declare an effective `svelte` export condition. Its source target may differ
from a compiled default target. Plain JavaScript
data subpaths remain valid without it. The packed Vite 7/8 HTTP regression
remains the behavioral check for shared SSR context; static verification does
not replace it. Profiles and Sales validation additionally install each exact tarball
into an isolated consumer, run the built CLI to generate `.smrt/register.js`,
and import the generated file so every manifest-advertised root import is
proven against the publish artifact. The planner's tarball is checked offline
(`scripts/verify-packed-planner.mjs`): it must carry `app/`, `app/mcp.html`
and a catalog whose every package is at the release version, stay within its
tarball and widget byte budgets, and ship no WebAssembly. The summary
verifies complete package membership and uniform versions. Before publication,
`planner-release-gate` (`scripts/planner-release-gate.mjs`) runs the planner's
browser suites, installs its tarball against the release tarballs, validates
every library cookbook with the built CLI, and runs a real
`smrt cookbook apply` (using the CLI's release-bundled canonical template, as a user runs it,
its smrt packages pinned to the release version by the CLI) whose app must install,
build and typecheck with every `@happyvertical` package overridden to the
release tarballs. It also runs the release consumer canary
(`scripts/release-consumer-canary.mjs`, #2975): the hermetic app in
`scripts/fixtures/release-consumer-canary` installs smrt-core, smrt-tags,
smrt-vitest and smrt-cli from the release tarballs (every release package
overridden to its tarball) and must build, import its generated
`.smrt/register.js` under plain Node and under smrt-vitest with every class
under its declaring package and schemas resolved, typecheck, and run
`smrt db:migrate` / `db:status --json` (no drift, the expected tables
created). Third-party and SDK dependencies resolve live with the repository's
overrides and release-age exclusions, and there is no control run, so a
failure is this release's or a newly published dependency's. It fails on
0.51.8 and 0.51.10 (#2970) and passes on 0.51.11. Each check is retried once; the job summary and error
annotation say whether the planner or the framework broke, and
`publish-release` needs it to succeed. When the generated app fails, the gate
repeats the apply as the published release generates it (the published CLI,
manifests and packages) as a control; if that fails too, it reports
upstream drift (the selected template or a third-party release) instead of blaming the
framework. An explicit `--template` is forwarded unchanged to both applies; without it,
each CLI selects its own canonical default. The legacy remote `smrt-start` is a Kit 2
app without Kit 3's native `#lib` imports map and is not the default release consumer.
A control that cannot be built from the published release (a package new in
this release, or a cookbook the published CLI cannot apply) is inconclusive
and the failure stays the framework's. The gate fails either way. The
merge-group Publish Dry Run runs the same gate on its versioned archive and
tarballs (#4061), so a failure that depends on the release environment (a
restored archive with no dev build, an unpublished version, no credentials)
ejects the merge group instead of blocking the next release.
The two `pack-release-1` and `pack-release-2` jobs each expose their own
immutable upload ID, digest and attempt. `validate-release-shards` requires both
successful results and complete, distinct artifact identities before Planner or
publishing can proceed. All downloads use producer IDs, so with the window flag
off, retrying only a failed consumer reuses successful attempt-1 uploads, and
retrying one failed pack preserves its successful sibling's upload. No wildcard,
latest-artifact selection or overwrite is used. With the window flag on, early
read-only assertions retain the original owner, source, phase and deadline;
changed-attempt retries cannot take over, and publication recovery follows the
[original-owner procedure](release-window.md#reconciliation-and-recovery).

The release job publishes those tarballs sequentially and safely skips versions
already present on npm during a retry. The final publisher consumes only those
prebuilt artifacts, so it skips a redundant workspace dependency install and
retains a 45-minute recovery window for sequential registry writes. The
version preparation regenerates the tracked `smrt-register.ts` snapshots from
the freshly built manifests. It appends their complete diffs to the version
patch, and the release commit stages them with package metadata so later local
generation does not rewrite their version stamps or dependency lists. Registry
reads prefer fresh metadata, and post-publish verification retries six times
with bounded exponential backoff so temporary npm propagation or stale negative
cache entries do not strand the release before its Git refs are written. After
creating the release commit and tag locally, it resets inherited Git
authentication, supplies the release App credential directly, and dry-runs the
exact atomic ref push before publication. The publisher checkout does not
persist its own credential, preventing duplicate `Authorization` headers when
ARC workspaces resolve through different paths. After publication, the release
commit and tag are pushed atomically, so GitHub cannot record only one ref.

If an interrupted run publishes only part of a lockstep version, a later main
commit must not fill in the remaining packages under that same version: the
artifacts would come from different source trees. Keep the npm collision guard,
apply the interrupted run's exact generated version patch to reserve that
version in Git, and let the next merge publish the complete package set at a new
version. The version patch, workspace and pack artifacts are retained for
30 days. With the release-window flag on, use the original-owner recovery
procedure instead; never generate a replacement candidate or clear its fence.

Documentation installs as an isolated workspace under `docs/`. Its pnpm build
policy explicitly allows the `core-js` and `sharp` install scripts required by
the locked Docusaurus dependency graph; CI must not bypass or interactively
approve that policy.

The manual `publish-mode=changesets` option is a standing emergency fallback,
not a time-boxed one. Both trigger paths default to `artifacts` and
`on-merge-main.yml` never passes the input, so the fallback is reachable only
through manual dispatch. Its versioning half is not dormant: `prepare-release`
runs `changeset:auto` and `changeset:version` on every release regardless of
mode, so only the publication step differs between the two.

## Acceptance and rollback

Verify the first merge-group transit after a runner change: required contexts
must remain present, the PostgreSQL lane must retain its isolation behavior,
and the sharded matrices (three core shards, five package shards, five PostgreSQL jobs) must schedule every shard. Merge-queue rollout
can be reversed independently by clearing `CI_MERGE_QUEUE_ENABLED`, restoring
the previous required status list, and removing the merge-queue rule.
PostgreSQL is not part of the `Required CI` aggregator: its lane reports its
own `postgres-required` status (see PostgreSQL isolation), so adding or
removing that ruleset context never alters SQLite coverage. The artifact publisher can
temporarily fall back to Changesets through manual dispatch.

`CI_HOSTED_TURBO_CACHE_ENABLED` controls scheduled and push cache seeding;
`turbo-cache-shim: 'off'` disables the shim for a single caller. Neither setting
changes the hosted runner selection or matrix parallelism.

### Historical runner migration observations (pre #3317)

The following fallback experiments and fleet-capacity measurements are retained
for incident context. They describe the retired ARC route and do not define
current runner routing, fallback behavior, or matrix caps.

The fallback lever has been rehearsed. With `CI_HOSTED_FALLBACK_ENABLED` set
to `true`, PR validation re-resolved every job from the self-hosted label to
`ubuntu-latest` and `Required CI` succeeded in 8.1 minutes of wall clock
([run 30969467329](https://github.com/happyvertical/smrt/actions/runs/30969467329)):

| job | hosted | ceiling (`timeout-minutes`) |
| --- | --- | --- |
| `publish-dry-run` prepare | 6.0 min | 45 |
| Coverage Gate | 5.8 min | 90 |
| `validate-publish-shards` (two) | 1.3 and 1.4 min | 45 |
| Affected build, typecheck, tests | 1.1 min | 90 |
| Lint | 0.3 min | 10 |
| `Detect Affected Validation Scope` | 0.1 min | 10 |

Nothing approached a ceiling, and these are cold numbers: PR validation ran
on `pull_request_target` then, where the Turbo shim is refused, so no job
restored from the hosted cache pool. The last two rows carry their post-#2236 ceilings;
they were at the 90-minute heavy-suite ceiling when the rehearsal ran.

Two limits on what that rehearsal proves. It exercised the pull-request path
in `affected` mode, not a `merge_group` run in `full` mode, so the six
`test-core` and `test-packages` shards were unmeasured on hosted when it was
written; #2349's trial has since measured them, and the throttle finding is
below. And the lever is repository-wide: flipping it moves every open pull
request and every subsequent package or documentation release, not only the
run being recovered. Re-measure with a full merge-group transit and verify a
bounded release before treating hosted as an equivalent lane rather than an
emergency one.

### Phase 0 hosted pinning (#2236)

Those rehearsal numbers are the baseline for pinning `affected-scope`, `lint`,
and `test-packages-result` to hosted permanently (Runner selection, above).
The rehearsal measured them as a *fallback*; the pinning makes the same
placement the steady state, so the per-job durations should reproduce and are
not the interesting result.

The interesting result is the second-order one: three jobs per validation pass
stop taking a slot on an 8-slot fleet, which should show up as reduced queue
wait for the heavy shards rather than as faster light jobs. Record after
merge, comparing ten runs either side:

| measure | before | after |
| --- | --- | --- |
| `Lint` duration | 0.3 min hosted (rehearsal) / fleet baseline TBD | |
| `Detect Affected Validation Scope` duration | 0.1 min hosted (rehearsal) / fleet baseline TBD | |
| `test-packages-result` duration | fleet baseline TBD | |
| `test-core` shard queue wait (p50/p95) | | |
| `test-packages` shard queue wait (p50/p95) | | |
| `Required CI` wall clock, `merge_group` | | |

Queue wait is the gap between a job's `createdAt` and `startedAt`, which
`timeout-minutes` never governs — see Job timeouts. If the heavy shards' wait
does not improve, the freed slots were not the binding constraint and the
capacity oracle in phases 1-2 of happyvertical/iac#1349 is the next lever, not
a wider pinning. Rollback is per-job and independent: restore the lever
expression and the 90-minute heavy-suite ceiling on any job that regresses.

### Lane-conditional matrix throttles (#2383)

The hosted trial (#2349) supplies the measurement the Phase-0 table asked for,
and it points at our own settings rather than at capacity. In `merge_group` run
31990188105, with `CI_HOSTED_FALLBACK_ENABLED` `true`, queue wait was 2-7 s for
every job **except** shard 3/3 of each three-shard matrix, which waited
190-231 s. Nothing else was contending: that wait was `max-parallel: 2`. On the
pull-request side, runs took 30-37 minutes for roughly ten minutes of
longest-job work, because the two affected matrices ran end to end.

Both constraints were fleet politeness, so both now key off the lane: the cap
is an expression on all four matrix jobs, and the affected matrices no longer
chain (see Pull requests and merge groups for the shape and the fleet trade).

When this was written a workflow change could not be proven on its own pull
request — PR validation ran main's copy of the YAML on `pull_request_target`
(since #4881 it runs the PR's own copy on `pull_request`) — so `actionlint`,
`yamllint`, and a diff read were the pre-merge gates, and the first execution
was the merge-group transit that lands the change. Watch there:

| measure | before | after |
| --- | --- | --- |
| `test-core` shard 3/3 queue wait | 190-231 s hosted | |
| `test-packages` shard 3/3 queue wait | 190-231 s hosted | |
| spread between first and last shard `startedAt` per matrix | one shard's runtime | |
| `Required CI` wall clock, `merge_group` | | |
| affected-mode PR wall clock | 30-37 min | |

If the fleet lane is ever selected again, re-check the other direction: the cap
should resolve to 2, and the two affected matrices can now overlap for up to
four slots. If that pushes fleet queue wait back up, reinstate the chain rather
than lowering the hosted cap.

## Work release events

Releases and merged pull requests are announced to HappyVertical Work
(`POST https://work.happyvertical.com/api/public/release-events`, HMAC-SHA256
signed) so Garrula can draft social posts. Both senders use
`scripts/send-work-release-event.mjs`.

- **Release:** the `notify-work` job in `publish.yml` runs after either publish
  job succeeds. The whole family releases under one version, so it sends **one**
  `package-publish` event (package `smrt`, `smrt@<version>`) whose changelog is
  the release's squash-merge subjects (`v<previous>..v<version>`), not one event
  per package. Reruns are safe: Work dedupes on `package@version`.
- **Merge:** `work-release-events.yml` sends a `merged-pr` event
  (`repo#number`) for each PR merged to `main`, from the event payload.
- **Configuration:** Actions secret `WORK_RELEASE_EVENT_SECRET` (required) and
  optional variable `WORK_RELEASE_EVENT_URL` (defaults to the URL above). Without
  the secret both senders skip with a notice. A failed POST warns; neither sender
  ever fails a release or a merge, and neither prints the secret or signature.
