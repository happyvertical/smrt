---
type: Playbook
title: "Knowledge maintenance and evidence policy"
description: "How the smrt knowledge bundle is generated, checked and refreshed, and how evidence labels and exports are governed."
tags:
  - knowledge
  - maintenance
status: draft
generated:
  by: claude/smrt-4688
  at: 2026-12-30T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
audience: internal
sources:
  - id: okf
    resource: https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/ad30107c31c06aec8a7d5636e0d1058118604e6f/SPEC.md
    title: "OKF v0.2 specification"
  - id: generator
    resource: https://github.com/happyvertical/smrt/blob/main/scripts/knowledge-okf.ts
    path: scripts/knowledge-okf.ts
    title: "Generator library: page format, source_revision, evidence levels, bundle check"
  - id: import
    resource: https://github.com/happyvertical/happyvertical.com/blob/4da258f6ebd103338e7d0055e98fe2da100a256c/docs/knowledge/ecosystem/maintenance.md
    path: docs/knowledge/ecosystem/maintenance.md
    source_revision: 4da258f6ebd103338e7d0055e98fe2da100a256c
    title: "Imported from happyvertical.com docs/knowledge/ecosystem/maintenance.md (commit 4da258f6eb); the refresh workflow is rewritten for the generated bundle"
---

# Format

This bundle targets Open Knowledge Format v0.2: Markdown concepts with YAML frontmatter, path-based concept IDs, indexes for discovery, and sources for provenance.[^okf]

The bundle root is `docs/knowledge/`. A concept ID is the path from the root with a leading slash, such as `/components/smrt-jobs.md`, and cross-page links use that absolute ID. Only `type` is universally required by OKF. This bundle additionally records titles, descriptions, lifecycle, generation, freshness and internal audience as a local authoring convention. `audience`, `evidence_level`, `package_version` (stamped on hand-authored pages and, at export time, on exported component pages; never on in-repo generated pages, because a version changes on every release), `source_revision`, `stale_after` and `previous_ids` are local extensions, not standardized OKF fields.

# Page kinds

| Kind | Location | Written by | Freshness |
| --- | --- | --- | --- |
| Components | `/components/<name>.md`, `<name>` is the unscoped package name | `pnpm knowledge:okf` | pinned by `source_revision` |
| Generated indexes | `/index.md`, `/components/index.md` | `pnpm knowledge:okf` | regenerated with the pages |
| Intents | `/intents/*.md` | humans and agents | `stale_after` |
| Solutions, capability map | `/solutions/*.md` | humans and agents | `stale_after` |
| This page | `/maintenance.md` | humans and agents | `stale_after` |

Never edit a generated page by hand, and never commit one in a PR (#5705): the post-merge workflow owns them, and `knowledge:check --strict --generated` compares each with the generator's output.

# Evidence labels

- **Founder direction:** an attributed intention or positioning decision. Human-only.
- **Manifest-described:** package metadata establishes identity and advertised purpose; implementation not individually validated. The generator emits this when a page has only manifest facts.
- **Source-inspected:** named exports or implementation substantiate the specific capability; not a runtime acceptance test. The generator emits this when the scanner derived models, MCP tools or agent-surface entries from source for the package.
- **Release-verified:** requires a named published version and a checked registry or release artifact. A version in a manifest is insufficient. Human-only.
- **Deployment-verified:** requires a named deployment and dated operational evidence. Human-only.
- **Proposed composition:** an inference about components that could be assembled; not a delivered product. Human-only; used by the solution recipes.

The generator can only ever emit `manifest-described` or `source-inspected`. The other four labels record human decisions and must never appear on a generated page. Do not infer one level from another. Documents remain `draft` until reviewed. Do not add human verification for agent-authored text. `verified` records an actual confirmation event; document lifecycle and product maturity are separate.

# Refresh workflow

Generated component pages, their indexes and the root index are refreshed by tooling after merge to main, not by hand and not in pull requests. Committing them in each PR made the next queued PR conflict and leave the merge queue (#5705).

1. A push to main runs the "Regenerate Knowledge Pages" workflow: `pnpm build`, then `pnpm knowledge:okf`. If anything changed it force-updates the bot branch `chore/knowledge-regenerate` and opens or updates one rolling PR titled `chore(knowledge): regenerate generated pages`. It never pushes to main and never enables auto-merge; a maintainer queues the PR. If main already matches, the PR is closed.
2. A pull request that edits `/components/*.md`, `/components/index.md` or `/index.md` fails the "Check Monorepo Standards" job (`scripts/check-generated-knowledge-untouched.mjs`). To drop such edits: `git restore --source="$(git merge-base origin/main HEAD)" --staged --worktree -- docs/knowledge/components docs/knowledge/index.md`.
3. PR CI runs `pnpm knowledge:check --strict --format markdown`, which checks generation succeeds, every hand-authored page has valid frontmatter, and every absolute link resolves (a link to a page the generator will write resolves before it is committed). It does not compare generated pages with the generator. Add `--generated` to do so locally.
4. To inspect output locally, build first (`pnpm build`; a partial build produces different pages) and run `pnpm knowledge:okf`, then discard the result before committing. It adds pages for new workspace packages and removes pages for packages that no longer exist. It never touches `intents/`, `solutions/` or other hand-authored pages.

Each page carries `source_revision: sha256:...`, a content pin over the package manifest facts, the package `AGENTS.md` and linked `agents/*.md` module docs, the scanner-derived models, MCP tools and agent-surface entries, and the generator format version. A pin moves only when something the page renders changes, so a moving `HEAD` alone changes nothing. `generated.at` is rewritten only when the pin moves. Published packages copy their page into `dist/smrt-knowledge.okf.md` from the committed copy; a package with no page yet ships none until the regeneration PR lands.

To correct a generated page's content, fix its source: the package `AGENTS.md`, the package manifest, or the scanner and generator. Package behaviour that is not derivable from source or the manifest belongs in that package's `AGENTS.md`, from which the page is generated.

# Hand-authored pages

Intents, solutions and this page are written by people and agents and are not covered by the pin.

- Keep OKF frontmatter, `status: draft` until reviewed, and an `audience`.
- Set `stale_after` to a deliberate next review deadline (90 days is the default horizon at authoring time). `pnpm knowledge:check` enforces that every hand-authored page declares a valid future ISO-8601 `stale_after` timestamp (`okf-stale-after-missing`, `okf-stale-after-invalid`, `okf-stale-after-expired`) and that `CONTEXT-MAP.md` covers every workspace package: review the date when you touch the page, and never roll it forward without re-inspecting the referenced sources against current repo truth.
- Record `sources` with the repository path and the commit inspected (`path`, `source_revision`). Use committed source, excluding unrelated working-tree edits.
- Link components by generated ID (`/components/<name>.md`). A page that names a package that does not exist fails the check.
- When a concept ID changes, list the old one in `previous_ids` so external references can be redirected, and keep a replacement link rather than deleting the old page silently.
- Update `generated.at` after meaningful edits. Review factual claims and mark only the verified scope.

# Scope and limits

This is a bounded snapshot of the packages in this workspace. Package manifests can include tooling and private packages; neither is silently treated as a client feature. SDK components, consumer applications, commercial material, deployment guidance and ecosystem references are documented in the happyvertical.com bundle, not here. No production probes, offline acceptance runs, or customer outcome measurements are implied.

# Public export

The bundle is internal (`audience: internal`). A consumer-facing export needs an explicit allowlist of pages and a content review; metadata alone cannot prevent disclosure. Runtime loading, search tools and Happy evaluation are separate implementation work.

[^okf]: Open Knowledge Format specification at the pinned source revision.
