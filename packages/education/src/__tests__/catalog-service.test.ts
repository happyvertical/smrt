import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetCollection } from '@happyvertical/smrt-assets';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { TenantCollection } from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CatalogAuthorizationError,
  CatalogService,
} from '../catalog-service.js';
import {
  CourseCollection,
  CourseSectionCollection,
  LessonAssetCollection,
  LessonCollection,
  WorksheetCollection,
} from '../collections.js';

import {
  assertCatalogOwnerGuards,
  assertLessonAssetOwnerGuard,
  assertPersonalCopyPublicationGuard,
} from './publication-regression.js';

const catalogExecutor = {} as DatabaseInterface;
const courses = {
  db: catalogExecutor,
  list: async () => [
    { title: 'Open course', licenseKind: 'open-license' },
    { title: 'Family copy', licenseKind: 'personal-use-copy' },
  ],
};
const sections = { db: catalogExecutor, list: async () => [] };
const lessons = { db: catalogExecutor, list: async () => [] };
const assets = { db: catalogExecutor, list: async () => [] };

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());

describe('CatalogService', () => {
  it('uses only the explicitly selected local scope and fails closed if unavailable', async () => {
    let localCalls = 0;
    const tenantAdapter = {
      withTenantCatalogReadScope: async () => {
        throw new Error('hierarchy must not be used');
      },
      withTenantLocalReadScope: async (
        request: Parameters<TenantCollection['withTenantLocalReadScope']>[0],
        callback: () => Promise<unknown>,
      ) => {
        localCalls++;
        expect(
          await request.authorize({
            mode: 'local',
            actorTenantId: 'family',
            actorUserId: 'guardian',
            rootTenantId: 'family',
          }),
        ).toBe(true);
        expect(
          await request.authorize({
            mode: 'local',
            actorTenantId: 'other-family',
            actorUserId: 'guardian',
            rootTenantId: 'other-family',
          }),
        ).toBe(false);
        expect(
          await request.authorize({
            mode: 'catalog',
            actorTenantId: 'family',
            actorUserId: 'guardian',
            rootTenantId: 'family',
          }),
        ).toBe(false);
        return callback();
      },
    };
    const make = (adapter: unknown) =>
      new CatalogService(
        courses as never,
        sections as never,
        lessons as never,
        assets as never,
        adapter as never,
        () => true,
        { scope: 'local' },
      );
    await make(tenantAdapter).findVisible({
      tenantId: 'family',
      actorUserId: 'guardian',
    });
    expect(localCalls).toBe(1);
    await expect(
      make({
        withTenantCatalogReadScope: tenantAdapter.withTenantCatalogReadScope,
      }).findVisible({ tenantId: 'family', actorUserId: 'guardian' }),
    ).rejects.toBeInstanceOf(CatalogAuthorizationError);
  });

  it('supplies the shared public collection executor to every authorization callback', async () => {
    const calls: Parameters<
      import('../catalog-service.js').CatalogAuthorizer
    >[0][] = [];
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course', licenseKind: 'open-license' }],
      } as never,
      sections as never,
      lessons as never,
      assets as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      (request) => {
        calls.push(request);
        return true;
      },
    );
    await service.projectCourse({
      tenantId: 'family',
      actorUserId: 'guardian',
      courseId: 'course',
      includePrivate: true,
      includeAnswerKeys: true,
    });
    expect(calls.map((c) => c.action)).toEqual([
      'education.catalog.read',
      'education.catalog.read-private',
      'education.catalog.answer-key.read',
    ]);
    expect(calls.every((c) => c.executor === catalogExecutor)).toBe(true);
    let authorized = false;
    const mixed = new CatalogService(
      courses as never,
      { ...sections, db: {} } as never,
      lessons as never,
      assets as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      () => {
        authorized = true;
        return true;
      },
    );
    await expect(
      mixed.findVisible({ tenantId: 'family', actorUserId: 'guardian' }),
    ).rejects.toBeInstanceOf(CatalogAuthorizationError);
    expect(authorized).toBe(false);
  });

  it('passes private exclusion into the allowlisted catalog query', async () => {
    let scopeRequest: unknown;
    let queryOptions: unknown;
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async (options: unknown) => {
          queryOptions = options;
          return [{ title: 'Open course', licenseKind: 'open-license' }];
        },
      } as never,
      sections as never,
      lessons as never,
      assets as never,
      {
        withTenantCatalogReadScope: async (request, callback) => {
          scopeRequest = request;
          return callback();
        },
      },
      () => true,
    );
    await expect(
      service.findVisible({ tenantId: 'family-a', actorUserId: 'guardian-a' }),
    ).resolves.toEqual([{ title: 'Open course', licenseKind: 'open-license' }]);
    expect(queryOptions).toEqual({
      where: [
        [{ 'licenseKind !=': 'personal-use-copy' }],
        [{ licenseKind: null }],
      ],
    });
    expect(scopeRequest).toMatchObject({
      collections: expect.arrayContaining([
        '@happyvertical/smrt-education:Course',
      ]),
    });
  });

  it('requires a separate host authorization before revealing a family copy', async () => {
    const service = new CatalogService(
      courses as never,
      sections as never,
      lessons as never,
      assets as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      ({ action }) => action === 'education.catalog.read',
    );
    await expect(
      service.findVisible({
        tenantId: 'family-a',
        actorUserId: 'learner-a',
        includePrivate: true,
      }),
    ).rejects.toBeInstanceOf(CatalogAuthorizationError);
  });

  it('fails closed before minting a tenancy read capability', async () => {
    let scoped = false;
    const service = new CatalogService(
      courses as never,
      sections as never,
      lessons as never,
      assets as never,
      {
        withTenantCatalogReadScope: async (_request, callback) => {
          scoped = true;
          return callback();
        },
      },
      () => false,
    );
    await expect(
      service.findVisible({ tenantId: 'family-a', actorUserId: 'learner-a' }),
    ).rejects.toBeInstanceOf(CatalogAuthorizationError);
    expect(scoped).toBe(false);
  });
});

