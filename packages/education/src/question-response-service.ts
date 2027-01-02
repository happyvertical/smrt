import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type ActivityAnswer,
  type ActivityDefinition,
  type ActivityTeachingMaterial,
  ActivityValidationError,
  evaluateActivityAnswer,
  normalizeActivityAnswer,
} from './activity.js';
import {
  CourseRequestKeyConflictError,
  type EffectiveLessonView,
} from './course-authoring-contracts.js';
import { resolveEnrollmentLessons } from './course-release-scope.js';
import { groupSharingDigest } from './group-sharing-hash.js';
import {
  LearnerAuthorizationError,
  type LearnerRequest,
  LearnerService,
} from './learner-service.js';
import {
  type LearnerLessonView,
  type LessonLayoutParams,
  type LessonQuestionRefInput,
  QUESTION_COMPLETION_MODES,
  type QuestionAssistance,
  type QuestionChoice,
  type QuestionCompletionMode,
  type QuestionProvenance,
  type QuestionResponseType,
  type QuestionRevisionView,
  type QuestionSubpart,
} from './question-contracts.js';
import {
  type QuestionResponse,
  QuestionResponseCollection,
} from './question-models.js';
import {
  buildGuardianWorksheet,
  buildLearnerWorksheet,
  canonical,
  worksheetVersionId,
} from './question-render.js';
import {
  type ActivityCheckReceipt,
  type ActivityResponseLessonPage,
  type LessonQuestionResponses,
  type PreparedActivityAssignment,
  type PreparedActivityFollowUps,
  type PreparedActivityReference,
  type PreparedActivityView,
  type QuestionResponseContent,
  QuestionResponseNotFoundError,
  QuestionResponseScopeError,
  QuestionResponseValidationError,
  type QuestionResponseView,
} from './question-response-contracts.js';

type Row = Record<string, unknown>;
const KEY = /^[A-Za-z0-9._:@/-]{1,200}$/;
const ASSISTANCE: readonly QuestionAssistance[] = [
  'independent',
  'assisted',
  'unknown',
];
const MAX_TEXT = 20000;
const MAX_ACTIVITY_LESSON_PAGE_SIZE = 100;
const DEFAULT_ACTIVITY_LESSON_PAGE_SIZE = 25;
const ORIGINAL_ACTIVITY_SCOPE = `
  response.tenant_id = ? AND response.learner_id = ? AND response.enrollment_id = ?
  AND response.completion_mode = 'interactive'
  AND response.activity_check_json IS NOT NULL
  AND response.previous_response_id IS NULL`;
const bad = (message: string) => new QuestionResponseValidationError(message);

type AtomContent = {
  text?: string;
  numeric?: number;
  choiceIds?: string[];
};
function atom(value: unknown, where: string): AtomContent {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw bad(`${where} must be an object`);
  const out: AtomContent = {};
  for (const [key, member] of Object.entries(value)) {
    if (key === 'text') {
      if (typeof member !== 'string' || member.length > MAX_TEXT)
        throw bad(`${where} text is invalid`);
      out.text = member;
    } else if (key === 'numeric') {
      if (typeof member !== 'number' || !Number.isFinite(member))
        throw bad(`${where} numeric is invalid`);
      out.numeric = member;
    } else if (key === 'choiceIds') {
      if (
        !Array.isArray(member) ||
        member.length > 100 ||
        member.some((id) => typeof id !== 'string' || !id || id.length > 200) ||
        new Set(member).size !== member.length
      )
        throw bad(`${where} choiceIds are invalid`);
      out.choiceIds = [...member];
    } else if (key !== 'parts' || where !== 'response')
      throw bad(`${where} has an unsupported member`);
  }
  return out;
}
/** Closed-shape check: no member other than the documented ones is accepted. */
function normalizeContent(input: unknown): QuestionResponseContent {
  const content: QuestionResponseContent = atom(input, 'response');
  const parts = (input as Row).parts;
  if (parts !== undefined) {
    if (!parts || typeof parts !== 'object' || Array.isArray(parts))
      throw bad('response parts must be an object');
    const entries = Object.entries(parts);
    if (entries.length > 100) throw bad('response has too many parts');
    content.parts = {};
    for (const [partKey, value] of entries) {
      if (!KEY.test(partKey)) throw bad('response part key is invalid');
      content.parts[partKey] = atom(value, 'part');
    }
  }
  if (Object.keys(content).length === 0) throw bad('response is empty');
  return content;
}
function checkAgainst(content: QuestionResponseContent, revision: Row) {
  const choices = new Set(
    (JSON.parse(String(revision.choices_json)) as QuestionChoice[]).map(
      (c) => c.id,
    ),
  );
  const subparts = new Set(
    (JSON.parse(String(revision.subparts_json)) as QuestionSubpart[]).map(
      (p) => p.partKey,
    ),
  );
  const unknownChoice = (ids?: string[]) => ids?.some((id) => !choices.has(id));
  if (unknownChoice(content.choiceIds))
    throw bad('response names a choice the question does not have');
  for (const [partKey, part] of Object.entries(content.parts ?? {})) {
    if (!subparts.has(partKey))
      throw bad('response names a part the question does not have');
    if (unknownChoice(part.choiceIds))
      throw bad('response names a choice the question does not have');
  }
}

