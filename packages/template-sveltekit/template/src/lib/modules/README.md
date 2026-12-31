# Graduation-Ready Domain Modules

Organize application domain features under `src/lib/modules/<domain>/` so each
module can later be extracted into a standalone `@happyvertical/smrt-*` package
without rewriting business logic or boundary contracts.

## Recommended Module Layout

```text
src/lib/modules/<domain>/
├── models/       # @smrt() classes and SmrtCollection subclasses
├── services/     # Domain workflows and runtime-agnostic business logic
├── recipes.ts    # Optional AI / automation recipe definitions
├── svelte/       # Svelte 5 components for this domain
├── __tests__/    # Co-located unit and isolated-DB tests
└── index.ts      # Public module barrel
```

## Boundary Rules

1. **Zero SvelteKit virtual imports in `models/` and `services/`**:
   Files under `models/` and `services/` must have zero `$app/*` or `$env/*`
   imports so workers, CLI commands, and MCP tools can load them outside
   SvelteKit.
2. **Cross-package references**:
   Use `@crossPackageRef('@happyvertical/smrt-pkg:Class')` across package
   boundaries rather than duplicating foreign schemas or importing internal
   tables directly.
3. **Register models via `src/lib/objects/index.ts`**:
   Re-export every `@smrt()` model and `SmrtCollection` from
   `src/lib/objects/index.ts` so `smrt()` exposes REST, CLI, MCP, and WebMCP
   surfaces consistently.
4. **CI readiness check**:
   Run `pnpm exec smrt doctor --check` in CI alongside `pnpm lint`,
   `pnpm format-check`, `pnpm typecheck`, and `pnpm test`.
