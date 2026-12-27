---
id: operations-modules
title: "Operations modules: commerce, work, finance and inventory"
sidebar_label: Operations modules
---

# Operations modules: commerce, work, finance and inventory

> **Readiness**: **`Stable`** (`smrt-commerce`, `smrt-products`, `smrt-ledgers`, `smrt-events`, `smrt-places`) · **`Preview`** (`smrt-sales`, `smrt-subscriptions`, `smrt-expenses`, `smrt-bookings`, `smrt-projects`, `smrt-support`, `smrt-timesheets`, `smrt-human-resources`, `smrt-education`, `smrt-inventory`, `smrt-manufacturing`, `smrt-marketing`, `smrt-reports`, `smrt-spreadsheets`) · **`Experimental`** (`smrt-budgets`, `smrt-roadmaps`)

Opt-in domain recipes for commerce, accounting, projects, bookings, support, inventory, and manufacturing. Switch on only the packages your application needs—every module uses integer minor-unit money, `@crossPackageRef` boundaries, and the same `@smrt()` surfaces as your own models.

## Problems this domain eliminates

- **All-or-nothing monolith assumptions**: Each package is an independent recipe rather than a mandatory ERP suite.
- **Floating-point currency rounding bugs**: Money amounts across commerce, ledgers, expenses, and subscriptions use integer minor units (`@happyvertical/smrt-commerce/money`).

## Architecture & key surfaces

### Commerce, sales, subscriptions & finance

- **`@happyvertical/smrt-commerce` (`Stable`) & `@happyvertical/smrt-products` (`Stable`)**: Customers, vendors, contracts, invoices, fulfillment, and product catalogs.
- **`@happyvertical/smrt-ledgers` (`Stable`)**: Double-entry accounting and journal lifecycle.
- **`@happyvertical/smrt-sales` (`Preview`)**: Agreements, CRM, referrals, and commissions.
- **`@happyvertical/smrt-subscriptions` (`Preview`), `@happyvertical/smrt-expenses` (`Preview`), `@happyvertical/smrt-marketing` (`Preview`)**: Plans/entitlements/hosted AI spend policies, reviewed expenses with deduplicated receipts, and campaigns.
- **`@happyvertical/smrt-budgets` (`Experimental`)**: Planned money per subject, bound to human approval of an exact revision, with a deny-by-default `maySpend` check for agents.

### Work delivery, support, people, bookings & learning

- **`@happyvertical/smrt-projects` (`Preview`), `@happyvertical/smrt-support` (`Preview`), `@happyvertical/smrt-timesheets` (`Preview`)**: Provider-neutral projects/issues, support case intake/routing/SLAs, and shared time entries with immutable charge snapshots.
- **`@happyvertical/smrt-human-resources` (`Preview`), `@happyvertical/smrt-bookings` (`Preview`), `@happyvertical/smrt-education` (`Preview`)**: Employment terms/qualifications, service reservations/capacity, and course catalogs/curricula.
- **`@happyvertical/smrt-roadmaps` (`Experimental`)**: Flat per-subject roadmaps with grouped items, blocked-by links, derived readiness, and owner sign-off.

### Supply chain, events, places & reporting

- **`@happyvertical/smrt-inventory` (`Preview`) & `@happyvertical/smrt-manufacturing` (`Preview`)**: SKUs, stock locations/movements, multi-level bills of materials, cost rollups, and production runs.
- **`@happyvertical/smrt-events` (`Stable`) & `@happyvertical/smrt-places` (`Stable`)**: Nested event series/participants and geocoded place hierarchies.
- **`@happyvertical/smrt-reports` (`Preview`) & `@happyvertical/smrt-spreadsheets` (`Preview`)**: Materialized aggregate refreshes and validated workbook import plans.

## Explicit deprecation & exclusion policy

:::danger Deprecated & stub packages excluded from showcase

- **`@happyvertical/smrt-affiliates` (`Deprecated`)**: Compatibility shim over `@happyvertical/smrt-sales` that declares no models and owns no persistence. Use [`@happyvertical/smrt-sales`](../packages/sales.md) for all new work (legacy reference: [`smrt-affiliates`](../packages/affiliates.md)).
- **`@happyvertical/smrt-gnode` (`Internal`, `private: true` stubs only)**: All methods return empty arrays or `null` and the package is not published to npm. Excluded from active domain showcases; see [gnode reference](../gnode.md) and [packages/gnode/README.md](https://github.com/happyvertical/smrt/blob/main/packages/gnode/README.md) only for the stub warning.

:::

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-commerce`](../packages/commerce.md) | `Stable` | Customers, vendors, contracts, invoices, fulfillment |
| [`@happyvertical/smrt-products`](../packages/products.md) | `Stable` | Product catalog and triple-consumption template |
| [`@happyvertical/smrt-ledgers`](../packages/ledgers.md) | `Stable` | Double-entry accounting and journals |
| [`@happyvertical/smrt-events`](../packages/events.md) | `Stable` | Nested events, series, participants |
| [`@happyvertical/smrt-places`](../packages/places.md) | `Stable` | Place hierarchies and proximity queries |
| [`@happyvertical/smrt-sales`](../packages/sales.md) | `Preview` | Agreements, CRM, referrals, commissions |
| [`@happyvertical/smrt-subscriptions`](../packages/subscriptions.md) | `Preview` | Plans, entitlements, usage, spending policies |
| [`@happyvertical/smrt-expenses`](../packages/expenses.md) | `Preview` | Reviewed expenses and receipt deduplication |
| [`@happyvertical/smrt-marketing`](../packages/marketing.md) | `Preview` | Campaigns, budgets, evidence |
| [`@happyvertical/smrt-projects`](../packages/projects.md) | `Preview` | Projects, repositories, issues |
| [`@happyvertical/smrt-support`](../packages/support.md) | `Preview` | Support case intake, routing, SLAs |
| [`@happyvertical/smrt-timesheets`](../packages/timesheets.md) | `Preview` | Time entries and charge snapshots |
| [`@happyvertical/smrt-human-resources`](../packages/human-resources.md) | `Preview` | Employment terms and qualifications |
| [`@happyvertical/smrt-bookings`](../packages/bookings.md) | `Preview` | Service reservations and provider capacity |
| [`@happyvertical/smrt-education`](../packages/education.md) | `Preview` | Courses, curricula, private learning materials |
| [`@happyvertical/smrt-inventory`](../packages/inventory.md) | `Preview` | SKUs, stock locations, movements |
| [`@happyvertical/smrt-manufacturing`](../packages/manufacturing.md) | `Preview` | BOMs, cost rollups, production runs |
| [`@happyvertical/smrt-reports`](../packages/reports.md) | `Preview` | Materialized aggregate definitions and refresh |
| [`@happyvertical/smrt-spreadsheets`](../packages/spreadsheets.md) | `Preview` | Validated workbook import plans |
| [`@happyvertical/smrt-budgets`](../packages/budgets.md) | `Experimental` | Revision-bound budgets and agent `maySpend` gate |
| [`@happyvertical/smrt-roadmaps`](../packages/roadmaps.md) | `Experimental` | Grouped roadmap items, blocked-by links, sign-off |
