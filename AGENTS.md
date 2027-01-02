> Fork or clone contributors without the control-plane skills: follow [`smrt-contribute`](.agents/skills/smrt-contribute/SKILL.md), not the maintainer lifecycle below.

<!-- hv-managed-policy:start revision=2.0.0 sha256=bd76dc0b759c026883bd7ed2348fe19939938f724d762b77262163804e70a686 -->

## Shared development kernel

- Be concise. Load detailed SOP skills only when the task triggers them.
- Read `.agents/project.yaml` and nearest `AGENTS.md` files before work; when `work-happy-cli` is configured, read project SDD, Roadmap, and Facts at task start.
- Claim tracked work before editing (`$claim-issue`: `agent: implementation` + `<!-- hv-claim -->` on GitHub, or fenced `work_items_claim` on Work). Never overlap a live claim. Bundle related small fixes on one branch and pull request (`$implement`).
- Read and edit directly for single-slice tasks; use `$foreman` or subagents mapped via `$HV_CONFIG_DIR/generated/model-targets.yaml` (`fastest`, `balanced`, `advanced`, `smartest`) when fanning out across multiple items or noisy builds.
- Treat local validation as the authoritative quality gate (do not rely on automated forge CI or paid PR review bots, which may be quota-exhausted): run affected build, typecheck, lint, and tests locally (`cluster-test` or `hv-heavy -- CMD` when heavy), syntax-check touched `.github/workflows/*` files, and update affected docs before shipping.
- Run a bounded independent read-only local diff review (`$review-cycle` / `hv-review`, hard cap 2 passes) on behavior-changing changes after local tests pass: Pass 1 reviews `base..HEAD` (`CLEAN` -> ship); if Pass 1 requires code fixes for reachable bugs, security/auth/tenancy flaws, data loss, or contract breaks, commit them in one batch, rerun affected tests, and run 1 delta-only verification pass (`hv-review --verify-fix --base PRE_FIX_SHA --head HEAD --summary "..."`) — no multi-round recall loops.
- Open pull requests ready for review (never draft) via `$ship` with exact local validation commands recorded in the PR body. Watch running repository CI (`hv-watch-pr` or PR monitor) until mergeable — no base conflicts, no unresolved review threads, the repository's required checks green, its required approvals satisfied — or, if automated CI/PR review is quota-exhausted, disabled, or runner-starved, hand off immediately without stalling on the strength of local validation + `hv-review` proof (or report `status: blocked` with a concrete handoff).
- Agents own routine engineering sequencing, branch and stack ordering, and merge order unless the owner explicitly opts in. Merge, deploy, secrets, payments, DNS, and other reserved actions still require their own authorization in the current session, and then only when the repository's own required checks and approvals pass.
- Retire clean, pushed session-owned worktrees with `git worktree remove` and stop session-owned compose stacks (`services:down`) and trial server PIDs at handoff; leave dirty or concurrent sessions' worktrees untouched. Reserve `$disk-cleanup` for explicit storage reclamation.
- Strategy transparency: when strategizing or planning with the owner, never silently filter out options because of an inherited handbook note, budget default, or technical blocker — state the existing constraint in one line and present the unconstrained option alongside it.
- Preserve unrelated work. Never expose or retain secrets. Use repository Hindsight memory for durable, provenance-linked knowledge; do not store transient logs or duplicate canonical docs.
- Shared SOPs and portable skills come from `happyvertical/have-config`. Repositories choose their own technology and may add stricter local rules.

<!-- hv-managed-policy:end -->

# SMRT Framework

Fix broken pins, hooks, gates, generated files and package rules on the current
branch. Follow the [drive-by rules](agents/fix-it-here.md): use a separate commit
within the ten-line limit, record it in the PR, and keep the documented gates
and toolchain. Explain any exception that requires a tracker issue.

Read the package's `AGENTS.md` and [framework map](CONTEXT-MAP.md).

## Architecture orientation

Apply [ADR 0007](docs/adr/0007-framework-and-application-boundaries.md).
Apps own composition and policy. Justify why the app or its SDK cannot
own proposed SMRT work. One app per shell. Cookbooks end at generation.

Use [architecture discovery](agents/architecture-discovery.md) for package
fit and the [app starter guide](agents/start-app.md) for new apps and UI
rebuilds. Use Kitchen for recipe planning and scaffolding. Start routine
edits with local guidance and code.

## Validation

Run the package checks, then the [root validation gates](agents/validation.md).
See [TESTING_STANDARD.md](TESTING_STANDARD.md) for package release gates.

## Cross-package invariants

- Numeric defaults define schema: `= 0` is integer, `= 0.0` decimal. Money is
  integer minor units; rates/confidence are decimals. PostgreSQL/DuckDB integers
  materialize as BIGINT, but hydrated values must remain JavaScript-safe integers.
- UI/API/MCP parity is mandatory: [rule](agents/ui-api-mcp-parity.md).
- Extend serialization via `transformJSON()`, never `toJSON()`.
- Use `@foreignKey(Target)` within a package and qualified `@crossPackageRef`
  across packages. STI discriminators are `@scope/pkg:Class` (apps scoped).
- Native UUID ids/FKs on PostgreSQL/DuckDB, text on SQLite; repair values or casts
  at the owning boundary, never weaken UUID columns to text.
- Relationship loads preserve tenant isolation; cross-tenant reads need an
  explicit reviewed `allowCrossTenant` path.
- Junctions: `SmrtJunction`/`SmrtJunctionBase`; `parentId` trees:
  `SmrtHierarchical`; polymorphic links: `SmrtPolymorphicAssociation`. System
  tables: `_smrt_`. Asset ownership uses noun-specific joins; generic associations
  are provenance.
- Use public registry/database/collection APIs; add an owning-package API, not
  private-state access. JSON fields use guarded string get/set helpers.
- Runtime checks table existence and the migrate fingerprint, never creates
  application schema. Use migrations and `smrt doctor --db` / `db:status --parity`.
  Existing int4 deployments need the maintenance-window `db:migrate-int8` flow;
  parity treats int4/int8 as equivalent (CLI guidance).

## Documentation and skills

`AGENTS.md` is canonical; `CLAUDE.md` stays exactly `@AGENTS.md`. Keep to
locations, invariants, validation, and links; move details into
linked `agents/<module>.md`. No nested AGENTS (ancestry is additive).

[WORKFLOW.md](WORKFLOW.md) routes to the lifecycle skills (`implement`, `claim-issue`,
`review-cycle`, `ship`, `resolve`); Work/buzz variants need an explicit Work tracker.

See [knowledge commands and freshness](agents/knowledge-artifacts.md).