/** Never reads or carries keys for the learner audience; guardians get them. */
export function revisionView(row: Row, keyed: boolean): QuestionRevisionView {
  const parse = (value: unknown) => JSON.parse(String(value));
  return {
    id: String(row.id),
    questionId: String(row.question_id),
    parentRevisionId: row.parent_revision_id
      ? String(row.parent_revision_id)
      : null,
    sequence: Number(row.sequence),
    prompt: String(row.prompt),
    responseType: String(row.response_type) as QuestionResponseType,
    choices: parse(row.choices_json),
    subparts: parse(row.subparts_json),
    media: parse(row.media_json),
    // Objective wording is authoring data; the worksheet bundles do not use it.
    objectives: [],
    conceptIds: parse(row.concept_ids_json),
    activity: row.activity_json ? parse(row.activity_json) : null,
    teachingMaterial:
      keyed && row.teaching_material_json
        ? parse(row.teaching_material_json)
        : null,
    answerKey: keyed && row.answer_key_json ? parse(row.answer_key_json) : null,
    rubric: keyed && row.rubric_json ? parse(row.rubric_json) : null,
    pointsPossible:
      row.points_possible === null || row.points_possible === undefined
        ? null
        : Number(row.points_possible),
    provenance: String(row.provenance) as QuestionProvenance,
    fieldProvenance: keyed ? parse(row.field_provenance_json) : {},
    authorUserId: '',
    delegatingGuardianUserId: null,
    delegationId: null,
    recordedAt: new Date(row.recorded_at as string | Date).toISOString(),
  };
}

type LessonRequest = LearnerRequest & {
  enrollmentId: string;
  lessonId: string;
};
type ResponseWriteRequest = LessonRequest & {
  questionRevisionId: string;
  requestKey: string;
};
export type RecordQuestionResponseRequest = ResponseWriteRequest & {
  response: QuestionResponseContent;
  /** Learners record online responses; printable/interactive need their own path. */
  completionMode?: 'online';
  assistance?: QuestionAssistance;
  /** Names the response this one corrects; omit for a new attempt. */
  correctsResponseId?: string;
};
export type GuardianCorrectionRequest = ResponseWriteRequest & {
  correctsResponseId: string;
  /** Omit to record assistance only: the corrected response's answer is kept. */
  response?: QuestionResponseContent;
  assistance?: QuestionAssistance;
};

export type CheckActivityRequest = ResponseWriteRequest & {
  worksheetVersionId: string;
  answer: ActivityAnswer;
  /** Required when answering an earned practice-only question. */
  sourceResponseId?: string;
  /** Host-owned learner settings. Never copy these from the response body. */
  practice?: { hintsEnabled?: boolean; reviewFlagsEnabled?: boolean };
  /** Trusted assistance observed before Check. Omit if unknown. */
  assistance?: QuestionAssistance;
};

export type PreparedActivityRequest = LessonRequest & {
  questionRevisionId: string;
  sourceResponseId: string;
};

export type ListActivityResponseLessonsRequest = LearnerRequest & {
  enrollmentId: string;
  /** Opaque position from the previous page in this enrollment. */
  cursor?: string;
  /** From 1 through 100. Defaults to 25. */
  limit?: number;
};

type WriteOperation =
  | { kind: 'record'; request: RecordQuestionResponseRequest }
  | { kind: 'check'; request: CheckActivityRequest }
  | { kind: 'correct'; request: GuardianCorrectionRequest };

type AssignedLessonQuestions = Awaited<
  ReturnType<QuestionResponseService['lessonQuestions']>
>;

function storedCheck(row: Row): ActivityCheckReceipt | undefined {
  return row.activity_check_json
    ? JSON.parse(String(row.activity_check_json))
    : undefined;
}

function samePreparedTarget(
  expected: PreparedActivityReference,
  actual?: PreparedActivityReference,
): boolean {
  return (
    actual?.lessonId === expected.lessonId &&
    actual.lessonRevisionId === expected.lessonRevisionId &&
    actual.worksheetVersionId === expected.worksheetVersionId &&
    actual.questionRevisionId === expected.questionRevisionId
  );
}

function checkedAnswer(
  definition: ActivityDefinition,
  input: unknown,
): QuestionResponseContent {
  try {
    return { activity: normalizeActivityAnswer(definition, input) };
  } catch (error) {
    if (error instanceof ActivityValidationError) throw bad(error.message);
    throw error;
  }
}

