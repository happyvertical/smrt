# SMRT Static JSON Site

<!-- smrt:agents:begin -->
## smrt framework

- Framework reference: `.agents/smrt-framework.md`
- Intent index: `.agents/smrt-knowledge/intents/index.md`
- Data shape rules (what smrt requires of a field, how to harden a smrt class in this app): the "Data shape rules" section of the framework reference.
- Before adding infrastructure, utility or integration code, read the intent index.
- Keep product composition, policy and SDKs in the app repository. Explain why the app or its SDK cannot own a capability before proposing it upstream. Cookbooks are design-time inputs only.
- [Start here for SMRT app work](https://github.com/happyvertical/smrt/blob/main/agents/start-app.md) for new apps and UI rebuilds. For ordinary edits, follow the app’s local guidance.
- Refresh this block and the references: `smrt docs:agents`.
- Check for duplicated capability: `smrt-dev-mcp review --directory . --format summary`.
- Who may do what: `can(person, permission, tenant, { db })`; who runs this installation: `isInstallationOwner(person, { db })`, both from `@happyvertical/smrt-users`. Never decide by owner count, email, role name or `NODE_ENV`.

_Generated; edit outside the markers only. Text between them is replaced on refresh._
<!-- smrt:agents:end -->

This project uses SMRT configuration and generated local data for a static site.
If SMRT objects are added, enable the SMRT Vite plugin so local knowledge
artifacts are generated in `.smrt/smrt-knowledge.json`.

## Agent Workflow

- Treat `AGENTS.md` as the canonical project guidance file.
- Keep `CLAUDE.md` as the one-line `@AGENTS.md` shim.
- Use `smrt knowledge:architecture-context --format markdown` or the
  `build-domain-architecture-context` MCP tool when adding SMRT packages.
- Use `knowledge: { tags, summary, risks }` on domain objects that need
  package-specific review guidance.

## UI, API and MCP parity

- Anything a user can do in this site's UI must also be possible through the
  API and MCP; a UI action without both is a defect. If SMRT objects are added,
  UI code calls the surfaces generated from them, and any hand-written UI-only
  handler needs a matching API route and MCP tool with the same permission
  checks.

## Safety

- Do not expose `/__smrt/knowledge` HTTP routes in production without explicit
  admin auth.
- Keep generated data and `.smrt` artifacts out of source control unless the
  project intentionally publishes a package artifact.
