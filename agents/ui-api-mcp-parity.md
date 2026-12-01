# UI, API and MCP parity

Anything a user can do in a UI must also be possible through the REST API and
MCP. A UI action with no API and MCP equivalent is a defect (#5811).

- New UI work is not done until the API route and MCP tool exist.
- UI code calls the surfaces smrt generates from `@smrt()` objects.
- A hand-written UI-only server action or form handler is the exception and
  needs a matching API route and MCP tool.
- UI, API and MCP apply the same permission checks
  (`assertOperationPermission()`).

Reference: [docs/ui-surfaces.md](../docs/ui-surfaces.md). The automated check is
tracked in #5812.
