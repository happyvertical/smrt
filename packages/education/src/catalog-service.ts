import type { TenantCollection } from '@happyvertical/smrt-users/mobile-local';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Course, CourseSection, Lesson } from './catalog.js';
import type {
  CourseCollection,
  CourseSectionCollection,
  LessonAssetCollection,
  LessonCollection,
} from './collections.js';
import { type LessonAsset, materialAudience } from './lesson-assets.js';

/** The application-owned decision that permits a catalog view for one tenant. */
export type TenantCatalogReadScope =
  TenantCollection['withTenantCatalogReadScope'];
export type CatalogActorContext = Parameters<
  Parameters<TenantCatalogReadScope>[0]['authorize']
>[0];

export type CatalogAuthorizer = (
  request: Omit<CatalogActorContext, 'mode'> & {
    /** Actual collection executor, including the current education transaction. */
    executor: DatabaseInterface;
    action:
      | 'education.catalog.read'
      | 'education.catalog.read-private'
      | 'education.catalog.answer-key.read'
      | 'education.catalog.manage';
  },
) => boolean | Promise<boolean>;

export interface CatalogReadRequest {
  tenantId: string;
  actorUserId: string;
  includePrivate?: boolean;
  options?: Omit<Parameters<CourseCollection['list']>[0], 'where'>;
}

export interface CatalogProjection {
  course: Course;
  sections: Array<{
    section: CourseSection;
    lessons: Array<{ lesson: Lesson; assets: LessonAsset[] }>;
  }>;
}

export class CatalogAuthorizationError extends Error {
  constructor() {
    super('Education catalog access is not authorized.');
    this.name = 'CatalogAuthorizationError';
  }
}

// Bound the number of parent keys (and SQL parameters) per child read.
const CATALOG_PARENT_BATCH_SIZE = 200;

// A malformed ID would throw if bound to a PostgreSQL UUID column. Legacy
// SQLite IDs and noncanonical inputs retain the original exact string lookup.
const CANONICAL_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Copy a lesson for a learner-facing projection without mutating the stored row. */
function projectLesson(lesson: Lesson, includeAnswerKeys: boolean): Lesson {
  if (includeAnswerKeys || !('answerUrl' in lesson)) return lesson;
  return Object.assign(Object.create(Object.getPrototypeOf(lesson)), lesson, {
    answerUrl: '',
  }) as Lesson;
}

/**
 * The only package-level family → group → global catalog read boundary.
 * Generated surfaces are closed; callers must supply both an application
 * authorization decision and the narrowly-scoped tenancy capability.
 */
export class CatalogService {
  constructor(
    private readonly courses: CourseCollection,
    private readonly sections: CourseSectionCollection,
    private readonly lessons: LessonCollection,
    private readonly assets: LessonAssetCollection,
    private readonly tenants: Pick<
      TenantCollection,
      'withTenantCatalogReadScope'
    > &
      Partial<Pick<TenantCollection, 'withTenantLocalReadScope'>>,
    private readonly authorize: CatalogAuthorizer,
    private readonly options: { scope?: 'hierarchical' | 'local' } = {},
  ) {}
  private readScope: TenantCatalogReadScope = (scope, operation) => {
    if (this.options.scope === 'local') {
      if (!this.tenants.withTenantLocalReadScope)
        throw new CatalogAuthorizationError();
      return this.tenants.withTenantLocalReadScope(scope, operation);
    }
    return this.tenants.withTenantCatalogReadScope(scope, operation);
  };
  private executor(): DatabaseInterface {
    const executor = this.courses.db;
    if (
      !executor ||
      [this.sections, this.lessons, this.assets].some(
        (collection) => collection.db !== executor,
      )
    )
      throw new CatalogAuthorizationError();
    return executor;
  }
  private authorizeInScope(
    request: Omit<Parameters<CatalogAuthorizer>[0], 'executor'>,
  ) {
    return this.authorize({ ...request, executor: this.executor() });
  }
  async findVisible(request: CatalogReadRequest): Promise<Course[]> {
    return this.listVisible(request);
  }

