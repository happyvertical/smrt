# @happyvertical/smrt-affiliates

> **DEPRECATED** — this package is a compatibility shim over
> [`@happyvertical/smrt-sales`](../sales/README.md) and is scheduled for removal
> at the **v1.0.0** checkpoint (after the 2-minor-release compatibility window).
> Builders and agents must never add new dependencies on
> `@happyvertical/smrt-affiliates`; use `@happyvertical/smrt-sales` instead.

The affiliate models that used to live here (`Partner`, `Commission`, `Payout`)
were generalized into the neutral commissions core of `@happyvertical/smrt-sales`.
This package now declares **no models and owns no persistence** — it only
re-exports the new classes under the legacy names so existing imports keep
compiling while you migrate.

## Installation (legacy consumers)

```bash
pnpm add @happyvertical/smrt-affiliates
```

```typescript
// Still compiles — these are the smrt-sales classes under their old names.
import { Partner, PartnerCollection, Payout } from '@happyvertical/smrt-affiliates';
```

## Migration

### API surface mapping

| Legacy export (`@happyvertical/smrt-affiliates`) | New export (`@happyvertical/smrt-sales`) | Notes |
|---|---|---|
| `Partner` / `PartnerCollection` | `Earner` / `EarnerCollection` | Same runtime class; financial identity only (roles moved to separate models). |
| `Commission` / `CommissionCollection` | `Commission` / `CommissionCollection` | Same name, new column shape (`*Cents`, decimal `rate`, `dedupeKey`, `earningEventId`). |
| `Payout` / `PayoutCollection` | `CommissionPayout` / `CommissionPayoutCollection` | Same runtime class; renamed to avoid colliding with commerce `payouts`. |
| `PartnerOptions` / `CommissionOptions` / `PayoutOptions` | `EarnerOptions` / `CommissionOptions` / `CommissionPayoutOptions` | Type aliases over the `@happyvertical/smrt-sales` option types. |
| `PartnerStatus` | `EarnerStatus` union (`EARNER_STATUSES`) | Values align 1:1 (`pending`, `active`, `suspended`). |
| `PartnerType` | Role models (`Referrer`, `SalesRepresentative`) | `@happyvertical/smrt-sales/referrals` and `@happyvertical/smrt-sales/crm` (each holds `earnerId`); model publisher roles in your app domain. |
| `CommissionType` | `CommissionPlan` component keys | Versioned `CommissionPlan.components` replace fixed `display`/`referral`/`sales`/`parent`/`overhead` rate columns. |
| `CommissionStatus` | `CommissionStatus` union (`COMMISSION_STATUSES`) | `pending` and `paid` align; legacy `included` maps to `payable` with `payoutId` set (`pending -> earned -> approved -> payable -> paid`). |
| `PayoutStatus` | `CommissionPayoutStatus` union (`COMMISSION_PAYOUT_STATUSES`) | Legacy values align 1:1; new union adds `'rejected'`. |
| `PayoutMethod` | `PayoutMethod` union (`PAYOUT_METHODS`) | Legacy values align 1:1; new union adds `'other'`, `'stripe_connect'`, `'crypto'`. |

New `@happyvertical/smrt-sales` capabilities with no legacy counterpart include
`CommissionPlan`, `EarningEvent`, `CommissionAdjustment` (append-only corrections),
`CommissionCalculationService`, `CommissionSettlementService`,
`CommissionBalanceService`, `CommissionPayoutService`, and `money.ts` helpers
(`roundCents`, `centsToAmount`, `amountToCents`, `calculateCommissionAmountCents`).

### Table, column, and behavioral mapping

