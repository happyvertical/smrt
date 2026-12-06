# Creative brief and claims guardrails

Zero paid spend. Any paid micro-test is only a proposal and needs the owner's
explicit say-so for that instance.

## Who it is for

TypeScript developers and small teams building internal tools, vertical AI
agents and multi-tenant products who are tired of re-implementing the same
domain model as schema, API, CLI and agent tools.

**Not for:** teams that want a no-code builder, a hosted service, or a
stable 1.0 API today; non-TypeScript stacks.

## Hook

Before: the same business object is written four times (database schema, API
handlers, CLI, agent tool definitions) and they drift apart.
After: write it once with `@smrt()`; the rest is generated from it, with
exposure you control.

## Proof-backed angles

1. **One model, many surfaces.** Evidence: README diagram and quick start.
2. **Agents get the same rules as people.** Evidence: MCP generation and the
   allowlist exposure model in the README.
3. **Tenant isolation is a framework rule.** Evidence: cross-package
   invariants in `AGENTS.md`, the compartmentalization guide.
4. **Same schema on SQLite, PostgreSQL, DuckDB.** Evidence: adapter support in
   the README and deployment guide.
5. **Open source and in daily use by its maintainers.** Evidence: MIT license;
   the maintainers' own products are built on it.

## Top objections

- *"Is it production ready?"* Pre-1.0, breaking changes land in minor
  releases and are documented; pin exact versions. See the stability page.
- *"What if I outgrow the generated API?"* Exposure is declared per model and
  you can hand-write what you need alongside generated pieces.
- *"Who supports it?"* Community, best-effort, no SLA. See SUPPORT.md.

## Allowed and off-limits claims

Allowed: anything verifiable in the repository or a release: features that ship,
supported databases, license, package list, test and release facts.
Off-limits: benchmark or speed numbers without a reproducible script,
"production-proven" with named customers unless permissioned, "stable",
"enterprise-grade", savings claims, uptime or response-time promises, anything
implying a support SLA or paid plan.

## Approved CTAs, URLs and UTMs

| CTA | URL |
| --- | --- |
| Get started | `https://smrt.happyvertical.com/docs/getting-started?utm_source={source}&utm_medium={medium}&utm_campaign={campaignKey}` |
| Star on GitHub | `https://github.com/happyvertical/smrt` |
| Ask a question | `https://github.com/happyvertical/smrt/discussions` |

UTM convention: `utm_campaign=<campaignKey>` using the standard campaign set
(`smrt-launch`, `smrt-social`, `smrt-educational`, `smrt-lifecycle`,
`smrt-house`, `smrt-test`); `utm_source` is the network or channel,
`utm_medium` is `social`, `email`, `house` or `docs`.
