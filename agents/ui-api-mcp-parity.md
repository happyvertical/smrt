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

## Deliberate UI-only actions

Some UI actions are intentionally not on MCP. Each needs a human decision that
a model-driven caller must never make for the owner.

- **Managed local model** (app-shell Settings, Assistant): `managed_model_status`
  (read-only: model, download size, readiness, selection, reason code) and
  `managed_model_propose` (points the owner to the chooser, changes nothing) are
  the MCP surface. Downloading, accepting the model license and using/switching
  the engine are UI-only: they run through the same-origin REST POST with a
  one-time offer bound to what the owner was shown, and `invariants.test.ts`
  pins that no MCP tool, `/mcp` route or assistant tool reaches `install`,
  `acknowledgeLicense`, `activate`, `cancel`, `reserveDownload` or
  `select`. Cancel is also left out: it needs that offer, and a caller could abort the owner's download.
  Same rule as `approval_decide` (`NON_TOOL_METHODS`). `invariants.test.ts`
  derives its file set by scanning which `lib/server/` files import the desktop
  control (or the wrapper around it), so a new importer is checked without
  being listed; only the REST route and the wrapper that builds its owner
  binding are exempt, and bracket access (`control['install']`) fails too.
  `managed_model_status` is intentionally listed for assistant-scoped turns: it
  is read-only and exposes coarse reason codes only (beyond the download size,
  no memory or disk figures), so the assistant
  can explain why a model is unavailable.

- **Cookbook owner approvals** (`template-sveltekit` `/approvals`, #6405):
  resolving an owner approval is UI-only. The decision goes through the one
  existing same-origin route `POST /api/assistant/approvals/:id/decide`
  (owner session, origin checked, single-use: the status compare-and-set
  refuses a replay). The `/approvals` page also sends the `expectedRevision` it
  rendered; the host answers `409 stale_revision` and changes nothing when the
  approval no longer matches. No MCP tool or assistant tool approves, rejects
  or resolves. The one MCP read is `attention_summary`: coarse kind and count
  only, for the owner's own MCP client, never inside an assistant-bound turn.
  Titles, tools, arguments and workbook file names stay in the owner UI.
  `cookbookAttentionApprovals.test.ts` pins the tool list, the canary and the
  absence of a second `decide` caller.
