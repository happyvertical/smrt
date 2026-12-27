# Native stock and orders

This cookbook selects the installed Products, Inventory, Commerce and Reports
recipes for a local SQLite host. The application package explicitly selects
`"smrtNativeProfile": "stock-market"` in its `package.json`. The compiler
admits only that named profile and uses fixed package entry points plus the
installed manifest versions. The cookbook contains no tenant operation approval.

Apply the cookbook to a new bundled SvelteKit app with
`smrt cookbook apply smrt.cookbook.json <app-dir> --runtime-composition --no-install`.
Set the native profile before installing and building. `pnpm build` produces the adapter-node
`build/handler.js`, `build/server`, and `build/client` along with the dependency
closure in the application's package manifest and lockfile. The host's compiled
activation graph supplies startup schema declarations. Keep `smrt.cookbook.json`
with the runtime for operator tooling. Do not point an isolated fixture at a live
application profile. Use a dedicated loopback port and an empty `SMRT_DATA_DIR`.

Use **Settings → Operations → Review stock operations**. A new local owner
can name, review and explicitly create the first stock location before reviewing
any dependent sales or purchase binding. Then choose the default stock location
and the products' inventory units. Confirm that separate policy review before
the stock and Commerce commands become available. The same approved package dispatcher
handles these forms and recipe routes. Sales deduct stock when posted. Issuing
a purchase order records its status; recording the delivery adds stock.

The stock policy uses real Products SKU records with human-readable labels and
existing customer and vendor profiles. In the synthetic proof, the fixture
creates the product and its internal SKU through the Products API, and creates
customer and vendor records using real profile identities. This profile supports
one line when the owner creates a draft; changing a saved draft can add more.
Package draft operations also accept multiple lines. The owner selects the visible records by name. Stock history and order
rows are readable through scoped views. Use **More results** and the available
name searches to find records beyond the first page. The stock review keeps
units already approved and any edits while you move between product pages.
Review the full set once before approving it. Reports displays saved reports the owner
can access and runs them through the approved dispatcher. Saving a report has
its own review and scope checks.

## Workbook opening receipt proof

`opening-stock.xlsx` is the synthetic Workbook QA sample. It contains two
invented products and three invented historical sales rows. Its SHA-256 is
`7736f6719f7120523557e4364da45047ec2234d46d9d3e738ecb82a20ac0a80b`.

The ingress contract test reads and profiles the workbook with the installed
spreadsheet SDK. It selects the installed **Stock and orders** cookbook using
the bounded **Stock Snapshot** evidence and compares the persisted cookbook
with the same template selected by the owner picker and an approved assistant
workflow. The owner supplies `each` as the unit for the one selected opening
row, `Stock Snapshot!A2:C2`, which has quantity 10. Products setup returns the
real SKU used in the Inventory receipt. The workbook digest and row coordinates
identify that opening, and the operation ID remains stable for an exact retry.

Run the proof from `packages/template-sveltekit` after building its workspace
dependencies.

```sh
pnpm exec vitest run __tests__/cookbookApply.workbookIngress.integration.test.ts
```

The test uses disposable SQLite data and exercises a single explicit opening
receipt. The Historical Sales sheet contributes profile evidence only.

## Reviewing workbook mappings

The native parser uses the installed spreadsheet SDK to read visible XLSX
sheets. The owner chooses a table header, field columns, and any required unit,
location, currency or effective date that the workbook does not provide. A
separate line total can preserve a recorded amount when quantity multiplied by
unit price needs rounding. Opening quantities and historical sales evidence
are previewed independently.

Sales can remain one sale per row, use an explicit transaction ID column, or
group selected observed buyer names by buyer, date and currency. Other buyer
or channel lines remain individual sales. An explicit source-row ID gives
refresh a stable reference. Positional identities apply to the reviewed
worksheet layout. Changes to workbook contents or layout require a new review.

The preview carries the source file digest, the selected mappings, and stable
row IDs under the chosen workbook source. The host binds the preview digest
to the authenticated owner and its approval before calling package operations.

Workbook review retains the final mapping, source digest and an owner-approved
receipt. Inspecting or previewing a workbook leaves the application data alone.
Choose the Stock and orders cookbook before saving the review. A confirmed
apply creates reviewed catalog items and named locations, then records positive
opening balances and separate historical sales in one SQLite transaction.
Zero opening quantities retain the item without adding a movement. Existing
applied workbooks can be reopened by their receipt. A changed workbook on the
same lineage requires reconciliation and cannot overwrite its original opening
or sales receipts.

A workbook saved again in a spreadsheet editor may have different file bytes.
The host checks reviewed opening and historical identities against applied
receipts before accepting another source. Reconcile possible overlaps using
the existing receipt. A separate opening or historical import needs distinct
explicit source identities.
