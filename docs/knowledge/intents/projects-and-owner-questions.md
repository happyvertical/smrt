---
type: Capability
title: "Projects, work-item claims, and owner attention questions"
description: "Reach for smrt-projects and smrt-attention for project boards, fenced work-item claims, governance decisions, and owner waiting/question queues."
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
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/projects/package.json
    path: packages/projects/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/projects/package.json (WorkItemClaim, ./questions, ProjectQuestionsService)"
---

# Projects, work-item claims, and owner attention questions

# Entry point

Use `@happyvertical/smrt-projects` (`ProjectBoard`, `WorkItemClaim`, `WorkItemAssignment`, `DevelopmentRequest`; recipe `projects.tracker`) or its narrow `@happyvertical/smrt-projects/questions` subpath (`ProjectQuestion`, `ProjectWaitingItem`, `ProjectDecision`, `ProjectQuestionsService`; recipe `projects.questions`) surfaced through `@happyvertical/smrt-attention` (`listAttentionItems`).

# Why not hand-roll it

`WorkItemClaim` enforces lease-fenced agent/operator assignment, and `ProjectQuestionsService` isolates raiser-scoped agent question tools from revision-checked human owner decisions.[^s1]

# Component pages

- [smrt-projects](/components/smrt-projects.md)
- [smrt-attention](/components/smrt-attention.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(work_item_claims|project_questions)\b`

[^s1]: `packages/projects/package.json` at `4ef80ca31e`: packages/projects/package.json (WorkItemClaim, ./questions, ProjectQuestionsService).
