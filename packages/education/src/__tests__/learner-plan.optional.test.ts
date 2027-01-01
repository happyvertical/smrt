import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import {
  createIsolatedTestDbFromManifest,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertPlanOnlineSources,
  assertPlanOverviewParity,
  assertPlanProgress,
  assertPlanProjection,
  assertPlanReuse,
  assertPlanUnavailableIsolation,
  assertPlanWorkbookBinding,
  assertPreparedOverview,
  planFixture,
} from './learner-plan-workflows.js';
import { workbookClasses } from './lesson-work-workflows.js';

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());
(isPostgresAvailable() ? describe : describe.skip)(
  'Learner Plan PostgreSQL',
  () => {
    for (const [name, assertion] of Object.entries({
      projection: assertPlanProjection,
      reuse: assertPlanReuse,
      progress: assertPlanProgress,
      prepared: assertPreparedOverview,
      workbook: assertPlanWorkbookBinding,
      unavailable: assertPlanUnavailableIsolation,
      online: assertPlanOnlineSources,
    }))
      it(name, async () => {
        const isolated = await createIsolatedTestDbFromManifest({
          includeObjects: [...workbookClasses, 'EnrollmentParentNote'],
        });
        try {
          const fixture = await planFixture(isolated.baseDb);
          await assertion(fixture);
          await assertPlanOverviewParity(fixture);
        } finally {
          await isolated.cleanup();
        }
      });
  },
);
