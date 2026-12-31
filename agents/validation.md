# Validation checks

Use the Node/pnpm versions from root `package.json`; `pnpm install`, `pnpm build`.
On macOS, set `TMPDIR`, `TMP`, `TEMP`, and `CI_TEST_TMPDIR` to a writable
canonical directory such as `$HOME/Work/tmp/smrt-validation` before testing.
The `/var` alias can make lexical and physical paths disagree in route,
watcher, and secure SQLite custody tests.
Run package checks first, then the root gates:

- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format-check`.
- After the final artifact-producing tests and typechecks, run
  `pnpm knowledge:graph`, then `pnpm knowledge:ship`. Tests can legitimately
  refresh a runtime aggregate manifest after the build's graph was written;
  its package knowledge must retain the package's own recipe declarations and
  hash the actual current manifest. Rebuild the graph from those current
  artifacts before checking freshness. `knowledge:ship` restores committed
  knowledge pages into publish outputs that a build or test may have cleared;
  it copies pages and does not run `knowledge:okf`.
- `pnpm knowledge:check --strict --format markdown` (freshness of hand-written
  pages and generation inputs; generated pages are regenerated after merge, so
  never run `pnpm knowledge:okf` in a PR; see
  [knowledge-artifacts.md](knowledge-artifacts.md)).
- `pnpm audit:policy` (dependency advisories). Dependency overrides target the
  advisory range; an ignored GHSA also needs an `audit-policy.json` record.
- `pnpm check:new-surface`: every new package, exports key, `_smrt_` table or
  `@smrt()` model needs a full `surface-ledger.json` entry. New packages
  must justify framework ownership in `graduation.frameworkReason` even
  when the independent consumer requirement is waived. This gate also
  [checks application boundaries](#application-boundaries).
- `pnpm check:coverage-policy --base origin/main`: coverage disposition for every
  pnpm workspace member and no new pending activations.
- `pnpm check:node-roots`: built model roots load under plain Node (#4219);
  the allow-list is in root `package.json`.
- `pnpm check:redaction-ledgers`: the redaction rules ledgers of core and
  smrt-config only gain rows, with higher versions, against `origin/main` (or
  `$BASE_SHA`); CI runs it in "CI Control Plane Regression" (#5352).

CI's "Check Monorepo Standards" job also runs `scripts/check-*.mjs` that the
gates above do not cover. Locally: `pnpm check:standards`,
`pnpm check:no-smrt-peers`, `pnpm check:package-dag`,
`pnpm check:agents-chain`. The rest are listed in
`.github/workflows/on-pull-request.yml`; a surface-ledger miss was once found
only there (#5318).

Release automation generates changesets; never author them.

Lint/format, Vitest, Oxc, `svelte-check` gotchas: [root-gotchas.md](root-gotchas.md).

## Application boundaries

[ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md) also
applies to work within existing packages. Include ownership evidence in
the issue or PR. For changes to shells and generators, include the
behavior checks listed in the decision.

`scripts/framework-boundaries.mjs` finds package owners by manifest name
and scans root and nested manifests under `packages/` for reserved names,
dependencies and `npm:` and `workspace:` alias targets. It scans literal
references in JS, TypeScript and Svelte sources, including known product
and builder dependencies and domain imports such as ledgers in shared
shells. Platform code, starter templates and their host also reject live
cookbook dependencies and explicit `cookbookExposure: true` options,
including values written as `true as const` in TypeScript.
Ordinary SMRT Vite setup is allowed. Only Android and iOS may add direct uses of
`smrt-mobile`, and only Windows, macOS and Linux may add direct uses of
`smrt-desktop`. Each library can reference itself. The scan skips tests,
fixtures and build output.
Run `node --test scripts/check-new-surface.test.mjs` to test the rules.

`scripts/framework-boundaries.json` records existing exceptions by file,
specifier and count. Delete or reduce the matching entry when removing
a reference and lower the frozen count in the script. Never add or move
an exception to accommodate new work.
Review changes to the list and the rules themselves. Reviewers must also
check for new product names, computed imports, native integrations,
application-specific behavior and implicit multi-app hosting. Static
checks cannot verify isolation, behavior or ownership.
