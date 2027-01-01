# Enrollment Plan reads

`LearnerPlanService(db, authorizeLearner, authorizeCatalog)` extends the existing
LearnerService transaction/active actor boundary and adds private parent notes
([notes contract](enrollment-notes.md)). Its `withTransaction` and `withExecutor`
services retain the Plan methods. Root exports `EnrollmentPlanView` and
`PlanLessonView`; all results are data only.

`listPlan(request)` returns exact learner enrollments ordered by sortOrder/id.
`getEnrollmentPlan({...request,enrollmentId})` verifies that exact tenant,
learner, enrollment and curriculum before reading its course. Missing or denied
course visibility returns `availability: 'unavailable'`, `course: null`, and
empty lessons/evidence; it does not interrupt other authorized enrollments.
Actor/enrollment denial still rejects the request. Operational database errors
are not disguised as missing material.

The course DTO contains only id, title, subject, summary, modality and sourceKey.
Technical unfiled capture scaffolding has sourceKey exactly `unfiled-work`;
consumers exclude it by identity, never by title. The DTO does not invent a cover
or claim any source/asset preview binding. It returns no teacher or answer-key
assets. Lessons preserve catalog section/lesson order and existing role-filtered
progress, including private workbook feedback rules. Optional lessonActivityId
is resolved for the exact tenant/learner/enrollment/lesson; consumers route that
work to their workbook interface, not generic scan capture.

Book and loose-page progress uses the same explicit parent completion projection as Work.
Old grade-derived complete/skipped rows without a current decision project in
progress with completedAt null; they cannot contribute a completion timestamp to
progressEvidence. Later analysis of the same attempt retains a parent's decision;
a new correction or practice attempt reopens it. Ordinary lesson progress is
unchanged. See [the workbook contract](lesson-work-service.md).

For required-online lessons, optional sourceUrl comes only from the same
catalog-authorized Lesson.externalUrl and must be HTTPS without credentials.
Answer URLs and asset locations are never projected. A missing or unsafe online
URL is unavailable to Continue and cannot block a later usable lesson. Consumers
revalidate links at their own browser boundary and display honest unavailable
material states.

`nextActionableLessonId` considers planned/active enrollments and only unstarted
or in-progress lessons with usable material. Planned is usable because normal
`enroll` creates planned enrollments and the base workflow has no activation API.
Paused/completed/dropped enrollments have no next action. Complete/skipped lessons
and submitted/needs_review work never instruct rework. `awaitingReviewLessonIds`
is separate from Continue. Reads never change progress or create learning history.

`progressEvidence` is nullable `{kind: 'started'|'completed',at,lessonId}` from
visible durable progress start/completion timestamps. It is the newest such
recorded timestamp, **not** latest actual work. Repeated starts preserve the
original startedAt. Display it as “Last recorded start/completion”, never infer
activity from updatedAt, enrollment ordering, notes, or missing timestamps.

```ts
import { LearnerPlanService, ENROLLMENT_NOTE_MAX_LENGTH, validateEnrollmentNote }
  from '@happyvertical/smrt-education';
const service = new LearnerPlanService(db, authorizeLearner, authorizeCatalog);
const plan = await service.listPlan(serverLearnerRequest);
validateEnrollmentNote(text, requestKey); // input validation, not authorization
const note = await service.addEnrollmentNote({
  ...serverGuardianRequest, enrollmentId, text, requestKey,
});
```

Build before consuming the public package; deploy its ordinary additive manifest
migration before using notes. No runtime handler creates application schema.
Shared Plan and note workflows run against SQLite and PostgreSQL.

## Overview reads

`listPlanOverview(request)` preserves the complete
`EnrollmentPlanView[]` contract, including cross-lesson context, release pins,
private workbook progress and all summary fields. Both views currently require
that same semantic context. It projects section and lesson columns without
constructing models, reuses a course within one invocation, and batches section
IDs. Detail reads and writes retain their existing behavior.

Configure the named projections in `packages.education.queries`. Bodies,
answers and file locations are never selectable.

| Query | Required fields | Optional fields | Parent IDs per read |
| --- | --- | --- | --- |
| `planSections` | id, tenantId, courseId | sortOrder | One course |
| `planLessons` | id, tenantId, sectionId, title, externalUrl, _meta_type | sortOrder, estimatedMinutes | 400 sections by default, maximum 800 |

`batchSize` controls parent IDs per read. It never limits child rows.
Collection default limits remain per section. Catalog materials reuse these
projected reads in a page read scope, with authorization still evaluated for
each operation. By default, no results persist across pages.

## Optional reuse across authorized pages

For repeated overview and materials reads, a server can create one bounded
handle per database and pass it to both services. Keep it in process memory.
Omit the handle for the ordinary path. The already-admitted host wraps each
read-only render in its own `withPageReadScope`; omit reuse for writes.

```ts
import { createCoursePlanReuse, LearnerPlanService } from '@happyvertical/smrt-education';

const coursePlanReuse = createCoursePlanReuse();
// On each new request, use its fresh authorization callbacks.
const service = new LearnerPlanService(db, authorizeLearner, authorizeCatalog, {
  coursePlanReuse,
  coursePlanReuseObserver: outcome => requestCounters[outcome]++,
});
// Pass the same options on the CatalogService constructor for materials.
```

The handle holds at most 32 courses, each limited to 512 section and lesson
rows combined and 65,536 input string code units. Each read still checks the
active actor, exact executor, visibility and scoped course, section and lesson
rows. Only a matching owner, ordered section IDs, ordered lesson IDs, parent
links, titles, URLs and current STI kinds permit reuse. Changes in membership,
order or values rebuild the structure from that same read. No additional
validation query or write notification is required. Reuse skips grouping,
per-lesson kind processing and normalization of nonempty URLs. Callers receive
fresh results. Course data, release selection, enrollment, progress, placements,
material visibility and all authorization decisions continue through their
ordinary live paths. No principal, permission or learner state enters the handle.

The optional trusted diagnostic callback records one outcome per completed
structure read. `build` stores a new projection, `hit` reuses an existing one
for the first time in this page, and `page` reuses one already seen on this page.
`bypass` uses the ordinary path for unsupported data or context, including
oversized inputs and transactions. Denied and failed reads have no outcome.
Counters concern structural work only. Keep them private to the host.
Call `coursePlanReuse.clear()` to retire the handle contents, including a
pending build that started before the clear.
