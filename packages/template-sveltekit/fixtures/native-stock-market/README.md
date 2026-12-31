# Stock and orders design fixture

This blueprint illustrates selection of Products, Inventory, Commerce and
Reports recipes with the CLI's design-time validator and generator.

```
smrt cookbook validate smrt.cookbook.json
smrt cookbook apply smrt.cookbook.json <app-dir> --no-install
```

`opening-stock.xlsx` contains synthetic products and sales data for design and
mapping exercises. An application owns its import workflows, stock setup
approvals and the calls it makes to the installed domain packages.
