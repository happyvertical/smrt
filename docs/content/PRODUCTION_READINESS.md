# smrt Production Readiness Rubric

> Status: **Ratified 2026-06-05** (epic #1354: production hardening). The shared bar
> every package is measured against as we move from "move fast and break things" to
> "slow down and stabilize." Audits score packages against it; remediation closes the
> gaps; CI ratchets lock the gains in so they cannot regress.

## How to use this document

- **Auditors** run the per-package audit and fill in the [Scorecard](#scorecard-template),
  one row per dimension, citing the exact command or `file:line` as evidence.
- **Implementers** close punch-list items, then add or tighten the matching
  [enforcement ratchet](#enforcement-ratchets) so the fix is permanent.
- A dimension is **PASS / FAIL / N/A-for-tier** — objective, with a proof command.
  "Looks fine" is not a status.

## Review passes

A package's readiness comes from layered passes, all scored against this rubric:

1. **Breadth audit** (Wave 1) — read-only triage across all 10 dimensions; produces
   the scorecard + punch-list. Cheap, parallel, the map for everything else.
2. **Security audit** (per package) — dedicated AppSec pass: tenant isolation, the
   users permission cascade on generated api/mcp/cli surfaces, injection
   (SQL/command/path/SSRF), secret & crypto handling, dependency risk.
3. **Deep code review** (per package) — correctness + architecture + maintainability,
   with the **style & consistency** check folded in (STYLE_GUIDE.md, design tokens,
   API consistency, JSDoc, logging idioms).
4. **Tests to standard** — coverage raised to the tier floor under the real-resource
   policy, then enforced by the per-tier coverage gate.

Audits and deep reviews emit *findings*, not edits; remediation closes them; the
enforcement ratchets lock each standard into CI.

## Tiers

Not every package earns the same bar. A scaffold should not be failed for missing
coverage. The dimension table states what each tier must satisfy. Packages with
alternate verification use the checks recorded in their workspace disposition.

| Tier | Definition | Coverage floor |
|------|------------|----------------|
| **T1 Foundation** | Everything depends on these. Highest bar. | 80% |
| **T2 Mature domain** | Substantial, actively-consumed (or high-risk) domain packages. | 70% |
| **T3 Light domain** | Real but thin domain/tooling packages. Full bar minus the coverage stretch. | 50% |
| **T4 Stub / scaffold** | Intentionally incomplete or generative. Must be honest about it. | none |

### Workspace coverage dispositions

[`scripts/coverage-policy.json`](https://github.com/happyvertical/smrt/blob/main/scripts/coverage-policy.json)
records the coverage disposition for each workspace path, including nested hosts.
Following the reconciliation in [#6529](https://github.com/happyvertical/smrt/issues/6529)
and subsequent activations, the inventory covers **106** workspace members (**104**
`packages/*` directories plus **2** nested host workspaces). Of these, **63** have
enforced line floors (including interim floors for `affiliates` at 12% and `voice`
at 11%), **25** have assigned tiers and are awaiting floor activation, **10** use
alternate verification, **5** are `T4` scaffolds, **2** retain line-gate exemptions,
and **1** retains the `types` waiver.

- **Enforced (63):** packages use their tier floor or a measured interim floor
  (recent activations include `education-ui` T3, `attention` T3, `harness` T2, `smrt-capacitor-app` T1,
  `smrt-web` T2, `smrt-workbench` T3, and `spreadsheets` T3). The Windows,
  macOS and Linux target packages enter at T3.
- **Pending (25):** packages have assigned tiers and package-specific evidence gaps.
  [#6539](https://github.com/happyvertical/smrt/issues/6539) tracks their floor
  activation. Each pending package must collect coverage over shipped source,
  exclude test fixtures, and verify the required browser or database suites ran.
  CI prevents adding packages to this set.
- **Alternate (10):** packages use the verification specified in the inventory. This
  includes Gradle and XCTest for native runtimes, and consumer, conformance, or
  browser tests for private fixtures and hosts.
- **Scaffold (5):** `T4` packages use smoke or consumer checks. Keep scaffold status
  visible in package documentation and revisit the tier as the package matures.
- **Exempt (2):** `smrt-svelte` (T2) and `vitest` (T1) retain line-coverage gate
  exemptions while their component/plugin verification lanes govern quality.
- **Waived (1):** `types` retains its T1 waiver. It exports mostly TypeScript types
  and ships some runtime enums. The waiver applies to line coverage.

Run `pnpm check:coverage-policy --base origin/main` (or
`node scripts/check-coverage.mjs --check-tiers`) to reconcile the inventory
against pnpm's workspace list and detect new pending dispositions since the
branch point. CI runs this check independently of package selection. In the merge
queue, the comparison uses the queue's base commit.

### Package taxonomy & release group dispositions

Not every workspace directory in `packages/*` is a reusable npm domain library.
`surface-ledger.json`, `.changeset/config.json`, and `scripts/check-standards.mjs`
classify workspace members into four explicit operational categories (#6632):

- **Reusable npm library & CLI packages (`93` packages in `.changeset/config.json` fixed group alongside `4` deployable hosts/services = `97` publishable workspace packages):**
  Shared L3/L4 framework primitives, domain suites, and platform/provider adapters
  that publish lockstep semver releases to npm.
- **Deployable applications & services (`4` workspace packages):**
  `@happyvertical/smrt-app-shell` (SvelteKit adapter-node application host and
  desktop sidecar), `@happyvertical/smrt-vault-relay` (standalone encrypted backup
  snapshot relay service), `@happyvertical/smrt-playground` (component preview
  application host), and `@happyvertical/smrt-workbench` (package/project developer
  workbench host). These are deployable applications/hosts rather than reusable
  domain-model libraries; downstream consumer applications must not depend on them
  for business-object schemas or services.
- **Private native wrappers & internal test gates (`7` workspace packages with `"private": true`, excluded from `.changeset/config.json`):**
  `@happyvertical/smrt-android`, `@happyvertical/smrt-ios`,
  `@happyvertical/smrt-ios-cloud-session`, `@happyvertical/smrt-mobile` (Kotlin
  Multiplatform, Compose, and SwiftUI native targets validated in `mobile.yml`),
  `@happyvertical/smrt-bundle-gate` and `@happyvertical/smrt-mcp-conformance-fixture`
  (internal CI verification harnesses), plus `@happyvertical/smrt-gnode` (quarantined
  stub below). `scripts/check-standards.mjs` forbids `"private": true` packages from
  entering `.changeset/config.json`'s npm fixed release group.
- **Sunset compatibility shims & quarantined single-app surfaces:**
  - `@happyvertical/smrt-affiliates`: **Deprecated compatibility shim** over
    `@happyvertical/smrt-sales` (`earners`, `commissions`, `commission_payouts`).
    Carries npm `"deprecated"` metadata and `AFFILIATES_SUNSET_TARGET = '1.0.0'`;
    builders and agents must never add new dependencies on `smrt-affiliates`, and
    the package is scheduled for removal at `v1.0.0`.
  - `@happyvertical/smrt-gnode`: **Quarantined private `0.1.0` stub** (`"private": true`,
    excluded from npm releases). All methods return empty placeholders; must not be
    recommended to builders or agents, and requires an approved multi-consumer L3
    Graduation Gate RFC before any implementation.
  - `@happyvertical/smrt-education` single-app presets (`hearth-catalog-providers.ts`,
    `hearth-class-crunchlabs.ts`, `hearth-easy-peasy-grade4.ts`, `sources/class-crunchlabs*`):
    Neutral catalog feed contracts live in `catalog-provider-feeds.ts` with zero
    single-app dependencies; app-branded Hearth / Class CrunchLabs / Easy Peasy
    Grade 4 shims are marked `@deprecated` for extraction into the consuming
    application's `src/lib/modules/<domain>/`, and `scripts/check-standards.mjs`
    blocks new packages from introducing single-app branding modules.

### Coverage-floor policy: hard floor

A PR that touches a package with an active floor must bring it **to or above its effective floor**
to merge — existing debt is not grandfathered. This is intentionally strict: the
point of the stabilize phase is that you cannot add to a package without leaving it at
standard. Enforced by the coverage gate (sweep S6, #1411): the `Coverage Gate` CI job
runs `scripts/check-coverage.mjs`, which measures per-package line coverage for the
eligible packages a PR touches and fails any below its effective floor. Under-floor packages a PR
does not touch are not blocked; bringing them to floor is Wave 3 remediation.

"Touches" means changing a package's **shipped source** (`src/**`, excluding
`*.test`/`*.spec`/`__tests__`). Config-only (`vitest.config`/`tsconfig`/
`package.json`), test-only, and docs changes do **not** trigger the floor — they
add no testable surface, so a vitest-timeout tweak or a test-only PR isn't
blocked by a package's pre-existing coverage debt.

A below-floor package is also **not blocked when the PR cannot have changed its
covered surface** — specifically when every touched file is an in-place
*modification* (no add/delete/rename) **and** none of those files appear in the
coverage report. That covers a `.svelte`-only refactor in a package without
component tests (a UI consolidation, S10 #1415): the change can't move the
measured number, so the shortfall is pre-existing debt the PR didn't cause
(Wave 3), not a regression to block on. Anything that *can* shift coverage still
gates: a modified file that **is** measured (e.g. `content`'s component-tested
`.svelte`), or any **added/deleted/renamed** source in a below-floor package.

**Interim ratchet floor.** The hard floor with only the exemptions above would
*freeze* a below-floor package the moment a PR legitimately adds new measured
source to it (the modified-only exemption can't cover a new file) — even though
bringing the whole package to its tier floor is Wave 3 work, not that PR's job.
For such a package, `INTERIM_FLOORS` in `check-coverage.mjs` pins an interim
floor at its **measured baseline** instead: regressions below the baseline still
block, but the PR isn't forced to close the entire tier gap. This is the
narrowest possible relaxation — it never lowers an at-floor package and is
deleted the moment the package reaches its tier floor. The uplift itself is
tracked as a per-package Wave 3 issue (core measured ~66% vs the T1 80% floor →
interim floor 65%, uplift #1500).

**Line-gate exemptions.** `smrt-svelte` retains its T2 exemption because the
existing coverage report does not represent the package-wide shipped Svelte
surface. The workspace can instrument `.svelte` in configured suites. Revisit the
exemption when the package has representative component coverage and accessibility
evidence ([#1416](https://github.com/happyvertical/smrt/issues/1416)).
`vitest` retains its T1 exemption. Its Vite plugin lifecycle is exercised through
consuming workspaces and dedicated plugin regressions.

## Dimensions

Legend: ✅ required · ➖ waived for tier · ⚠️ best-effort (not blocking).

### 1. Packaging & scripts
**PASS when:** `package.json` has `build`, `test`, and `typecheck` scripts — lint and
format are **root-level Biome tasks, not per-package scripts** (per `standards.md`);
`type: "module"`; `exports` map orders the `types` condition before `import`; `files`
allowlist includes `dist`, `AGENTS.md`, **and** `CLAUDE.md` (all three enforced by
`check-standards.mjs`); `tsconfig.json` is `composite` with correct project `references`.
**Proof:** `node scripts/check-standards.mjs` · `pnpm --filter <pkg> typecheck` · lint/format via root `pnpm lint` / `pnpm format-check`
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ✅

### 2. Type safety
**PASS when:** no `any` in public signatures; no `@ts-ignore` / `@ts-expect-error`
without a one-line justification; package does not rely on the blanket Biome
`noExplicitAny` source override; `typecheck` is clean under root `strict: true`.
**Proof:** `pnpm --filter <pkg> typecheck` · `rg '\bany\b|@ts-(ignore|expect-error)' packages/<pkg>/src`
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ✅

### 3. Lint & format
**PASS when:** clean under `biome ci` and `biome format .` with no errors; every
`// biome-ignore` carries a one-line reason; no reliance on per-package overrides
that disable recommended rules.
**Proof:** `pnpm lint` · `pnpm format-check`
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ✅

### 4. Tests
**PASS when:** coverage meets the effective floor where it applies; tests follow the real-resource policy
(real in-memory SQLite via `createIsolatedTestDb*`; mock ONLY external APIs —
`@happyvertical/ai`, HTTP — never SmrtObject/SmrtCollection/agents/business logic);
correct naming (`*.test.ts` unit, `*.spec.ts` integration, `*.optional.test.ts`
external) **and** the package's `vitest.config.ts` actually discovers both `*.test.ts`
and `*.spec.ts` (many configs include only `*.test.ts`, so `*.spec.ts` files silently
never run); every fixed bug has a regression test; clean `afterEach`/`afterAll`.
**Proof:** `pnpm --filter @happyvertical/smrt-<pkg> exec vitest run --coverage` (the form in `TESTING_STANDARD.md`) · `.claude/rules/testing.md`
**Tiers:** T1 ✅ (80%) · T2 ✅ (70%) · T3 ✅ (50%) · T4 ➖ (smoke test only)
> Tier floors **refine** `TESTING_STANDARD.md`'s blanket 80% line-coverage minimum:
> T1 retains 80%; T2/T3 are interim stabilization floors, ratcheted toward 80% as
> packages are uplifted (Wave 3). See [Coverage-floor policy](#coverage-floor-policy-hard-floor)
> for how the gate handles packages still below their floor (interim ratchet floor).

### 5. smrt pattern compliance
**PASS when:** `@smrt()` usage is correct; same-package FKs use `@foreignKey`,
cross-package use `@crossPackageRef`; `toJSON()` is never overridden (use
`transformJSON()`); `0` vs `0.0` matches INTEGER vs DECIMAL intent; junctions set
`conflictColumns`; JSON fields use `getX()`/`setX()` helpers with guarded parse;
system tables are `_smrt_`-prefixed; no private reach-ins (`_db`, `_tableName`,
registry internals) from outside the owning class.
**Proof:** `pnpm knowledge:check --strict --format markdown` · `node scripts/check-required-reasons.mjs` · `node scripts/check-hand-written-ddl.mjs` · `node scripts/check-direct-model-construction.mjs` · `node scripts/check-permission-shortcuts.mjs`
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ⚠️

### 6. UI & design tokens *(packages with `.svelte` files)*
**PASS when:** custom properties stay in the `--smrt-*` namespace, every consumed
`--smrt-*` token is emitted by a theme-delivery path (`packages/smrt-ui/src/themes/`
and `packages/smrt-ui/src/theme/tokens.ts`), component styles use semantic
`--smrt-color-*` / `--smrt-spacing-*` / `--smrt-radius-*` / `--smrt-elevation-*` /
`--smrt-typography-*` / `--smrt-z-index-*` tokens rather than raw literals, and
Svelte compiler a11y checks + component `axe-core` assertions pass cleanly.
**Wired CI & hook gates (active today):**
- **Token vocabulary & emission (repo-wide hard gates):** `scripts/check-smrt-token-vocabulary.mjs` (in `pnpm lint` + `Check Monorepo Standards` CI) and `scripts/check-svelte-tokens.mjs` (in `lefthook.yml` `pre-push` + `Check Monorepo Standards` CI, #1431).
- **Raw literal & primitive ratchets (#1373, #1589):** `check-color-literals.mjs`, `check-z-index.mjs`, `check-spacing.mjs`, `check-radius.mjs`, `check-elevation.mjs`, `check-typography.mjs`, and `check-raw-primitives.mjs` run in `lefthook.yml` `pre-push` and `Check Monorepo Standards` CI (strict on migrated UI packages; report-only elsewhere as domain packages flip into `STRICT_PACKAGES`).
- **Accessibility enforcement (#1416, #1417):** `scripts/svelte-check-a11y.mjs` promotes Svelte 5 `a11y_*` compiler warnings to errors inside UI package `typecheck` scripts (blocking in CI's `Typecheck` gate), and `@happyvertical/smrt-vitest/a11y` (`expectNoA11yViolations` via `axe-core`) + `@happyvertical/smrt-vitest/svelte-setup` power DOM accessibility tests.
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ⚠️ (applies only if it ships `.svelte`)

### 7. Documentation
**PASS when:** package has an `AGENTS.md` expert doc (canonical, within the 32 KB
additive ancestry budget) and a one-line `CLAUDE.md` shim containing only
`@AGENTS.md`; a cataloged `README.md` exists; doc content is fresh —
`pnpm knowledge:check --strict --format markdown` passes with no stale references.
**Proof:** `pnpm check:standards` · `pnpm check:agents-chain` · `pnpm knowledge:check --strict --format markdown`
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ✅ (must state "stub/scaffold")

### 8. Public API hygiene
**PASS when:** `src/index.ts` barrel exports are intentional (no accidental leakage
of internals); new packages, export subpaths, `_smrt_` tables, and `@smrt()` models
are recorded in `surface-ledger.json`; built model package roots load cleanly under
plain Node; public classes/functions carry JSDoc.
**Proof:** `pnpm check:new-surface` · `pnpm check:node-roots` · `pnpm --filter <pkg> build` (declaration emit)
**Tiers:** T1 ✅ · T2 ✅ · T3 ⚠️ · T4 ➖

### 9. Errors & logging
**PASS when:** uses `@happyvertical/logger` rather than `console.*` in library code
(enforced by Biome `suspicious.noConsole: "error"` in `biome.json`); JSON parsing is
guarded (try/catch with graceful fallback); thrown errors are typed and actionable.
**Proof:** `pnpm lint` (`biome ci` with `noConsole: "error"`)
**Tiers:** T1 ✅ · T2 ✅ · T3 ⚠️ · T4 ⚠️

### 10. Security
**PASS when:** no committed secrets; tenant isolation holds on every query (no
cross-tenant leak via `loadRelated` without explicit `allowCrossTenant`); the users
permission cascade is enforced on `@smrt()`-generated api/mcp/cli surfaces; no
injection vectors (SQL / command / path / SSRF) in input handling; secret-bearing
fields use the envelope-encryption/sanitization paths; logs & exports are redacted;
no unreviewed high/critical dependency vulnerabilities or expired advisory waivers.
**Wired CI & hook gates (active today):**
- **Secret scanning (`gitleaks`, #1412):** `.github/workflows/on-pull-request.yml` runs `Secret Scan (gitleaks)` on PR commits against `.gitleaks.toml`, and `lefthook.yml` `pre-commit` scans staged diffs locally (`gitleaks git --staged --redact`).
- **Dependency vulnerability & waiver policy (`pnpm audit` + `audit:policy`, #1413, #2028):** `.github/workflows/on-pull-request.yml` (`Dependency Vulnerability Audit`) runs `pnpm audit --audit-level=high` and `node scripts/check-audit-policy.mjs` (`pnpm audit:policy`), requiring a non-expired `audit-policy.json` assessment for every `auditConfig.ignoreGhsas` suppression.
- **Static security & redaction gates (#1414, #5352):** Biome `security` rules (`noGlobalEval`, `noDangerouslySetInnerHtml`, `noDangerouslySetInnerHtmlWithChildren`, `noBlankTarget`) and `suspicious.noDocumentCookie` are pinned to `"error"` in `biome.json`, and `pnpm check:redaction-ledgers` enforces append-only redaction rules ledgers.
**Manual complement:** per-package AppSec review passes (tenant isolation, permission cascades, SSRF/injection boundaries, and `@happyvertical/smrt-config` secret sanitization).
**Tiers:** T1 ✅ · T2 ✅ · T3 ✅ · T4 ✅

## Scorecard template

```markdown
## packages/<NAME> — Readiness Scorecard (Tier: <T1|T2|T3|T4>)

| # | Dimension              | Status        | Evidence (cmd / file:line) |
|---|------------------------|---------------|----------------------------|
| 1 | Packaging & scripts    | PASS/FAIL/N/A | |
| 2 | Type safety            |               | |
| 3 | Lint & format          |               | |
| 4 | Tests                  |               | |
| 5 | SMRT patterns          |               | |
| 6 | UI & design tokens     |               | |
| 7 | Documentation          |               | |
| 8 | Public API hygiene     |               | |
| 9 | Errors & logging       |               | |
| 10| Security               |               | |

**Overall:** READY | NEEDS WORK | NOT STARTED
**Effort:** S | M | L

### Punch-list
- [ ] [blocker|major|minor] [dim N] <issue> — file:line — fix sketch

### Systemic flags
(issues better fixed as a horizontal sweep than per-package)
```

## Enforcement ratchets

Every closed gap ends by tightening a deterministic, fast gate (no model-assisted
checks in hooks/CI — see AGENTS.md). `pnpm validate` aggregates the root local
validation suite:

- **Packaging, READMEs & DAG** → enforced by `pnpm check:standards` (`check-standards.mjs` + `check-readmes.mjs`), `pnpm check:package-dag`, `pnpm check:no-smrt-peers`, `pnpm check:agents-chain`, and `pnpm check:new-surface` in `lefthook.yml` `pre-push` and `Check Monorepo Standards` CI.
- **Typecheck & Svelte a11y** → per-package `typecheck` required by `check-standards.mjs`; UI packages run `scripts/svelte-check-a11y.mjs` (#1417) so Svelte `a11y_*` compiler warnings fail `pnpm typecheck` in CI.
- **Lint/format** → root-level Biome only (per-package `lint`/`format` scripts are forbidden by `check-standards.mjs`); `pnpm lint` (`biome ci` + invariant scripts) + `pnpm format-check` (`biome format .`).
- **Type safety / lint rules** → flip the Biome `packages/*/src/**` overrides
  off → warn → error, package by package, until the blanket override is deleted.
- **Design tokens & UI primitives** → `--smrt-*` vocabulary (`check-smrt-token-vocabulary.mjs`) and emitted-token parity (`check-svelte-tokens.mjs`, #1431) are hard repo-wide gates; raw literal/primitive scripts (`check-color-literals.mjs`, `check-spacing.mjs`, `check-radius.mjs`, `check-elevation.mjs`, `check-typography.mjs`, `check-z-index.mjs`, `check-raw-primitives.mjs`, #1373/#1589) run in `lefthook.yml` `pre-push` and CI, ratcheting packages into `STRICT_PACKAGES`.
- **Coverage & policy completeness** → `pnpm check:coverage-policy` (`scripts/coverage-policy.json`, #6529) and `node scripts/check-coverage.mjs --check-tiers` verify all 101 workspace dispositions; any touched package with an enforced floor must meet its effective floor in the `Coverage Gate` CI job (`scripts/check-coverage.mjs`, S6 #1411).
- **Secret scanning** → `gitleaks` enforced in `Secret Scan (gitleaks)` CI (`.github/workflows/on-pull-request.yml`, `.gitleaks.toml`, #1412) and `lefthook.yml` `pre-commit`.
- **Dependency risk & waiver expiry** → `pnpm audit --audit-level=high` + `pnpm audit:policy` (`scripts/check-audit-policy.mjs`, `audit-policy.json`, #1413, #2028) enforced in `Dependency Vulnerability Audit` CI.
- **Security/correctness lint** → the Biome `security` group (`noGlobalEval`,
  `noDangerouslySetInnerHtml`/`noDangerouslySetInnerHtmlWithChildren`,
  `noBlankTarget`) plus `suspicious.noDocumentCookie` are pinned to **error** in
  the root `biome.json` and enforced repo-wide by `biome ci` (S9, #1414).
  **Per-package rollout plan:** the heavier strictness rules — `noExplicitAny`,
  `noUnusedVariables`, `noUnusedImports` — remain relaxed by the
  `packages/*/src/**` override and are flipped off → warn → error *package by
  package* under the strictness ratchet (S4, two bullets up).
- **Logging (dim 9)** → Biome `suspicious.noConsole` (`lint/suspicious/noConsole`)
  is pinned to **error** in `biome.json` for `packages/*/src/**` library code,
  with scoped overrides for tests, scripts, and CLI entrypoints, enforcing
  `@happyvertical/logger` (S14, #1432).
- **Docs freshness & Node-loadable model roots** → `pnpm knowledge:check --strict --format markdown` (#1376) and `pnpm check:node-roots` (#4219) run as blocking PR gates.

A fix that is not gated will rot back. Gating is the difference between a cleanup
and a permanent standard.
