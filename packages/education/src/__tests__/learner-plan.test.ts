import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CourseSectionCollection,
  LessonCollection,
  VideoCollection,
  WorksheetCollection,
} from '../collections.js';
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
describe('Learner Plan SQLite', () => {
  it('projects STI metadata and honors bounded parent batches without truncating rows', async () => {
    const db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: [
        ...workbookClasses,
        'EnrollmentParentNote',
        'Video',
        'Worksheet',
      ],
    });
    try {
      const f = await planFixture(db);
      await f.as(f.parent, async () => {
        const section = await (
          await CourseSectionCollection.create({ db })
        ).create({
          tenantId: f.own.tenantId,
          courseId: String(f.course.id),
          title: 'Second section',
          sortOrder: 1,
        });
        for (const Collection of [VideoCollection, WorksheetCollection])
          await (await Collection.create({ db })).create({
            tenantId: f.own.tenantId,
            sectionId: String(section.id),
            title: Collection.name,
            externalUrl: 'https://example.org/lesson',
          });
      });
      const expected = await f.as(f.own, () => f.service.listPlan(f.own));
      const sectionList = vi.spyOn(CourseSectionCollection.prototype, 'list');
      const lessonList = vi.spyOn(LessonCollection.prototype, 'list');
      try {
        setConfig({
          packages: {
            education: {
              queries: {
                planLessons: {
                  batchSize: 1,
                  select: { mode: 'extend', fields: ['estimatedMinutes'] },
                },
                planSections: {
                  batchSize: 1,
                  select: { mode: 'extend', fields: ['sortOrder'] },
                },
              },
            },
          },
        });
        const actual = await f.as(f.own, () =>
          f.service.listPlanOverview(f.own),
        );
        expect(actual).toEqual(expected);
        expect(actual[0].lessons).toHaveLength(4);
        expect(actual[0].lessons.map(({ lesson }) => lesson.kind)).toContain(
          'Video',
        );
        expect(
          actual[0].lessons.find(({ lesson }) => lesson.kind === 'Video')
            ?.lesson.requiresOnlineResource,
        ).toBe(true);
        expect(
          sectionList.mock.calls.every(([options]) =>
            options?.select?.includes('courseId'),
          ),
        ).toBe(true);
        expect(lessonList.mock.calls).toHaveLength(2);
        for (const [options] of lessonList.mock.calls) {
          expect(options?.select).toContain('_meta_type');
          expect(options?.select).not.toContain('body');
          expect(options?.select).not.toContain('answerUrl');
          expect(options?.where).toMatchObject({
            'sectionId in': [expect.any(String)],
          });
        }
      } finally {
        clearCache();
        sectionList.mockRestore();
        lessonList.mockRestore();
      }
    } finally {
      await db.close?.();
    }
  });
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
      const db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: [...workbookClasses, 'EnrollmentParentNote'],
      });
      try {
        const fixture = await planFixture(db);
        await assertion(fixture);
        await assertPlanOverviewParity(fixture);
      } finally {
        await db.close?.();
      }
    });
});