describe('family copy persistence guard', () => {
  it.each([
    'sqlite',
    'duckdb',
  ] as const)('rejects personal-copy publication on %s without mutating persisted state', async (type) => {
    const db = await getTestDatabase({
      type,
      url: ':memory:',
      classes: ['Course'],
    });
    try {
      await assertPersonalCopyPublicationGuard(db);
    } finally {
      await db.close?.();
    }
  });

  it('compares child tenant ownership on SQLite', async () => {
    const type = 'sqlite';
    const db = await getTestDatabase({
      type,
      url: ':memory:',
      classes: ['Course', 'CourseSection', 'Lesson'],
    });
    try {
      await assertCatalogOwnerGuards(db);
    } finally {
      await db.close?.();
    }
  });

  it('compares asset join ownership on SQLite', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      await assertLessonAssetOwnerGuard(db);
    } finally {
      await db.close?.();
    }
  });

  it('rejects tenant promotion and license relabeling before a write', async () => {
    const { Course } = await import('../catalog.js');
    const course = new Course({
      id: 'course-1',
      tenantId: 'group-a',
      licenseKind: 'open-license',
    });
    Object.defineProperty(course, 'db', {
      value: {
        get: async () => ({
          tenantId: 'family-a',
          licenseKind: 'personal-use-copy',
        }),
      },
    });
    await expect(course.save()).rejects.toThrow(
      'cannot change tenant or license kind',
    );
    course.tenantId = 'family-a';
    await expect(course.save()).rejects.toThrow(
      'cannot change tenant or license kind',
    );
  });
});

