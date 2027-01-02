# @happyvertical/smrt-mobile-contract

This package reads SMRT manifests and generates Kotlin and Swift data
types for allowlisted objects. It also provides the TypeScript wire types
used by the SMRT mobile authentication handlers. It has no runtime
dependencies. Building and packing it requires no native framework sources.

See [ADR 0007](../../docs/adr/0007-framework-and-application-boundaries.md)
for platform ownership and [AGENTS.md](./AGENTS.md) for contributor guidance.

## Install

```bash
pnpm add -D @happyvertical/smrt-mobile-contract
```

## Usage — per-app domain DTOs

```ts
import {
  buildMobileContract,
  generateKotlinDtoFiles,
  generateSwiftDtoFile,
  writeFileSet,
} from '@happyvertical/smrt-mobile-contract';
import { readFileSync, writeFileSync } from 'node:fs';

const manifest = JSON.parse(
  readFileSync('packages/my-objects/src/manifest/manifest.json', 'utf8'),
);

const contract = buildMobileContract({
  manifests: [manifest],                     // one or more SMRT manifests
  allowlist: ['FieldReport', 'Attachment'],  // short or qualified names
  kotlinPackage: 'com.example.mobile.generated',
  sourceLabel: 'packages/my-objects/src/manifest/manifest.json',
});

writeFileSet(
  'apps/android/app/src/main/kotlin/generated',
  generateKotlinDtoFiles(contract),
);
writeFileSync(
  'apps/ios/App/GeneratedMobileDtos.swift',
  generateSwiftDtoFile(contract),
);
```

Kotlin DTOs with decimal fields import `DecimalString`. Include
`SupportTypes.kt` from `frameworkKotlinFiles()` once in the Android source
set if it is not already present. This works without a KMP module.

### Allowlist rules

- Entries may be short names (`FieldReport`) or qualified names
  (`@scope/pkg:FieldReport`). A short name that matches objects in more than
  one manifest is an error — use the qualified name.
- Two allowlisted objects may not share a short name: generated `<Name>Dto`
  files would overwrite each other, so the build throws instead.
- Relationship declarations (`oneToMany`/`manyToMany`/`hasMany`) are excluded
  from DTO projection — they are not scalar columns.

### Type mapping

| Manifest `type` | Kotlin | Swift |
|---|---|---|
| `text` / `status` / `foreignKey` / `crossPackageRef` | `String` | `String` |
| `integer` | `Long` (64-bit — byte sizes/epochs overflow `Int`) | `Int64` |
| `decimal` | `DecimalString?` (string-encoded, no float precision loss) | `String?` |
| `boolean` | `Boolean` | `Bool` |
| `datetime` | `Instant?` | `String?` |
| `json` | `JsonObject` | `String` (raw JSON) |

Field defaults come from `default` (current manifests) with `defaultValue`
as a fallback. Every generated Kotlin field has a default for partial
deserialization. Field names stay manifest-faithful
(wire-format names, including `created_at`). Keyword collisions are
backtick-escaped per language. `sourceHash` (sha256 over allowlist +
projected objects) is stamped into all output so drift is detectable.

## Usage — the framework contract

Use `frameworkKotlinFiles()` and `frameworkSwiftFiles()` for the shared
support and authentication types. Each function returns a map of file names
to generated source. The Kotlin output also contains pack localization types.
Write the relevant files into your own source directory with `writeFileSet`
and check for drift with `verifyFileSet`. Applications own those copies.

## Development

Run from the workspace root after building dependencies.

```bash
pnpm --filter @happyvertical/smrt-mobile-contract build
pnpm --filter @happyvertical/smrt-mobile-contract test
CI=false node scripts/verify-packed-mobile-contract.mjs
```

The packed check rebuilds in a producer without the KMP module and verifies
the installed TypeScript wire types and both generators. The private
[mobile consumer](../smrt-mobile/README.md#layout) checks its own Kotlin files.
