# @happyvertical/smrt-mobile-contract

Generate Kotlin and Swift DTOs from SMRT manifests and export the TypeScript
wire types for the server. Keep this package free of runtime dependencies.
The producer builds and packs without any mobile host or framework checkout.

## Generation surfaces

1. **Framework contract** (`frameworkKotlinFiles()` / `frameworkSwiftFiles()`)
   provides support and auth/session/device types. The tests compare both
   generators and the TypeScript wire shapes. Each consumer owns freshness
   checks for its copies. See the [private consumer](../smrt-mobile/AGENTS.md)
   for the remaining checked-in Kotlin files.
2. **Per-app domain DTOs** (`buildMobileContract()` +
   `generateKotlinDtoFiles()` / `generateSwiftDtoFile()`) — consumer apps
   pass their SMRT `manifest.json`(s) plus an object allowlist and a Kotlin
   package; they get `@Serializable` Kotlin DTOs (defaults on every field for
   safe partial deserialization) and plain Swift structs. Type mapping is
   driven by manifest field `type` metadata (`text`/`integer`/`decimal`/
   `boolean`/`datetime`/`foreignKey`/`crossPackageRef`/`json`), with
   name heuristics only as a fallback for typeless fields. Relationship
   declarations (`oneToMany`/`manyToMany`/`hasMany`) are excluded — they are
   not scalar columns. Field defaults come from `default` (current manifests)
   with `defaultValue` as fallback. Decimals emit as
   `DecimalString` (string-encoded — no float precision loss); field names
   stay manifest-faithful (wire-format names, including `created_at`).
3. **Server wire types** (`framework-types.ts`) — the TypeScript mirror of
   the `/api/mobile` auth+session DTOs, imported by the SMRT-shipped server
   handlers (`@happyvertical/smrt-users` `MobileAuthService`, #1748) so the
   wire contract has one owning package across Kotlin, Swift, AND TypeScript.
   Each interface has a compile-checked `MobileWireShape<T>` descriptor, and
   `__tests__/framework-auth-types.test.ts` parses the Kotlin literal from
   surface 1 and asserts field-for-field parity — editing either side alone
   fails the suite.

## Conventions

- `DecimalString`/`Measurement` and the auth contract types are imported from
  `com.happyvertical.smrt.mobile.contract`, never re-emitted per app.
- Allowlist entries may be short names or qualified names
  (`@scope/pkg:Object`); ambiguous short names across manifests are an error.
- `sourceHash` (sha256 over allowlist + projected objects) is stamped into
  generated output so drift is detectable.

## Commands

Run `pnpm build`, `pnpm typecheck` and `pnpm test` in this package.
From the workspace root, run `CI=false node scripts/verify-packed-mobile-contract.mjs`
for a fresh build and an installed consumer.
