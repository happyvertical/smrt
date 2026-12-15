# Native stock and orders

This cookbook selects the installed Products, Inventory, Commerce and Reports
recipes for a local SQLite host. The application package explicitly selects
`"smrtNativeProfile": "stock-market"` in its `package.json`. The compiler
admits only that named profile and uses fixed package entry points plus the
installed manifest versions. The cookbook contains no tenant operation approval.

Apply the cookbook through `smrt cookbook apply` to a new application and select
the profile before building. `pnpm build` produces the adapter-node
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
one line for each owner draft form. Package draft operations also accept multiple
lines. The owner selects the visible records by name. Stock history and order
rows are readable through scoped views. Reports displays saved reports the owner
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
pnpm exec vitest run __tests__/cookbookApply.workbookIngress.test.ts
```

The test uses disposable SQLite data and exercises a single explicit opening
receipt. The Historical Sales sheet contributes profile evidence only.
