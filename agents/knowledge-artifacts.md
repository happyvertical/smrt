# Knowledge artifacts

Before adding a helper, read the [intent index](docs/knowledge/intents/index.md) and run
`smrt-dev-mcp review --directory <pkg> --format summary`. Capabilities belong in
the owning package or SDK, never a downstream helper: add it there or file a framework issue.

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
[standards](docs/content/standards.md) for artifact vocabulary, including
**generation snapshot** for the proposed immutable provenance bundle.

## SDK catalog data pin and advisory

Dev MCP ships a release data pair in
`packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data/`. The pin records the
SDK release provenance and hashes for the exact `capability-catalog.json`
bytes. Builds and runtime discovery read the pair locally.

The Renovate **weekly dependency update** changes `requestedVersion` in
`pin.json`. From the repository root, run
`node scripts/refresh-sdk-catalog.mjs` to complete the update. This explicit
refresh reads the exact release from the configured SDK registry, verifies the
versioned archive and its exported catalog, and regenerates both files.
Commit the two files together. A request that differs from the recorded
release or an incomplete refresh fails validation. Run the command again to
complete an interrupted refresh.

The daily **SDK Catalog Pin Advisory** compares the verified data pin with up
to four newer stable releases in the configured registry, starting at the
latest tag. The summary reports the release candidate, the locked version,
and age from the registry publication timestamp. It records missing data and
compatibility evidence when the comparison is inconclusive.

SMRT Dev MCP maintainers investigate a verified compatible update once it
reaches 72 hours. Check the Renovate PR and Dependency Dashboard for the SDK
catalog request and its refresh. The workflow runs independently from PR and
release checks.
