# @happyvertical/smrt-products

Product catalog reference template demonstrating triple-consumption: npm package library, module federation, and standalone REST API server.

## Installation

```bash
pnpm add @happyvertical/smrt-products
```

## Usage

### Import as npm library

```typescript
import { Product, ProductCollection, Category } from '@happyvertical/smrt-products';
import { startServer } from '@happyvertical/smrt-products';
import { generateMCPServer } from '@happyvertical/smrt-products';
import { AssetCollection } from '@happyvertical/smrt-assets';

// Start standalone REST API server
const { shutdown } = await startServer();

const products = await ProductCollection.create();
const assets = await AssetCollection.create();
const product = await products.create({
  name: 'Demo Product',
  price: 2999, // USD 29.99 in integer minor units
});
const hero = await assets.create({
  name: 'demo-product-hero.jpg',
  sourceUri: 'file:///tmp/demo-product-hero.jpg',
  mimeType: 'image/jpeg',
});

await product.addAsset(hero, 'hero');
await products.addAsset(product.id!, hero, 'gallery', 1);
```

### Mount native stock product setup

```typescript
import { productStockRecipeSurface } from '@happyvertical/smrt-products/stock-setup';

// One argument, the host (core's RecipeSurfaceFactoryHost), like every
// package's operations factory. `SimpleProductsRecipe` names this export in
// `static operationSurface`, so a host can mount it from the manifest.
const stockSetup = productStockRecipeSurface(host);
// Before a SKU code changes, the surface asks the host's `check` under
// PRODUCT_CODE_CHANGE_CHECK. A recipe that is on answers with a reason when
// the code cannot change yet, such as an open order that still uses it.
```

Direct callers can still use `productStockRecipeSurface()` or
`productStockRecipeSurface({ codeGuard })`. A guard receives the transaction,
tenant and SKU ID. When both a host check and guard are present, either can
refuse a code change. Without either, no external order check runs.

Server hosts can load the `products.simple` setup surface directly in Node.
Mount it with the host's tenant and actor checks and explicitly grant
`products.simple.setup-stock-product` to the authorized owner. A confirmed
submission creates one Product and linked SKU. Leave the SKU code blank to
generate one.

### Sell labour, a service or a fee

```typescript
const sharpening = await products.create({
  name: 'Sharpening',
  price: 1200,
  stockCounted: false,
});
```

`stockCounted` is `true` unless you turn it off. A product with it turned off
is sold like any other and no stock is counted for it: a stock sale moves
nothing for its lines, and Inventory refuses to receive, count or issue it.
The setup operation takes the same choice as `stock: 'not_counted'`, and
`correctStockProduct` takes it to switch a product that already exists.

### Three consumption modes

1. **NPM library** -- import classes, components, and stores directly
2. **Module federation** -- runtime component sharing (experimental)
3. **Standalone API** -- `startServer()` launches Express with auto-generated routes

## API

### Top-Level Exports

| Export | Description |
|--------|------------|
| `startServer` | Launch standalone REST API server |
| `generateMCPServer` | Generate MCP server for AI tool integration |
| `demonstrateClient` | Demo of auto-generated TypeScript client |
| `startAll` | Start all services (REST + MCP) |

### Models (from `lib/models`)

| Export | Description |
|--------|------------|
| `Product` | STI-enabled product with specs, tags, and optional tenant scope |
| `Category` | Hierarchical category (parentId, level, productCount), STI enabled |
| `ProductAsset` | Dedicated owned-asset join stored in `product_assets` with `relationship`, `sortOrder`, and optional tenant scope. Links added in an active tenant context belong to that tenant, including links to shared products. |

### Collections (from `lib/collections`)

| Export | Description |
|--------|------------|
| `ProductCollection` | CRUD plus `findByManufacturer()`, `findInStock()`, and owned asset wrappers |
| `ProductAssetCollection` | Direct access to `product_assets` rows plus asset helper wrappers |

### Components (from `lib/components`)

| Export | Description |
|--------|------------|
| `ProductCard` | Svelte 5 product display component |
| `ProductForm` | Svelte 5 product edit form |

### Stores (from `lib/stores`)

| Export | Description |
|--------|------------|
| `ProductStoreClass` | Svelte 5 rune-based state management class |
| `productStore` | Singleton store instance |

### Utilities (from `lib/utils`)

| Export | Description |
|--------|------------|
| `formatPrice` | Format number as USD currency string |
| `formatDate` | Format date as human-readable string |
| `slugify` | Convert text to URL-friendly slug |
| `generateId` | Generate random ID string |

### Virtual Modules (Vite plugin)

| Export | Description |
|--------|------------|
| `createClient` | Auto-generated TypeScript API client |
| `setupRoutes` | Auto-generated Express routes |
| `createMCPServer` | Auto-generated MCP server |
| `manifest` | smrt object metadata |

Owned asset helpers are available on both `Product` and `ProductCollection` via
`getAssets()`, `addAsset()`, and `removeAsset()`. Common relationships include
`hero`, `gallery`, `attachment`, and `thumbnail`.

## Dependencies

| Package | Purpose |
|---------|---------|
| `@happyvertical/smrt-core` | SmrtObject/SmrtCollection base classes, REST server, MCP generator |
| `@happyvertical/smrt-assets` | Shared Asset / AssetCollection types used by product-owned asset helpers |
| `@happyvertical/sql` | Database operations |
| `@happyvertical/ai` | AI integration |

## Localization

The server-safe `@happyvertical/smrt-products/i18n/catalog` export provides
`messageCatalog` with exact English (`en`) and Spanish (`es`) defaults, including
component and package-owned discovery text. Load this inventory when building
the request snapshot, before importing lazy components. Components read the
active `smrt-ui` i18n context and react to snapshot changes after mounting.
Caller-supplied names, identifiers, custom labels and unknown domain values stay
verbatim. Explicit formatting locales take precedence over the context locale;
shared date displays use UTC for consistent SSR and hydration.

Stock generated-field labels are cataloged by stable model and field identity,
including inherited appearances. Custom host labels and stored record values
retain their original text; localized help preserves the canonical schema
description as its fallback.
