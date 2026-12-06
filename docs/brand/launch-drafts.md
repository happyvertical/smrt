# Launch announcement drafts

Drafts only; nothing here is posted. Posting goes through Garrula in Work
after the owner approves. Link with the UTMs in the [brief](creative-brief.md).

## Subscribe path (no newsletter form)

Follow releases with GitHub: Watch the repository, then choose Custom and tick
Releases, or follow the Announcements category in
[Discussions](https://github.com/happyvertical/smrt/discussions). The
[CHANGELOG](../../CHANGELOG.md) and release notes list every change.

## X / social post

s-m-r-t is an MIT-licensed TypeScript framework: write a business object once
with `@smrt()` and get the database, REST API, CLI and MCP tools for it, with
tenant isolation and explicit exposure rules. Pre-1.0, open source, in daily
use by its maintainers. [link]

## LinkedIn post

Most operational software writes the same domain model four times: schema, API,
CLI, and now agent tools. s-m-r-t is an open-source TypeScript framework that
generates all four from one decorated class, and lets you decide exactly what
each surface exposes. It runs on SQLite, PostgreSQL and DuckDB and enforces
tenant isolation in the framework. It is pre-1.0 and moving fast; we use it
ourselves. Docs and quick start: [link]

## Show HN / forum title and body

Title: Show HN: s-m-r-t, define a business object once, get DB, REST, CLI and MCP tools
Body: What it is, a 10-line example, the exposure allowlist model, what is
not ready (pre-1.0, breaking changes in minors), license, link to the quick
start and Discussions.

## Email (release announcement to watchers)

Subject: s-m-r-t is open for feedback
Body: three sentences on what it is, one runnable snippet, how to get help
(Discussions, no SLA), how to follow releases, thanks.

## Long-form article outline

1. The four-times problem (schema, API, CLI, agent tools).
2. One `@smrt()` class, end to end, with real output.
3. Exposure as an allowlist: why a model is not writable just because it exists.
4. Tenancy and schema discipline: what the framework refuses to do for you.
5. Honest status: pre-1.0, what breaks, how upgrades work.
6. Try it and tell us what confused you.
