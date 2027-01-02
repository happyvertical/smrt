# SMRT architecture discovery

Start with [framework and application ownership](../docs/adr/0007-framework-and-application-boundaries.md).
For new or extended framework features, record the independent contract and
why the application or its SDK cannot own it. Reuse alone is insufficient.

Read the [context map](../CONTEXT-MAP.md), the generated
[component map](../docs/knowledge/components/index.md), and the
[intent map](../docs/knowledge/intents/index.md) before designing a system or
adding framework infrastructure. Use the app's own guidance, dependencies,
routes and model code for routine changes to an existing project.

For freeform design or package fit, ask `@happyvertical/smrt-dev-mcp` for
`build-context` with `task: architecture`, the project root as `rootDir`, and
the proposed work as `idea`. Use `build-package-specialist-context` with
`packageName` for package-specific detail. The equivalent architecture
command is:

```sh
smrt knowledge:architecture-context --scope project --idea "Design a custom queue and worker lease service"
```

The CLI and Dev MCP prefer matching rows in the project's exported
`.agents/smrt-knowledge` or `.claude/smrt-knowledge` intent index.
When the project index has no matching row, the lookup reads the full intent
index from the running Dev MCP release. In a framework source checkout
without packaged pages, it can use the checkout's authored index. The result
preserves the source path and digest, and identifies the packaged release
when used. Project installation evidence is reported per home package.
Check the resolved public export and verify the active principal's exposed
tools independently. A catalog row can identify a package that the project
has yet to install.

If the tools are unavailable, check the owning package's shipped `AGENTS.md`,
`package.json` exports and public declarations. Record the resolved package
version. For work in progress, record the source revision or pull request
state when describing unpublished changes. Treat a source scan, a generated
knowledge snapshot and a published package as distinct evidence.

## SDK release evidence

Dev MCP ships the [verified SDK release catalog](../packages/smrt-dev-mcp/README.md#workspace-discovery-and-coverage).
Use its package, version, and digest evidence for offline SDK discovery.
Check project installation and the active principal’s tool exposure separately.

If the installed Dev MCP release lacks the SDK catalog, cite the
[SDK ecosystem manifest at a pinned revision](https://github.com/happyvertical/sdk/blob/f165b55e/ecosystem-manifest.json)
and the matching package's public exports, declarations or shipped
`AGENT.md` from its exact released tarball. Verify the manifest revision
against the release being cited. For example, the
[`@happyvertical/spreadsheets@0.124.1` tarball](https://registry.npmjs.org/@happyvertical/spreadsheets/-/spreadsheets-0.124.1.tgz)
contains the package manifest and `AGENT.md` for its XLSX adapter.

While preparing discovery evidence, cache the versioned manifest and tarball
with their source revision and digest. Downstream queries can use those
immutable inputs offline. Mark each candidate whose export is unverified
as unchecked. Coverage remains incomplete for releases without the catalog,
and an omitted candidate remains unknown.

To reproduce the offline fallback, run the architecture command from a
project without `@happyvertical/smrt-spreadsheets` or an exported workbook
row. Ask how to import an XLSX workbook and capture proof. The result should
show `@happyvertical/smrt-spreadsheets/import`, `runImport`, package status
`not-installed`, and exposure status `unchecked`.

Choose [Kitchen](../plugins/smrt-kitchen/README.md) for explicit recipe
composition, Cookbook planning, or scaffolding from recipes.
