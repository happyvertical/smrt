---
name: smrt-catalog
description: Use BEFORE writing infrastructure, utility, integration, or vertical domain code in a project that depends on @happyvertical smrt packages. Fires on requests for scheduled or background jobs and retries ("add a nightly cleanup job"), sending email or notifications ("send the customer a receipt email"), file or object storage and uploads ("upload the logo to storage"), tenancy ("make this tenant-aware"), money and price fields ("add a price field"), plus approvals, audit trails, permissions, search, caching, webhooks, document generation, and business domains (commerce, bookings, events, manufacturing, timesheets, HR, education, support, projects, inventory, sales, ledgers). Routes to the smrt knowledge catalog so an upstream package is reused or mounted instead of hand-rolled. Stay silent for ordinary feature work inside an existing @smrt() object (editing its fields, methods, validation, UI, or tests) that needs no new plumbing.
---

# SMRT Catalog

Fire before writing infrastructure, utility, integration, or new domain module
code in a project that depends on `@happyvertical/smrt-*` packages. The catalog
identifies whether an installed or available upstream package already owns the
capability.

Apply [ADR 0007](https://github.com/happyvertical/smrt/blob/main/docs/adr/0007-framework-and-application-boundaries.md)
before recommending a package. One platform shell hosts one app. The app
owns composition, policy, UI and platform overrides. Cookbooks end at
generation. Never recommend the legacy builder or live cookbook host as
the default way to create an app.

## Workflow

1. Read `.agents/smrt-knowledge/intents/index.md` (written by `smrt docs:agents`,
   covering both `installed` packages and `available via @happyvertical/<pkg>`
   uninstalled upstream packages), and run `find-capability` (`smrt-dev-mcp`) or
   `smrt knowledge:find "<query>"` when searching across models, services,
   recipes, UI slots, CLI commands, MCP tools, and intents.
2. Read the matching intent page, plus the component page of its home package
   (`.agents/smrt-knowledge/components/<package>.md` when installed). If the
   owning `@happyvertical/smrt-<pkg>` package is not installed yet, propose
   mounting it via `smrt add @happyvertical/smrt-<pkg>` instead of reimplementing
   it locally.
3. Before writing code, tell the user: the smrt package, its install status, the
   entry point, and why it fits (or what is missing). Wait for objection only if
   the proposal changes the requested design.
4. Implement with that entry point. Do not reimplement what the page names.
5. Bundle missing, or no intent row matches: say so, then call `smrt-dev-mcp`
   `find-capability` and `build-context` (and `check-knowledge-freshness` when
   available) and continue from its output. If `check-knowledge-freshness`
   reports the bundle stale, say so and suggest rerunning `smrt docs:agents`.

## Downstream module placement (`src/lib/modules/<domain>/`)

- **Product features** can stay in the application or its SDK even when
  reused by other apps. Follow the app's conventions. One option is
  `src/lib/modules/<domain>/` with
  `models/`, `services/` (pure domain logic with zero `$app/*` or `$env/*`
  imports), optional `recipes.ts`, `svelte/`, `__tests__/`, and a single
  `index.ts` barrel re-exported from `src/lib/objects/index.ts`. Reuse alone never qualifies a module
  for SMRT.
- **Upstream model tightening or customization** uses a same-name subclass
  (`@smrt({ replaceParent: true })` under `src/lib/objects/overrides/` or
  `harden-smrt-class`), never a forked copy of the upstream package.

## AI work

A request to add a model call, a prompt or a multi-step AI workflow, or to
explain runs, evaluations, tiers or budgets, goes to the `smrt-ai-work` skill
(`get-agent-skill`), not to a provider SDK.

## Who may do this

Never write an "is this person an admin?" check. `@happyvertical/smrt-users`
answers both forms from live rows:

```ts
if (!(await can(user, 'invoices.approve', tenant, { db }))) error(403);
if (!(await isInstallationOwner(user, { db }))) error(403); // whole installation
```

Do not decide by the number of owners, the first owner, an email list, a role
name, a role-to-permission table, or `NODE_ENV`. The first installation owner is
granted with `smrt users:grant-installation-owner`, never over HTTP or MCP.

## When an existing upstream package lacks the behaviour

Keep product-specific behavior downstream. Before proposing a framework
change, explain why the app or its SDK cannot own the missing contract.
Only for a gap in an existing framework responsibility, follow these steps.

1. Draft an issue for `happyvertical/smrt` that cites the intent page and the
   component page, states the missing behaviour, and the use case. Show the
   draft to the user; file it only with their approval.
2. Isolate the smallest local adapter inside `src/lib/modules/<domain>/`, marked
   temporary with a comment that links the issue
   (`// TEMPORARY: replace with <package> once <issue URL> ships`).
3. Do not silently reimplement the package.

## Not for

- Editing fields, methods, validation, UI, or tests of an existing `@smrt()`
  object when no new infrastructure is involved.
- Projects that do not depend on smrt packages.
