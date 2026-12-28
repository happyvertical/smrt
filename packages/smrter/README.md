# @happyvertical/smrter

Periodic introspection, viewer-scoped daily logs, and governed model tuning for the smrt framework.

## Overview

`@happyvertical/smrter` observes tracked runs, usage metrics, compacted project task outcomes, and governance questions across daily windows without leaking cross-principal prose or spending model tokens on healthy windows.

- **Root (`.`):** `@smrt()` persistence models (`SmrterWatermark`, `SmrterDailyLog`), collections, and prompt definitions safe for plain Node and browser manifest consumers.
- **Server (`./server`):** `DailyLogService` for watermarked incremental introspection passes and live viewer-scoped daily log rendering.
- **Svelte (`./svelte`):** `SmrterDailyLogView` expandable Svelte 5 component embedding `ProjectQuestionCard` for inline answers when authorized, or a read-only `DurableAttentionItem` link-out otherwise.
- **Localization (`./i18n/catalog`, `./i18n/catalogs`):** server-safe English and Spanish interface and field catalogs.

## Usage

```typescript
import { DailyLogService } from '@happyvertical/smrter/server';

const service = await DailyLogService.create({
  db: { type: 'sqlite', url: 'app.db' },
});

await service.runDailyIntrospectionPass({
  tenantId: 'tenant-1',
  projectId: 'project-1',
  windowKey: '2026-12-27',
});

const view = await service.renderDailyLogForViewer(
  { tenantId: 'tenant-1', principalId: 'user-1', projectId: 'project-1' },
  { tenantId: 'tenant-1', projectId: 'project-1', windowKey: '2026-12-27' },
);
```