/**
 * Guarded write path for learner question responses (SMRT #4515). Extends the
 * learner boundary: the actor must be the learner (own enrollment) to record,
 * or the authorized guardian to review/correct; the question revision must be in
 * the enrollment's effective lesson set. Rows are append-only; question
 * revisions are never written.
 */
export class QuestionResponseService extends LearnerService {
  protected override createTransactionService(db: DatabaseInterface): this {
    return new QuestionResponseService(
      db,
      this.authorize,
      this.authorizeCatalog,
    ) as this;
  }

  /** The learner records an online attempt, or corrects their own response. */
  async recordResponse(
    request: RecordQuestionResponseRequest,
  ): Promise<QuestionResponseView> {
    return this.mutate((service) => service.write({ kind: 'record', request }));
  }

  /** The learner explicitly submits a structured answer for server evaluation. */
  async checkActivity(
    request: CheckActivityRequest,
  ): Promise<QuestionResponseView> {
    return this.mutate((service) => service.write({ kind: 'check', request }));
  }

  /** Resolve one earned practice item by its exact assignment and source receipt. */
  async readPreparedActivity(
    request: PreparedActivityRequest,
  ): Promise<PreparedActivityView> {
    const enrollment = await this.requireEnrollment(
      request,
      'education.learner.respond',
      true,
    );
    await this.requireResponseAuthor(request, enrollment, 'learner');
    const lesson = await this.lessonQuestions(
      request.tenantId,
      enrollment,
      request.lessonId,
    );
    const ref = lesson.refs.find(
      (item) => item.questionRevisionId === request.questionRevisionId,
    );
    if (ref?.purpose !== 'practice') throw new QuestionResponseScopeError();
    const target = this.preparedReference(lesson, request.questionRevisionId);
    await this.requirePreparedSource(request, request.sourceResponseId, target);
    const revision = revisionView(await this.revisionRow(request, ref), false);
    if (!revision.activity) throw new QuestionResponseScopeError();
    return {
      ...target,
      prompt: revision.prompt,
      definition: revision.activity,
    };
  }

  /** A guardian appends a correction and/or assistance note; never overwrites. */
  async recordGuardianCorrection(
    request: GuardianCorrectionRequest,
  ): Promise<QuestionResponseView> {
    return this.mutate((service) =>
      service.write({ kind: 'correct', request }),
    );
  }

  /**
   * The lesson's questions and recorded responses. The audience follows the
   * actor: the learner gets the keyless bundle, an authorized guardian the
   * keyed one. It is never a request choice.
   */
  async readLessonResponses(
    request: LessonRequest,
  ): Promise<LessonQuestionResponses> {
    const owner = await this.db.get('learners', {
      id: request.learnerId,
      tenant_id: request.tenantId,
    });
    const own = owner?.user_id === request.actorUserId;
    const enrollment = await this.requireEnrollment(
      request,
      own ? 'education.learner.respond' : 'education.learner.review-response',
      true,
    );
    const lesson = await this.lessonQuestions(
      request.tenantId,
      enrollment,
      request.lessonId,
    );
    const revisions = await this.worksheetRevisions(request, lesson.refs, !own);
    const input = {
      lessonRevisionId: lesson.lessonRevisionId,
      refs: lesson.refs,
      layoutParams: lesson.layoutParams,
      revisions,
    };
    const responses = await QuestionResponseCollection.create({ db: this.db });
    const scope = {
      tenantId: request.tenantId,
      learnerId: String(enrollment.learnerId),
      enrollmentId: String(enrollment.id),
    };
    const rows = (
      await responses.list({
        where: {
          ...scope,
          lessonRevisionId: lesson.lessonRevisionId,
          worksheetVersionId: worksheetVersionId(
            lesson.refs,
            lesson.layoutParams,
          ),
        },
        limit: 100000,
      })
    ).filter((row) => revisions.has(row.questionRevisionId));
    const practiceIds = new Set(
      lesson.refs
        .filter((ref) => ref.purpose === 'practice')
        .map((ref) => ref.questionRevisionId),
    );
    const preparedActivities =
      own && practiceIds.size
        ? this.preparedAssignments(
            lesson,
            practiceIds,
            await responses.list({
              where: {
                ...scope,
                actorUserId: request.actorUserId,
                completionMode: 'interactive',
                previousResponseId: null,
              },
              orderBy: ['recordedAt', 'id'],
              limit: 100000,
            }),
          )
        : [];
    const byId = new Map(rows.map((row) => [String(row.id), row]));
    const depth = (id: string | null): number =>
      id && byId.has(id)
        ? 1 + depth(byId.get(id)?.previousResponseId ?? null)
        : 0;
    rows.sort(
      (a, b) =>
        a.attemptNumber - b.attemptNumber ||
        depth(a.previousResponseId) - depth(b.previousResponseId) ||
        new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime() ||
        String(a.id).localeCompare(String(b.id)),
    );
    return {
      worksheet: own
        ? buildLearnerWorksheet(input)
        : buildGuardianWorksheet(input),
      responses: rows.map((row) => this.view(row, String(owner?.user_id))),
      ...(preparedActivities.length ? { preparedActivities } : {}),
    };
  }

