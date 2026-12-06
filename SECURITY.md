# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub Private Vulnerability
Reporting: <https://github.com/happyvertical/smrt/security/advisories/new>.

Please do not open a public issue, discussion or pull request for a
vulnerability, and do not post exploit details publicly before a fix ships.

Include:

- the affected package and version (`@happyvertical/smrt-*`),
- what an attacker can do, and under what conditions (tenancy, auth, adapter),
- a minimal reproduction or proof of concept,
- any suggested fix.

## What happens next

Reports are handled on a best-effort basis by the maintainers. There is no
response-time or fix-time promise. In practice:

1. The report is acknowledged and reproduced.
2. A fix is prepared privately in a GitHub security advisory.
3. The fix ships in a normal release and the advisory is published, crediting
   the reporter unless they ask not to be named.

## Supported versions

s-m-r-t is pre-1.0 and releases frequently. Only the latest released version
of each package receives security fixes. Upgrade to the latest release to
pick up a fix; see [Versioning and stability](docs/content/stability.md).

## Scope

In scope: code in this repository and the packages published from it,
including the tenant-isolation, authentication, authorization, REST, CLI and
MCP surfaces generated from `@smrt()` models.

Out of scope: vulnerabilities in third-party dependencies with no s-m-r-t
specific exposure (report those upstream), applications built on s-m-r-t,
and denial of service through unreasonable resource use.

## Dependency advisories

Dependency advisories are tracked with `pnpm audit:policy`; every ignored
advisory has a record in `audit-policy.json`.