describe('CatalogService projections', () => {
  it('redacts worksheet answer URLs and answer-key assets for a learner', async () => {
    const lesson = {
      id: 'lesson-1',
      sectionId: 'section-1',
      title: 'Worksheet',
      answerUrl: 'https://private.example/answer.pdf',
    };
    const listAssets = vi.fn(async () => [
      { lessonId: 'lesson-1', relationship: 'answer-key' },
      { lessonId: 'lesson-1', relationship: 'assessment-guidance' },
      { lessonId: 'lesson-1', relationship: 'teacher-guide' },
      {
        lessonId: 'lesson-1',
        relationship: 'slides',
        audience: 'guardian',
      },
      {
        lessonId: 'lesson-1',
        relationship: 'printable',
        retiredAt: new Date(),
      },
      {
        lessonId: 'lesson-1',
        relationship: 'printable',
        assetId: 'worksheet-asset',
      },
    ]);
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course-1', licenseKind: 'open-license' }],
      } as never,
      {
        db: catalogExecutor,
        list: async () => [{ id: 'section-1', courseId: 'course-1' }],
      } as never,
      { db: catalogExecutor, list: async () => [lesson] } as never,
      { db: catalogExecutor, list: listAssets } as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      ({ action }) => action === 'education.catalog.read',
    );
    const projection = await service.projectCourse({
      tenantId: 'family-a',
      actorUserId: 'learner-a',
      courseId: 'course-1',
    });
    expect(projection?.sections[0]?.lessons[0]?.lesson).toMatchObject({
      answerUrl: '',
    });
    expect(projection?.sections[0]?.lessons[0]?.assets).toEqual([
      {
        lessonId: 'lesson-1',
        relationship: 'printable',
        assetId: 'worksheet-asset',
      },
    ]);
    const materials = await service.projectCourseMaterials({
      tenantId: 'family-a',
      actorUserId: 'learner-a',
      courseId: 'course-1',
    });
    expect(materials?.sections[0]?.lessons).toEqual([
      {
        lesson: { id: 'lesson-1' },
        assets: projection?.sections[0]?.lessons[0]?.assets,
      },
    ]);
    listAssets.mockClear();
    const structure = await service.projectCourse({
      tenantId: 'family-a',
      actorUserId: 'learner-a',
      courseId: 'course-1',
      includeAssets: false,
    });
    expect(structure?.sections[0]?.lessons[0]).toEqual({
      lesson: expect.objectContaining({ answerUrl: '' }),
      assets: [],
    });
    expect(listAssets).not.toHaveBeenCalled();
  });

  it('returns worksheet answers only to a separately authorized guardian', async () => {
    const lesson = {
      id: 'lesson-1',
      sectionId: 'section-1',
      answerUrl: 'private-answer',
    };
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course-1', licenseKind: 'open-license' }],
      } as never,
      {
        db: catalogExecutor,
        list: async () => [{ id: 'section-1', courseId: 'course-1' }],
      } as never,
      { db: catalogExecutor, list: async () => [lesson] } as never,
      {
        db: catalogExecutor,
        list: async () => [
          { lessonId: 'lesson-1', relationship: 'answer-key' },
        ],
      } as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      () => true,
    );
    const projection = await service.projectCourse({
      tenantId: 'family-a',
      actorUserId: 'guardian-a',
      courseId: 'course-1',
      includeAnswerKeys: true,
    });
    expect(projection?.sections[0]?.lessons[0]?.lesson).toMatchObject({
      answerUrl: 'private-answer',
    });
    expect(projection?.sections[0]?.lessons[0]?.assets).toEqual([
      { lessonId: 'lesson-1', relationship: 'answer-key' },
    ]);
  });

  it('rejects an answer-key request before reading any child rows', async () => {
    const listChildren = vi.fn(async () => []);
    const children = { db: catalogExecutor, list: listChildren } as never;
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course-1', licenseKind: 'open-license' }],
      } as never,
      children,
      children,
      children,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      ({ action }) => action === 'education.catalog.read',
    );
    await expect(
      service.projectCourse({
        tenantId: 'family-a',
        actorUserId: 'learner-a',
        courseId: 'course-1',
        includeAnswerKeys: true,
      }),
    ).rejects.toBeInstanceOf(CatalogAuthorizationError);
    expect(listChildren).not.toHaveBeenCalled();
  });

  it('uses deterministic sort and identifier ordering for catalog structure', async () => {
    const calls: unknown[] = [];
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course-1', licenseKind: 'open-license' }],
      } as never,
      {
        db: catalogExecutor,
        list: async (options: unknown) => {
          calls.push(options);
          return [{ id: 'section-1' }];
        },
      } as never,
      {
        db: catalogExecutor,
        list: async (options: unknown) => {
          calls.push(options);
          return [];
        },
      } as never,
      {
        db: catalogExecutor,
        list: async () => {
          throw new Error('No assets should be read for empty sections');
        },
      } as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      () => true,
    );
    await service.projectCourse({
      tenantId: 'family-a',
      actorUserId: 'guardian-a',
      courseId: 'course-1',
    });
    expect(calls).toEqual([
      { where: { courseId: 'course-1' }, orderBy: ['sortOrder ASC', 'id ASC'] },
      {
        where: { 'sectionId in': ['section-1'] },
        orderBy: ['sortOrder ASC', 'id ASC'],
      },
    ]);
  });

  it.each([
    0, 1, 150, 205,
  ])('uses bounded reads and retains every matched child for %i sections', async (sectionCount) => {
    const sections = Array.from({ length: sectionCount }, (_, index) => ({
      id: `section-${index}`,
      courseId: 'course-1',
    }));
    const lessons = sections.map(({ id }) => ({
      id: `lesson-${id}`,
      sectionId: id,
    }));
    const assets = lessons.map(({ id }) => ({
      lessonId: id,
      relationship: 'printable',
      assetId: `asset-${id}`,
    }));
    const listLessons = vi.fn(
      async ({ where }: { where: Record<string, string[]> }) =>
        lessons.filter(({ sectionId }) =>
          where['sectionId in'].includes(sectionId),
        ),
    );
    const listAssets = vi.fn(
      async ({ where }: { where: Record<string, string[]> }) =>
        assets.filter(({ lessonId }) =>
          where['lessonId in'].includes(lessonId),
        ),
    );
    const service = new CatalogService(
      {
        db: catalogExecutor,
        list: async () => [{ id: 'course-1', licenseKind: 'open-license' }],
      } as never,
      { db: catalogExecutor, list: async () => sections } as never,
      { db: catalogExecutor, list: listLessons } as never,
      { db: catalogExecutor, list: listAssets } as never,
      { withTenantCatalogReadScope: async (_request, callback) => callback() },
      () => true,
    );
    const projection = await service.projectCourse({
      tenantId: 'family-a',
      actorUserId: 'learner-a',
      courseId: 'course-1',
    });
    expect(projection?.sections).toEqual(
      sections.map((section, index) => ({
        section,
        lessons: [{ lesson: lessons[index], assets: [assets[index]] }],
      })),
    );
    const expectedBatches = Math.ceil(sectionCount / 200);
    expect(listLessons).toHaveBeenCalledTimes(expectedBatches);
    expect(listAssets).toHaveBeenCalledTimes(expectedBatches);
    for (const [{ where }] of listLessons.mock.calls) {
      expect(where['sectionId in'].length).toBeLessThanOrEqual(200);
    }
    for (const [{ where }] of listAssets.mock.calls) {
      expect(where['lessonId in'].length).toBeLessThanOrEqual(200);
    }
  });
});

