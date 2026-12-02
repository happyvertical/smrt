# #5847 canonical placeholder name sets

HIGH parent paired integration review; base 993fb9cc37b2. Use existing public `validateMessagePlaceholders` from smrt-ui/i18n/catalog unchanged; no local grammar/parser. Plain renderer recognizes every nonempty brace-delimited name, trimmed; exact name sets permit repetitions and ordering changes. ICU is not supported.

| Invariant | Trigger/positive | Negative/failure | Actor/context | Executor/runtime/dialect | External edge/evidence |
|---|---|---|---|---|---|
| Manual source parity | Preview/save repeated and reordered names; hyphen/dot/space recognized names | Reject added/missing recognized names incl extra-name; preserve previous wording on failure | Authorized app and tenant administrators; existing denied matrix unchanged | Same owning service and atomic mutation executor; SQLite, DuckDB, PGlite / Node26 | Real service preview/save/read/reset; canonical renderer verification |
| Review preserves valid contract | Review generated repeated-name wording | Legacy invalid generated wording cannot be approved; reset still removes it | Scoped authenticated reviewer | Existing transaction/revision wrapper, three dialects | Preview/save/review/reset behavior and no partial write |
| AI parity agrees | Mock provider returns repeated names, source multiplicity differs | Added/missing/hyphenated names reject before write; upstream failure unchanged | App and tenant jobs, immutable scope/revision | Actual worker/DB three dialects, offline mocked AI | Assert stored generated text; shared helper contract; existing race/dedup tests rerun |

Regression: execute new cases against base settings/worker production, record failure, then restore complete source and prove pass. No schema/auth/job identity/glossary/feature changes; no containers/external AI. Exact final committed command/tree receipts external /tmp/smrt-5846-5847-evidence.
