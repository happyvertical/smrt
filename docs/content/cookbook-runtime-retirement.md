# Migrating from runtime Cookbook hosting

The framework no longer publishes `@happyvertical/smrt-app-shell`, the Core
`./app-models` editor or the `./cookbook/tools` server adapter. Generated MCP
servers no longer install or dispatch Cookbook and app-editor tools.

- Plan with Kitchen or Planner. Use `smrt cookbook validate` and
  `smrt cookbook apply` during development. The
  [source migration guide](https://github.com/happyvertical/smrt/blob/main/packages/cli/agents/cookbook-apply.md#move-an-existing-hosted-app-to-source)
  describes how to move a hosted Cookbook to application-owned source.
- Replace `cookbookExposure` with a qualified model list in `consumer.routes`
  in `smrt.config.ts`, or pass that list to `smrt({ expose })`. Use `[]` when
  the app offers no consumed-package REST models. Regenerate and rebuild the
  app's REST and MCP outputs before deploying.
- Applications that customize models at runtime own the editor, approval,
  definition history, and migration policy. Core still provides
  `registerRuntimeModel`, migration APIs, and `setRuntimeExposureGate` for an
  application-owned request policy. Generated model operations still enforce
  their declared permissions and tenant scope.
- The generic CLI no longer moves builder data. Use the owning application to
  export, import, and validate it. For vault restore, the application supplies
  its own `CandidateRules.verifyAdditionalData` callback for builder data,
  alongside the application database check in `CandidateRules.verify`.
  Historical journals and their
  list tables are preserved. `smrt cookbook status` and `export` can read
  older persisted definitions for migration.

## Existing App Shell databases

Back up the original database and stop legacy writers before migrating.
Framework upgrades preserve the existing `apps`, `app_versions`, `app_drafts`,
`app_draft_versions`, `approvals`, `assistant_threads` and `assistant_messages`
tables for the operator. A fresh framework install creates none of them.
Keep the original database until you verify the data in the owning application.
The framework does not copy these records into another application.