  /** Discover assigned lessons with checked activity evidence for guardian review. */
  async listActivityResponseLessons(
    request: ListActivityResponseLessonsRequest,
  ): Promise<ActivityResponseLessonPage> {
    const { enrollment, learner } = await this.requireEnrollmentAccess(
      request,
      'education.learner.review-response',
      true,
    );
    if (learner.userId === request.actorUserId)
      throw new LearnerAuthorizationError();
    const limit = request.limit ?? DEFAULT_ACTIVITY_LESSON_PAGE_SIZE;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > MAX_ACTIVITY_LESSON_PAGE_SIZE
    )
      throw bad('limit must be an integer from 1 through 100');
    const cursor = request.cursor;
    if (
      cursor !== undefined &&
      (typeof cursor !== 'string' || !KEY.test(cursor))
    )
      throw bad('Invalid activity lesson cursor');

    const enrollmentId = String(enrollment.id);
    const scope = [request.tenantId, enrollment.learnerId, enrollmentId];
    const { rows: receipt } = await this.db.query(
      `SELECT 1 FROM question_responses response
       WHERE ${ORIGINAL_ACTIVITY_SCOPE} AND response.lesson_revision_id IS NOT NULL
       LIMIT 1`,
      scope,
    );
    if (!receipt.length) return { lessons: [], nextCursor: null };
    const selection = await resolveEnrollmentLessons(
      this.db,
      request.tenantId,
      enrollmentId,
      this.canSharePageReads,
    );
    if (!selection) return { lessons: [], nextCursor: null };
    if ([...selection.pinLearnerIds].some((id) => id !== enrollment.learnerId))
      throw new LearnerAuthorizationError();

