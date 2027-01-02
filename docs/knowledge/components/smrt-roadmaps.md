---
type: "Component"
title: "@happyvertical/smrt-roadmaps"
description: "Flat per-subject roadmaps: items, groups, blocked-by links, derived readiness, owner sign-off and templates for the smrt framework"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-31T01:36:48Z"
audience: "internal"
evidence_level: "source-inspected"
source_revision: "sha256:cd226a32bc350b5b184efec5c98b7fbb555763d96b4255de9fd9d6068f84be13"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/roadmaps/package.json"
    title: "@happyvertical/smrt-roadmaps package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/roadmaps/AGENTS.md"
    title: "@happyvertical/smrt-roadmaps packages/roadmaps/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/roadmaps/README.md"
    title: "@happyvertical/smrt-roadmaps packages/roadmaps/README.md"
---

# @happyvertical/smrt-roadmaps

## Package

- Directory: `packages/roadmaps`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `source-inspected`

## Documentation

- `packages/roadmaps/AGENTS.md`
- `packages/roadmaps/README.md`

## Framework dependencies

- [smrt-app-mcp](/components/smrt-app-mcp.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-scanner](/components/smrt-scanner.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-types](/components/smrt-types.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/sql`

## Exports

- `.`
- `./i18n/catalog`
- `./i18n/catalogs`
- `./manifest`
- `./manifest.json`
- `./smrt-knowledge.json`

## Models

- `RoadmapBlocker` (collection `roadmapblockers`, extends `SmrtObject`)
- `RoadmapBlockerCollection` (collection `roadmapblockers`, extends `SmrtCollection`)
- `RoadmapChange` (collection `roadmapchanges`, extends `SmrtObject`)
- `RoadmapChangeCollection` (collection `roadmapchanges`, extends `SmrtCollection`)
- `RoadmapGroup` (collection `roadmapgroups`, extends `SmrtPolymorphicAssociation`)
- `RoadmapGroupCollection` (collection `roadmapgroups`, extends `SmrtCollection`)
- `RoadmapItem` (collection `roadmapitems`, extends `SmrtPolymorphicAssociation`)
- `RoadmapItemCollection` (collection `roadmapitems`, extends `SmrtCollection`)
- `RoadmapWorkLink` (collection `roadmapworklinks`, extends `SmrtObject`)
- `RoadmapWorkLinkCollection` (collection `roadmapworklinks`, extends `SmrtCollection`)

## MCP tools

- `roadmapblocker_get`: get on `@happyvertical/smrt-roadmaps:RoadmapBlocker`
- `roadmapblocker_list`: list on `@happyvertical/smrt-roadmaps:RoadmapBlocker`
- `roadmapchange_get`: get on `@happyvertical/smrt-roadmaps:RoadmapChange`
- `roadmapchange_list`: list on `@happyvertical/smrt-roadmaps:RoadmapChange`
- `roadmapgroup_get`: get on `@happyvertical/smrt-roadmaps:RoadmapGroup`
- `roadmapgroup_list`: list on `@happyvertical/smrt-roadmaps:RoadmapGroup`
- `roadmapitem_get`: get on `@happyvertical/smrt-roadmaps:RoadmapItem`
- `roadmapitem_list`: list on `@happyvertical/smrt-roadmaps:RoadmapItem`
- `roadmapitemcollection_acceptitem`: acceptItem on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_addblocker`: addBlocker on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_addgroup`: addGroup on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_additem`: addItem on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_applytemplate`: applyTemplate on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_attachevidence`: attachEvidence on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_availabletemplates`: availableTemplates on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_blockeditems`: blockedItems on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_clearwaiting`: clearWaiting on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_confirmsignoff`: confirmSignOff on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_itemhistory`: itemHistory on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_itemsbygroup`: itemsByGroup on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_linkwork`: linkWork on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_neededfor`: neededFor on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_proposeitem`: proposeItem on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_readytostart`: readyToStart on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_removeblocker`: removeBlocker on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_removegroup`: removeGroup on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_removeitem`: removeItem on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_renamegroup`: renameGroup on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_reportlinkcompleted`: reportLinkCompleted on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_requestsignoff`: requestSignOff on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_roadmapitems`: roadmapItems on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_seedgroups`: seedGroups on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_setstatus`: setStatus on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_setwaiting`: setWaiting on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_unlinkwork`: unlinkWork on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_updateitem`: updateItem on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapitemcollection_waitingonowner`: waitingOnOwner on `@happyvertical/smrt-roadmaps:RoadmapItemCollection`
- `roadmapworklink_get`: get on `@happyvertical/smrt-roadmaps:RoadmapWorkLink`
- `roadmapworklink_list`: list on `@happyvertical/smrt-roadmaps:RoadmapWorkLink`
