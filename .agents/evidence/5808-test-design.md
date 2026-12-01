# #5808 behavior/test contract

| Behavior | Trigger and positive | Negative/failure | Actor/context | Executor/transaction | Runtime/dialect | Edge | Level/command |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Scoped management boundary | read/preview/save/reset/review/preferences/fill as authorized admin | denied member, wrong tenant/active context, authorizer throws; no DB mutation | app admin / tenant admin / member × app / tenant A / tenant B | bound collection DB; authorize before access | Node SQLite, DuckDB, PGlite | unknown scope/locale/key rejected | package integration `pnpm --filter @happyvertical/smrt-languages test -- src/language-settings.test.ts` |
| Inheritance/reset/upgrade | app wording, tenant override, reset exposes app then shipped; new catalog keys preserve edits | sibling tenant unaffected | two tenants | one-row upsert/delete; rollback via transaction-bound DB | same | exact vs regional fallback | integration same |
| Preferences durability | atomic enabled/default settings persist, disabling preserves translations | invalid default does not mutate; rollback restores prior settings | authorized scope | single-document upsert; explicit transaction executor | same | malformed locale, empty enabled | integration same |
| Inventory/review | explicit lazy catalog keys, coverage/provenance, pending review | browsing never queues jobs or writes; unknown key rejects | authorized scope | read-only enumeration, no resolver | same | missing translation and placeholders | integration same |
| Panel | searchable package/key/text, preview/reset/save/preferences callbacks | server errors shown | host callbacks bound to authenticated endpoints | N/A presentation-only | Svelte SSR/browser | accessible labels | Svelte check / build |

Feature addition: base-failure bug comparison N/A; existing generated unscoped mutation surfaces are closed and asserted. Every write is one atomic row mutation; multi-row atomicity N/A. SQL backends use the same public collection API; explicit executor tests exercise rollback.

Accepted localization follow-up: every newly authored panel string, accessible
name, source status, coverage message and failure message uses registered
`languages.settings.*` keys. Explicit `/i18n/catalog` exports matching reviewed
English and Spanish sets without registration. Panel test mounts an actual
Spanish request snapshot and checks translated accessible title and controls.

Review round1 accepted batch: delayed locale selection keeps stale and out-of-order
rows read-only; save/reset/review bind to displayed row.locale and drafts are
keyed by key+locale. Regression mounts a real host whose locale changes before
its inventory response, and updates rows without changing preference identity.
AI worker concurrency protection remains a nondeployable release prerequisite
until #5809's capture/commit integration and concurrent save/reset tests land.
