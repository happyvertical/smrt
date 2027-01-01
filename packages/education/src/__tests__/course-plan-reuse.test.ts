import {
  ObjectRegistry,
  withCallerOwnedDatabaseTransaction,
  withoutPageReadScope,
  withPageReadScope,
} from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CatalogAuthorizationError,
  CatalogService,
} from '../catalog-service.js';
import { createCoursePlanReuse } from '../course-plan-reuse.js';

const request = {
  tenantId: 'family',
  actorUserId: 'actor',
  courseId: 'course',
  includePrivate: true,
};
const course = { id: 'course', tenantId: 'family', title: 'Course' };
const section = { id: 'section', courseId: 'course', tenantId: 'family' };
const lesson = {
  id: 'lesson',
  sectionId: 'section',
  tenantId: 'family',
  title: 'First',
  externalUrl: 'https://school.example/first',
  _meta_type: 'Lesson',
};

function fixture() {
  const db = {} as DatabaseInterface;
  const coursePlanReuse = createCoursePlanReuse();
  const observed: string[] = [];
  const courses = vi.fn(async () => [course]);
  const sections = vi.fn(async () => [section]);
  const lessons = vi.fn(async () => [lesson]);
  const assets = vi.fn(async () => [
    { tenantId: 'family', lessonId: 'lesson', relationship: 'printable' },
  ]);
  const authorize = vi.fn(() => true);
  const make = (executor = db) =>
    new CatalogService(
      { db: executor, list: courses } as never,
      { db: executor, list: sections } as never,
      { db: executor, list: lessons } as never,
      { db: executor, list: assets } as never,
      { withTenantCatalogReadScope: async (_scope, callback) => callback() },
      authorize,
      {
        coursePlanReuse,
        coursePlanReuseObserver: (result) => observed.push(result),
      },
    );
  const page = <T>(fn: () => Promise<T>) =>
    withTenant(
      { tenantId: request.tenantId, userId: request.actorUserId },
      () => withPageReadScope(fn),
    );
  const read = () => page(() => make().projectCoursePlan(request));
  return {
    db,
    coursePlanReuse,
    observed,
    courses,
    sections,
    lessons,
    assets,
    authorize,
    make,
    page,
    read,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('verified course structure', () => {
  it('checks current visibility and every ordered row before reuse, including on materials reads', async () => {
    const f = fixture();
    const initial = await f.read();
    const prior = initial?.sections[0].lessons[0].lesson;
    if (!prior) throw new Error('missing lesson');
    prior.title = 'caller edit';
    initial?.sections[0].lessons.pop();
    const next = await f.read();
    expect(next?.sections[0].lessons[0].lesson.title).toBe('First');
    expect(f.observed).toEqual(['build', 'hit']);
    const materials = () => f.make().projectCourseMaterials(request);
    await f.page(async () => {
      expect((await materials())?.sections[0].lessons[0].assets).toHaveLength(
        1,
      );
      f.assets.mockResolvedValueOnce([
        { tenantId: 'family', lessonId: 'lesson', relationship: 'answer-key' },
      ]);
      expect((await materials())?.sections[0].lessons[0].assets).toEqual([]);
    });
    expect(f.observed).toEqual(['build', 'hit', 'hit', 'page']);
    for (const list of [f.courses, f.sections, f.lessons])
      expect(list).toHaveBeenCalledTimes(4);
    f.authorize.mockReturnValueOnce(false);
    await expect(f.read()).rejects.toThrow(CatalogAuthorizationError);
    f.courses.mockResolvedValueOnce([]);
    expect(await f.read()).toBeNull();
    expect(f.sections).toHaveBeenCalledTimes(4);
    f.lessons.mockRejectedValueOnce(new Error('unavailable'));
    await expect(f.read()).rejects.toThrow('unavailable');
    expect(f.observed).toHaveLength(4);
  });

  it('detects section and lesson membership, moves, edits, order, discriminator and tenant changes', async () => {
    const f = fixture();
    const second = { ...section, id: 'other' };
    const another = { ...lesson, id: 'another' };
    const check = async (expected: string[][]) => {
      const result = await f.read();
      expect(
        result?.sections.map(({ lessons }) =>
          lessons.map(({ lesson }) => lesson.id),
        ),
      ).toEqual(expected);
      expect(f.observed.at(-1)).toBe('build');
    };
    await check([['lesson']]);
    f.sections.mockResolvedValue([section, second]);
    await check([['lesson'], []]);
    f.lessons.mockResolvedValue([lesson, another]);
    await check([['lesson', 'another'], []]);
    f.lessons.mockResolvedValue([another, lesson]);
    await check([['another', 'lesson'], []]);
    f.lessons.mockResolvedValue([another, { ...lesson, sectionId: 'other' }]);
    await check([['another'], ['lesson']]);
    f.sections.mockResolvedValue([second, section]);
    await check([['lesson'], ['another']]);
    f.lessons.mockResolvedValue([
      another,
      { ...lesson, sectionId: 'other', title: 'changed' },
    ]);
    await check([['lesson'], ['another']]);
    f.lessons.mockResolvedValue([
      another,
      { ...lesson, sectionId: 'other', title: 'changed', _meta_type: 'Video' },
    ]);
    await check([['lesson'], ['another']]);
    f.lessons.mockResolvedValue([another, { ...lesson, tenantId: 'foreign' }]);
    await check([[], ['another']]);
    f.sections.mockResolvedValue([
      { ...second, courseId: 'other-course' },
      section,
    ]);
    await check([['another']]);
    f.lessons.mockResolvedValue([]);
    await check([[]]);
    f.courses.mockResolvedValue([{ ...course, tenantId: 'group' }]);
    f.sections.mockResolvedValue([{ ...section, tenantId: 'group' }]);
    await check([[]]);
    expect(f.observed.every((outcome) => outcome === 'build')).toBe(true);
  });

  it('rechecks a registered class even when the discriminator has not changed', async () => {
    const f = fixture();
    const get = vi.spyOn(ObjectRegistry, 'getClassByQualifiedName');
    get.mockReturnValue({ constructor: class Reading {} } as never);
    expect((await f.read())?.sections[0].lessons[0].lesson.kind).toBe(
      'Reading',
    );
    get.mockReturnValue({ constructor: class Video {} } as never);
    expect((await f.read())?.sections[0].lessons[0].lesson.kind).toBe('Video');
    expect(f.observed).toEqual(['build', 'build']);
  });

  it('isolates executors and bypasses transactions, unknown identity, malformed and oversized input', async () => {
    const f = fixture();
    await f.read();
    await f.page(() =>
      f.make({} as DatabaseInterface).projectCoursePlan(request),
    );
    await f.page(() =>
      withCallerOwnedDatabaseTransaction(f.db, () =>
        f.make().projectCoursePlan(request),
      ),
    );
    await f.make().projectCoursePlan(request);
    f.lessons.mockResolvedValueOnce([{ ...lesson, title: 'x'.repeat(65537) }]);
    await f.read();
    f.lessons.mockResolvedValueOnce([
      { ...lesson, _meta_type: undefined as never },
    ]);
    await f.read();
    expect(f.observed).toEqual([
      'build',
      'build',
      'bypass',
      'bypass',
      'bypass',
      'bypass',
    ]);
  });

  it('requires an active page even with an authorized tenant and a warm structure', async () => {
    const f = fixture();
    const read = () => f.make().projectCoursePlan(request);
    await withTenant(
      { tenantId: request.tenantId, userId: request.actorUserId },
      async () => {
        await read();
        await withPageReadScope(async () => {
          await read();
          await withoutPageReadScope(read);
          await read();
        });
        await read();
      },
    );
    expect(f.observed).toEqual(['bypass', 'build', 'bypass', 'page', 'bypass']);
    await f.read();
    expect(f.observed.at(-1)).toBe('hit');
  });

  it('does not use or populate a store after its page ends during a scoped read', async () => {
    const f = fixture();
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    f.lessons.mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      return [lesson];
    });
    let late: ReturnType<typeof f.read> | undefined;
    await f.page(async () => {
      late = f.make().projectCoursePlan(request);
      await entered.promise;
    });
    gate.resolve();
    await late;
    await f.read();
    expect(f.observed).toEqual(['bypass', 'build']);
  });

  it('evicts the oldest course after 32 retained structures', async () => {
    const f = fixture();
    f.sections.mockResolvedValue([]);
    const read = (id: string) => {
      f.courses.mockResolvedValueOnce([{ ...course, id }]);
      return f.page(() =>
        f.make().projectCoursePlan({ ...request, courseId: id }),
      );
    };
    for (let index = 0; index < 33; index++) await read(String(index));
    await read('32');
    await read('0');
    expect(f.observed.slice(-2)).toEqual(['hit', 'build']);
  });

  it.each([
    true,
    false,
  ])('checks competing reads that finish out of order (clear=%s)', async (clear) => {
    const f = fixture();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    f.lessons.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return [lesson];
    });
    const older = f.read();
    await entered.promise;
    if (clear) f.coursePlanReuse.clear();
    f.lessons.mockResolvedValue([{ ...lesson, title: 'New' }]);
    await f.read();
    release.resolve();
    expect((await older)?.sections[0].lessons[0].lesson.title).toBe('First');
    expect((await f.read())?.sections[0].lessons[0].lesson.title).toBe('New');
    expect(f.observed).toEqual(['build', 'build', clear ? 'hit' : 'build']);
  });
});
