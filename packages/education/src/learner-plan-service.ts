import { createPageRead } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Course, CourseModality, Lesson } from './catalog.js';
import {
  CatalogAuthorizationError,
  type CatalogPlanLesson,
} from './catalog-service.js';
import {
  EnrollmentCollection,
  LessonProgressCollection,
} from './collections.js';
import { safePlanSource } from './course-plan-reuse.js';
import { EnrollmentNoteService } from './enrollment-note-service.js';
import {
  type EnrollmentView,
  enrollmentView,
  LearnerAuthorizationError,
  type LearnerRequest,
  type LessonProgressView,
} from './learner-service.js';
import { LessonActivityCollection } from './lesson-work-models.js';
import {
  activePage,
  actorKey,
  courseFacts,
  currentPage,
  preparedSource,
  remember,
  sameProgress,
} from './prepared-overview.js';

export type PlanLessonView = Readonly<{
  lesson: Readonly<{
    id: string;
    title: string;
    kind: string;
    requiresOnlineResource: boolean;
    sourceUrl?: string;
    /**
     * Set only on a lesson whose work runs the release-gated workflow (book
     * and loose-page work), by the work's effective placement: filed work
     * belongs to the lesson it was filed into, not the one it was captured on.
     */
    lessonActivityId?: string;
  }>;
  progress: LessonProgressView | null;
}>;
/** Course data is deliberately limited to authorized display metadata, without source/asset locators. */
export type EnrollmentPlanView = Readonly<{
  enrollment: EnrollmentView;
  availability: 'available' | 'unavailable';
  course: Readonly<{
    id: string;
    title: string;
    subject: string;
    summary: string;
    modality: CourseModality;
    sourceKey: string;
  }> | null;
  lessons: ReadonlyArray<PlanLessonView>;
  nextActionableLessonId: string | null;
  awaitingReviewLessonIds: ReadonlyArray<string>;
  /** Most recent recorded start/completion, NOT most recent work or an update timestamp. */
  progressEvidence: Readonly<{
    kind: 'started' | 'completed';
    at: Date;
    lessonId: string;
  }> | null;
}>;

function unavailableCourse(error: unknown) {
  return (
    error instanceof LearnerAuthorizationError ||
    error instanceof CatalogAuthorizationError
  );
}

type ReadCourse = (courseId: string) => Promise<{
  course: Course;
  sections: ReadonlyArray<{
    lessons: ReadonlyArray<{ lesson: CatalogPlanLesson }>;
  }>;
}>;

type FilingHeads = ReadonlyMap<
  string,
  ReadonlyArray<Readonly<{ enrollmentId: string; lessonId: string }>>
>;
const readFilingHeads = createPageRead<FilingHeads>();

/** Actor-bound display reads and private parent notes for an exact enrollment. */
export class LearnerPlanService extends EnrollmentNoteService {
  protected override createTransactionService(db: DatabaseInterface): this {
    return new LearnerPlanService(
      db,
      this.authorize,
      this.authorizeCatalog,
    ) as this;
  }

  async listPlan(request: LearnerRequest): Promise<EnrollmentPlanView[]> {
    const learner = await this.requireActor(request, 'education.learner.read');
    const enrollments = await (
      await EnrollmentCollection.create({ db: this.db })
    ).list({
      where: { tenantId: request.tenantId, learnerId: String(learner.id) },
      orderBy: ['sortOrder ASC', 'id ASC'],
    });
    return Promise.all(
      enrollments.map((row) =>
        this.getEnrollmentPlan({ ...request, enrollmentId: String(row.id) }),
      ),
    );
  }

