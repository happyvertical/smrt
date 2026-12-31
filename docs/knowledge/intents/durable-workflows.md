---
type: Capability
title: "Multi-step durable AI or operational workflows with checkpoints and budgets"
description: "Reach for smrt-workflows for multi-step durable runs over registered prompts, tracked AI calls, step checkpoints, fencing, owner approvals, and token/time budgets."
tags:
  - smrt
  - intent
status: draft
generated:
  by: antigravity/smrt-6629
  at: 2026-12-30T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
audience: internal
evidence_level: source-inspected
package_version: 0.81.0
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/workflows/src/index.ts
    path: packages/workflows/src/index.ts
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/workflows/src/index.ts (createWorkflowRunDriver, createWorkflowRunJobs, createRunCheckpointStore)"
---

# Multi-step durable AI or operational workflows with checkpoints and budgets

# Entry point

Use `@happyvertical/smrt-workflows` (`createWorkflowRunDriver`, `createWorkflowRunJobs`, `registerWorkflowRunHandler`, `createRunCheckpointStore`, `workflowClaimFence`) backed by [smrt-jobs](/components/smrt-jobs.md) and core `_smrt_ai_*` run records.

# Why not hand-roll it

`smrt-workflows` persists per-step checkpoints with optimistic `RunConflictError` fencing, binds child step turns to explicit token/wall-time/repair budgets, and resumes cleanly after owner approval holds or worker restarts.[^s1]

# Component pages

- [smrt-workflows](/components/smrt-workflows.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-core](/components/smrt-core.md)

# Detection signals

- `import:@temporalio/client`
- `import:inngest`
- `regex:workflow_checkpoints`

[^s1]: `packages/workflows/src/index.ts` at `4ef80ca31e`: packages/workflows/src/index.ts (createWorkflowRunDriver, createWorkflowRunJobs, createRunCheckpointStore).
