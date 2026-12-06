# Descriptions and voice

## One line

Define your business objects once; s-m-r-t gives you the database, REST API,
CLI, MCP tools and AI operations for them.

## 50 words

s-m-r-t is an MIT-licensed TypeScript framework for operational software and
vertical AI agents. Decorate a class with `@smrt()` and get persistence on
SQLite, PostgreSQL or DuckDB, a REST API, CLI commands and MCP tools from the
same typed model, with tenant isolation and explicit exposure rules built in.

## 150 words

s-m-r-t is a TypeScript framework for software where the hard part is keeping
data, permissions, tools and automation aligned as the domain grows. You
describe a business object once with the `@smrt()` decorator. s-m-r-t derives a
manifest and schema, persists the object on SQLite, PostgreSQL or DuckDB, and
exposes it through a REST API, CLI commands and MCP tools for agents, plus
typed clients for web and mobile.

Exposure is an allowlist: a model is not publicly writable just because it
exists. Each declaration controls its REST, CLI, MCP, AI, cache and tenancy
surface. Relationships respect tenant isolation, and the runtime verifies the
schema that migrations prepared instead of creating it.

It ships as a monorepo of more than 60 packages, including reusable domain
modules, and is MIT-licensed. It is for TypeScript teams building internal
tools, vertical agents and local knowledge bases. It is pre-1.0 and moves
quickly.

## Voice

- Plain, concrete and technical. Say what it does, then show the code.
- Lead with the developer's problem (the same model re-implemented as API, CLI,
  tool and schema), not with AI hype.
- Short sentences. No superlatives, no "revolutionary", no unverified numbers.
- Honest about stage: pre-1.0, best-effort community support, breaking changes
  happen in minor releases.
- Prefer a runnable example to an adjective.
