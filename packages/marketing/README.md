# @happyvertical/smrt-marketing

Cross-channel Campaign models, immutable performance snapshots, computed
budget pacing, and reusable Svelte marketing surfaces for smrt.

```bash
pnpm add @happyvertical/smrt-marketing
```

```ts
import {
  BudgetPacingService,
  CampaignChannelCollection,
  CampaignCollection,
  MetricIngestionService,
} from '@happyvertical/smrt-marketing';

const campaigns = await CampaignCollection.create({ db });
const channels = await CampaignChannelCollection.create({ db });
const campaign = await campaigns.create({
  tenantId,
  customerId,
  campaignKey: 'summer-demand-2026',
  name: 'Summer demand 2026',
  objective: 'demand_generation',
  budgetCents: 200_000,
  currency: 'CAD',
});
if (!campaign.id) throw new Error('Campaign did not persist');

const adGroup = await channels.create({
  tenantId,
  campaignId: campaign.id,
  channelKind: 'ad_group',
  channelRef: 'ad-group-42',
  allocatedBudgetCents: 150_000,
});
if (!adGroup.id) throw new Error('Campaign channel did not persist');

const ingestion = await MetricIngestionService.create({ db });
await ingestion.ingest({
  tenantId,
  campaignId: campaign.id,
  campaignChannelId: adGroup.id,
  periodStart: new Date('2026-07-01T00:00:00Z'),
  periodEnd: new Date('2026-07-01T23:59:59Z'),
  spendCents: 12_500,
  impressions: 25_000,
  clicks: 800,
  conversions: 35,
  leads: 20,
  source: 'ad-platform',
  // Unique per tenant: (tenant_id, dedupe_key). A replay by the same owner
  // returns the original snapshot unchanged.
  dedupeKey: 'summer-demand-2026:ad-group-42:2026-07-01',
});

// Channel-scoped evidence is accepted only when the channel belongs to the
// supplied campaign. Reporting periods are required valid date-like values.

const pacing = await BudgetPacingService.create({ db });
console.log(await pacing.getCampaignPacing(campaign.id));
```

## Customer-scoped campaign reads

`Campaign.customerId` is the native UUID relationship to the canonical
`@happyvertical/smrt-commerce:Customer`. A campaign and its Customer must have
exactly the same tenant, and customer-scoped reads require that tenant
explicitly (`null` selects the global/global scope). Associated Campaign saves
validate and persist in one transaction; customer-scoped reads validate and
query in one transaction. Missing and cross-tenant Customers fail with
`CampaignCustomerScopeError` without disclosing which condition occurred.

```ts
const firstPage = await campaigns.listByCustomer(tenantId, customerId, {
  limit: 50,
});
const secondPage = firstPage.nextCursor
  ? await campaigns.listByCustomer(tenantId, customerId, {
      limit: 50,
      after: firstPage.nextCursor,
    })
  : null;

const summaries = await campaigns.summarizeByCustomers(tenantId, customerIds);
// [{ customerId, totalCount, activeCount, latestStartAt }]

const reporting = await campaigns.listReportingByCustomer(
  tenantId,
  customerId,
  {
    limit: 50,
    after: firstPage.nextCursor ?? undefined,
    at: new Date('2026-08-15T00:00:00Z'),
  },
);
// reporting.items keeps the same newest-first page order. Every item contains:
// { campaign, channelCount, channelMix, metricTotals, pacing }
```

Pages, reporting pages, and summary batches are capped at 100 items and reject
larger inputs. Pagination is newest-first by `startAt`, then UUID; campaigns
without a start time follow scheduled campaigns. `listReportingByCustomer()`
validates Customer scope and reads the page in one transaction, then performs
one grouped channel read and one grouped immutable-evidence read regardless of
page size. `metricTotals` use the same evidence selection as
`BudgetPacingService`: for each exact period, a campaign rollup replaces its
channel snapshots while channel-only periods remain. `pacing` is therefore
equivalent to `getCampaignPacing()` without per-campaign callbacks or lazy
loads. Summary resolution likewise uses a bounded grouped query rather than
loading tenant campaigns or issuing one query per Customer.

### Migrating metadata-backed associations

1. Apply the generated schema migration that adds nullable native-UUID
   `campaigns.customer_id` and the
   `(tenant_id, customer_id, start_at, id)` index.
2. In an operator-owned data migration, extract the old metadata Customer id,
   validate that it exists in commerce and has the exact same `tenant_id`, then
   write `customer_id`. Stop on missing, malformed, or mismatched values.
3. Verify every expected association through `listByCustomer()` or
   `summarizeByCustomers()`, then update consumers to use these APIs.
4. Remove the old metadata key after verification. Marketing never reads it as
   a compatibility fallback, so there is no tenant-wide JSON or raw-SQL path to
   keep in sync.

Svelte components are exported from `@happyvertical/smrt-marketing/svelte`.
They are presentational and accept plain view models; consumers remain in
control of fetching and mutations.

See [AGENTS.md](./AGENTS.md) for lifecycle, evidence, and package-boundary
invariants.

## Localization

The server-safe `@happyvertical/smrt-marketing/i18n/catalog` export provides
`messageCatalog` with exact English (`en`) and Spanish (`es`) defaults, including
component and package-owned discovery text. Load this inventory when building
the request snapshot, before importing lazy components. Components read the
active `smrt-ui` i18n context and react to snapshot changes after mounting.
Caller-supplied names, identifiers, custom labels and unknown domain values stay
verbatim. Explicit formatting locales control numeric and date formatting, and
the interface locale controls message grammar. Schedule dates display in UTC.
Pass a `Date`, epoch milliseconds, or an ISO 8601 string. An ISO timestamp
without an offset is interpreted as UTC, and invalid dates display as an em dash.
Stock spend, budget, and channel-share phrases are complete catalog templates
with named placeholders for the formatted amounts or percentages.

Stock generated-field labels are cataloged by stable model and field identity,
including inherited appearances. Custom host labels and stored record values
retain their original text; localized help preserves the canonical schema
description as its fallback.


### Localization regression checks

Run `pnpm --filter @happyvertical/smrt-marketing test` for the mounted
formatting, locale switching, and accessibility regressions, including the
suite that verifies campaign objectives stay verbatim across interface
languages. To run that suite on its own, use
`pnpm --filter @happyvertical/smrt-marketing exec vitest run --config vitest.localization.config.ts`
with the browser resolution conditions and jsdom. After building the package, run
`node --test packages/marketing/agents/public-catalog.test.mjs` from the repository
root to check the Node catalog exports.