  /** Both overview surfaces retain full lesson context and summary semantics. */
  async listPlanOverview(
    request: LearnerRequest,
    options: { prepare?: boolean } = {},
  ): Promise<EnrollmentPlanView[]> {
    const page = options.prepare ? await currentPage(this.db) : undefined;
    const actor = page && actorKey(request);
    const { enrollments, readCourse } = await this.overviewInputs(
      request,
      !!page,
    );
    const facts: (string | undefined)[] = [];
    const plans = await Promise.all(
      enrollments.map((row, index) =>
        this.projectEnrollmentPlan(
          { ...request, enrollmentId: String(row.id) },
          readCourse,
          page
            ? (fact) => {
                facts[index] = fact;
              }
            : undefined,
        ),
      ),
    );
    if (page && actor && actor === actorKey(request))
      remember(this.db, page, actor, plans, facts);
    return plans;
  }

  /** Eligibility only. Always reauthorize before using a prepared result. */
  canVerifyPreparedOverview(prepared: readonly EnrollmentPlanView[]): boolean {
    return !!preparedSource(this.db, prepared);
  }

  /** Verify a server-held overview on a new page without rebuilding the plan. */
  async verifyPreparedOverview(
    request: LearnerRequest,
    prepared: readonly EnrollmentPlanView[],
  ): Promise<boolean> {
    const source = preparedSource(this.db, prepared);
    if (!source || source.actor !== actorKey(request)) return false;
    const page = await currentPage(this.db);
    if (!page || page === source.page) return false;
    const { enrollments, readCourse } = await this.overviewInputs(
      request,
      true,
    );
    if (enrollments.length !== prepared.length) return false;
    const verified = await Promise.all(
      enrollments.map(async (row, index) => {
        const plan = prepared[index];
        if (row.id !== plan.enrollment.id) return false;
        const input = { ...request, enrollmentId: String(row.id) };
        const current = await this.requireEnrollment(
          input,
          'education.learner.read',
        );
        const enrollment = enrollmentView(current);
        if (
          enrollment.learnerId !== plan.enrollment.learnerId ||
          enrollment.curriculumId !== plan.enrollment.curriculumId ||
          enrollment.courseId !== plan.enrollment.courseId ||
          enrollment.status !== plan.enrollment.status ||
          enrollment.pace?.lessonsPerWeek !==
            plan.enrollment.pace?.lessonsPerWeek
        )
          return false;
        const scope = await this.resolveLessonScope(
          input,
          current,
          readCourse,
        ).catch((error) => {
          if (unavailableCourse(error)) return null;
          throw error;
        });
        if (!scope) return false;
        if (
          courseFacts(scope.course, scope.selection) !== source.facts[index] ||
          scope.entries.length !== plan.lessons.length
        )
          return false;
        const { byLesson, placedWork } = await this.overviewProgress(input);
        for (let i = 0; i < scope.entries.length; i++) {
          const { lesson, course } = scope.entries[i];
          const prior = plan.lessons[i];
          const id = String(lesson.id);
          const online =
            course.modality === 'online' || lesson.kind === 'Video';
          if (
            prior.lesson.id !== id ||
            prior.lesson.title !== lesson.title ||
            prior.lesson.kind !== lesson.kind ||
            prior.lesson.requiresOnlineResource !== online ||
            prior.lesson.sourceUrl !==
              (online ? safePlanSource(lesson) : undefined) ||
            prior.lesson.lessonActivityId !== placedWork.get(id)
          )
            return false;
          const progress = byLesson.get(id);
          if (
            !sameProgress(
              prior.progress,
              progress ? await this.projectProgress(input, progress) : null,
            )
          )
            return false;
        }
        return true;
      }),
    );
    return (
      verified.every(Boolean) &&
      activePage(this.db) &&
      source.actor === actorKey(request) &&
      preparedSource(this.db, prepared) === source
    );
  }

