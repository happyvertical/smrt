# Use cases

Five concrete things you can do with s-m-r-t today, each pointing at code in
this repository. Pre-1.0: pin versions and read the
[stability policy](../content/stability.md).

1. **Internal operations app from one model.** Define orders, customers or
   tickets as `@smrt()` classes and get persistence plus a REST API and CLI
   without hand-writing them. Start at the
   [quick start](../../README.md#quick-start); domain modules to build on are
   under `packages/commerce`, `packages/sales`, `packages/support` and
   `packages/products`.
2. **Tools for AI agents from your domain model.** The same declaration exposes
   MCP tools, so an agent can read and act on your data under the exposure
   rules you set. See [agent tooling](../content/agent-tooling.md) and the
   exposure model in the root [README](../../README.md#define-once-expose-deliberately).
3. **A multi-tenant SaaS backend with isolation enforced by the framework.**
   Relationship loads preserve tenant isolation, and cross-tenant reads need an
   explicit reviewed path. See [data compartmentalization](../content/data-compartmentalization.md).
4. **Local knowledge bases and vertical agents.** Content, events and places
   modules (`packages/content`, `packages/events`, `packages/places`,
   `packages/gnode`) are the building blocks of the community sites and agents
   the project's maintainers run.
5. **One schema across SQLite, PostgreSQL and DuckDB.** Develop on SQLite, run
   on PostgreSQL, analyze on DuckDB; migrations prepare the schema and
   `smrt doctor --db` verifies it. See [deployment](../content/deployment.md).
