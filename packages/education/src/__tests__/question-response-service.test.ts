import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  createIsolatedTestDbFromManifest,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { ActivityAnswer, ActivityDefinition } from '../activity.js';
import {
  COURSE_AUTHORING_ACTIONS,
  type CourseAuthoringActor,
  CourseRequestKeyConflictError,
  LearnerAuthorizationError,
  type LearnerAuthorizer,
  QuestionAuthoringService,
  type QuestionContentInput,
  QuestionResponseCollection,
  QuestionResponseNotFoundError,
  QuestionResponseScopeError,
  QuestionResponseService,
  QuestionResponseValidationError,
  worksheetVersionId,
} from '../index.js';
import type { LessonQuestionRefInput } from '../question-contracts.js';
import { learnerFixture } from './learner-workflows.js';
import { submissionClasses } from './submission-workflows.js';

/*
 * Behavior-to-test matrix (guarded QuestionResponse write path):
 *  learner records on own effective lesson question ......... 'records'
 *  cannot respond for another learner / actor ............... 'other learners'
 *  cannot respond outside the effective set (upgrade, pins) . 'effective set'
 *  cannot read keys / rubrics / provenance .................. 'keyless reads'
 *  guardian reads and reviews, sees keys .................... 'guardian'
 *  corrections append and reference, never overwrite ........ 'corrections'
 *  request-key replay and conflict .......................... 'request keys'
 *  assistance recorded ...................................... 'corrections'
 *  cross-tenant isolation ................................... 'other learners'
 *  authorizer receives executor + operation ................. 'authorizer'
 *  question revisions are never mutated ..................... 'records'
 *  closed response shape / completion mode .................. 'validation'
 *  additive migration diff ................................. question-records.test.ts
 *    ('ships the schema change as an additive manifest diff'; question_responses
 *    is a table added by the same unreleased change, so the diff is unchanged)
 */
const classes = [
  ...new Set([
    ...submissionClasses,
    'EnrollmentParentNote',
    'AuthoredCourse',
    'Reading',
    'Video',
    'Worksheet',
    'Exercise',
    'CourseRevision',
    'LessonRevision',
    'CourseDraftHead',
    'CourseRelease',
    'ReleasedLesson',
    'CourseArchiveDecision',
    'CourseDiscardTombstone',
    'EnrollmentReleasePin',
    'CourseUpgradeChoice',
    'EnrollmentAutoUpgradeSkip',
    'LearningObjective',
    'LearningObjectiveRevision',
    'Question',
    'QuestionRevision',
    'QuestionResponse',
  ]),
];

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

const SECRET = 'SECRET-KEY-7';
const mcq = (prompt: string, extra: Partial<QuestionContentInput> = {}) =>
  ({
    prompt,
    responseType: 'multiple-choice',
    choices: [
      { id: 'a', label: 'One' },
      { id: 'b', label: 'Two' },
    ],
    answerKey: { correctChoiceIds: ['a'], explanation: SECRET },
    rubric: { criteria: [{ id: 'm', label: 'Method', maxPoints: 2 }] },
    provenance: 'supplied',
    ...extra,
  }) as QuestionContentInput;

