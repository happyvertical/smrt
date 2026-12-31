# Knowledge artifacts

Before adding a helper, read the [intent index](../docs/knowledge/intents/index.md) and run
`smrt-dev-mcp review --directory <pkg> --format summary`. Keep product behavior in
the app or its SDK. Apply [ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md)
before proposing framework work.

Generated OKF pages under `docs/knowledge/components/` (and `docs/knowledge/index.md`)
are regenerated after merge to main via the rolling `chore/knowledge-regenerate`
PR (workflow `knowledge-regenerate.yml`); do not run `pnpm knowledge:okf` or commit
them in a PR (#5705). `check-generated-knowledge-untouched.mjs` fails a PR that
does; restore with `git restore --source="$(git merge-base origin/main HEAD)" --staged --worktree -- docs/knowledge/components docs/knowledge/index.md`.
`knowledge:check --strict` gates hand-written pages and generation inputs;
`--generated` also compares generated pages locally. Hand-written pages
(`intents/`, `solutions/`, `maintenance.md`) stay in PRs.

`smrt knowledge:review-context` / `knowledge:architecture-context` provide
scoped summaries; read the selected references on demand. Runtime manifests
remain separate from `.smrt/smrt-knowledge.json` / `dist/smrt-knowledge.json`
agent artifacts. `smrt docs:agents` exports snapshots to consumer projects.
After the final test/typecheck command that produces manifests or clears build
outputs, run `pnpm knowledge:graph`, then `pnpm knowledge:ship`, followed by
`pnpm knowledge:check --strict --format markdown`. The graph records the current
package artifacts, including their actual manifest provenance; do not remove
hashes or timestamps to hide a change. Package knowledge describes that
package's declared recipes, while its runtime aggregate can also contain
consumed recipes. `knowledge:ship` only copies committed pages into publish
outputs; it neither regenerates OKF pages nor repairs stale JSON inputs. An
isolated build followed directly by the strict check already has this producer
ordering because root `pnpm build` ends with graph generation and shipping.

Knowledge freshness is enforced by CI/hooks and artifact consumers; `smrt doctor`
is diagnostic, not an enforcement prerequisite. See
[standards](../docs/content/standards.md) for artifact vocabulary, including
**generation snapshot** for the immutable provenance bundle implemented in
[`generation-snapshot.ts`](../packages/core/src/generation-snapshot.ts).

## SDK catalog data pin and advisory

Dev MCP ships a release data pair in
`packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data/`. The pin records the
SDK release provenance and hashes for the exact `capability-catalog.json`
bytes. Builds and runtime discovery read the pair locally.

The scheduled **Refresh SDK Catalog** workflow verifies a compatible stable
SDK release from the configured registry, checks the exact versioned archive
anonymously, and validates the local pair before requesting an App token.
It opens a ready PR against main from
`chore/sdk-catalog-refresh/<version>` with only the two data files. A current
catalog produces no PR. Registry or verification errors fail the run and leave
main's pin intact. The PR goes through Required CI, review, and the merge queue.

The workflow leaves an existing catalog PR in place, even if a newer version
is available. It can retry PR creation from a previously created branch after
confirming the commit and both blobs. It preserves conflicting refs and treats
a closed PR as a hold for that release. Check the workflow summary and the
existing PR or branch when a run stalls. A maintainer can inspect a conflicting
branch and refresh on a separate normal branch.

To refresh manually, set `requestedVersion` in `pin.json` to the exact
stable SDK version and run `node scripts/refresh-sdk-catalog.mjs` from the
repository root. Verify and commit both files together. A request-only or
interrupted refresh fails validation. Run the command again to finish it.
For rollback, restore both files from the same known-good main revision and
open a normal PR. The existing closed or merged PR for that release keeps the
scheduled writer from immediately reopening it.

The independent daily **SDK Catalog Pin Advisory** compares the verified data
pin with up to four newer stable releases in the configured registry, starting
at the latest tag. The summary reports the candidate, the locked version, and
age from the registry publication timestamp. It records missing data and
compatibility evidence when the comparison is inconclusive.

SMRT Dev MCP maintainers investigate a verified compatible update once it
reaches 72 hours. Check the Refresh SDK Catalog workflow and its PR for the
release. The advisory runs independently from PR and release checks.
