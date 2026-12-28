# @happyvertical/smrt-budgets

> **Package status (`Experimental` — 90-day triage)**: Kept standalone while active Work consumers (`happyvertical.com#834`) adopt it directly; under 90-day review (`#6534`) for either graduation to `Preview` or consolidation into `@happyvertical/smrt-expenses/budgets`.

Planned money for a subject (a project, a roadmap item, a campaign), made
spendable only by a person's approval of an exact revision, plus one
deny-by-default check, `maySpend`, that agents call before any paid action.
Tracked in [smrt#6005](https://github.com/happyvertical/smrt/issues/6005); the
need comes from [happyvertical.com#834](https://github.com/happyvertical/happyvertical.com/issues/834).

Budgets are **planned** money. Actuals live in `@happyvertical/smrt-expenses`
and are read, never copied. Authorization lives in
`@happyvertical/smrt-approvals`.

## Rules

- **Deny by default.** With no approved, current budget revision, every
  `maySpend` answer is `allowed: false`.
- **Approval is bound to an exact amount.** The approval's subject is the
  budget revision; the revision hash covers the tenant, budget id, revision
  number, subject, currency, planned amount, cap and period. Change any of
  them and the old approval no longer applies; an approval for revision N never
  authorizes revision N+1. The hash is recomputed from the live row on every
  check, so an edit made around the service is caught too (`stale_revision`).
- **Only a person approves.** Agents (and service principals) may ask
  (`budgets.request`) and check, never approve. This is enforced in
  `BudgetService.decide` (`BUDGET_NOT_HUMAN`) and again by the approvals
  service. The approval kind sets no `selfApprovalPermission`, so a requester
  cannot approve their own request either.
- **Money is integer minor units** (`plannedMinor`, `capMinor`, `amountMinor`),
  never decimals, in one ISO 4217 currency per budget. Currencies are never
  added together.
- **Flat and agent-complete.** Everything is a flat list or an action; every
  operation is on REST, MCP and the CLI, because the REST, MCP and CLI surfaces
  are generated from the same collection. There is no UI-only operation.
- **One budget per subject per tenant**, tenant-scoped on every read and write.

## Models

| Model | Table | Purpose |
| --- | --- | --- |
| `Budget` | `budgets` | Current revision: subject (`metaType` + `metaId`), currency, `plannedMinor`, `capMinor`, period, `revision`, `status`, `approvalRequestId` |
| `BudgetCommitment` | `budget_commitments` | Flat link from a budget to a commerce purchase commitment counted against it |

`Budget.status` (`draft`, `pending_approval`, `approved`, `rejected`, `closed`)
is a projection. The spend check trusts only the approvals ledger.

## Lifecycle

```text
createBudget (draft, revision 1)
  -> requestBudgetApproval   (agent or person, needs budgets.request)
  -> decideBudget approve    (a person, needs budgets.approve; consumes the approval once)
  -> approved; maySpend answers against it
reviseBudget with a changed term -> revision N+1, back to draft, needs approval again
closeBudget -> final
```

## Position

`budgetPosition` (and the numbers on every `maySpend` answer):

| Number | Definition |
| --- | --- |
| `plannedMinor` | Planned amount per period of the current revision |
| `capMinor` | Lifetime ceiling across all periods; `0` means no separate cap (must otherwise be at least the plan) |
| `approvedMinor` | `plannedMinor` once the ledger backs the current revision, otherwise `0` |
| `committedMinor` | Open part (`committed - drawn`) of every linked commitment, plus any commitment an expense of the subject already draws on. Counted whole, not per period |
| `spentMinor` | Expenses with `costObjectType`/`costObjectId` equal to the subject, in the budget currency, `incurredOn` inside the current period window. Reviewed and unreviewed count; rejected and duplicate do not |
| `remainingMinor` | `approvedMinor - committedMinor - spentMinor` (may be negative) |
| `lifetimeUsedMinor` | `committedMinor` plus spend over all periods; what the cap is checked on |

`committed` uses each commitment's **open** amount so spend that already drew a
commitment down is not counted twice. Unreviewed expenses are counted as spent
(conservative for a gate), which can briefly double count one that also draws a
commitment; review it and the double count disappears. Commitments in another
currency or whose position cannot be calculated, such as an open balance outside
the safe integer range, are skipped and listed in `skippedCommitmentIds`.

Periods: `one_off` (optional `startsOn`/`endsOn`) or `recurring` with an
`interval` of `day`, `week`, `month`, `quarter` or `year` counted from
`startsOn` (UTC calendar dates). Outside a one-off window the spend is denied.

## `maySpend`

```typescript
const answer = await budgets.maySpend(agent, {
  subject: { type: '@happyvertical/smrt-projects:Project', id: project.id },
  amountMinor: 12_000,
  currency: 'USD',
});
// { allowed, reason, detail, amountMinor, budgetId, revision, ...numbers }
```

Checks run in this order and the first failure is the `reason`:

1. `invalid_request`, `non_positive_amount` (amount below 1)
2. `no_budget`
3. `budget_closed`
4. `stale_revision` (the row changed after approval), `approval_invalid`
   (the ledger record is missing or does not match), `budget_not_approved`
   (draft, pending, rejected)
5. `currency_mismatch`
6. `outside_period`
7. `commitment_uncounted` (a linked commitment could not be counted, so the
   check fails closed)
8. `cap_exceeded` (lifetime committed + spent + amount over `capMinor`)
9. `over_remaining` (amount over `remainingMinor`)

Otherwise `allowed: true, reason: 'ok'`.

**`maySpend` is a check, not a reservation.** Two callers can both be told yes
for the same remaining amount. Spend counts once it is a linked commitment
(`linkCommitment`) or a recorded expense; call the check again before each
paid action.

## Surface

`Budget` and `BudgetCommitment` expose `list`/`get`. `BudgetCollection`
exposes these actions on REST, MCP and the CLI: `createBudget`, `reviseBudget`,
`closeBudget`, `requestBudgetApproval`, `decideBudget`, `linkCommitment`,
`unlinkCommitment`, `budgetPosition`, `maySpend`. The caller always comes from
the ambient session, never from the body, and is `human` only when its user row
is a person (`principalKind` empty) and its profile is not a `bot` profile
(the framework's agent marker). `approvalRequestId` is null until approval is
requested.

| Permission | Allows |
| --- | --- |
| `budgets.manage` | create, revise, close, link and unlink commitments |
| `budgets.request` | ask for a revision to be approved |
| `budgets.approve` | approve or reject (people only) |
| `budgets.check` | positions and `maySpend` |

## Install

```bash
pnpm add @happyvertical/smrt-budgets
smrt db:migrate          # creates budgets and budget_commitments
```

Depends on `@happyvertical/smrt-approvals`, `@happyvertical/smrt-expenses` and
`@happyvertical/smrt-commerce`. It does not depend on `smrt-projects`: the
subject is any qualified class name and id.

## Later connections (not done here)

These existing spend limits are separate and are **not** migrated by this
package; each is a later connection to `maySpend`:

- `Campaign.budgetCents` in `@happyvertical/smrt-marketing`
- `SpendingPolicy` in `@happyvertical/smrt-subscriptions`
- the spend fields on Work's `WaitingItem`

See [happyvertical.com#834](https://github.com/happyvertical/happyvertical.com/issues/834).
