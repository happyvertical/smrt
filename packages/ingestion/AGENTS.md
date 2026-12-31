# @happyvertical/smrt-ingestion

Durable foundation for ADR 0004. `src/models.ts` owns all ingestion tables;
`src/server.ts` owns authenticated service boundaries and lifecycle primitives.
`src/execution.ts` owns authoritative review/apply and imports server-only principals.
See [execution integration](agents/execution.md) for host transaction guarantees,
catalog contracts, deployment dependencies and continuation bindings.
Root, `/models`, and `/dto` remain browser-safe; provider/network/filesystem code
belongs under `/server`. Generated REST/CLI/MCP model mutation is disabled.

`src/local-intake.ts` (`/local-intake`, server only) is the shared host wiring
for one owner adding PDFs on their own computer (`createLocalIntake`,
`createIntakeApi`, `createDocumentTools`); its pages are `LocalIntakeList` and
`LocalIntakeDocument` under `/svelte`. A host supplies the database, the
assets folder, the owner check, the names its records are stored under and
where the owner's AI choice is kept (`SharedDocumentStore`); it holds no SQL
and no SvelteKit import. The App Shell and the cookbook host both mount it.

See [README.md](README.md) for host integration and recovery/deletion operation.
See [EXTRACTION.md](EXTRACTION.md) for extraction contracts, provider isolation
requirements and corpus validation.
See [PROPOSALS.md](PROPOSALS.md) for the optional server-only proposal stage,
current catalog/candidate authority and immutable source pinning.

All records require tenant and confidential scope. Hosts create service scopes
from authenticated sessions; source metadata is never authority. Every read and
write rechecks the host scope predicate. Analysis input revisions, attempts,
proposals, decisions, executions and feedback are append-only except documented
state projections and retention redaction. Terminal actions outlive job cleanup.

Only SQLite and PostgreSQL are supported. Deploy manifest migrations before
starting services; runtime performs no application DDL. Storage planning and
preservation use AssetRuntime/AssetStore public methods. Blob I/O and queue
submission never run inside ingestion database transactions.

Validation: `pnpm test`, `pnpm test:postgres`, `pnpm test:providers`, `pnpm typecheck`, `pnpm build`.
The PostgreSQL command provisions a real database and fails if unavailable.
Fixture teardown uses `src/test-support/postgres-cleanup.ts`: only owned
exec_/ing_/ext_/sources_ names, normal DROP, bounded 55006-only retry. Never
force-terminate backends, grant signal privileges, or ignore leaked sessions.
Build includes browser import validation. The provider lane exercises local SDK
adapters and process isolation, without claiming live remote recognition quality.
`src/svelte` owns transport-neutral review components and browser-safe host callbacks.
See [FEEDBACK.md](FEEDBACK.md) for revision-bound explicit feedback, scoped example retrieval,
provider-boundary revalidation and authorized routing policy adoption.
See [REVIEW.md](REVIEW.md) for authenticated hosts, bounded saved-review reloads,
assignment ownership, logical split re-extraction and the maintained browser proof.
UI validation additionally requires `pnpm test:components` and `pnpm test:e2e`;
`typecheck` includes Svelte and `build` includes the types-first `/svelte` entry.
`pnpm test:evaluation` runs repository evaluation tooling/format/fault contracts.
Measured held-out quality is a separate frozen-protocol, budget-gated run; tooling
success does not establish reference quality or permit automatic actions.
See ../../docs/test-matrix/3670-ingestion-foundation.md for behavior coverage.
