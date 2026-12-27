# @happyvertical/smrt-places

Hierarchical geographic database with organic growth via geocoding integration.

## Models

- **Place** (STI): hierarchical via `parentId`. Optional geo fields (all nullable — supports abstract places like game zones). `externalId`/`source` from geocoder. Metadata JSON.
- **PlaceAsset**: dedicated owned-asset join in `place_assets` with `relationship` and `sortOrder`.
- **PlaceType**: slug-based classification (country, city, building, zone, room, region).
- **Recipe `places.locations`** (`src/recipes.ts`, help in `src/locations.recipe.md`): lists places and place types for the planner and other catalog hosts; `PlaceAsset` is closed and stays out. Fields it shows carry `@field({ description })` in plain words; `parentId` (inherited) is described by the recipe's `options` help. Keep both when editing the models.

## Key Collection Methods

| Method | Purpose |
|--------|---------|
| `lookupOrCreate(query)` | DB first → geocode if not found → create. Organic growth pattern. |
| `findByCoordinates(lat, lng, threshold)` | Default 0.0001° ≈ 11m tolerance at equator |
| `searchByProximity(lat, lng, radiusKm)` | Haversine distance, sorted by proximity |
| `findWithGlobals(tenantId)` | Tenant + global (tenantId=null) places |
| `getRootPlaces()`, `getByType(slug)` | Hierarchy + type queries |
| `getAssets()` / `addAsset()` / `removeAsset()` | Owned asset helpers on both `Place` and `PlaceCollection`, backed by `place_assets` |

Hierarchy traversal: `getParent()`, `getChildren()`, `getAncestors()`, `getDescendants()`, `getHierarchy()`.

## Testing

From the workspace root, run `pnpm --filter @happyvertical/smrt-places test`
for both `src/**/*.test.ts` and `src/**/*.spec.ts` suites. Run
`pnpm --filter @happyvertical/smrt-places test:postgres` for the picture-link
suite against PostgreSQL.

## Gotchas

- **Geo providers**: Google Maps needs `GOOGLE_MAPS_API_KEY`; OpenStreetMap is default
- **Abstract places allowed**: lat/lng nullable — supports non-geographic locations
- **Coordinate tolerance varies by latitude**: 0.0001° ≈ 11m at equator, less at poles
- **Optional tenancy** with nullable tenantId
