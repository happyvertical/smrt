import {
  createPageRead,
  hasPageReadScope,
  isDatabaseTransactionActive,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Course } from './catalog.js';
import type { EnrollmentLessonSelection } from './course-release-scope.js';
import type { EnrollmentPlanView } from './learner-plan-service.js';
import type { LearnerRequest, LessonProgressView } from './learner-service.js';

type Plans = readonly EnrollmentPlanView[];
type Source = {
  db: DatabaseInterface;
  page: object;
  actor: string;
  facts: string[];
  value: string;
};
const sources = new WeakMap<Plans, Source>();
const pageMarker = createPageRead<object>();

export function activePage(db: DatabaseInterface) {
  return hasPageReadScope() && !isDatabaseTransactionActive(db);
}

export async function currentPage(db: DatabaseInterface) {
  if (!activePage(db)) return;
  const page = await pageMarker(db, [], async () => ({}));
  if (activePage(db)) return page;
}

export function actorKey(request: LearnerRequest) {
  return JSON.stringify([
    request.tenantId,
    request.actorUserId,
    request.learnerId,
    request.guardianRelationshipId ?? null,
  ]);
}

/** Compare the selected release lineage even when two releases render alike. */
export function courseFacts(
  course: Course,
  selection: EnrollmentLessonSelection | null,
) {
  if (
    selection &&
    (selection.lineage.length > 64 || selection.lessons.length > 2048)
  )
    return undefined;
  return JSON.stringify([
    course.id,
    course.tenantId,
    course.status,
    course.licenseKind,
    course.sourceRef,
    course.sourceKey,
    course.title,
    course.subject,
    course.summary,
    course.modality,
    selection?.currentReleaseId,
    selection?.lineage,
    selection && [...selection.releaseCourseIds],
    selection?.lessons,
  ]);
}

// Prepared DTOs are plain records, arrays, scalars and Dates. A Date can still
// change internally when frozen, so the serialization is also checked at use.
function freezeData(value: unknown) {
  if (!value || typeof value !== 'object') return;
  for (const child of Object.values(value)) freezeData(child);
  Object.freeze(value);
}

/** Private provenance binds the original array, never a client-supplied DTO. */
export function remember(
  db: DatabaseInterface,
  page: object,
  actor: string,
  plans: Plans,
  facts: (string | undefined)[],
) {
  if (
    !activePage(db) ||
    !plans.length ||
    plans.length > 64 ||
    plans.some((plan) => plan.availability !== 'available') ||
    plans.reduce((count, plan) => count + plan.lessons.length, 0) > 2048 ||
    facts.length !== plans.length ||
    !facts.every((fact): fact is string => typeof fact === 'string')
  )
    return;
  const value = JSON.stringify(plans);
  const bytes = new TextEncoder().encode(value).length;
  if (
    bytes > 512 * 1024 ||
    facts.reduce((size, fact) => size + fact.length, 0) > 512 * 1024
  )
    return;
  freezeData(plans);
  sources.set(plans, { db, page, actor, facts, value });
}

export function preparedSource(db: DatabaseInterface, plans: Plans) {
  const source = sources.get(plans);
  if (source?.db === db && source.value === JSON.stringify(plans))
    return source;
}

export function sameProgress(
  previous: LessonProgressView | null,
  current: LessonProgressView | null,
) {
  if (!previous || !current) return previous === current;
  return (
    previous.id === current.id &&
    previous.learnerId === current.learnerId &&
    previous.enrollmentId === current.enrollmentId &&
    previous.lessonId === current.lessonId &&
    previous.status === current.status &&
    previous.bestScore === current.bestScore &&
    previous.attempts === current.attempts &&
    previous.timeSpentSeconds === current.timeSpentSeconds &&
    previous.startedAt?.getTime() === current.startedAt?.getTime() &&
    previous.completedAt?.getTime() === current.completedAt?.getTime()
  );
}
