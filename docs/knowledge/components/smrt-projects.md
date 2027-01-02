---
type: "Component"
title: "@happyvertical/smrt-projects"
description: "Provider-agnostic project management models (Issues, PRs, Repositories, Projects) for smrt framework"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T21:35:47Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:d4748182791bc241b2f58b3b4943552f75f6e25267a7162feb34922c0c4d03b9"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/projects/package.json"
    title: "@happyvertical/smrt-projects package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/projects/AGENTS.md"
    title: "@happyvertical/smrt-projects packages/projects/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/projects/PROJECT_TYPES.md"
    title: "@happyvertical/smrt-projects packages/projects/PROJECT_TYPES.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/projects/README.md"
    title: "@happyvertical/smrt-projects packages/projects/README.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/projects/WORK_ITEMS_MIGRATION.md"
    title: "@happyvertical/smrt-projects packages/projects/WORK_ITEMS_MIGRATION.md"
---

# @happyvertical/smrt-projects

## Package

- Directory: `packages/projects`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/projects/AGENTS.md`
- `packages/projects/PROJECT_TYPES.md`
- `packages/projects/README.md`
- `packages/projects/WORK_ITEMS_MIGRATION.md`

## Framework dependencies

- [smrt-attention](/components/smrt-attention.md)
- [smrt-cli](/components/smrt-cli.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-prompts](/components/smrt-prompts.md)
- [smrt-subscriptions](/components/smrt-subscriptions.md)
- [smrt-svelte](/components/smrt-svelte.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-timesheets](/components/smrt-timesheets.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-ui](/components/smrt-ui.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/ai`
- `@happyvertical/logger`
- `@happyvertical/projects`
- `@happyvertical/repos`
- `@happyvertical/sql`
- `@happyvertical/utils`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./playground`
- `./project-types`
- `./questions`
- `./questions/cli`
- `./questions/manifest.json`
- `./questions/operations`
- `./smrt-knowledge.json`
- `./svelte`
- `./svelte/questions`
- `./svelte/work-items`
- `./ui`
- `./work-items/cli`
- `./work-items/operations`

## Models

- `AssistanceRequest` (collection `assistancerequests`, extends `SmrtObject`)
- `AssistanceRequestCollection` (collection `assistancerequests`, extends `SmrtCollection`)
- `AssistanceRequestEvent` (collection `assistancerequestevents`, extends `SmrtObject`)
- `AssistanceRequestEventCollection` (collection `assistancerequestevents`, extends `SmrtCollection`)
- `Comment` (collection `comments`, extends `SmrtObject`)
- `CommentCollection` (collection `comments`, extends `SmrtCollection`)
- `DevelopmentRequest` (collection `developmentrequests`, extends `SmrtObject`)
- `DevelopmentRequestCollection` (collection `developmentrequests`, extends `SmrtCollection`)
- `DevelopmentRequestHistory` (collection `developmentrequesthistories`, extends `SmrtObject`)
- `DevelopmentRequestHistoryCollection` (collection `developmentrequesthistories`, extends `SmrtCollection`)
- `DevelopmentRequestWorkLink` (collection `developmentrequestworklinks`, extends `SmrtObject`)
- `DevelopmentRequestWorkLinkCollection` (collection `developmentrequestworklinks`, extends `SmrtCollection`)
- `Label` (collection `labels`, extends `SmrtObject`)
- `Lane` (collection `lanes`, extends `SmrtObject`)
- `LaneCollection` (collection `lanes`, extends `SmrtCollection`)
- `PreviewApproval` (collection `previewapprovals`, extends `SmrtObject`)
- `PreviewApprovalCollection` (collection `previewapprovals`, extends `SmrtCollection`)
- `Project` (collection `projects`, extends `SmrtHierarchical`)
- `ProjectBoard` (collection `projectboards`, extends `SmrtObject`)
- `ProjectBoardCollection` (collection `projectboards`, extends `SmrtCollection`)
- `ProjectCollection` (collection `projects`, extends `SmrtCollection`)
- `ProjectDecision` (collection `projectdecisions`, extends `SmrtPolymorphicAssociation`)
- `ProjectDecisionCollection` (collection `projectdecisions`, extends `SmrtCollection`)
- `ProjectDeliveryEvent` (collection `projectdeliveryevents`, extends `SmrtObject`)
- `ProjectDeliveryEventCollection` (collection `projectdeliveryevents`, extends `SmrtCollection`)
- `ProjectGovernanceEvent` (collection `projectgovernanceevents`, extends `SmrtPolymorphicAssociation`)
- `ProjectGovernanceEventCollection` (collection `projectgovernanceevents`, extends `SmrtCollection`)
- `ProjectIntegration` (collection `projectintegrations`, extends `SmrtObject`)
- `ProjectIntegrationAudit` (collection `projectintegrationaudits`, extends `SmrtObject`)
- `ProjectIntegrationAuditCollection` (collection `projectintegrationaudits`, extends `SmrtCollection`)
- `ProjectIntegrationCollection` (collection `projectintegrations`, extends `SmrtCollection`)
- `ProjectQuestion` (collection `projectquestions`, extends `SmrtPolymorphicAssociation`)
- `ProjectQuestionCollection` (collection `projectquestions`, extends `SmrtCollection`)
- `ProjectQuestionEffect` (collection `projectquestioneffects`, extends `SmrtObject`)
- `ProjectQuestionEffectCollection` (collection `projectquestioneffects`, extends `SmrtCollection`)
- `ProjectRepository` (collection `projectrepositories`, extends `SmrtObject`)
- `ProjectRepositoryCollection` (collection `projectrepositories`, extends `SmrtJunction`)
- `ProjectSpecification` (collection `projectspecifications`, extends `SmrtPolymorphicAssociation`)
- `ProjectSpecificationCollection` (collection `projectspecifications`, extends `SmrtCollection`)
- `ProjectTaskOutcome` (collection `projecttaskoutcomes`, extends `SmrtObject`)
- `ProjectTaskOutcomeCollection` (collection `projecttaskoutcomes`, extends `SmrtCollection`)
- `ProjectWaitingItem` (collection `projectwaitingitems`, extends `SmrtObject`)
- `ProjectWaitingItemCollection` (collection `projectwaitingitems`, extends `SmrtCollection`)
- `PullRequest` (collection `pullrequests`, extends `RepositoryDiscussion`)
- `PullRequestCollection` (collection `pullrequests`, extends `SmrtCollection`)
- `Repository` (collection `repositories`, extends `SmrtObject`)
- `RepositoryCollection` (collection `repositories`, extends `SmrtCollection`)
- `RepositoryDiscussion` (collection `repositorydiscussions`, extends `SmrtObject`)
- `WorkItem` (collection `issues`, extends `RepositoryDiscussion`)
- `WorkItemAssignment` (collection `workitemassignments`, extends `SmrtObject`)
- `WorkItemAssignmentCollection` (collection `workitemassignments`, extends `SmrtCollection`)
- `WorkItemClaim` (collection `workitemclaims`, extends `SmrtObject`)
- `WorkItemClaimCollection` (collection `workitemclaims`, extends `SmrtCollection`)
- `WorkItemCollection` (collection `issues`, extends `SmrtCollection`)
- `WorkItemEvent` (collection `workitemevents`, extends `SmrtObject`)
- `WorkItemEventCollection` (collection `workitemevents`, extends `SmrtCollection`)
- `WorkItemKeySettings` (collection `workitemkeysettingses`, extends `SmrtObject`)
- `WorkItemKeySettingsCollection` (collection `workitemkeysettingses`, extends `SmrtCollection`)
- `WorkItemOrigin` (collection `workitemorigins`, extends `SmrtObject`)
- `WorkItemOriginCollection` (collection `workitemorigins`, extends `SmrtCollection`)
- `WorkItemRequest` (collection `workitemrequests`, extends `SmrtObject`)
- `WorkItemRequestCollection` (collection `workitemrequests`, extends `SmrtCollection`)
- `WorkItemType` (collection `workitemtypes`, extends `SmrtObject`)
- `WorkItemTypeCollection` (collection `workitemtypes`, extends `SmrtCollection`)
- `WorkItemWatch` (collection `workitemwatches`, extends `SmrtObject`)
- `WorkItemWatchCollection` (collection `workitemwatches`, extends `SmrtCollection`)
- `WorkItemWorkflowDefault` (collection `workitemworkflowdefaults`, extends `SmrtObject`)
- `WorkItemWorkflowDefaultCollection` (collection `workitemworkflowdefaults`, extends `SmrtCollection`)
- `WorkItemWorkflowPlacement` (collection `workitemworkflowplacements`, extends `SmrtObject`)
- `WorkItemWorkflowPlacementCollection` (collection `workitemworkflowplacements`, extends `SmrtCollection`)
- `Workflow` (collection `workflows`, extends `SmrtObject`)
- `WorkflowCollection` (collection `workflows`, extends `SmrtCollection`)

## MCP tools

- `comment_get`: get on `@happyvertical/smrt-projects:Comment`
- `comment_list`: list on `@happyvertical/smrt-projects:Comment`
- `label_create`: create on `@happyvertical/smrt-projects:Label`
- `label_get`: get on `@happyvertical/smrt-projects:Label`
- `label_list`: list on `@happyvertical/smrt-projects:Label`
- `project_additem`: addItem on `@happyvertical/smrt-projects:Project`
- `project_get`: get on `@happyvertical/smrt-projects:Project`
- `project_list`: list on `@happyvertical/smrt-projects:Project`
- `project_sync`: sync on `@happyvertical/smrt-projects:Project`
- `project_updateitemstatus`: updateItemStatus on `@happyvertical/smrt-projects:Project`
- `projectintegration_get`: get on `@happyvertical/smrt-projects:ProjectIntegration`
- `projectintegration_list`: list on `@happyvertical/smrt-projects:ProjectIntegration`
- `pullrequest_get`: get on `@happyvertical/smrt-projects:PullRequest`
- `pullrequest_list`: list on `@happyvertical/smrt-projects:PullRequest`
- `pullrequest_merge`: merge on `@happyvertical/smrt-projects:PullRequest`
- `pullrequest_summarize`: summarize on `@happyvertical/smrt-projects:PullRequest`
- `pullrequest_sync`: sync on `@happyvertical/smrt-projects:PullRequest`
- `repository_get`: get on `@happyvertical/smrt-projects:Repository`
- `repository_list`: list on `@happyvertical/smrt-projects:Repository`
- `repository_sync`: sync on `@happyvertical/smrt-projects:Repository`
- `workitem_get`: get on `@happyvertical/smrt-projects:WorkItem`
- `workitem_incorporatefeedback`: incorporateFeedback on `@happyvertical/smrt-projects:WorkItem`
- `workitem_list`: list on `@happyvertical/smrt-projects:WorkItem`
- `workitem_sync`: sync on `@happyvertical/smrt-projects:WorkItem`