    const eligible = selection.lessons
      .filter((lesson) => cursor === undefined || lesson.lessonId > cursor)
      .sort((a, b) =>
        a.lessonId < b.lessonId ? -1 : a.lessonId > b.lessonId ? 1 : 0,
      );
    const ids: string[] = [];
    for (
      let start = 0;
      start < eligible.length && ids.length <= limit;
      start += MAX_ACTIVITY_LESSON_PAGE_SIZE
    ) {
      const batch = eligible.slice(
        start,
        start + MAX_ACTIVITY_LESSON_PAGE_SIZE,
      );
      const exactAssignments = batch
        .map(
          () =>
            '(released.lesson_id = ? AND released.release_id = ? AND released.lesson_key = ?)',
        )
        .join(' OR ');
      const { rows } = await this.db.query(
        `SELECT DISTINCT released.lesson_id
         FROM question_responses response
         JOIN released_lessons released ON released.tenant_id = response.tenant_id
           AND released.lesson_revision_id = response.lesson_revision_id
         JOIN question_revisions question ON question.tenant_id = response.tenant_id
           AND question.id = response.question_revision_id
         WHERE ${ORIGINAL_ACTIVITY_SCOPE} AND question.response_type = 'activity'
           AND question.activity_json IS NOT NULL
           AND (${exactAssignments})
         ORDER BY released.lesson_id
         LIMIT ?`,
        [
          ...scope,
          ...batch.flatMap((lesson) => [
            lesson.lessonId,
            lesson.releaseId,
            lesson.lessonKey,
          ]),
          limit + 1 - ids.length,
        ],
      );
      ids.push(...rows.map((row) => String(row.lesson_id)));
    }
    const lessons = ids
      .slice(0, limit)
      .map((lessonId) => ({ enrollmentId, lessonId }));
    return { lessons, nextCursor: ids.length > limit ? ids[limit - 1] : null };
  }

  /**
   * One effective lesson for rendering, learner-safe. The audience is the same
   * for the learner and an authorized guardian (`education.learner.read`, own or
   * guardian relationship): the keyless bundle and an allowlisted lesson, never
   * answer keys, rubrics, provenance, materials, source locators or the body of
   * a personal-use-copy lesson. Keys are read through `QuestionAuthoringService.
   * readReleasedLesson` (`read-draft`). A lesson outside the enrollment's
   * effective set is a `QuestionResponseScopeError`.
   */
  async readReleasedLesson(request: LessonRequest): Promise<LearnerLessonView> {
    const enrollment = await this.requireEnrollment(
      request,
      'education.learner.read',
    );
    const lesson = await this.lessonQuestions(
      request.tenantId,
      enrollment,
      request.lessonId,
    );
    const revisions = await this.worksheetRevisions(
      request,
      lesson.refs,
      false,
    );
    const row = lesson.row;
    const withheld = String(row.license_kind) === 'personal-use-copy';
    return {
      enrollmentId: String(enrollment.id),
      releaseId: lesson.releaseId,
      lessonKey: lesson.lessonKey,
      lessonId: request.lessonId,
      lessonRevisionId: lesson.lessonRevisionId,
      title: String(row.title),
      body: withheld ? '' : String(row.body),
      bodyWithheld: withheld,
      lessonType: String(row.lesson_type) as LearnerLessonView['lessonType'],
      completionRule: String(
        row.completion_rule,
      ) as LearnerLessonView['completionRule'],
      estimatedMinutes: Number(row.estimated_minutes),
      pinnedToOlderRelease: lesson.pinnedToOlderRelease,
      worksheet: buildLearnerWorksheet({
        lessonRevisionId: lesson.lessonRevisionId,
        refs: lesson.refs,
        layoutParams: lesson.layoutParams,
        revisions,
      }),
    };
  }

  private view(
    row: QuestionResponse,
    learnerUserId: string,
  ): QuestionResponseView {
    return {
      id: String(row.id),
      learnerId: row.learnerId,
      enrollmentId: row.enrollmentId,
      lessonRevisionId: row.lessonRevisionId,
      questionRevisionId: row.questionRevisionId,
      worksheetVersionId: row.worksheetVersionId,
      episodeId: row.episodeId,
      attemptNumber: Number(row.attemptNumber),
      previousResponseId: row.previousResponseId,
      completionMode: row.completionMode as QuestionCompletionMode,
      assistance: row.assistance as QuestionAssistance,
      response: JSON.parse(row.responseJson),
      ...(row.activityCheckJson
        ? { activityCheck: JSON.parse(row.activityCheckJson) }
        : {}),
      actorUserId: row.actorUserId,
      byGuardian: row.actorUserId !== learnerUserId,
      recordedAt: new Date(row.recordedAt).toISOString(),
    };
  }

  /** Effective lesson row to its immutable lesson revision's ordered question refs. */
  protected async lessonQuestions(
    tenantId: string,
    enrollment: { id: unknown; learnerId: string },
    lessonId: string,
  ) {
    const selection = await resolveEnrollmentLessons(
      this.db,
      tenantId,
      String(enrollment.id),
      this.canSharePageReads,
    );
    if (!selection) throw new QuestionResponseScopeError();
    // Pins always belong to the enrollment's own learner.
    if ([...selection.pinLearnerIds].some((id) => id !== enrollment.learnerId))
      throw new LearnerAuthorizationError();
    const effective = selection.lessons.find((l) => l.lessonId === lessonId);
    if (!effective) throw new QuestionResponseScopeError();
    return this.effectiveLessonQuestions(tenantId, effective);
  }

  private async effectiveLessonQuestions(
    tenantId: string,
    effective: EffectiveLessonView,
  ) {
    const released = await this.db.get('released_lessons', {
      tenant_id: tenantId,
      release_id: effective.releaseId,
      lesson_key: effective.lessonKey,
    });
    const lesson =
      released && String(released.lesson_id) === effective.lessonId
        ? await this.db.get('lesson_revisions', {
            id: String(released.lesson_revision_id),
            tenant_id: tenantId,
          })
        : null;
    if (!lesson) throw new QuestionResponseScopeError();
    return {
      row: lesson as Row,
      lessonId: effective.lessonId,
      releaseId: effective.releaseId,
      lessonKey: effective.lessonKey,
      pinnedToOlderRelease: effective.pinnedToOlderRelease,
      lessonRevisionId: String(lesson.id),
      refs: JSON.parse(
        String(lesson.questions_json || '[]'),
      ) as LessonQuestionRefInput[],
      layoutParams: JSON.parse(
        String(lesson.layout_params_json || '{}'),
      ) as LessonLayoutParams,
    };
  }

  /** Only refs from the authorized immutable lesson enter this read. */
  private async worksheetRevisions(
    request: { tenantId: string },
    refs: readonly LessonQuestionRefInput[],
    includeKeys: boolean,
  ) {
    const ids = [...new Set(refs.map((ref) => ref.questionRevisionId))];
    const revisions = new Map<string, QuestionRevisionView>();
    const batchSize = 200;
    for (let start = 0; start < ids.length; start += batchSize) {
      const batch = ids.slice(start, start + batchSize);
      const { rows } = await this.db.query(
        `SELECT * FROM question_revisions WHERE tenant_id = ? AND id IN (${batch.map(() => '?').join(', ')})`,
        [request.tenantId, ...batch],
      );
      const byId = new Map(rows.map((row) => [String(row.id), row]));
      for (const id of batch) {
        const row = byId.get(id);
        if (!row) throw new QuestionResponseScopeError();
        revisions.set(id, revisionView(row, includeKeys));
      }
    }
    return revisions;
  }

  protected async revisionRow(
    request: { tenantId: string },
    ref: { questionRevisionId: string },
  ): Promise<Row> {
    const row = await this.db.get('question_revisions', {
      id: ref.questionRevisionId,
      tenant_id: request.tenantId,
    });
    if (!row) throw new QuestionResponseScopeError();
    return row as Row;
  }

  private async requireResponseAuthor(
    request: LearnerRequest,
    enrollment: { learnerId: string },
    role: 'learner' | 'guardian',
  ): Promise<string> {
    const learner = await this.db.get('learners', {
      id: enrollment.learnerId,
      tenant_id: request.tenantId,
    });
    // Learner actions are the learner's own; a guardian never starts an attempt.
    if (
      !learner ||
      (learner.user_id === request.actorUserId) !== (role === 'learner')
    )
      throw new LearnerAuthorizationError();
    return String(learner.user_id);
  }

  private preparedReference(
    lesson: AssignedLessonQuestions,
    questionRevisionId: string,
  ): PreparedActivityReference {
    return {
      lessonId: lesson.lessonId,
      lessonRevisionId: lesson.lessonRevisionId,
      worksheetVersionId: worksheetVersionId(lesson.refs, lesson.layoutParams),
      questionRevisionId,
    };
  }

  private preparedAssignments(
    lesson: AssignedLessonQuestions,
    practiceIds: Set<string>,
    sources: Pick<QuestionResponse, 'id' | 'activityCheckJson'>[],
  ): PreparedActivityAssignment[] {
    const earned = new Map<string, PreparedActivityAssignment>();
    for (const row of sources) {
      if (!row.activityCheckJson) continue;
      const receipt: ActivityCheckReceipt = JSON.parse(row.activityCheckJson);
      const shown = receipt.assistanceShown;
      if (shown?.type !== 'solution') continue;
      for (const position of ['sameLesson', 'laterLesson'] as const) {
        const ref = shown.followUps?.[position];
        if (
          !ref ||
          !practiceIds.has(ref.questionRevisionId) ||
          earned.has(ref.questionRevisionId)
        )
          continue;
        const current = this.preparedReference(lesson, ref.questionRevisionId);
        if (samePreparedTarget(current, ref))
          earned.set(ref.questionRevisionId, {
            ...current,
            sourceResponseId: String(row.id),
            position,
          });
      }
    }
    return [...earned.values()];
  }

  private async requirePreparedSource(
    request: LessonRequest,
    sourceResponseId: string | undefined,
    target: PreparedActivityReference,
  ): Promise<void> {
    if (typeof sourceResponseId !== 'string' || !KEY.test(sourceResponseId))
      throw new QuestionResponseScopeError();
    const source = await this.db.get('question_responses', {
      id: sourceResponseId,
      tenant_id: request.tenantId,
      learner_id: request.learnerId,
      enrollment_id: request.enrollmentId,
      actor_user_id: request.actorUserId,
    });
    const shown =
      source && !source.previous_response_id
        ? storedCheck(source as Row)?.assistanceShown
        : undefined;
    const followUps = shown?.type === 'solution' ? shown.followUps : undefined;
    if (
      !samePreparedTarget(target, followUps?.sameLesson) &&
      !samePreparedTarget(target, followUps?.laterLesson)
    )
      throw new QuestionResponseScopeError();
  }

  private async practiceFollowUps(
    request: CheckActivityRequest,
    enrollment: { id: unknown; learnerId: string },
    lesson: AssignedLessonQuestions,
    material: ActivityTeachingMaterial,
  ): Promise<PreparedActivityFollowUps | undefined> {
    const followUps = material.followUps;
    if (!followUps) return undefined;
    const sameId = followUps.sameLessonQuestionRevisionId;
    const sourceIndex = lesson.refs.findIndex(
      (ref) => ref.questionRevisionId === request.questionRevisionId,
    );
    if (
      !lesson.refs.some(
        (ref, index) =>
          index > sourceIndex &&
          ref.purpose === 'practice' &&
          ref.questionRevisionId === sameId,
      )
    )
      return undefined;

    const selection = await resolveEnrollmentLessons(
      this.db,
      request.tenantId,
      String(enrollment.id),
    );
    if (
      !selection ||
      [...selection.pinLearnerIds].some((id) => id !== enrollment.learnerId)
    )
      throw new QuestionResponseScopeError();

    const laterId = followUps.laterQuestionRevisionId;
    let laterLesson: PreparedActivityReference | undefined;
    for (const target of selection.lessons) {
      // Publication validates that this named target is later in course order.
      // Use the same release only; a mixed effective set can withhold a target.
      if (
        target.lessonId === lesson.lessonId ||
        target.releaseId !== lesson.releaseId
      )
        continue;
      const candidate = await this.effectiveLessonQuestions(
        request.tenantId,
        target,
      );
      if (
        !candidate.refs.some(
          (ref) =>
            ref.purpose === 'practice' && ref.questionRevisionId === laterId,
        )
      )
        continue;
      if (laterLesson) return undefined;
      laterLesson = this.preparedReference(candidate, laterId);
    }
    return laterLesson
      ? { sameLesson: this.preparedReference(lesson, sameId), laterLesson }
      : undefined;
  }

  private async checkAssistance(
    request: CheckActivityRequest,
    enrollment: { id: unknown; learnerId: string },
    lesson: AssignedLessonQuestions,
    material: ActivityTeachingMaterial,
    history: ActivityCheckReceipt[],
  ): Promise<ActivityCheckReceipt['assistanceShown']> {
    if (
      request.practice?.hintsEnabled === false ||
      history.some((receipt) => receipt.assistanceShown?.type === 'solution')
    )
      return undefined;
    const nextIndex = history.reduce((index, receipt) => {
      const shown = receipt.assistanceShown;
      return shown?.type === 'hint' ? Math.max(index, shown.index + 1) : index;
    }, 0);
    const text = material.hints?.[nextIndex];
    if (text) return { type: 'hint', index: nextIndex, text };
    if (!material.workedSolution) return undefined;
    const followUps = await this.practiceFollowUps(
      request,
      enrollment,
      lesson,
      material,
    );
    return {
      type: 'solution',
      text: material.workedSolution,
      ...(followUps ? { followUps } : {}),
    };
  }

  private async write(
    operation: WriteOperation,
  ): Promise<QuestionResponseView> {
    const { kind, request } = operation;
    const role = kind === 'correct' ? 'guardian' : 'learner';
    const enrollment = await this.requireEnrollment(
      request,
      role === 'learner'
        ? 'education.learner.respond'
        : 'education.learner.review-response',
    );
    const learnerUserId = await this.requireResponseAuthor(
      request,
      enrollment,
      role,
    );
    if (typeof request.requestKey !== 'string' || !KEY.test(request.requestKey))
      throw bad('requestKey is required');
    if (
      typeof request.questionRevisionId !== 'string' ||
      !request.questionRevisionId
    )
      throw bad('questionRevisionId is required');
    const corrects = kind === 'check' ? undefined : request.correctsResponseId;
    if (corrects !== undefined && (typeof corrects !== 'string' || !corrects))
      throw bad('correctsResponseId is invalid');
    if (kind === 'correct' && !corrects)
      throw bad('A guardian correction must name the response it corrects');
    if (
      request.assistance !== undefined &&
      !ASSISTANCE.includes(request.assistance)
    )
      throw bad('Invalid assistance');
    const mode = (request as RecordQuestionResponseRequest).completionMode;
    if (
      mode !== undefined &&
      (!QUESTION_COMPLETION_MODES.includes(mode) || mode !== 'online')
    )
      throw bad('Learners record online responses on this path');
    if (
      kind === 'check' &&
      (typeof request.worksheetVersionId !== 'string' ||
        !KEY.test(request.worksheetVersionId))
    )
      throw bad('worksheetVersionId is required');

    await this.lock('enrollments', String(enrollment.id), request.tenantId);
    const responses = await QuestionResponseCollection.create({ db: this.db });
    const replay = await responses.get(
      {
        tenantId: request.tenantId,
        learnerId: enrollment.learnerId,
        requestKey: request.requestKey,
      },
      { cache: false },
    );
    if (
      replay &&
      (replay.questionRevisionId !== request.questionRevisionId ||
        replay.enrollmentId !== String(enrollment.id))
    )
      throw new CourseRequestKeyConflictError();
    // An authorized replay returns the old receipt even after an edition upgrade.
    const lesson = replay
      ? undefined
      : await this.lessonQuestions(
          request.tenantId,
          enrollment,
          request.lessonId,
        );
    const ref = lesson?.refs.find(
      (item) => item.questionRevisionId === request.questionRevisionId,
    );
    if (lesson && !ref) throw new QuestionResponseScopeError();
    const revision = await this.revisionRow(request, request);
    const definition: ActivityDefinition | null = revision.activity_json
      ? JSON.parse(String(revision.activity_json))
      : null;
    let supplied: QuestionResponseContent | undefined;
    if (kind === 'check') {
      if (!definition) throw bad('This question has no structured activity');
      supplied = checkedAnswer(definition, request.answer);
    } else if (definition) {
      if (kind !== 'correct')
        throw bad('Submit a structured activity through Check');
      if (request.response !== undefined) {
        const input = request.response;
        if (
          !input ||
          Object.keys(input).length !== 1 ||
          !Object.hasOwn(input, 'activity')
        )
          throw bad(
            'A structured correction must contain only an activity answer',
          );
        supplied = checkedAnswer(definition, input.activity);
      }
    } else if (request.response !== undefined || kind === 'record') {
      supplied = normalizeContent(request.response);
    }

    const payloadDigest = groupSharingDigest(
      canonical({
        role,
        actorUserId: request.actorUserId,
        enrollmentId: String(enrollment.id),
        lessonId: request.lessonId,
        questionRevisionId: request.questionRevisionId,
        corrects: corrects ?? null,
        mode: mode ?? null,
        assistance: kind === 'check' ? null : (request.assistance ?? null),
        response: supplied ?? null,
        ...(kind === 'check'
          ? {
              worksheetVersionId: request.worksheetVersionId,
              sourceResponseId: request.sourceResponseId ?? null,
            }
          : {}),
      }),
    );
    if (replay) {
      if (replay.payloadDigest !== payloadDigest)
        throw new CourseRequestKeyConflictError();
      return this.view(replay, learnerUserId);
    }
    if (!lesson || !ref) throw new QuestionResponseScopeError();
    const target = this.preparedReference(lesson, request.questionRevisionId);
    if (kind === 'check') {
      if (request.worksheetVersionId !== target.worksheetVersionId)
        throw new QuestionResponseScopeError();
      if (ref.purpose === 'practice')
        await this.requirePreparedSource(
          request,
          request.sourceResponseId,
          target,
        );
      else if (request.sourceResponseId !== undefined)
        throw bad('This question does not use a prepared practice reference');
    }
    if (supplied && !definition) checkAgainst(supplied, revision);

    let previous: Row | null = null;
    if (corrects) {
      previous = (await this.db.get('question_responses', {
        id: corrects,
        tenant_id: request.tenantId,
        learner_id: enrollment.learnerId,
        enrollment_id: String(enrollment.id),
        lesson_revision_id: lesson.lessonRevisionId,
        question_revision_id: request.questionRevisionId,
      })) as Row | null;
      if (!previous) throw new QuestionResponseNotFoundError();
    }
    const existing = previous
      ? []
      : await responses.list({
          where: {
            tenantId: request.tenantId,
            learnerId: enrollment.learnerId,
            enrollmentId: String(enrollment.id),
            questionRevisionId: request.questionRevisionId,
          },
          limit: 100000,
        });
    const attemptNumber = previous
      ? Number(previous.attempt_number)
      : existing.reduce((max, row) => Math.max(max, row.attemptNumber), 0) + 1;

    const history: ActivityCheckReceipt[] = existing.flatMap((row) =>
      row.lessonRevisionId === lesson.lessonRevisionId &&
      row.previousResponseId === null &&
      row.activityCheckJson
        ? [JSON.parse(row.activityCheckJson)]
        : [],
    );
    const activity = supplied?.activity;
    const material: ActivityTeachingMaterial | null =
      revision.teaching_material_json
        ? JSON.parse(String(revision.teaching_material_json))
        : null;
    const priorCheck = previous ? storedCheck(previous) : undefined;
    const practiceSourceResponseId =
      kind === 'check'
        ? request.sourceResponseId
        : priorCheck?.practiceSourceResponseId;
    const practiceOrigin = practiceSourceResponseId
      ? { practiceSourceResponseId }
      : {};
    let receipt: ActivityCheckReceipt | undefined = priorCheck
      ? {
          prompt: priorCheck.prompt,
          definition: priorCheck.definition,
          outcome: priorCheck.outcome,
          reviewFlagged: false,
          ...practiceOrigin,
        }
      : undefined;
    if (definition && (kind === 'check' || activity)) {
      if (!activity) throw bad('An activity answer is required');
      const outcome = evaluateActivityAnswer(definition, activity, material);
      const assistanceShown =
        kind === 'check' && outcome === 'incorrect' && material
          ? await this.checkAssistance(
              request,
              enrollment,
              lesson,
              material,
              history,
            )
          : undefined;
      receipt = {
        prompt: String(revision.prompt),
        definition,
        outcome,
        reviewFlagged:
          kind === 'check' &&
          outcome === 'incorrect' &&
          request.practice?.reviewFlagsEnabled !== false,
        ...practiceOrigin,
        ...(assistanceShown ? { assistanceShown } : {}),
      };
    }
    const checkedAssistance = history.some((item) => item.assistanceShown)
      ? 'assisted'
      : (request.assistance ?? 'unknown');
    const created = await responses.create({
      tenantId: request.tenantId,
      learnerId: enrollment.learnerId,
      enrollmentId: String(enrollment.id),
      questionRevisionId: request.questionRevisionId,
      lessonRevisionId: lesson.lessonRevisionId,
      worksheetVersionId: target.worksheetVersionId,
      previousResponseId: previous ? String(previous.id) : null,
      episodeId: previous
        ? String(previous.episode_id)
        : globalThis.crypto.randomUUID(),
      attemptNumber,
      completionMode: previous
        ? String(previous.completion_mode)
        : kind === 'check'
          ? 'interactive'
          : 'online',
      assistance:
        kind === 'check'
          ? checkedAssistance
          : (request.assistance ??
            (previous ? String(previous.assistance) : 'unknown')),
      responseJson: supplied
        ? JSON.stringify(supplied)
        : String(previous?.response_json),
      activityCheckJson: receipt ? JSON.stringify(receipt) : null,
      actorUserId: request.actorUserId,
      requestKey: request.requestKey,
      payloadDigest,
      recordedAt: new Date(),
      _insertOnly: true,
    });
    return this.view(created, learnerUserId);
  }
}
