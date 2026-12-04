# template-site-static-json

Scaffold template for static community news sites with JSON data. Used by `smrt gnode create`.

## Exports

- Template config with placeholder mappings (site name, location, timezone, coordinates)
- Template directory path and file path utilities

## Template Contents

- `template.config.js` — placeholder definitions and post-generation hooks
- `template/scripts/init-data.ts` — data initialization script
- `template/src/site.config.ts` — typed access to `smrt.config.js` site section (`initSiteConfig()`/`getSite()`)
- `template/src/lib/components/WeatherHeader.svelte` — local weather-bar shim (was previously imported from `@happyvertical/smrt-svelte`, but that package dropped the component before the 0.24.x baseline). The shim renders the caelus-shaped `forecast` payload; consumers should customize for their data layer if they pull a different upstream.

## Key Patterns

- **Placeholder system**: variables (site name, location, timezone) replaced during `smrt gnode create`
- **Post-generation hooks**: run after template files are copied (e.g., init-data.ts)
- **Dependency injection**: `template/package.json` ships with empty `dependencies`/`devDependencies`; the scaffolder injects entries from `template.config.js` at generation time, so version bumps live in `template.config.js` only.
- **Generated install policy**: `template/pnpm-workspace.yaml` ships an `allowBuilds` map with `true` entries only for `esbuild`, `onnxruntime-node`, `protobufjs`, and `tesseract.js`, matching the repository's supported subset. These approvals permit those dependencies' lifecycle scripts; they do not install optional SDKs or disable build checks.
- **Optional ingestion**: `@happyvertical/caelus` and `@happyvertical/praeco` are no longer injected dependencies. Their records in `smrt.config.js` are inert configuration for publisher-supplied integrations; the reader loads JSON without importing or invoking either SDK.
- **Workflow scripts**: `workflow:caelus` and `workflow:praeco` remain explicit placeholders that print a diagnostic and exit 1. To implement an SDK-importing custom shim, first document and explicitly install the SDK through its supported authenticated GitHub Packages distribution; do not assume the scoped SDK resolves from public npm. Then add a local `template/src/workflows/<name>.ts` shim (or a script in the generated project) and point the workflow command at it. The SDKs are currently library-only with no CLI `bin`; an `npx` replacement also requires an actual upstream CLI and the appropriate authenticated distribution setup.

## Runtime Dependencies

Template projects use: `smrt-content`, `smrt-events`, `smrt-places`, `smrt-profiles`, `smrt-ui`.