describe('CatalogService tenant integration', () => {
  it('lists only family, ancestor, and global courses through the real tenancy scope', async () => {
    const path = join(tmpdir(), `smrt-education-${randomUUID()}.db`);
    try {
      const db = await getTestDatabase({ type: 'sqlite', url: path });
      const tenants = await TenantCollection.create({ db });
      const group = await tenants.create({ name: 'Group' });
      const family = await tenants.createChild(String(group.id), {
        name: 'Family',
      });
      const sibling = await tenants.createChild(String(group.id), {
        name: 'Sibling',
      });
      const courses = await CourseCollection.create({ db });
      const globalCourse = await courses.create({
        title: 'Global',
        licenseKind: 'open-license',
      });
      const ancestorCourse = await courses.create({
        title: 'Group',
        tenantId: String(group.id),
      });
      await courses.create({ title: 'Family', tenantId: String(family.id) });
      const siblingCourse = await courses.create({
        title: 'Sibling',
        tenantId: String(sibling.id),
      });
      const sections = await CourseSectionCollection.create({ db });
      const lessons = await LessonCollection.create({ db });
      const assets = await LessonAssetCollection.create({ db });
      const service = new CatalogService(
        courses,
        sections,
        lessons,
        assets,
        tenants,
        () => true,
      );
      const sharedCourses = [globalCourse, ancestorCourse];
      const sharedLessons = [];
      for (const course of sharedCourses) {
        const section = await sections.create({
          title: `Section for ${course.title}`,
          courseId: String(course.id),
          tenantId: course.tenantId,
        });
        sharedLessons.push(
          await lessons.create({
            title: `Lesson for ${course.title}`,
            sectionId: String(section.id),
            tenantId: course.tenantId,
          }),
        );
      }
      const firstSection = await sections.create({
        title: 'First group section',
        courseId: String(ancestorCourse.id),
        tenantId: ancestorCourse.tenantId,
        sortOrder: -1,
      });
      const firstGroupLesson = await lessons.create({
        title: 'First group lesson',
        sectionId: sharedLessons[1].sectionId,
        tenantId: ancestorCourse.tenantId,
        sortOrder: -1,
      });
      await withTenant(
        { tenantId: String(family.id), userId: 'guardian' },
        async () => {
          const visible = await service.findVisible({
            tenantId: String(family.id),
            actorUserId: 'guardian',
          });
          expect(visible.map((course) => course.title).sort()).toEqual([
            'Family',
            'Global',
            'Group',
          ]);
          const request = {
            tenantId: String(family.id),
            actorUserId: 'guardian',
          };
          for (const [i, course] of sharedCourses.entries()) {
            const result = await service.findLessonInCourse({
              ...request,
              courseId: String(course.id),
              lessonId: String(sharedLessons[i].id),
            });
            expect(result?.lesson?.id).toBe(sharedLessons[i].id);
          }
          const query = vi.spyOn(db, 'query');
          const projection = await service.projectCourse({
            ...request,
            courseId: String(ancestorCourse.id),
          });
          expect(projection?.sections.map(({ section }) => section.id)).toEqual(
            [firstSection.id, sharedLessons[1].sectionId],
          );
          expect(
            projection?.sections[1]?.lessons.map(({ lesson }) => lesson.id),
          ).toEqual([firstGroupLesson.id, sharedLessons[1].id]);
          for (const table of [
            'courses',
            'course_sections',
            'lessons',
            'lesson_assets',
          ]) {
            expect(
              query.mock.calls.filter(([sql]) =>
                new RegExp(`\\bFROM\\s+["\x60]?${table}\\b`, 'i').test(sql),
              ),
            ).toHaveLength(1);
          }
          query.mockRestore();
          expect(
            await service.findLessonInCourse({
              ...request,
              courseId: String(siblingCourse.id),
              lessonId: String(sharedLessons[0].id),
            }),
          ).toBeNull();
          expect(
            await service.findVisibleCourse({
              ...request,
              courseId: String(ancestorCourse.id),
              options: { limit: 1, orderBy: 'title ASC' },
            }),
          ).toBeNull();
        },
      );
    } finally {
      rmSync(path, { force: true });
    }
  });
  it('keeps ancestor private copies out of an authorized family guardian catalog', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const tenants = await TenantCollection.create({ db });
      const group = await tenants.create({ name: 'Private group' });
      const family = await tenants.createChild(String(group.id), {
        name: 'Private family',
      });
      const sibling = await tenants.createChild(String(group.id), {
        name: 'Private sibling',
      });
      const courses = await CourseCollection.create({ db });
      const own = await courses.create({
        title: 'Own private',
        tenantId: String(family.id),
        licenseKind: 'personal-use-copy',
      });
      const ancestor = await courses.create({
        title: 'Ancestor private',
        tenantId: String(group.id),
        licenseKind: 'personal-use-copy',
      });
      const other = await courses.create({
        title: 'Sibling private',
        tenantId: String(sibling.id),
        licenseKind: 'personal-use-copy',
      });
      const global = await courses.create({ title: 'Invalid global private' });
      await db.update(
        'courses',
        { id: global.id },
        { license_kind: 'personal-use-copy' },
      );
      const service = new CatalogService(
        courses,
        await CourseSectionCollection.create({ db }),
        await LessonCollection.create({ db }),
        await LessonAssetCollection.create({ db }),
        tenants,
        () => true,
      );
      await withTenant(
        { tenantId: String(family.id), userId: 'guardian' },
        async () => {
          const request = {
            tenantId: String(family.id),
            actorUserId: 'guardian',
            includePrivate: true,
          };
          expect
            .soft(
              (await service.findVisible(request)).map((course) => course.id),
            )
            .toEqual([own.id]);
          expect
            .soft(
              (
                await service.projectCourse({
                  ...request,
                  courseId: String(own.id),
                })
              )?.course.id,
            )
            .toBe(own.id);
          for (const hidden of [ancestor, other, global]) {
            expect
              .soft(
                await service.projectCourse({
                  ...request,
                  courseId: String(hidden.id),
                  includeAnswerKeys: true,
                }),
              )
              .toBeNull();
          }
        },
      );
    } finally {
      await db.close?.();
    }
  });

  it('excludes hostile existing child owners at every course projection level', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const tenants = await TenantCollection.create({ db });
      const group = await tenants.create({ name: 'Projection group' });
      const family = await tenants.createChild(String(group.id), {
        name: 'Projection family',
      });
      const owner = String(family.id);
      const courses = await CourseCollection.create({ db });
      const sections = await CourseSectionCollection.create({ db });
      const lessons = await LessonCollection.create({ db });
      const assets = await LessonAssetCollection.create({ db });
      const files = await AssetCollection.create({ db });
      const course = await courses.create({
        title: 'Owned projection',
        tenantId: owner,
      });
      const otherCourse = await courses.create({
        title: 'Other course of the same family',
        tenantId: owner,
      });
      const section = await sections.create({
        title: 'Owned section',
        courseId: String(course.id),
        tenantId: owner,
      });
      const worksheets = await WorksheetCollection.create({ db });
      const lesson = await worksheets.create({
        title: 'Owned lesson',
        answerUrl: 'https://private.example/answer.pdf',
        sectionId: String(section.id),
        tenantId: owner,
      });
      const file = await files.create({
        name: 'Owned attachment',
        sourceUri: 'file://attachment',
        tenantId: owner,
      });
      const asset = await assets.create({
        lessonId: String(lesson.id),
        assetId: String(file.id),
        tenantId: owner,
      });
      const hostileLessons = [];
      for (const hostileOwner of [String(group.id), null]) {
        const suffix = hostileOwner ?? 'global';
        const hostileSection = await sections.create({
          title: `Hostile section ${suffix}`,
          courseId: String(course.id),
          tenantId: owner,
        });
        const hostileLesson = await lessons.create({
          title: `Hostile lesson ${suffix}`,
          sectionId: String(section.id),
          tenantId: owner,
        });
        hostileLessons.push(hostileLesson);
        const hostileFile = await files.create({
          name: `Hostile file ${suffix}`,
          sourceUri: `file://${suffix}`,
          tenantId: owner,
        });
        const hostileAsset = await assets.create({
          lessonId: String(lesson.id),
          assetId: String(hostileFile.id),
          tenantId: owner,
        });
        // Simulate pre-existing corrupt links without weakening normal save guards.
        await db.update(
          'course_sections',
          { id: hostileSection.id },
          { tenant_id: hostileOwner },
        );
        await db.update(
          'lessons',
          { id: hostileLesson.id },
          { tenant_id: hostileOwner },
        );
        await db.update(
          'lesson_assets',
          { id: hostileAsset.id },
          { tenant_id: hostileOwner },
        );
      }
      const service = new CatalogService(
        courses,
        sections,
        lessons,
        assets,
        tenants,
        () => true,
      );
      await withTenant({ tenantId: owner, userId: 'guardian' }, async () => {
        const projection = await service.projectCourse({
          tenantId: owner,
          actorUserId: 'guardian',
          courseId: String(course.id),
          includeAnswerKeys: true,
        });
        expect
          .soft(projection?.sections.map((entry) => entry.section.id))
          .toEqual([section.id]);
        const ownedSection = projection?.sections.find(
          (entry) => entry.section.id === section.id,
        );
        expect
          .soft(ownedSection?.lessons.map((entry) => entry.lesson.id))
          .toEqual([lesson.id]);
        expect
          .soft(
            ownedSection?.lessons
              .find((entry) => entry.lesson.id === lesson.id)
              ?.assets.map((entry) => entry.id),
          )
          .toEqual([asset.id]);
        const request = {
          tenantId: owner,
          actorUserId: 'guardian',
          courseId: String(course.id),
        };
        expect(
          (
            await service.findLessonInCourse({
              ...request,
              lessonId: String(lesson.id),
            })
          )?.lesson,
        ).toMatchObject({ id: lesson.id, answerUrl: '' });
        for (const hostileLesson of hostileLessons) {
          expect(
            (
              await service.findLessonInCourse({
                ...request,
                lessonId: String(hostileLesson.id),
              })
            )?.lesson,
          ).toBeNull();
        }
        expect(
          (
            await service.findLessonInCourse({
              ...request,
              lessonId: 'invalid-uuid',
            })
          )?.lesson,
        ).toBeNull();
        expect(
          (
            await service.findLessonInCourse({
              ...request,
              courseId: String(otherCourse.id),
              lessonId: String(lesson.id),
            })
          )?.lesson,
        ).toBeNull();
      });
    } finally {
      await db.close?.();
    }
  });

  it('preserves opt-in collection limits per original catalog query', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const tenants = await TenantCollection.create({ db });
      const family = await tenants.create({ name: 'Bounded catalog' });
      const tenantId = String(family.id);
      const actorUserId = 'guardian';
      const request = { tenantId, actorUserId, includePrivate: true };
      const courses = await CourseCollection.create({ db });
      const course = await courses.create({ title: 'Course', tenantId });
      const other = await courses.create({ title: 'Other', tenantId });
      const courseId = String(course.id);
      const sections = await CourseSectionCollection.create({ db });
      const lessons = await LessonCollection.create({
        db,
        defaultListLimit: 1,
      });
      const assets = await LessonAssetCollection.create({
        db,
        defaultListLimit: 1,
      });
      const files = await AssetCollection.create({ db });
      const file = await files.create({
        name: 'Original',
        sourceUri: 'file://original',
        tenantId,
      });
      const laterFile = await files.create({
        name: 'Later',
        sourceUri: 'file://later',
        tenantId,
      });
      const keptLessons = [];
      const keptAssets = [];
      const excludedLessons = [];
      for (const sortOrder of [0, 1]) {
        const section = await sections.create({
          title: `Section ${sortOrder}`,
          courseId,
          tenantId,
          sortOrder,
        });
        const sectionId = String(section.id);
        const head = await lessons.create({
          title: 'First',
          sectionId,
          tenantId,
        });
        const tail = await lessons.create({
          title: 'Later',
          sectionId,
          tenantId,
          sortOrder: 1,
        });
        const link = await assets.create({
          lessonId: String(head.id),
          assetId: String(file.id),
          tenantId,
        });
        await assets.create({
          lessonId: String(head.id),
          assetId: String(laterFile.id),
          tenantId,
          sortOrder: 1,
        });
        keptLessons.push(head);
        keptAssets.push(link);
        excludedLessons.push(tail);
      }
      const authorize = () => true;
      const service = new CatalogService(
        courses,
        sections,
        lessons,
        assets,
        tenants,
        authorize,
      );
      const boundedCourses = await CourseCollection.create({
        db,
        defaultListLimit: 1,
      });
      const boundedSections = await CourseSectionCollection.create({
        db,
        defaultListLimit: 1,
      });
      const coursePage = new CatalogService(
        boundedCourses,
        sections,
        lessons,
        assets,
        tenants,
        authorize,
      );
      const sectionPage = new CatalogService(
        courses,
        boundedSections,
        lessons,
        assets,
        tenants,
        authorize,
      );
      await withTenant({ tenantId, userId: actorUserId }, async () => {
        const projection = await service.projectCourse({
          ...request,
          courseId,
        });
        expect(
          projection?.sections.map(({ lessons }) =>
            lessons.map(({ lesson, assets }) => [
              lesson.id,
              ...assets.map(({ id }) => id),
            ]),
          ),
        ).toEqual(
          keptLessons.map((lesson, index) => [
            [lesson.id, keptAssets[index].id],
          ]),
        );
        expect(
          (
            await service.findLessonInCourse({
              ...request,
              courseId,
              lessonId: String(excludedLessons[0].id),
            })
          )?.lesson,
        ).toBeNull();
        expect(
          (
            await sectionPage.findLessonInCourse({
              ...request,
              courseId,
              lessonId: String(keptLessons[1].id),
            })
          )?.lesson,
        ).toBeNull();
        const [listed] = await coursePage.findVisible(request);
        const unlisted = listed.id === course.id ? other : course;
        expect(
          await coursePage.projectCourse({
            ...request,
            courseId: String(unlisted.id),
          }),
        ).toBeNull();
      });
    } finally {
      await db.close?.();
    }
  });

  it('initializes catalog records on DuckDB with the focused schema selector', async () => {
    const db = await getTestDatabase({
      type: 'duckdb',
      url: ':memory:',
      classes: ['Course'],
    });
    try {
      const courses = await CourseCollection.create({ db });
      await courses.create({ title: 'DuckDB catalog course' });
      expect((await courses.list()).map((course) => course.title)).toContain(
        'DuckDB catalog course',
      );
    } finally {
      await db.close?.();
    }
  });
});
