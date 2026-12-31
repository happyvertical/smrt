---
type: Capability
title: "Inventory, SKUs, multi-location stock levels, lots, and movements"
description: "Reach for smrt-inventory and smrt-products for SKUs, locations, stock levels, ledgered stock movements, recounts, and lot/serial tracking."
tags:
  - smrt
  - intent
status: draft
generated:
  by: antigravity/smrt-6629
  at: 2026-12-30T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
audience: internal
evidence_level: source-inspected
package_version: 0.81.0
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/inventory/package.json
    path: packages/inventory/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/inventory/package.json (InventoryLocation, StockLevel, StockMovement, Lot)"
---

# Inventory, SKUs, multi-location stock levels, lots, and movements

# Entry point

Use `@happyvertical/smrt-inventory` (`InventoryLocation`, `StockLevel`, `StockMovement`, `Lot`, `LotStockLevel`, `LotCorrection`; recipe `inventory.stock`) paired with `@happyvertical/smrt-products` (`Product`, `Sku`).

# Why not hand-roll it

`smrt-inventory` derives `StockLevel` balances through atomic `StockMovement` and `LotCorrection` mutations across locations so recounts, fulfillments, and production runs never drift or silently go negative.[^s1]

# Component pages

- [smrt-inventory](/components/smrt-inventory.md)
- [smrt-products](/components/smrt-products.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(stock_levels|stock_movements|inventory_locations)\b`

[^s1]: `packages/inventory/package.json` at `4ef80ca31e`: packages/inventory/package.json (InventoryLocation, StockLevel, StockMovement, Lot).
