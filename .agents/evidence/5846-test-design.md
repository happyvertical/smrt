# #5846 full-catalog fill composition

HIGH: public UI/API operation and scoped asynchronous mutation integration. Base 993fb9cc37b2. Parent owns full paired integration review. Preserve authorization, native scope, revision/CAS, glossary, dedup and strict explicit selection bounds.

| Invariant | Positive/trigger | Negative/failure | Actor/context | Executor/runtime/dialect | External edge / evidence |
|---|---|---|---|---|---|
| Complete all-missing selection | Real default generated catalog (>1000) mounted Settings+Fill panels → strict executor → scoped coordinator → offline job persistence | No silent truncation; explicit1000 accepted,1001 rejected before authorization | Authorized app and tenant; denied actor | Node26/jsdom DOM; mocked owning persistence for browser; existing SQLite/DuckDB/PGlite server matrix | Omitted keys, search/package selectors; DOM integration and operations boundary tests |
| Filtered subset remains complete | Matching filters >1000 and larger synthetic catalog; UI count equals server preview | Changing filters invalidates pending preview; search text/package semantics agree | Same immutable scope | DOM + strict parser/coordinator | Actual filtered selection transported, no arrays beyond bound |
| Progress/retry preserve coverage | All accepted identities read in batches<=1000, refresh/retry includes final key; duplicate offline job identity reused | Poll failure preserves all accepted IDs; disabled AI and denied requests enqueue none | App/tenant authorized context | Existing job protections plus offline browser boundary fixture | 1000/1001 progress boundaries; retry and partial failure regressions |

No database schema, provider integration or new operation; dialect behavior unchanged and existing in-process scoped matrix rerun. No containers/external AI. Regression new DOM/default-catalog tests fail against base composition and pass on head. Full output/HEAD/tree/command/exit captured externally under /tmp/smrt-5846-5847-evidence.
