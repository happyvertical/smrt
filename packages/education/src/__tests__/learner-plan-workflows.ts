import {
  withCallerOwnedDatabaseTransaction,
  withoutPageReadScope,
  withPageReadScope,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { expect, vi } from 'vitest';
import {
  EnrollmentCollection,
  LessonProgressCollection,
} from '../collections.js';
import { createCoursePlanReuse } from '../course-plan-reuse.js';
import { LearnerPlanService } from '../learner-plan-service.js';
import { LearnerAuthorizationError } from '../learner-service.js';
import { learnerFixture } from './learner-workflows.js';

export async function planFixture(db: DatabaseInterface) {
  const f = await learnerFixture(db);
  const service = new LearnerPlanService(
    db,
    ({ own, relationshipTypeId }) =>
      own || relationshipTypeId === f.guardianType.id,
    () => true,
  );
  await f.as(f.parent, async () => {
    f.course.modality = 'printable';
    await f.course.save();
    f.lesson.sortOrder = 0;
    await f.lesson.save();
    f.secondLesson.sortOrder = 1;
    await f.secondLesson.save();
  });
  return { ...f, service };
}
type Fixture = Awaited<ReturnType<typeof planFixture>>;

export async function assertPlanProjection(f: Fixture) {
  await f.as(f.parent, async () => {
    f.course.sourceKey = 'unfiled-work';
    f.course.title = 'Ordinary course';
    f.course.summary = 'Safe summary';
    f.course.subject = 'math';
    await f.course.save();
  });
  const plan = await f.as(f.own, () => f.service.listPlan(f.own));
  expect(plan).toHaveLength(1);
  expect(plan[0].course).toMatchObject({
    id: f.course.id,
    title: 'Ordinary course',
    sourceKey: 'unfiled-work',
    summary: 'Safe summary',
    subject: 'math',
  });
  expect(plan[0].lessons.map((x) => x.lesson.id)).toEqual([
    f.lesson.id,
    f.secondLesson.id,
  ]);
  expect(plan[0].nextActionableLessonId).toBe(f.lesson.id);
  expect(plan[0].progressEvidence).toBeNull();
  expect(plan[0].awaitingReviewLessonIds).toEqual([]);
  expect(Object.keys(plan[0].course ?? {}).sort()).toEqual([
    'id',
    'modality',
    'sourceKey',
    'subject',
    'summary',
    'title',
  ]);
  expect(plan[0].lessons[0].lesson).not.toHaveProperty('lessonActivityId');
  const unavailable = new LearnerPlanService(
    f.db,
    () => true,
    () => false,
  );
  const denied = await f.as(f.parent, () =>
    unavailable.getEnrollmentPlan({
      ...f.parent,
      enrollmentId: f.enrollment.id,
    }),
  );
  expect(denied).toMatchObject({
    availability: 'unavailable',
    course: null,
    lessons: [],
    nextActionableLessonId: null,
    progressEvidence: null,
  });
  expect(await f.as(f.parent, () => unavailable.listPlan(f.parent))).toEqual([
    denied,
  ]);
  for (const request of [
    { ...f.own, learnerId: String(f.sibling.id) },
    { ...f.parent, guardianRelationshipId: undefined },
    { ...f.own, actorUserId: String(f.bob.user.id) },
  ])
    await expect(
      f.as(request, () => f.service.listPlan(request)),
    ).rejects.toThrow(LearnerAuthorizationError);
  expect(
    await f.as(
      {
        ...f.own,
        learnerId: String(f.sibling.id),
        actorUserId: String(f.bob.user.id),
      },
      () =>
        f.service.listPlan({
          ...f.own,
          learnerId: String(f.sibling.id),
          actorUserId: String(f.bob.user.id),
        }),
    ),
  ).toEqual([]);
}

export async function assertPlanProgress(f: Fixture) {
  const input = { ...f.own, enrollmentId: f.enrollment.id };
  for (const lesson of [f.lesson, f.secondLesson])
    await f.as(f.own, () =>
      f.service.startLesson({ ...input, lessonId: String(lesson.id) }),
    );
  const rows = await LessonProgressCollection.create({ db: f.db });
  await f.as(f.parent, async () => {
    for (const [lesson, status] of [
      [f.lesson, 'submitted'],
      [f.secondLesson, 'needs_review'],
    ] as const) {
      const row = await rows.get({
        tenantId: f.own.tenantId,
        enrollmentId: f.enrollment.id,
        lessonId: String(lesson.id),
      });
      if (!row) throw Error('missing progress');
      row.status = status;
      row.startedAt = new Date('2020-01-01T00:00:00Z');
      await row.save();
    }
  });
  let plan = await f.as(f.own, () => f.service.getEnrollmentPlan(input));
  expect(plan.nextActionableLessonId).toBeNull();
  expect(plan.awaitingReviewLessonIds).toEqual([
    f.lesson.id,
    f.secondLesson.id,
  ]);
  expect(plan.progressEvidence).toMatchObject({
    kind: 'started',
    at: new Date('2020-01-01T00:00:00Z'),
  });
  await f.as(f.parent, async () => {
    for (const [lesson, status] of [
      [f.lesson, 'complete'],
      [f.secondLesson, 'skipped'],
    ] as const) {
      const row = await rows.get({
        tenantId: f.own.tenantId,
        enrollmentId: f.enrollment.id,
        lessonId: String(lesson.id),
      });
      if (!row) throw Error('missing');
      row.status = status;
      if (status === 'complete')
        row.completedAt = new Date('2020-02-01T00:00:00Z');
      await row.save();
    }
  });
  plan = await f.as(f.parent, () =>
    f.service.getEnrollmentPlan({ ...f.parent, enrollmentId: f.enrollment.id }),
  );
  expect(plan.nextActionableLessonId).toBeNull();
  expect(plan.awaitingReviewLessonIds).toEqual([]);
  expect(plan.progressEvidence).toEqual({
    kind: 'completed',
    at: new Date('2020-02-01T00:00:00Z'),
    lessonId: f.lesson.id,
  });
  const enrollment = await f.as(f.parent, async () =>
    (await EnrollmentCollection.create({ db: f.db })).get(f.enrollment.id),
  );
  if (!enrollment) throw Error('missing');
  await f.as(f.parent, async () => {
    const row = await rows.get({
      tenantId: f.own.tenantId,
      enrollmentId: f.enrollment.id,
      lessonId: String(f.lesson.id),
    });
    if (!row) throw Error('missing');
    row.status = 'in_progress';
    await row.save();
  });
  for (const status of ['paused', 'completed', 'dropped'] as const) {
    await f.as(f.parent, async () => {
      enrollment.status = status;
      await enrollment.save();
    });
    expect(
      (await f.as(f.own, () => f.service.getEnrollmentPlan(input)))
        .nextActionableLessonId,
    ).toBeNull();
  }
}

export async function assertPlanWorkbookBinding(f: Fixture) {
  const { LessonActivityCollection } = await import('../lesson-work-models.js');
  // A book course: its work completes only by an explicit parent decision.
  await f.db.query('UPDATE courses SET book_key = ? WHERE id = ?', [
    'plan-binding',
    String(f.course.id),
  ]);
  const activity = await f.as(f.parent, async () =>
    (await LessonActivityCollection.create({ db: f.db })).create({
      tenantId: f.parent.tenantId,
      learnerId: f.parent.learnerId,
      enrollmentId: f.enrollment.id,
      lessonId: String(f.lesson.id),
    }),
  );
  const laterCurriculum = await f.as(f.parent, () =>
    f.service.createCurriculum({ ...f.parent, title: 'Next year' }),
  );
  const laterEnrollment = await f.as(f.parent, () =>
    f.service.enroll({
      ...f.parent,
      curriculumId: laterCurriculum.id,
      courseId: String(f.course.id),
    }),
  );
  await f.as(f.parent, async () =>
    (await LessonActivityCollection.create({ db: f.db })).create({
      tenantId: f.parent.tenantId,
      learnerId: f.parent.learnerId,
      enrollmentId: laterEnrollment.id,
      lessonId: String(f.lesson.id),
    }),
  );
  await f.as(f.parent, async () =>
    (await LessonProgressCollection.create({ db: f.db })).create({
      tenantId: f.parent.tenantId,
      learnerId: f.parent.learnerId,
      enrollmentId: f.enrollment.id,
      lessonId: String(f.lesson.id),
      status: 'complete',
      bestScore: 0.8,
      completedAt: new Date('2020-01-01T00:00:00Z'),
    }),
  );
  const request = { ...f.own, enrollmentId: f.enrollment.id };
  const own = await f.as(f.own, () =>
    f.service.withTransaction((service) => service.getEnrollmentPlan(request)),
  );
  expect(own.lessons[0].lesson.lessonActivityId).toBe(activity.id);
  expect(own.lessons[1].lesson.lessonActivityId).toBeUndefined();
  expect(own.lessons[0].progress).toMatchObject({
    status: 'in_progress',
    bestScore: null,
    completedAt: null,
  });
  expect(own.awaitingReviewLessonIds).toEqual([]);
  const parent = await f.as(f.parent, () =>
    f.service.getEnrollmentPlan({ ...f.parent, enrollmentId: f.enrollment.id }),
  );
  expect(parent.lessons[0].progress).toMatchObject({
    status: 'in_progress',
    bestScore: 0.8,
    completedAt: null,
  });
  expect(parent.awaitingReviewLessonIds).toEqual([]);
}

export async function assertPlanUnavailableIsolation(f: Fixture) {
  const { CourseSectionCollection } = await import('../collections.js');
  const section = await f.as(f.parent, async () =>
    (await CourseSectionCollection.create({ db: f.db })).get(
      String(f.wrongLesson.sectionId),
    ),
  );
  if (!section) throw new Error('missing course section');
  const second = await f.as(f.parent, () =>
    f.service.enroll({
      ...f.parent,
      curriculumId: f.curriculum.id,
      courseId: section.courseId,
    }),
  );
  class PartiallyUnavailable extends LearnerPlanService {
    protected override createTransactionService(db: DatabaseInterface): this {
      return new PartiallyUnavailable(
        db,
        this.authorize,
        this.authorizeCatalog,
      ) as this;
    }
    protected override async catalog(request: typeof f.own, courseId: string) {
      if (courseId === f.course.id) throw new LearnerAuthorizationError();
      return super.catalog(request, courseId);
    }
  }
  const executors = new Set<DatabaseInterface>();
  const service = new PartiallyUnavailable(
    f.db,
    ({ executor }) => {
      executors.add(executor);
      return true;
    },
    ({ executor }) => {
      executors.add(executor);
      return true;
    },
  );
  const plans = await f.as(f.parent, () =>
    service.withTransaction((bound) => bound.listPlan(f.parent)),
  );
  expect(plans).toHaveLength(2);
  expect(
    plans.find((value) => value.enrollment.id === f.enrollment.id),
  ).toMatchObject({ availability: 'unavailable', course: null, lessons: [] });
  expect(
    plans.find((value) => value.enrollment.id === second.id),
  ).toMatchObject({
    availability: 'available',
    course: { id: section.courseId },
  });
  expect(executors.size).toBe(1);
  expect(executors.has(f.db)).toBe(false);
  expect(plans.map((value) => value.enrollment.id)).toEqual(
    [f.enrollment.id, second.id].sort(),
  );
}

export async function assertPlanOnlineSources(f: Fixture) {
  await f.as(f.parent, async () => {
    f.course.modality = 'online';
    await f.course.save();
    f.lesson.externalUrl = 'https://publisher.example/lesson';
    await f.lesson.save();
    f.secondLesson.externalUrl = 'https://publisher.example/next';
    await f.secondLesson.save();
  });
  const request = { ...f.own, enrollmentId: f.enrollment.id };
  let plan = await f.as(f.own, () => f.service.getEnrollmentPlan(request));
  expect(plan.lessons[0].lesson.sourceUrl).toBe(
    'https://publisher.example/lesson',
  );
  expect(plan.nextActionableLessonId).toBe(f.lesson.id);
  for (const unsafe of [
    '',
    'javascript:alert(1)',
    'http://publisher.example/lesson',
    'https://user:password@publisher.example/lesson',
  ]) {
    await f.as(f.parent, async () => {
      f.lesson.externalUrl = unsafe;
      await f.lesson.save();
    });
    plan = await f.as(f.own, () => f.service.getEnrollmentPlan(request));
    expect(plan.lessons[0].lesson.sourceUrl).toBeUndefined();
    expect(plan.nextActionableLessonId).toBe(f.secondLesson.id);
  }
}

/** Every overview keeps the detail projection, including progress and STI kind. */
export async function assertPlanOverviewParity(f: Fixture) {
  for (const request of [f.own, f.parent]) {
    const expected = await f.as(request, () => f.service.listPlan(request));
    expect(
      await f.as(request, () => f.service.listPlanOverview(request)),
    ).toEqual(expected);
  }
  const denied = new LearnerPlanService(
    f.db,
    () => true,
    () => false,
  );
  expect(await f.as(f.parent, () => denied.listPlanOverview(f.parent))).toEqual(
    await f.as(f.parent, () => denied.listPlan(f.parent)),
  );
  for (const request of [
    { ...f.own, learnerId: String(f.sibling.id) },
    { ...f.parent, guardianRelationshipId: undefined },
    { ...f.own, actorUserId: String(f.bob.user.id) },
  ])
    await expect(
      f.as(request, () => f.service.listPlanOverview(request)),
    ).rejects.toThrow(LearnerAuthorizationError);
}

/** Cross-page reuse retains only verified structure, never decisions or progress. */
export async function assertPlanReuse(f: Fixture) {
  const coursePlanReuse = createCoursePlanReuse();
  const observed: string[] = [];
  let learnerAllowed = true;
  let catalogAllowed = true;
  const service = new LearnerPlanService(
    f.db,
    ({ own, relationshipTypeId, executor }) =>
      learnerAllowed &&
      executor === f.db &&
      (own || relationshipTypeId === f.guardianType.id),
    ({ executor }) => catalogAllowed && executor === f.db,
    {
      coursePlanReuse,
      coursePlanReuseObserver: (outcome) => observed.push(outcome),
    },
  );
  const read = (request = f.own) =>
    f.as(request, () =>
      withPageReadScope(() => service.listPlanOverview(request)),
    );
  await f.as(f.parent, async () => {
    f.course.modality = 'online';
    await f.course.save();
    f.lesson.externalUrl = 'https://school.example/lesson';
    await f.lesson.save();
    f.secondLesson.externalUrl = 'https://school.example/next';
    await f.secondLesson.save();
  });
  const initial = await read();
  expect(initial[0].lessons[0].lesson.sourceUrl).toBe(f.lesson.externalUrl);
  expect(observed).toEqual(['build']);
  expect(await read()).toEqual(initial);
  expect(observed).toEqual(['build', 'hit']);

  learnerAllowed = false;
  await expect(read()).rejects.toThrow(LearnerAuthorizationError);
  learnerAllowed = true;
  await expect(
    read({ ...f.parent, guardianRelationshipId: undefined }),
  ).rejects.toThrow(LearnerAuthorizationError);
  catalogAllowed = false;
  expect((await read())[0]).toMatchObject({
    availability: 'unavailable',
    lessons: [],
  });
  expect(observed).toEqual(['build', 'hit']);
  catalogAllowed = true;
  await f.as(f.own, () =>
    f.service.startLesson({
      ...f.own,
      enrollmentId: f.enrollment.id,
      lessonId: String(f.lesson.id),
    }),
  );
  const changed = await read(f.parent);
  expect(changed[0].lessons[0].progress?.status).toBe('in_progress');
  expect(observed.at(-1)).toBe('hit');
  await f.as(f.parent, async () => {
    f.course.title = 'Live course';
    await f.course.save();
    f.lesson.externalUrl = 'https://user:password@school.example/lesson';
    await f.lesson.save();
  });
  const edited = await read();
  expect(edited[0].course?.title).toBe('Live course');
  expect(edited[0].lessons[0].lesson.sourceUrl).toBeUndefined();
  expect(edited[0].nextActionableLessonId).toBe(f.secondLesson.id);
  expect(observed.at(-1)).toBe('build');
  expect(await read()).toEqual(edited);
  expect(observed.at(-1)).toBe('hit');
  coursePlanReuse.clear();
  expect(await read()).toEqual(edited);
  expect(observed.at(-1)).toBe('build');
}

export async function assertPreparedOverview(f: Fixture) {
  let learnerAllowed = true;
  let catalogAllowed = true;
  const authorize = vi.fn(
    ({
      executor,
    }: {
      executor: DatabaseInterface;
    }): boolean | Promise<boolean> => learnerAllowed && executor === f.db,
  );
  const service = new LearnerPlanService(
    f.db,
    authorize,
    ({ executor }) => catalogAllowed && executor === f.db,
  );
  const page = <T>(work: () => Promise<T>) =>
    f.as(f.parent, () => withPageReadScope(work));
  const prepare = () =>
    page(() => service.listPlanOverview(f.parent, { prepare: true }));
  const verify = (prepared: Awaited<ReturnType<typeof prepare>>) =>
    page(() => service.verifyPreparedOverview(f.parent, prepared));

  const control = await page(() => service.listPlanOverview(f.parent));
  expect(service.canVerifyPreparedOverview(control)).toBe(false);
  const plans = await page(async () => {
    const result = await service.listPlanOverview(f.parent, { prepare: true });
    expect(service.canVerifyPreparedOverview(result)).toBe(true);
    expect(await service.verifyPreparedOverview(f.parent, result)).toBe(false);
    expect(
      await withoutPageReadScope(() =>
        service.verifyPreparedOverview(f.parent, result),
      ),
    ).toBe(false);
    return result;
  });
  expect(plans).toEqual(control);
  const project = vi.spyOn(service, 'listPlanOverview');
  authorize.mockClear();
  expect(await verify(plans)).toBe(true);
  expect(authorize).toHaveBeenCalled();
  expect(project).not.toHaveBeenCalled();
  expect(await verify(structuredClone(plans))).toBe(false);
  expect(Object.isFrozen(plans)).toBe(true);
  expect(Object.isFrozen(plans[0].lessons[0].lesson)).toBe(true);
  expect(() => plans.pop()).toThrow(TypeError);
  const foreign = { ...f.parent, tenantId: String(f.foreign.tenantId) };
  expect(
    await f.as(foreign, () =>
      withPageReadScope(() => service.verifyPreparedOverview(foreign, plans)),
    ),
  ).toBe(false);
  expect(
    await page(() =>
      withCallerOwnedDatabaseTransaction(f.db, () =>
        service.verifyPreparedOverview(f.parent, plans),
      ),
    ),
  ).toBe(false);
  expect(
    await f.as(f.own, () =>
      withPageReadScope(() => service.verifyPreparedOverview(f.own, plans)),
    ),
  ).toBe(false);
  expect(
    await f.as(f.parent, () => service.verifyPreparedOverview(f.parent, plans)),
  ).toBe(false);
  expect(
    await page(() =>
      new LearnerPlanService(
        {} as DatabaseInterface,
        () => true,
        () => true,
      ).verifyPreparedOverview(f.parent, plans),
    ),
  ).toBe(false);

  learnerAllowed = false;
  await expect(verify(plans)).rejects.toThrow(LearnerAuthorizationError);
  learnerAllowed = true;
  catalogAllowed = false;
  expect(await verify(plans)).toBe(false);
  expect((await prepare())[0].availability).toBe('unavailable');
  catalogAllowed = true;
  await f.as(f.own, () =>
    f.service.startLesson({
      ...f.own,
      enrollmentId: f.enrollment.id,
      lessonId: String(f.lesson.id),
    }),
  );
  expect(await verify(plans)).toBe(false);
  const started = await prepare();
  expect(await verify(started)).toBe(true);
  started[0].lessons[0].progress?.startedAt?.setTime(0);
  expect(await verify(started)).toBe(false);
  const beforeEdit = await prepare();
  await f.as(f.parent, async () => {
    f.lesson.title = 'Current title';
    await f.lesson.save();
  });
  expect(await verify(beforeEdit)).toBe(false);
  const beforeCourse = await prepare();
  await f.as(f.parent, async () => {
    f.course.title = 'Updated course';
    await f.course.save();
  });
  expect(await verify(beforeCourse)).toBe(false);
  const beforeOrder = await prepare();
  await f.as(f.parent, async () => {
    f.secondLesson.sortOrder = -1;
    await f.secondLesson.save();
  });
  expect(await verify(beforeOrder)).toBe(false);
  const beforeEnrollment = await prepare();
  await f.as(f.parent, async () => {
    const row = await (await EnrollmentCollection.create({ db: f.db })).get(
      f.enrollment.id,
    );
    if (!row) throw new Error('missing enrollment');
    row.status = 'paused';
    await row.save();
  });
  expect(await verify(beforeEnrollment)).toBe(false);
  const paused = await prepare();
  expect(await verify(paused)).toBe(true);
  let release!: () => void;
  let signal!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    signal = resolve;
  });
  authorize.mockImplementationOnce(async () => {
    signal();
    await gate;
    return true;
  });
  const pending = verify(paused);
  await entered;
  paused[0].progressEvidence?.at.setTime(0);
  release();
  expect(await pending).toBe(false);

  // A visible course can leave the catalog between requests, independently
  // of whether the host still grants the catalog read action.
  const visible = await prepare();
  await f.db.query('UPDATE courses SET tenant_id = ? WHERE id = ?', [
    String(f.foreign.tenantId),
    String(f.course.id),
  ]);
  expect(await verify(visible)).toBe(false);
  expect((await prepare())[0]).toMatchObject({
    availability: 'unavailable',
    course: null,
    lessons: [],
  });
}