  private async listVisible(
    request: CatalogReadRequest,
    courseId?: string,
  ): Promise<Course[]> {
    const {
      tenantId,
      actorUserId,
      includePrivate = false,
      options = {},
    } = request;
    if (!tenantId.trim() || !actorUserId.trim())
      throw new CatalogAuthorizationError();
    const actor = {
      actorTenantId: tenantId,
      actorUserId,
      rootTenantId: tenantId,
    };
    const allowed = await this.authorizeInScope({
      ...actor,
      action: 'education.catalog.read',
    });
    if (allowed !== true) throw new CatalogAuthorizationError();
    if (
      includePrivate &&
      (await this.authorizeInScope({
        ...actor,
        action: 'education.catalog.read-private',
      })) !== true
    )
      throw new CatalogAuthorizationError();
    const scope: Parameters<TenantCatalogReadScope>[0] = {
      collections: [
        '@happyvertical/smrt-education:Course',
        '@happyvertical/smrt-education:CourseSection',
        '@happyvertical/smrt-education:Lesson',
        '@happyvertical/smrt-education:LessonAsset',
      ],
      authorize: async (scope) =>
        scope.mode === (this.options.scope === 'local' ? 'local' : 'catalog') &&
        scope.actorTenantId === tenantId &&
        scope.actorUserId === actorUserId &&
        scope.rootTenantId === tenantId,
    };
    return this.readScope(scope, async () =>
      this.courses.list({
        ...options,
        // Apply visibility in SQL before limit/offset consume page slots.
        where: [
          [{ 'licenseKind !=': 'personal-use-copy' }],
          [{ licenseKind: null }],
          ...(includePrivate
            ? [[{ licenseKind: 'personal-use-copy', tenantId }]]
            : []),
        ].map((group) => (courseId ? [...group, { id: courseId }] : group)),
      }),
    );
  }

  /** Resolve a single visible course through the same catalog policy as a list. */
  async findVisibleCourse(
    request: CatalogReadRequest & { courseId: string },
  ): Promise<Course | null> {
    // Apply caller-supplied and collection-default pages before selecting a course.
    const rows =
      !request.options &&
      this.courses.effectiveDefaultListLimit === undefined &&
      CANONICAL_ID.test(request.courseId)
        ? await this.listVisible(request, request.courseId)
        : await this.findVisible(request);
    return rows.find((course) => course.id === request.courseId) ?? null;
  }

  private readCourseChildren<T>(
    request: CatalogReadRequest,
    collections: Parameters<TenantCatalogReadScope>[0]['collections'],
    read: () => Promise<T>,
  ): Promise<T> {
    return this.readScope(
      {
        collections,
        authorize: async (scope) =>
          scope.mode ===
            (this.options.scope === 'local' ? 'local' : 'catalog') &&
          scope.actorTenantId === request.tenantId &&
          scope.actorUserId === request.actorUserId &&
          scope.rootTenantId === request.tenantId,
      },
      read,
    );
  }

  private async listSections(course: Course): Promise<CourseSection[]> {
    const sections = await this.sections.list({
      where: { courseId: course.id },
      orderBy: ['sortOrder ASC', 'id ASC'],
    });
    return sections.filter((section) => section.tenantId === course.tenantId);
  }

  private async listLessonsBySection(
    course: Course,
    sections: readonly CourseSection[],
  ): Promise<Map<string, Lesson[]>> {
    const sectionIds = sections.map((section) => String(section.id));
    const lessonsBySection = new Map<string, Lesson[]>(
      sectionIds.map((id) => [id, []]),
    );
    const useDefaultLimit =
      this.lessons.effectiveDefaultListLimit !== undefined;
    const batchSize = useDefaultLimit ? 1 : CATALOG_PARENT_BATCH_SIZE;
    for (let i = 0; i < sectionIds.length; i += batchSize) {
      const lessons = await this.lessons.list({
        where: useDefaultLimit
          ? { sectionId: sectionIds[i] }
          : { 'sectionId in': sectionIds.slice(i, i + batchSize) },
        orderBy: ['sortOrder ASC', 'id ASC'],
      });
      for (const lesson of lessons) {
        if (lesson.tenantId === course.tenantId)
          lessonsBySection.get(lesson.sectionId)?.push(lesson);
      }
    }
    return lessonsBySection;
  }

