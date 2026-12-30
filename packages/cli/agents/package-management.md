# Declarative Package Management (`smrt add`, `smrt remove`, `smrt doctor --packages`)

Implements [ADR 0003](../../../docs/adr/0003-smrt-add-declarative-package-install.md) (#6625):

- `smrt add <pkg>[@<range>] [--preset <name>] [--grant <slug>] [--plan | --apply [--expected-plan sha256:<hex>]] [--check] [--json]`:
  - Plan-by-default (`--plan`), reading `package.json`, `./smrt-package.json`, `manifest.json`, and `smrt-knowledge.json` from installed `node_modules`, workspace packages, or registry tarballs without executing package code.
  - Validates `smrt-package.json` via `validatePackageDescriptor` (`@happyvertical/smrt-core/consumer-plugin`). Packages without a descriptor use an implicit wiring-only preset (`consumer.packages` + lockstep dependency).
  - Assistant tool suggestions are never auto-granted (fail-closed); only explicit `--grant <slug>` entries validated against the package permission catalog are written to `assistant.allowedTools` in `smrt.config.ts`.
  - Updates `smrt.config.{ts,mts,js,mjs,json}` idempotently through the literal-only span editor (`src/commands/smrt-config-editor.ts`), preserving untouched sections (`runtime: { profile }`, comments, imports) and refusing dynamic spreads/expressions with a pasteable snippet.
- `smrt remove <pkg> [--keep-dependency] [--prune-grants] [--plan | --apply [--expected-plan sha256:<hex>]] [--check] [--json]`:
  - Blocks (exit `2`) when application source under `src/` imports `<pkg>` (unless `--keep-dependency`) or another package in `consumer.packages` `requires` it.
  - Removes `consumer.mount[pkg]`, `<pkg>:*` entries in `consumer.routes`, package-owned `assistant.allowedTools` grants, and `<pkg>` from `consumer.packages`, prunes stale `<pkg>` objects/`smrtDependencies`/`retiredTables` from `.smrt/manifest.json` (and `.smrt/register.js`), and never drops database tables or rows.
- `smrt doctor --packages [--json]` (`src/commands/doctor-packages.ts`):
  - Reports ADR 0003 drift codes (`package-not-installed`, `manifest-stale-package`, `mount-unknown-page`, `page-missing-route`, `grant-unknown-tool`, `descriptor-invalid`, `descriptor-core-range`, `lockstep-version-drift`, `package-not-consumed`, `tools-not-granted`).
  - `smrt doctor` recognizes `smrt()` (`@happyvertical/smrt-core/vite`) and `cookbookHostVite()` presets as supplying both `smrtPlugin` and `oxc.decorator`.