  private async overviewInputs(request: LearnerRequest, fresh: boolean) {
    const learner = await this.requireActor(request, 'education.learner.read');
    const enrollments = await (
      await EnrollmentCollection.create({ db: this.db })
    ).list({
      where: { tenantId: request.tenantId, learnerId: String(learner.id) },
      orderBy: ['sortOrder ASC', 'id ASC'],
      ...(fresh ? { cache: false } : {}),
    });
    const catalog = await this.catalogService(fresh);
    const reads = new Map<
      string,
      ReturnType<typeof catalog.projectCoursePlan>
    >();
    const readCourse = async (courseId: string) => {
      let read = reads.get(courseId);
      if (!read) {
        read = catalog.projectCoursePlan({
          tenantId: request.tenantId,
          actorUserId: request.actorUserId,
          courseId,
          includePrivate: true,
        });
        reads.set(courseId, read);
      }
      const result = await read;
      if (!result) throw new LearnerAuthorizationError();
      return result;
    };
    return { enrollments, readCourse };
  }

  /**
   * The learner's release-gated activities by the lesson of this enrollment
   * they are effectively placed in: the filing head for filed work, else the
   * activity's own routing. Reads stay on the request's tenant and learner and
   * on the already-authorized enrollment, so no other enrollment's work leaks.
   */
  private async placedReleaseGatedWork(
    request: LearnerRequest,
    enrollmentId: string,
  ): Promise<ReadonlyMap<string, string>> {
    const placed = new Map<string, string>();
    const pageRead = this.canSharePageReads;
    if (!(await this.hasReadTable('workbook_activities'))) return placed;
    const readHeads = () => this.filingHeads(request);
    const heads = await (pageRead
      ? readFilingHeads(
          this.db,
          [request.tenantId, request.learnerId],
          readHeads,
        )
      : readHeads());
    const activities = await (
      await LessonActivityCollection.create({ db: this.db })
    ).list({
      where: { tenantId: request.tenantId, learnerId: request.learnerId },
      pageRead,
      cache: false,
    });
    for (const activity of activities.sort((a, b) =>
      String(a.id).localeCompare(String(b.id)),
    )) {
      const filed = heads.get(String(activity.id)) ?? [];
      // Conflicting filing heads place the work nowhere rather than guessing.
      if (filed.length > 1) continue;
      const at = filed[0] ?? {
        enrollmentId: activity.enrollmentId,
        lessonId: activity.lessonId,
      };
      if (at.enrollmentId !== enrollmentId || placed.has(at.lessonId)) continue;
      if (activity.captureKind === 'unfiled' && !activity.photoIntakeId)
        continue;
      if (await this.isReleaseGatedWork(activity))
        placed.set(at.lessonId, String(activity.id));
    }
    return placed;
  }

  private async filingHeads(request: LearnerRequest): Promise<FilingHeads> {
    const heads = new Map<
      string,
      { enrollmentId: string; lessonId: string }[]
    >();
    if (!(await this.hasReadTable('lesson_work_filings'))) return heads;
    const filings = await this.db.list('lesson_work_filings', {
      tenant_id: request.tenantId,
      learner_id: request.learnerId,
    });
    const superseded = new Set(
      filings.map((filing) => String(filing.previous_revision_id ?? '')),
    );
    for (const filing of filings) {
      if (superseded.has(String(filing.id))) continue;
      const key = String(filing.source_activity_id);
      heads.set(key, [
        ...(heads.get(key) ?? []),
        {
          enrollmentId: String(filing.enrollment_id),
          lessonId: String(filing.lesson_id),
        },
      ]);
    }
    return heads;
  }

  async getEnrollmentPlan(
    request: LearnerRequest & { enrollmentId: string },
  ): Promise<EnrollmentPlanView> {
    return this.projectEnrollmentPlan(request);
  }

  private async overviewProgress(
    request: LearnerRequest & { enrollmentId: string },
  ) {
    const progress = await (
      await LessonProgressCollection.create({ db: this.db })
    ).list({
      cache: false,
      where: {
        tenantId: request.tenantId,
        learnerId: request.learnerId,
        enrollmentId: request.enrollmentId,
      },
    });
    const byLesson = new Map(progress.map((value) => [value.lessonId, value]));
    const placedWork = await this.placedReleaseGatedWork(
      request,
      request.enrollmentId,
    );
    return { byLesson, placedWork };
  }