| Legacy table | `@happyvertical/smrt-sales` table(s) | Key column & behavioral changes |
|---|---|---|
| `partners` | `earners` (+ `referrers` / `sales_representatives` / app publisher role rows) | Copy `id`/`created_at`/`updated_at` UUIDs as-is and copy `profile_id` onto `earners` and each role row; `payout_threshold` -> `payout_threshold_cents`; `partner_types` JSON -> role rows carrying `earner_id` (`'referrer'` -> `referrers`, `'salesperson'` -> `sales_representatives`, `'publisher'` -> your app's publisher role model, keeping ONE `earner` per person); **`property_id`** -> preserve on your application's publisher role model or in `earners.metadata` (neutral sales core has no property concept); **`parent_partner_id`** -> express parent-publisher waterfall in `CommissionPlan` components/splits and preserve org hierarchy on your role models or in `metadata`; **`referred_by_id`** -> `@happyvertical/smrt-sales/referrals` (`ReferralTouch` -> `Referral` attribution); `tenant_id` nullable (`NULL` preserves legacy global visibility). |
| `commissions` | `commissions` + `earning_events` | One `earning_events` row per distinct source event (`dedupe_key = 'ad_event:' \|\| event_id`, preserving `networkId`/`siteId`/`campaignId` in `earning_events.metadata`); `partner_id` -> `earner_id`; `commission_type` -> `component_key`; `gross_revenue` -> `base_amount_cents`; `commission_amount` -> `amount_cents`; `commission_rate` (legacy integer basis points) -> decimal `rate` in `0`–`1` (`commission_rate / 10000.0`, auditing SQLite fractional values first); `status = 'included'` -> `'payable'` with `payout_id = NULLIF(c.payout_id, '')` and `payable_at = CASE WHEN c.status IN ('included', 'paid') THEN c.updated_at END`; **`paid_at`** -> carry from the linked payout via `LEFT JOIN payouts pay ON pay.id = c.payout_id` (`CASE WHEN c.status = 'paid' THEN pay.paid_at END`); requires deterministic `dedupe_key`. |
| `payouts` | `commission_payouts` | `partner_id` -> `earner_id`; per-type earnings columns (`display_earnings + referral_earnings + sales_earnings + parent_earnings + overhead_earnings`) collapse into `commission_total_cents` (`GROUP BY component_key` over `commissions` for breakdowns) + `adjustment_total_cents = 0` = `total_amount_cents`; copy `paid_at`, `invoice_id`, `payment_reference`, and `notes`; join legacy `partners` to backfill `payout_method`; generate required `idempotency_key` (`<earner_id>:<currency>:<YYYY-MM-DD period_end>`). |

#### Reference SQL migration (`commissions` & `payouts` preservation)

```sql
-- 1) legacy commissions -> earning_events (one row per distinct source event;
--    slug is NOT NULL on all smrt base tables)
INSERT INTO earning_events (
  id, slug, tenant_id, event_kind, occurred_at, source_kind, source_id,
  gross_amount_cents, currency, dedupe_key, metadata
)
SELECT DISTINCT ON (c.event_id)
  gen_random_uuid(), 'ad-event-' || c.event_id, NULL, 'ad_revenue', c.event_timestamp,
  'ad_event', c.event_id,
  c.gross_revenue, c.currency, 'ad_event:' || c.event_id,
  jsonb_build_object(
    'networkId', c.network_id, 'siteId', c.site_id, 'campaignId', c.campaign_id
  )::text
FROM commissions_legacy c
ORDER BY c.event_id, c.event_timestamp;

-- 2) legacy commissions -> sales commissions (carrying slug and paid_at from payouts)
INSERT INTO commissions (
  id, slug, created_at, updated_at, tenant_id, earner_id, earning_event_id,
  plan_key, plan_version, component_key, basis, base_amount_cents, rate,
  share_fraction, amount_cents, currency, status, payable_at, paid_at,
  payout_id, source_kind, source_id, calculation_trace, dedupe_key, metadata
)
SELECT
  c.id, COALESCE(NULLIF(c.slug, ''), c.id::text), c.created_at, c.updated_at, NULL, c.partner_id, ee.id,
  'affiliates-legacy', 1, c.commission_type, 'gross', c.gross_revenue,
  c.commission_rate / 10000.0,
  1.0, c.commission_amount, c.currency,
  CASE c.status WHEN 'included' THEN 'payable' ELSE c.status END,
  CASE WHEN c.status IN ('included', 'paid') THEN c.updated_at END,
  CASE WHEN c.status = 'paid' THEN pay.paid_at END,
  NULLIF(c.payout_id, ''), 'ad_event', c.event_id,
  '{}', ee.dedupe_key || ':affiliates-legacy@1:' || c.commission_type
        || ':' || c.partner_id || ':0',
  COALESCE(NULLIF(c.metadata, ''), '{}')
FROM commissions_legacy c
JOIN earning_events ee
  ON ee.source_kind = 'ad_event' AND ee.source_id = c.event_id
LEFT JOIN payouts pay ON pay.id = c.payout_id;
```

#### Post-migration reconciliation checks

1. **Per-earner balance parity**: compare `SUM(amount_cents)` grouped by `(earner_id, status)` on `commissions` against legacy `SUM(commission_amount)` grouped by `(partner_id, status)` (mapping legacy `'included'` to `'payable'`).
2. **Payout total invariant**: verify `total_amount_cents = commission_total_cents + adjustment_total_cents` on every row in `commission_payouts`.
3. **Payout linkage & payment timestamps**: verify every migrated `payable` or `paid` commission has a non-null `payout_id` present in `commission_payouts`, and every `paid` commission carries `paid_at` matching its payout when the legacy payout recorded one.

- **Tenancy & currency**: sales models use `@TenantScoped({ mode: 'optional' })`
  (migrate legacy cross-tenant rows with `tenant_id = NULL`) and default new
  rows to `USD` (always copy the explicit legacy `currency` column rather than
  relying on defaults).
- **Forward-only lifecycle & computed balances**: earned/paid commissions are
  never edited in place — record refunds or chargebacks as `CommissionAdjustment`
  rows. Replace `sumPendingByPartner()` with `CommissionBalanceService.getBalance()`
  (or `CommissionCollection.sumPayableByEarner()`), `findByPartner()` with
  `findByEarner()`, `findByProperty()`/`findByParent()`/`findByReferrer()` with
  role-model or application queries, and `Commission.calculateAmount()` with
  `calculateCommissionAmountCents()`.
- **Package guidance**: see [`AGENTS.md`](./AGENTS.md) and
  [`@happyvertical/smrt-sales` `AGENTS.md`](../sales/AGENTS.md).

## License

MIT