  /** Read a lesson with learner-safe fields. A null result means the course is invisible. */
  async findLessonInCourse(
    request: CatalogReadRequest & { courseId: string; lessonId: string },
  ): Promise<{ course: Course; lesson: Lesson | null } | null> {
    const course = await this.findVisibleCourse(request);
    if (!course?.id) return null;
    return this.readCourseChildren(
      request,
      [
        '@happyvertical/smrt-education:CourseSection',
        '@happyvertical/smrt-education:Lesson',
      ],
      async () => {
        if (
          !CANONICAL_ID.test(request.lessonId) ||
          this.sections.effectiveDefaultListLimit !== undefined ||
          this.lessons.effectiveDefaultListLimit !== undefined
        ) {
          const sections = await this.listSections(course);
          const lessonsBySection = await this.listLessonsBySection(
            course,
            sections,
          );
          for (const lessons of lessonsBySection.values()) {
            const lesson = lessons.find(({ id }) => id === request.lessonId);
            if (lesson) return { course, lesson: projectLesson(lesson, false) };
          }
          return { course, lesson: null };
        }
        const [lesson] = await this.lessons.list({
          where: { id: request.lessonId },
        });
        if (!lesson || lesson.tenantId !== course.tenantId)
          return { course, lesson: null };
        const [section] = await this.sections.list({
          where: { id: lesson.sectionId, courseId: course.id },
        });
        return {
          course,
          lesson:
            section && section.tenantId === course.tenantId
              ? projectLesson(lesson, false)
              : null,
        };
      },
    );
  }

  private async listAssetsByLesson(
    lessonIds: readonly string[],
    course: Course,
    includeAnswerKeys: boolean,
  ): Promise<Map<string, LessonAsset[]>> {
    const assetsByLesson = new Map<string, LessonAsset[]>(
      lessonIds.map((id) => [id, []]),
    );
    const useDefaultLimit = this.assets.effectiveDefaultListLimit !== undefined;
    const batchSize = useDefaultLimit ? 1 : CATALOG_PARENT_BATCH_SIZE;
    for (let i = 0; i < lessonIds.length; i += batchSize) {
      const assets = useDefaultLimit
        ? await this.assets.byLeft(lessonIds[i])
        : await this.assets.list({
            where: { 'lessonId in': lessonIds.slice(i, i + batchSize) },
            orderBy: ['sortOrder ASC', 'id ASC'],
          });
      for (const asset of assets) {
        if (asset.tenantId !== course.tenantId || asset.retiredAt) continue;
        // Learners never receive keys or other guardian-audience materials.
        if (
          includeAnswerKeys ||
          (asset.relationship !== 'answer-key' &&
            materialAudience(asset.relationship, asset.audience) === 'learner')
        )
          assetsByLesson.get(asset.lessonId)?.push(asset);
      }
    }
    return assetsByLesson;
  }

  /** Project one already-visible course without exposing answer-key assets by default. */
  async projectCourse(
    request: CatalogReadRequest & {
      courseId: string;
      includeAnswerKeys?: boolean;
      /** Set false for views that only need the course structure and lessons. */
      includeAssets?: boolean;
    },
  ): Promise<CatalogProjection | null> {
    const course = await this.findVisibleCourse(request);
    if (!course?.id) return null;
    const includeAnswerKeys = request.includeAnswerKeys === true;
    const actor = {
      actorTenantId: request.tenantId,
      actorUserId: request.actorUserId,
      rootTenantId: request.tenantId,
    };
    if (
      includeAnswerKeys &&
      (await this.authorizeInScope({
        ...actor,
        action: 'education.catalog.answer-key.read',
      })) !== true
    )
      throw new CatalogAuthorizationError();
    return this.readCourseChildren(
      request,
      [
        '@happyvertical/smrt-education:CourseSection',
        '@happyvertical/smrt-education:Lesson',
        '@happyvertical/smrt-education:LessonAsset',
      ],
      async () => {
        const sections = await this.listSections(course);
        const lessonsBySection = await this.listLessonsBySection(
          course,
          sections,
        );
        const assetsByLesson =
          request.includeAssets === false
            ? undefined
            : await this.listAssetsByLesson(
                [...lessonsBySection.values()].flatMap((lessons) =>
                  lessons.map((lesson) => String(lesson.id)),
                ),
                course,
                includeAnswerKeys,
              );
        return {
          course,
          sections: sections.map((section) => ({
            section,
            lessons: (lessonsBySection.get(String(section.id)) ?? []).map(
              (lesson) => ({
                lesson: projectLesson(lesson, includeAnswerKeys),
                assets: assetsByLesson?.get(String(lesson.id)) ?? [],
              }),
            ),
          })),
        };
      },
    );
  }
}