  private async projectEnrollmentPlan(
    request: LearnerRequest & { enrollmentId: string },
    readCourse?: ReadCourse,
    capture?: (fact: string | undefined) => void,
  ): Promise<EnrollmentPlanView> {
    const row = await this.requireEnrollment(request, 'education.learner.read');
    const enrollment: EnrollmentView = enrollmentView(row);
    const unavailable: EnrollmentPlanView = {
      enrollment,
      availability: 'unavailable',
      course: null,
      lessons: [],
      nextActionableLessonId: null,
      awaitingReviewLessonIds: [],
      progressEvidence: null,
    };
    let scope: {
      course: Course;
      entries: ReadonlyArray<{
        course: Course;
        lesson: Pick<Lesson, 'id' | 'title' | 'externalUrl'> & {
          kind?: string;
        };
      }>;
    };
    try {
      if (readCourse) {
        const resolved = await this.resolveLessonScope(
          request,
          row,
          readCourse,
        );
        if (capture) capture(courseFacts(resolved.course, resolved.selection));
        scope = resolved;
      } else {
        scope = await this.lessonScope(request, row);
      }
    } catch (error) {
      if (unavailableCourse(error)) return unavailable;
      throw error;
    }
    const { byLesson, placedWork } = await this.overviewProgress(request);
    const lessons = await Promise.all(
      scope.entries.map(async ({ lesson, course }): Promise<PlanLessonView> => {
        const lessonId = String(lesson.id);
        const activityId = placedWork.get(lessonId);
        const current = byLesson.get(lessonId);
        const requiresOnlineResource =
          course.modality === 'online' ||
          (lesson.kind ?? lesson.constructor.name) === 'Video';
        const sourceUrl = requiresOnlineResource
          ? safePlanSource(lesson)
          : undefined;
        return {
          lesson: {
            id: lessonId,
            title: lesson.title,
            kind: lesson.kind ?? lesson.constructor.name,
            requiresOnlineResource,
            ...(sourceUrl ? { sourceUrl } : {}),
            ...(activityId ? { lessonActivityId: activityId } : {}),
          },
          progress: current
            ? await this.projectProgress(request, current)
            : null,
        };
      }),
    );
    let evidence: EnrollmentPlanView['progressEvidence'] = null;
    for (const { lesson, progress: current } of lessons)
      for (const [kind, at] of [
        ['started', current?.startedAt],
        ['completed', current?.completedAt],
      ] as const) {
        if (
          at instanceof Date &&
          Number.isFinite(at.getTime()) &&
          (!evidence || at.getTime() > evidence.at.getTime())
        )
          evidence = { kind, at: new Date(at), lessonId: lesson.id };
      }
    const actionable = ['active', 'planned'].includes(row.status)
      ? lessons.find(
          (value) =>
            (!value.lesson.requiresOnlineResource ||
              Boolean(value.lesson.sourceUrl)) &&
            (!value.progress ||
              ['not_started', 'in_progress'].includes(value.progress.status)),
        )
      : undefined;
    return {
      enrollment,
      availability: 'available',
      course: {
        id: String(scope.course.id),
        title: scope.course.title,
        subject: scope.course.subject,
        summary: scope.course.summary,
        modality: scope.course.modality,
        sourceKey: scope.course.sourceKey,
      },
      lessons,
      nextActionableLessonId: actionable?.lesson.id ?? null,
      awaitingReviewLessonIds: lessons
        .filter(
          (value) =>
            value.progress &&
            ['submitted', 'needs_review'].includes(value.progress.status),
        )
        .map((value) => value.lesson.id),
      progressEvidence: evidence,
    };
  }
}