async function setup(type: 'sqlite' | 'postgres' = 'sqlite') {
  let db: DatabaseInterface;
  if (type === 'postgres') {
    const isolated = await createIsolatedTestDbFromManifest({
      includeObjects: classes,
    });
    db = isolated.baseDb;
    cleanup.push(isolated.cleanup);
  } else {
    db = await getTestDatabase({ type, url: ':memory:', classes });
    cleanup.push(async () => db.close?.());
  }
  const f = await learnerFixture(db);
  const calls: Array<Parameters<LearnerAuthorizer>[0]> = [];
  const authorize: LearnerAuthorizer = (call) => {
    calls.push(call);
    return call.own || call.relationshipTypeId === f.guardianType.id;
  };
  const responses = new QuestionResponseService(db, authorize, () => true);
  const guardian: CourseAuthoringActor = {
    tenantId: f.own.tenantId,
    actorUserId: f.parent.actorUserId,
  };
  const authoring = new QuestionAuthoringService(
    db,
    (call) =>
      call.actorUserId === guardian.actorUserId &&
      COURSE_AUTHORING_ACTIONS.includes(call.action),
    { releaseReviewGate: () => ({ current: true, reviewId: 'review-1' }) },
  );
  const as = <T>(actor: CourseAuthoringActor, fn: () => Promise<T>) =>
    withTenant({ tenantId: actor.tenantId, userId: actor.actorUserId }, fn);
  let counter = 0;
  const key = (label = 'k') => `${label}-${++counter}`;
  const question = async (content: QuestionContentInput) =>
    (
      await as(guardian, () =>
        authoring.createQuestion({
          ...guardian,
          requestKey: key('q'),
          content,
        }),
      )
    ).headRevisionId;
  const course = await as(guardian, () =>
    authoring.createCourse({
      ...guardian,
      requestKey: key('course'),
      title: 'Fractions',
      levelMin: 3,
      levelMax: 4,
    }),
  );
  let expected = course.headRevisionId;
  const publish = async (
    lessons: Array<[string, Array<string | LessonQuestionRefInput>]>,
  ): Promise<{
    id: string;
    releaseCourseId: string;
    lessons: Array<{ lessonKey: string; lessonId: string }>;
  }> => {
    const saved = await as(guardian, () =>
      authoring.saveDraft({
        ...guardian,
        courseId: course.courseId,
        expectedHeadRevisionId: expected,
        requestKey: key('save'),
        draft: {
          title: 'Fractions',
          objectives: ['Add fractions'],
          levelMin: 3,
          levelMax: 4,
          provenance: 'supplied',
          sections: [
            {
              sectionKey: 'unit-1',
              title: 'Unit 1',
              lessons: lessons.map(([lessonKey, ids]) => ({
                lessonKey,
                title: lessonKey.toUpperCase(),
                lessonType: 'worksheet' as const,
                questions: ids.map((ref) =>
                  typeof ref === 'string' ? { questionRevisionId: ref } : ref,
                ),
                layoutParams: { columns: 2 },
              })),
            },
          ],
        },
      }),
    );
    expected = saved.headRevisionId;
    return as(guardian, () =>
      authoring.release({
        ...guardian,
        courseId: course.courseId,
        revisionId: saved.revisionId,
        requestKey: key('rel'),
      }),
    ) as never;
  };
  const q1 = await question(mcq('Q1'));
  const q2 = await question(
    mcq('Q2', {
      responseType: 'short-answer',
      answerKey: { acceptedAnswers: [SECRET] },
      choices: undefined,
    }),
  );
  const q3 = await question(mcq('Q3'));
  const rel1 = await publish([
    ['a', [q1, q2]],
    ['b', [q3]],
  ]);
  const enrollment = await f.as(f.parent, () =>
    f.service.enroll({
      ...f.parent,
      curriculumId: String(f.curriculum.id),
      courseId: rel1.releaseCourseId,
    }),
  );
  const enrollmentId = String(enrollment.id);
  await as(guardian, () =>
    authoring.pinEnrollment({
      ...guardian,
      enrollmentId,
      releaseId: rel1.id,
      requestKey: key('pin'),
      policyBasis: 'guardians-only',
    }),
  );
  const ids = (release: {
    lessons: Array<{ lessonKey: string; lessonId: string }>;
  }) =>
    Object.fromEntries(release.lessons.map((l) => [l.lessonKey, l.lessonId]));
  const lessons1 = ids(rel1);
  const learnerCall = (lessonKey: string) => ({
    ...f.own,
    enrollmentId,
    lessonId: lessonKey,
  });
  const record = (
    over: Partial<
      Parameters<QuestionResponseService['recordResponse']>[0]
    > = {},
  ) =>
    f.as(f.own, () =>
      responses.recordResponse({
        ...f.own,
        enrollmentId,
        lessonId: lessons1.a,
        questionRevisionId: q1,
        requestKey: key('r'),
        response: { choiceIds: ['a'] },
        ...over,
      }),
    );
  const correct = (
    over: Partial<
      Parameters<QuestionResponseService['recordGuardianCorrection']>[0]
    >,
  ) =>
    f.as(f.parent, () =>
      responses.recordGuardianCorrection({
        ...f.parent,
        enrollmentId,
        lessonId: lessons1.a,
        questionRevisionId: q1,
        requestKey: key('c'),
        correctsResponseId: '',
        ...over,
      }),
    );
  const readAs = (
    actor: typeof f.own | typeof f.parent,
    lessonId = lessons1.a,
  ) =>
    f.as(actor, () =>
      responses.readLessonResponses({ ...actor, enrollmentId, lessonId }),
    );
  return {
    db,
    f,
    calls,
    responses,
    authoring,
    courseId: course.courseId,
    guardian,
    as,
    key,
    publish,
    question,
    q1,
    q2,
    q3,
    rel1,
    enrollmentId,
    lessons1,
    ids,
    record,
    correct,
    readAs,
    learnerCall,
    upgrade: (releaseId: string) =>
      as(guardian, () =>
        authoring.upgradeEnrollment({
          ...guardian,
          enrollmentId,
          releaseId,
          requestKey: key('up'),
          policyBasis: 'guardians-only',
        }),
      ),
  };
}

