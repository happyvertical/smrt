---
id: core-data
title: Core models, tenancy, fields and storage
sidebar_label: Core model & storage
---

# Core models, tenancy, fields and storage

> **Readiness**: **`Stable`** (`smrt-core`, `smrt-types`, `smrt-config`, `smrt-scanner`, `smrt-tenancy`, `smrt-users`, `smrt-secrets`, `smrt-vitest`) · **`Preview`** (`smrt-fields`, `smrt-features`)

Write one TypeScript model extending `SmrtObject` and deploy safely from in-process SQLite, DuckDB, or PGlite to multi-tenant PostgreSQL.

## Problems this domain eliminates

- **Hand-syncing schemas and validators across layers**: `@happyvertical/smrt-scanner` compiles manifest metadata with OXC without executing application code.
- **Forgotten tenant predicates and coupled monolith tables**: `@happyvertical/smrt-tenancy` propagates tenant context via `AsyncLocalStorage` and PostgreSQL RLS, while `@crossPackageRef` decouples optional modules.
- **Unexpected runtime DDL in production**: Runtime initialization verifies table existence and the migration fingerprint; `smrt db:generate` and `smrt db:migrate` own schema changes.

## Architecture & key surfaces

### Typed models, STI & portable relationships

- `SmrtObject` and `SmrtCollection` (`@happyvertical/smrt-core`): `@smrt()` allowlists control REST, CLI, MCP, AI, and tenancy exposure. Numeric defaults define schema types (`= 0` integer, `= 0.0` decimal), and `transformJSON()` extends serialization cleanly.
- **Single Table Inheritance**: STI discriminators are package-qualified (`@scope/pkg:Class`) so subclasses across modules share tables without name collisions.
- **Relationships**: `@foreignKey(Target)` within a package, `@crossPackageRef('@happyvertical/smrt-users:User')` across package boundaries, `SmrtJunction` / `SmrtJunctionBase`, `SmrtHierarchical` (`parentId` trees), and `SmrtPolymorphicAssociation`.

### Multi-tenancy, users & RBAC

- `enableTenancy()`, `@TenantScoped`, `@tenantId`, and `withTenant()` isolate tenant reads and writes automatically.
- PostgreSQL row-level security (`createSessionHandler` in `@happyvertical/smrt-users`) pairs with explicit, reviewed `allowCrossTenant` paths when cross-tenant queries are intentionally needed.

### Field policies, secrets, config & feature flags

- **`@happyvertical/smrt-fields` (`Preview`)**: Layered organization and user overrides for form defaults, labels, help text, field order, visibility, and locks (`FieldUsageCounter`).
- **`@happyvertical/smrt-secrets` (`Stable`)**: Per-tenant envelope encryption (`SMRT_SECRET_MASTER_KEY` or `masterKeyProvider` -> tenant data key -> encrypted secret) with rotation and audit.
- **`@happyvertical/smrt-config` (`Stable`) & `@happyvertical/smrt-features` (`Preview`)**: Typed configuration loading/redaction and code-first feature flags with `KillSwitchService`.

### Local-to-Postgres storage, migrations & testing

- **`@happyvertical/smrt-vitest` (`Stable`)**: Manifest-aware Vitest isolation on SQLite, DuckDB, or PGlite.
- **`@happyvertical/smrt-cli` (`Stable`)**: `smrt db:generate`, `smrt db:migrate`, `smrt db:diff`, `smrt db:status --parity`, and `smrt doctor --db`.

## Verified example

```typescript
import { SmrtObject, crossPackageRef, foreignKey, smrt } from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';

@TenantScoped()
@smrt({ api: { include: ['list', 'get', 'create'] }, cli: true })
export class ProjectNote extends SmrtObject {
  @tenantId()
  tenantId = '';

  @crossPackageRef('@happyvertical/smrt-users:User')
  authorId = '';

  title = '';
  priority = 0; // integer schema column
  budget = 0.0; // decimal schema column
}
```

## Boundaries & caveats

- PostgreSQL and DuckDB integers materialize as `BIGINT`, and hydrated values must remain JavaScript-safe integers.
- Runtime never executes application `CREATE TABLE` or `ALTER TABLE` statements—run `smrt db:migrate` before booting the app.
- Individual packages document adapter limits where applicable (for example, `smrt-reactions` refuses DuckDB).

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-core`](../packages/core.md) | `Stable` | `SmrtObject`, collections, STI, migrations, generators |
| [`@happyvertical/smrt-types`](../packages/types.md) | `Stable` | Shared framework types and enums |
| [`@happyvertical/smrt-scanner`](../packages/scanner.md) | `Stable` | OXC-based static TypeScript metadata scanner |
| [`@happyvertical/smrt-tenancy`](../packages/tenancy.md) | `Stable` | `AsyncLocalStorage` tenant context and interceptors |
| [`@happyvertical/smrt-users`](../packages/users.md) | `Stable` | Users, tenants, sessions, RBAC, permissions, RLS |
| [`@happyvertical/smrt-secrets`](../packages/secrets.md) | `Stable` | Per-tenant envelope encryption, rotation, audit |
| [`@happyvertical/smrt-config`](../packages/config.md) | `Stable` | Configuration loading, redaction, static export |
| [`@happyvertical/smrt-vitest`](../packages/vitest.md) | `Stable` | Manifest-aware Vitest DB isolation |
| [`@happyvertical/smrt-fields`](../packages/fields.md) | `Preview` | Layered field policy store and form surfaces |
| [`@happyvertical/smrt-features`](../packages/features.md) | `Preview` | Code-first feature flags and tenant overrides |

## Next steps

- Read [core architecture](../architecture/core-architecture.md) and [data shape rules](../data-shape-rules.md).
- Review [postgres permissions](../postgres-permissions.md) and [data compartmentalization](../data-compartmentalization.md).
