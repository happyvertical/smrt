# @happyvertical/smrt-budgets

Planned money per subject, approval-bound, with a deny-by-default spend check
(smrt#6005). Planned money only: actuals come from smrt-expenses, authority
from smrt-approvals. Read [README.md](README.md) for the position definitions
and the `maySpend` reason order before changing either.

## Invariants

- **The approvals ledger is the authority, `Budget.status` is a projection.**
  `approvalStateOf` recomputes the revision hash from the live row and requires
  an approved, CONSUMED `ApprovalRequest` of kind `budgets.revision.approve`
  for this budget id, tenant and hash. Never make the spend check read
  `status` instead.
- **The hash covers every term** (`src/hash.ts`): tenant, budget id, revision,
  subject, currency, planned, cap, period. Adding a term that affects spend
  means adding it to the hash and bumping `REVISION_HASH_VERSION`.
- **Only people approve.** `decide` refuses any principal whose type is not
  `human` before calling approvals; approvals refuses again. The kind sets no
  `selfApprovalPermission`; do not add one.
- **Principal comes from the ambient context only** (`src/principal.ts`), never
  the request body. A user row with `principalKind` set, no row, or a
  `bot`/missing profile is not human (fail closed).
- **Generated CRUD stays closed.** Models and collections repeat the same
  `list`/`get` surface; every write is a `@method` on `BudgetCollection` that
  delegates to `BudgetService` through `src/actions.ts`. A new operation needs
  the method, its name in the collection's `ACTIONS` (REST, MCP and CLI), a
  `surface.test.ts` entry and a permission slug.
- **Money is integer minor units**; `= 0` defaults, never decimals. Currencies
  are never summed.
- **`maySpend` is a check, not a reservation.** Do not describe it otherwise.
- `BudgetCollection` imports actions lazily (actions import the service, the
  service imports the collection). Keep it that way.
- No Node built-ins in `src/` (browser gate): hashing uses `globalThis.crypto`.
- No dependency on smrt-projects; subjects are qualified class names.

## Validation

```bash
pnpm --filter @happyvertical/smrt-budgets test
pnpm --filter @happyvertical/smrt-budgets typecheck
```