describe('QuestionResponseService', () => {
  it('records: learner answers a question on their effective lesson', async () => {
    const s = await setup();
    const before = await s.db.list('question_revisions', {});
    const first = await s.record();
    expect(first).toMatchObject({
      attemptNumber: 1,
      completionMode: 'online',
      assistance: 'unknown',
      previousResponseId: null,
      byGuardian: false,
      questionRevisionId: s.q1,
      response: { choiceIds: ['a'] },
    });
    expect(first.worksheetVersionId).toMatch(/^wsv1-/);
    const second = await s.record({
      questionRevisionId: s.q2,
      response: { text: '3/4' },
      assistance: 'independent',
    });
    expect(second.assistance).toBe('independent');
    // A new attempt on the same question gets the next number and episode.
    const retry = await s.record();
    expect(retry.attemptNumber).toBe(2);
    expect(retry.episodeId).not.toBe(first.episodeId);
    // Question definitions are untouched.
    expect(await s.db.list('question_revisions', {})).toEqual(before);
    expect(await s.db.list('question_responses', {})).toHaveLength(3);
  });

  it('other learners: wrong actor, sibling, guardian attempt, other tenant', async () => {
    const s = await setup();
    const { f } = s;
    const base = { enrollmentId: s.enrollmentId, lessonId: s.lessons1.a };
    const attempt = (actor: typeof f.own, over = {}) =>
      f.as(actor, () =>
        s.responses.recordResponse({
          ...actor,
          ...base,
          questionRevisionId: s.q1,
          requestKey: s.key(),
          response: { choiceIds: ['a'] },
          ...over,
        }),
      );
    const sibling = {
      ...f.own,
      actorUserId: String(f.bob.user.id),
      learnerId: String(f.sibling.id),
    };
    const foreign = {
      tenantId: String(f.foreign.tenantId),
      actorUserId: String(f.stranger.user.id),
      learnerId: String(f.foreign.id),
    };
    for (const actor of [
      sibling,
      foreign,
      { ...f.own, actorUserId: String(f.bob.user.id) },
      { ...f.own, learnerId: String(f.sibling.id) },
    ])
      await expect(attempt(actor)).rejects.toBeInstanceOf(
        LearnerAuthorizationError,
      );
    // A guardian never starts an attempt for the learner.
    await expect(attempt(f.parent)).rejects.toBeInstanceOf(
      LearnerAuthorizationError,
    );
    // Ambient tenant must match.
    await expect(
      withTenant(
        { tenantId: foreign.tenantId, userId: f.own.actorUserId },
        () =>
          s.responses.recordResponse({
            ...f.own,
            ...base,
            questionRevisionId: s.q1,
            requestKey: s.key(),
            response: { text: 'x' },
          }),
      ),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    await expect(
      f.as(sibling, () =>
        s.responses.readLessonResponses({ ...sibling, ...base }),
      ),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    // A learner cannot reach a guardian action by claiming it.
    await expect(
      f.as(f.own, () =>
        s.responses.recordGuardianCorrection({
          ...f.own,
          ...base,
          questionRevisionId: s.q1,
          requestKey: s.key(),
          correctsResponseId: randomUUID(),
        }),
      ),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    expect(await s.db.list('question_responses', {})).toHaveLength(0);
  });

  it('effective set: unknown, other-lesson and post-upgrade questions are refused', async () => {
    const s = await setup();
    // A question of lesson b is not valid against lesson a.
    await expect(s.record({ questionRevisionId: s.q3 })).rejects.toBeInstanceOf(
      QuestionResponseScopeError,
    );
    await expect(
      s.record({ questionRevisionId: randomUUID() }),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
    await expect(
      s.record({ lessonId: String(s.f.wrongLesson.id) }),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
    // Start lesson a (pinned to release 1), then upgrade to release 2.
    await s.f.as(s.f.own, () =>
      s.f.service.startLesson({
        ...s.f.own,
        enrollmentId: s.enrollmentId,
        lessonId: s.lessons1.a,
      }),
    );
    const q1b = await s.question(mcq('Q1 new'));
    const q3b = await s.question(mcq('Q3 new'));
    const rel2 = await s.publish([
      ['a', [q1b]],
      ['b', [q3b]],
    ]);
    const r2 = s.ids(rel2);
    await s.upgrade(rel2.id);
    // Started lesson a stays on release 1: old question valid, new refused.
    expect((await s.record({ questionRevisionId: s.q1 })).attemptNumber).toBe(
      1,
    );
    await expect(
      s.record({ lessonId: r2.a, questionRevisionId: q1b }),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
    await expect(s.record({ questionRevisionId: q1b })).rejects.toBeInstanceOf(
      QuestionResponseScopeError,
    );
    // Unstarted lesson b follows release 2: old rev1 row and question refused.
    await expect(
      s.record({ lessonId: s.lessons1.b, questionRevisionId: s.q3 }),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
    await expect(
      s.record({ lessonId: r2.b, questionRevisionId: s.q3 }),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
    const ok = await s.record({ lessonId: r2.b, questionRevisionId: q3b });
    expect(ok.questionRevisionId).toBe(q3b);
    // An unpinned enrollment has no authored questions at all.
    await expect(
      s.f.as(s.f.own, () =>
        s.responses.recordResponse({
          ...s.f.own,
          enrollmentId: String(s.f.enrollment.id),
          lessonId: String(s.f.lesson.id),
          questionRevisionId: s.q1,
          requestKey: s.key(),
          response: { text: 'x' },
        }),
      ),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
  });

  it('batches revisions in the assigned tenant and rejects an incomplete worksheet', async () => {
    const s = await setup();
    const query = vi.spyOn(s.db, 'query');
    const read = () =>
      s.f.as(s.f.own, () =>
        s.responses.readReleasedLesson(s.learnerCall(s.lessons1.a)),
      );
    try {
      const view = await read();
      expect(
        view.worksheet.items.map((item) => item.questionRevisionId),
      ).toEqual([s.q1, s.q2]);
      expect(JSON.stringify(view)).not.toContain(SECRET);
      const batches = query.mock.calls.filter(([sql]) =>
        String(sql).includes(
          'FROM question_revisions WHERE tenant_id = ? AND id IN',
        ),
      );
      expect(batches).toHaveLength(1);
      expect(batches[0][1]).toEqual([s.f.own.tenantId, s.q1, s.q2]);
    } finally {
      query.mockRestore();
    }
    await s.db.query(
      'UPDATE question_revisions SET tenant_id = ? WHERE tenant_id = ? AND id = ?',
      [randomUUID(), s.f.own.tenantId, s.q2],
    );
    await expect(read()).rejects.toBeInstanceOf(QuestionResponseScopeError);
  });

  it('keyless reads: the learner never receives keys, rubrics or provenance', async () => {
    const s = await setup();
    await s.record();
    const view = await s.readAs(s.f.own);
    expect(view.worksheet.audience).toBe('learner');
    expect(view.worksheet.items.map((i) => i.questionRevisionId)).toEqual([
      s.q1,
      s.q2,
    ]);
    const text = JSON.stringify(view);
    for (const leak of [
      SECRET,
      'correctChoiceIds',
      'answerKey',
      'rubric',
      'Method',
      'fieldProvenance',
      'acceptedAnswers',
    ])
      expect(text).not.toContain(leak);
    // Only the actor decides the audience; there is no request flag.
    expect(view.responses).toHaveLength(1);
    // Another lesson of the enrollment is a different bundle; unknown is refused.
    await expect(
      s.readAs(s.f.own, String(s.f.wrongLesson.id)),
    ).rejects.toBeInstanceOf(QuestionResponseScopeError);
  });

  it('guardian: reads responses with keys and records review corrections', async () => {
    const s = await setup();
    const first = await s.record();
    const view = await s.readAs(s.f.parent);
    expect(view.worksheet.audience).toBe('guardian');
    const keyed = view.worksheet.items as Array<{
      answerKey: unknown;
      rubric: unknown;
    }>;
    expect(JSON.stringify(keyed[0].answerKey)).toContain(SECRET);
    expect(keyed[0].rubric).toMatchObject({ criteria: [{ id: 'm' }] });
    expect(view.responses.map((r) => r.id)).toEqual([first.id]);
    // The guardian without a relationship, or a learner, gets no review access.
    await expect(
      s.readAs({
        ...s.f.parent,
        guardianRelationshipId: randomUUID(),
      } as never),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    await expect(
      s.readAs({ ...s.f.parent, guardianRelationshipId: undefined } as never),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
  });

  it('corrections: append, reference the corrected response, record assistance', async () => {
    const s = await setup();
    const first = await s.record({ response: { choiceIds: ['b'] } });
    const fix = await s.correct({
      correctsResponseId: first.id,
      response: { choiceIds: ['a'] },
      assistance: 'assisted',
    });
    expect(fix).toMatchObject({
      previousResponseId: first.id,
      episodeId: first.episodeId,
      attemptNumber: 1,
      assistance: 'assisted',
      byGuardian: true,
      completionMode: 'online',
      response: { choiceIds: ['a'] },
    });
    // Assistance-only note keeps the corrected answer.
    const note = await s.correct({
      correctsResponseId: fix.id,
      assistance: 'independent',
    });
    expect(note.response).toEqual({ choiceIds: ['a'] });
    expect(note.assistance).toBe('independent');
    // The learner may correct their own answer; history is never rewritten.
    const own = await s.record({
      correctsResponseId: note.id,
      response: { choiceIds: ['b'] },
    });
    expect(own).toMatchObject({
      previousResponseId: note.id,
      attemptNumber: 1,
      byGuardian: false,
    });
    const rows = await s.readAs(s.f.parent);
    expect(rows.responses.map((r) => r.id)).toEqual([
      first.id,
      fix.id,
      note.id,
      own.id,
    ]);
    expect(rows.responses[0].response).toEqual({ choiceIds: ['b'] });
    expect(rows.responses[0].assistance).toBe('unknown');
    // Correcting an unknown or another question's response is refused.
    await expect(
      s.correct({ correctsResponseId: randomUUID() }),
    ).rejects.toBeInstanceOf(QuestionResponseNotFoundError);
    const other = await s.record({
      questionRevisionId: s.q2,
      response: { text: 'x' },
    });
    await expect(
      s.correct({ correctsResponseId: other.id }),
    ).rejects.toBeInstanceOf(QuestionResponseNotFoundError);
    await expect(s.correct({ correctsResponseId: '' })).rejects.toBeInstanceOf(
      QuestionResponseValidationError,
    );
    // Rows cannot be rewritten or erased even by the trusted collection.
    const collection = await QuestionResponseCollection.create({ db: s.db });
    const stored = await s.f.as(s.f.own, () =>
      collection.get({ id: first.id }, { cache: false }),
    );
    await expect(stored?.save()).rejects.toThrow();
    await expect(stored?.delete()).rejects.toThrow();
  });

  it('request keys: replay returns the same row, a different payload conflicts', async () => {
    const s = await setup();
    const requestKey = s.key('same');
    const first = await s.record({ requestKey });
    expect(await s.record({ requestKey })).toEqual(first);
    expect(await s.db.list('question_responses', {})).toHaveLength(1);
    for (const over of [
      { response: { choiceIds: ['b'] } },
      { questionRevisionId: s.q2, response: { text: 'x' } },
      { assistance: 'assisted' as const },
    ])
      await expect(s.record({ requestKey, ...over })).rejects.toBeInstanceOf(
        CourseRequestKeyConflictError,
      );
    // A retry after the lesson left scope still replays.
    const fix = await s.correct({
      requestKey: 'fix-1',
      correctsResponseId: first.id,
      assistance: 'assisted',
    });
    expect(
      await s.correct({
        requestKey: 'fix-1',
        correctsResponseId: first.id,
        assistance: 'assisted',
      }),
    ).toEqual(fix);
    await expect(
      s.correct({
        requestKey: 'fix-1',
        correctsResponseId: first.id,
        assistance: 'independent',
      }),
    ).rejects.toBeInstanceOf(CourseRequestKeyConflictError);
    expect(await s.db.list('question_responses', {})).toHaveLength(2);
  });

  it('validation: closed shape, known choices and parts, online only', async () => {
    const s = await setup();
    const cases: Array<Record<string, unknown>> = [
      { response: {} },
      { response: { choiceIds: ['zzz'] } },
      { response: { unexpected: 1 } },
      { response: { text: 5 } },
      { response: { numeric: Number.NaN } },
      { response: { choiceIds: ['a', 'a'] } },
      { response: { parts: { nope: { text: 'x' } } } },
      { response: { parts: [] } },
      { response: 'x' },
      { requestKey: '' },
      { requestKey: 'has space' },
      { completionMode: 'printable' },
      { assistance: 'maybe' },
      { questionRevisionId: '' },
    ];
    for (const over of cases)
      await expect(s.record(over as never)).rejects.toBeInstanceOf(
        QuestionResponseValidationError,
      );
    expect(await s.db.list('question_responses', {})).toHaveLength(0);
  });

  it('authorizer: receives the executor, operation and tenant-bound identity', async () => {
    const s = await setup();
    s.calls.length = 0;
    await s.record();
    await s.readAs(s.f.parent);
    const actions = s.calls.map((c) => c.action);
    expect(actions).toContain('education.learner.respond');
    expect(actions).toContain('education.learner.review-response');
    for (const call of s.calls) {
      expect(call.executor).toBeTruthy();
      expect(call.tenantId).toBe(s.f.own.tenantId);
    }
    // A host denial writes nothing.
    const denied = new QuestionResponseService(
      s.db,
      () => false,
      () => true,
    );
    await expect(
      s.f.as(s.f.own, () =>
        denied.recordResponse({
          ...s.f.own,
          enrollmentId: s.enrollmentId,
          lessonId: s.lessons1.a,
          questionRevisionId: s.q1,
          requestKey: s.key(),
          response: { text: 'x' },
        }),
      ),
    ).rejects.toBeInstanceOf(LearnerAuthorizationError);
    // A throwing authorizer fails closed.
    const throwing = new QuestionResponseService(
      s.db,
      () => {
        throw new Error('policy down');
      },
      () => true,
    );
    await expect(
      s.f.as(s.f.own, () =>
        throwing.readLessonResponses({
          ...s.f.own,
          enrollmentId: s.enrollmentId,
          lessonId: s.lessons1.a,
        }),
      ),
    ).rejects.toThrow();
    expect(await s.db.list('question_responses', {})).toHaveLength(1);
  });
});

const grouping: ActivityDefinition = {
  version: 1,
  component: 'equal-groups',
  componentVersion: 1,
  instructions: 'Distribute the ice time.',
  theme: { id: 'hockey', revision: 'rink-v1' },
  paper: {
    reference: 'Time strips A',
    instructions: 'Shade and label the minutes for each line.',
  },
  settings: {
    items: Array.from({ length: 12 }, (_, index) => ({
      id: `m${index + 1}`,
      label: `Minute ${index + 1}`,
    })),
    groups: ['a', 'b', 'c'].map((id) => ({ id, label: `Line ${id}` })),
  },
};
const placement = (first: number, second: number): ActivityAnswer => ({
  kind: 'placement',
  placements: Object.fromEntries(
    grouping.settings.items.map(({ id }, index) => [
      id,
      index < first ? 'a' : index < first + second ? 'b' : 'c',
    ]),
  ),
});
const groupingQuestion = (
  prompt: string,
  teachingMaterial?: QuestionContentInput['teachingMaterial'],
): QuestionContentInput => ({
  prompt,
  responseType: 'activity',
  provenance: 'supplied',
  activity: grouping,
  teachingMaterial,
});
const groupingMarking = {
  kind: 'group-counts',
  counts: { a: 4, b: 4, c: 4 },
} as const;

async function setupActivity(type: 'sqlite' | 'postgres') {
  const s = await setup(type);
  const objective = await s.as(s.guardian, () =>
    s.authoring.createLearningObjective({
      ...s.guardian,
      requestKey: s.key('obj'),
      externalKey: 'share-equally',
      objective: { statement: 'Share a quantity equally among groups.' },
    }),
  );
  const question = (content: QuestionContentInput) =>
    s.question({ ...content, objectiveIds: [objective.id] });
  const same = await question(
    groupingQuestion('Try another time strip.', {
      marking: groupingMarking,
    }),
  );
  const later = await question(
    groupingQuestion('Compare a later schedule.', {
      marking: groupingMarking,
    }),
  );
  const activity = await question(
    groupingQuestion('Share 12 minutes fairly.', {
      marking: groupingMarking,
      hints: ['Read each line label.', 'Check the minutes in each line.'],
      workedSolution:
        'Twelve shared among three lines gives four minutes apiece.',
      followUps: {
        sameLessonQuestionRevisionId: same,
        laterQuestionRevisionId: later,
      },
    }),
  );
  const manual = await question(groupingQuestion('Show your own strategy.'));
  const release = await s.publish([
    [
      'a',
      [activity, { questionRevisionId: same, purpose: 'practice' }, manual],
    ],
    ['b', [s.q3, { questionRevisionId: later, purpose: 'practice' }]],
    ['c', [manual]],
  ]);
  await s.upgrade(release.id);
  const lessons = s.ids(release);
  const lesson = (lessonId: string) => s.learnerCall(lessonId);
  const a = await s.f.as(s.f.own, () =>
    s.responses.readReleasedLesson(lesson(lessons.a)),
  );
  const b = await s.f.as(s.f.own, () =>
    s.responses.readReleasedLesson(lesson(lessons.b)),
  );
  const c = await s.f.as(s.f.own, () =>
    s.responses.readReleasedLesson(lesson(lessons.c)),
  );
  const input = {
    ...lesson(lessons.a),
    worksheetVersionId: a.worksheet.worksheetVersionId,
    questionRevisionId: activity,
    answer: placement(5, 4),
  };
  const check = (
    over: Partial<Parameters<QuestionResponseService['checkActivity']>[0]> = {},
  ) =>
    s.f.as(s.f.own, () =>
      s.responses.checkActivity({
        ...input,
        requestKey: s.key('check'),
        ...over,
      }),
    );
  const prepare = (
    questionRevisionId: string,
    sourceResponseId: string,
    lessonId = lessons.a,
  ) =>
    s.f.as(s.f.own, () =>
      s.responses.readPreparedActivity({
        ...lesson(lessonId),
        questionRevisionId,
        sourceResponseId,
      }),
    );
  return {
    ...s,
    question,
    a,
    b,
    c,
    lessons,
    activity,
    manual,
    same,
    later,
    input,
    check,
    prepare,
    attemptRows: () =>
      s.db.list('question_responses', {
        tenant_id: input.tenantId,
        learner_id: input.learnerId,
        enrollment_id: input.enrollmentId,
      }),
  };
}

function activityChecks(type: 'sqlite' | 'postgres') {
  describe.skipIf(type === 'postgres' && !isPostgresAvailable())(
    `QuestionResponseService structured Check (${type})`,
    () => {
      it('stores original arrangements, result and exact visible revision through later Checks and guardian correction', async () => {
        const s = await setupActivity(type);
        const requestKey = s.key();
        const first = await s.check({ requestKey });
        expect(first).toMatchObject({
          completionMode: 'interactive',
          assistance: 'unknown',
          attemptNumber: 1,
          response: { activity: placement(5, 4) },
          activityCheck: {
            prompt: 'Share 12 minutes fairly.',
            definition: grouping,
            outcome: 'incorrect',
            reviewFlagged: true,
            assistanceShown: {
              type: 'hint',
              index: 0,
              text: 'Read each line label.',
            },
          },
        });
        const second = await s.check();
        expect(second.episodeId).not.toBe(first.episodeId);
        expect(second.attemptNumber).toBe(2);
        expect(second.response).toEqual(first.response);
        expect(second.activityCheck?.assistanceShown).toMatchObject({
          type: 'hint',
          index: 1,
        });
        const third = await s.check({ answer: placement(4, 4) });
        expect(third).toMatchObject({
          attemptNumber: 3,
          assistance: 'assisted',
          response: { activity: placement(4, 4) },
          activityCheck: { outcome: 'correct', reviewFlagged: false },
        });
        expect(third.activityCheck?.assistanceShown).toBeUndefined();
        const corrected = await s.correct({
          lessonId: s.lessons.a,
          questionRevisionId: s.activity,
          correctsResponseId: first.id,
          response: { activity: placement(4, 4) },
          assistance: 'assisted',
        });
        expect(corrected).toMatchObject({
          previousResponseId: first.id,
          episodeId: first.episodeId,
          byGuardian: true,
          attemptNumber: 1,
          response: { activity: placement(4, 4) },
          activityCheck: { outcome: 'correct', reviewFlagged: false },
        });
        expect(corrected.activityCheck?.assistanceShown).toBeUndefined();
        expect(
          await s.check({
            requestKey,
            assistance: 'independent',
            practice: { hintsEnabled: false, reviewFlagsEnabled: false },
          }),
        ).toEqual(first);
        await expect(
          s.check({ requestKey, answer: placement(4, 4) }),
        ).rejects.toBeInstanceOf(CourseRequestKeyConflictError);
        const parent = await s.readAs(s.f.parent, s.lessons.a);
        const learner = await s.readAs(s.f.own, s.lessons.a);
        expect(parent.responses).toEqual([first, corrected, second, third]);
        expect(learner.responses).toEqual(parent.responses);
        expect(JSON.stringify(learner)).not.toMatch(
          /workedSolution|marking|group-counts|followUps/,
        );
      });

      it('unlocks only authored same-lesson and later practice from an eligible worked solution', async () => {
        const s = await setupActivity(type);
        const source = await s.check({
          practice: { hintsEnabled: false, reviewFlagsEnabled: false },
        });
        expect(source.activityCheck).toMatchObject({
          outcome: 'incorrect',
          reviewFlagged: false,
        });
        expect(source.activityCheck?.assistanceShown).toBeUndefined();
        expect(
          s.a.worksheet.items.map((item) => item.questionRevisionId),
        ).toEqual([s.activity, s.manual]);
        expect(
          s.b.worksheet.items.map((item) => item.questionRevisionId),
        ).toEqual([s.q3]);
        expect(s.a.worksheet.worksheetVersionId).toBe(
          worksheetVersionId(
            s.a.worksheet.items.map(
              ({ questionRevisionId, section, column }) => ({
                questionRevisionId,
                section,
                column,
              }),
            ),
            s.a.worksheet.layoutParams,
          ),
        );
        for (const id of [s.same, s.later])
          expect(JSON.stringify(s.a)).not.toContain(id);
        await expect(s.prepare(s.same, source.id)).rejects.toBeInstanceOf(
          QuestionResponseScopeError,
        );
        const sameLessonAttempt = {
          questionRevisionId: s.same,
          answer: placement(4, 4),
        };
        await expect(s.check(sameLessonAttempt)).rejects.toBeInstanceOf(
          QuestionResponseScopeError,
        );
        await expect(
          s.check({ ...sameLessonAttempt, sourceResponseId: source.id }),
        ).rejects.toBeInstanceOf(QuestionResponseScopeError);
        expect((await s.check()).activityCheck?.assistanceShown).toMatchObject({
          type: 'hint',
          index: 0,
        });
        expect((await s.check()).activityCheck?.assistanceShown).toMatchObject({
          type: 'hint',
          index: 1,
        });
        const requestKey = s.key('solution');
        const fresh = await s.check({ requestKey });
        expect(fresh.activityCheck?.assistanceShown).toEqual({
          type: 'solution',
          text: 'Twelve shared among three lines gives four minutes apiece.',
          followUps: {
            sameLesson: {
              lessonId: s.lessons.a,
              lessonRevisionId: s.a.lessonRevisionId,
              questionRevisionId: s.same,
              worksheetVersionId: s.a.worksheet.worksheetVersionId,
            },
            laterLesson: {
              lessonId: s.lessons.b,
              lessonRevisionId: s.b.lessonRevisionId,
              questionRevisionId: s.later,
              worksheetVersionId: s.b.worksheet.worksheetVersionId,
            },
          },
        });
        expect(
          (await s.readAs(s.f.own, s.lessons.a)).preparedActivities,
        ).toEqual([
          {
            lessonId: s.lessons.a,
            lessonRevisionId: s.a.lessonRevisionId,
            questionRevisionId: s.same,
            worksheetVersionId: s.a.worksheet.worksheetVersionId,
            sourceResponseId: fresh.id,
            position: 'sameLesson',
          },
        ]);
        expect(
          (await s.readAs(s.f.own, s.lessons.b)).preparedActivities,
        ).toEqual([
          {
            lessonId: s.lessons.b,
            lessonRevisionId: s.b.lessonRevisionId,
            questionRevisionId: s.later,
            worksheetVersionId: s.b.worksheet.worksheetVersionId,
            sourceResponseId: fresh.id,
            position: 'laterLesson',
          },
        ]);
        expect(
          (await s.readAs(s.f.parent, s.lessons.b)).preparedActivities,
        ).toBeUndefined();
        expect(await s.check({ requestKey })).toEqual(fresh);
        expect(
          (await s.check()).activityCheck?.assistanceShown,
        ).toBeUndefined();
        expect(await s.prepare(s.same, fresh.id)).toMatchObject({
          prompt: 'Try another time strip.',
          definition: grouping,
        });
        expect(await s.prepare(s.later, fresh.id, s.lessons.b)).toMatchObject({
          prompt: 'Compare a later schedule.',
          definition: grouping,
        });
        await expect(s.prepare(s.later, fresh.id)).rejects.toBeInstanceOf(
          QuestionResponseScopeError,
        );
        await expect(
          s.prepare(s.q3, fresh.id, s.lessons.b),
        ).rejects.toBeInstanceOf(QuestionResponseScopeError);
        const attempt = await s.check({
          ...sameLessonAttempt,
          sourceResponseId: fresh.id,
        });
        expect(attempt.activityCheck).toMatchObject({
          outcome: 'correct',
          practiceSourceResponseId: fresh.id,
        });
        const past = await s.readAs(s.f.parent, s.lessons.a);
        expect(past.responses.find(({ id }) => id === attempt.id)).toEqual(
          attempt,
        );
      });

      it('rejects invalid values, worksheet and lesson mismatches, legacy bypasses and unauthorized actors', async () => {
        const s = await setupActivity(type);
        const stale = s.b.worksheet.worksheetVersionId;
        await expect(
          s.check({ worksheetVersionId: stale }),
        ).rejects.toBeInstanceOf(QuestionResponseScopeError);
        await expect(
          s.check({ lessonId: s.lessons.b, worksheetVersionId: stale }),
        ).rejects.toBeInstanceOf(QuestionResponseScopeError);
        await expect(
          s.check({
            questionRevisionId: s.q3,
            lessonId: s.lessons.b,
            worksheetVersionId: stale,
          }),
        ).rejects.toBeInstanceOf(QuestionResponseValidationError);
        await expect(
          s.check({
            answer: { kind: 'placement', placements: { unknown: 'a' } },
          }),
        ).rejects.toBeInstanceOf(QuestionResponseValidationError);
        await expect(
          s.record({
            lessonId: s.lessons.a,
            questionRevisionId: s.activity,
            response: { text: 'skip Check' },
          }),
        ).rejects.toBeInstanceOf(QuestionResponseValidationError);
        const { f } = s;
        for (const actor of [
          f.parent,
          { ...f.own, learnerId: String(f.sibling.id) },
          { ...f.own, tenantId: String(f.foreign.tenantId) },
        ]) {
          await expect(
            f.as(actor, () =>
              s.responses.checkActivity({
                ...s.input,
                ...actor,
                requestKey: s.key(),
              }),
            ),
          ).rejects.toBeInstanceOf(LearnerAuthorizationError);
        }
        expect(await s.attemptRows()).toHaveLength(0);
        const original = await s.check({ questionRevisionId: s.manual });
        expect(original.activityCheck).toMatchObject({
          outcome: 'ungraded',
          reviewFlagged: false,
        });
        expect(original.activityCheck?.assistanceShown).toBeUndefined();
        const corrects = {
          questionRevisionId: s.manual,
          correctsResponseId: original.id,
        };
        await expect(
          s.correct({
            ...corrects,
            lessonId: s.lessons.c,
          }),
        ).rejects.toBeInstanceOf(QuestionResponseNotFoundError);
        expect((await s.readAs(s.f.parent, s.lessons.c)).responses).toEqual([]);
        await expect(
          s.correct({
            ...corrects,
            lessonId: s.lessons.a,
            response: { text: 'skip evaluation' },
          }),
        ).rejects.toBeInstanceOf(QuestionResponseValidationError);
        expect(await s.attemptRows()).toHaveLength(1);
      });

      it('paginates only effective assigned lessons with activity Checks for an authorized guardian', async () => {
        const s = await setupActivity(type);
        const { f } = s;
        const list = (over: { cursor?: string; limit?: number } = {}) =>
          f.as(f.parent, () =>
            s.responses.listActivityResponseLessons({
              ...f.parent,
              enrollmentId: s.enrollmentId,
              ...over,
            }),
          );
        const empty = { lessons: [], nextCursor: null };
        const lesson = (lessonId: string) => ({
          enrollmentId: s.enrollmentId,
          lessonId,
        });
        expect(await list()).toEqual(empty);
        await s.record({
          lessonId: s.lessons.b,
          questionRevisionId: s.q3,
        });
        expect(await list()).toEqual(empty);
        await f.as(f.own, () =>
          f.service.startLesson(s.learnerCall(s.lessons.a)),
        );
        const first = await s.check({
          assistance: 'independent',
          answer: placement(4, 4),
        });
        expect(first.assistance).toBe('independent');
        await s.check({ answer: placement(4, 4) });
        await s.correct({
          lessonId: s.lessons.a,
          questionRevisionId: s.activity,
          correctsResponseId: first.id,
          assistance: 'assisted',
        });
        await s.check({
          lessonId: s.lessons.c,
          worksheetVersionId: s.c.worksheet.worksheetVersionId,
          questionRevisionId: s.manual,
        });

        const [firstId, secondId] = [s.lessons.a, s.lessons.c].sort();
        const page = await list({ limit: 1 });
        expect(page).toEqual({
          lessons: [lesson(firstId)],
          nextCursor: firstId,
        });
        expect(
          await list({ limit: 1, cursor: page.nextCursor ?? undefined }),
        ).toEqual({
          lessons: [lesson(secondId)],
          nextCursor: null,
        });
        expect(await list({ cursor: secondId })).toEqual(empty);
        await expect(list({ limit: 101 })).rejects.toBeInstanceOf(
          QuestionResponseValidationError,
        );
        await expect(list({ cursor: 'bad cursor' })).rejects.toBeInstanceOf(
          QuestionResponseValidationError,
        );

        for (const actor of [
          f.own,
          { ...f.parent, guardianRelationshipId: randomUUID() },
          { ...f.parent, learnerId: String(f.sibling.id) },
          { ...f.parent, tenantId: String(f.foreign.tenantId) },
        ]) {
          await expect(
            f.as(actor, () =>
              s.responses.listActivityResponseLessons({
                ...actor,
                enrollmentId: s.enrollmentId,
              }),
            ),
          ).rejects.toBeInstanceOf(LearnerAuthorizationError);
        }
        const next = await s.publish([
          ['a', [s.q1]],
          ['b', [s.q3]],
        ]);
        await s.upgrade(next.id);
        await s.as(s.guardian, () =>
          s.authoring.archive({
            ...s.guardian,
            courseId: s.courseId,
            requestKey: s.key('archive'),
          }),
        );
        expect(await list()).toEqual({
          lessons: [lesson(s.lessons.a)],
          nextCursor: null,
        });
      });

      it('rolls back attempts and prepared assistance together and replays the original after an edition upgrade', async () => {
        const s = await setupActivity(type);
        const requestKey = s.key();
        await expect(
          s.f.as(s.f.own, () =>
            s.responses.withTransaction(async (transaction) => {
              await transaction.checkActivity({ ...s.input, requestKey });
              throw new Error('roll back the first hint');
            }),
          ),
        ).rejects.toThrow('roll back the first hint');
        expect(await s.attemptRows()).toHaveLength(0);
        const first = await s.check({ requestKey });
        expect(first.activityCheck?.assistanceShown).toMatchObject({
          type: 'hint',
          index: 0,
        });
        await s.f.as(s.f.own, () =>
          s.f.service.startLesson(s.learnerCall(s.lessons.a)),
        );
        const unstarted = {
          lessonId: s.lessons.c,
          worksheetVersionId: s.c.worksheet.worksheetVersionId,
          questionRevisionId: s.manual,
        };
        const unstartedKey = s.key();
        const unstartedAttempt = await s.check({
          ...unstarted,
          requestKey: unstartedKey,
        });
        const nextQuestion = await s.question({
          ...groupingQuestion('Share in a new rink.', {
            marking: groupingMarking,
          }),
          activity: {
            ...grouping,
            theme: { id: 'hockey', revision: 'rink-v2' },
          },
        });
        const replacement = await s.publish([
          ['a', [nextQuestion]],
          ['b', [nextQuestion]],
        ]);
        await s.upgrade(replacement.id);
        await expect(s.check(unstarted)).rejects.toBeInstanceOf(
          QuestionResponseScopeError,
        );
        expect(
          await s.check({ ...unstarted, requestKey: unstartedKey }),
        ).toEqual(unstartedAttempt);
        expect(await s.check({ requestKey })).toEqual(first);
        expect((await s.readAs(s.f.parent, s.lessons.a)).responses).toEqual([
          first,
        ]);
        const nextLessonId = s.ids(replacement).b;
        const nextLesson = await s.f.as(s.f.own, () =>
          s.responses.readReleasedLesson(s.learnerCall(nextLessonId)),
        );
        const newer = await s.check({
          questionRevisionId: nextQuestion,
          lessonId: nextLessonId,
          worksheetVersionId: nextLesson.worksheet.worksheetVersionId,
        });
        expect(newer.activityCheck?.definition.theme?.revision).toBe('rink-v2');
        expect(first.activityCheck?.definition.theme?.revision).toBe('rink-v1');
        expect(await s.attemptRows()).toHaveLength(3);
      });
    },
  );
}

activityChecks('sqlite');
activityChecks('postgres');
