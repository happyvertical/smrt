# Check a structured activity

Use `QuestionResponseService.readReleasedLesson` for the ordered worksheet and
the public activity definition. The host starts the assigned lesson through
the existing learner workflow. Starting the lesson keeps its revision
effective if the enrollment moves to a newer release.

Call `checkActivity` only when the learner submits. Supply the trusted actor
and active tenant, learner, enrollment and lesson from the host, the exact
question revision and worksheet version, the structured answer, and a
request key. Give each deliberate Check a new key, including when the answer
is unchanged. On network retry, reuse the original key and answer to get the
same receipt.

The service validates and evaluates on the active transaction. A submitted
attempt includes the answer, original prompt and public activity definition,
outcome, review flag, and any assistance shown. A missing marking rule or
manual activity yields `ungraded`. The host can set `practice.hintsEnabled`
and `practice.reviewFlagsEnabled` independently. Both default to enabled.
Prepared help progresses on incorrect answers and only confirmed incorrect
Checks raise review flags. Pass settings and any known prior assistance
from trusted host state. Check records assistance as unknown when the host
has no evidence and the service has shown no prior help. Replays keep the
original receipt even if the trusted settings or assistance have changed.

## Prepared practice

A worked solution can earn two follow-ups already placed as practice in the
effective release. The solution receipt records their exact assignment
references. `readLessonResponses` also returns `preparedActivities` for the
learner's current lesson, including opportunities earned during earlier
lessons. The host schedules presentation within the lesson. The learner
supplies the earned `sourceResponseId` to `readPreparedActivity` and then
to `checkActivity` on that question. Both operations verify the same learner
and enrollment and the exact effective target.

The worksheet omits reserved practice. A practice Check records practice
evidence without changing lesson progress, releasing competency checks or
creating a grade. The host uses the existing lesson and assessment workflows.

## Review and migration

Use `listActivityResponseLessons` to discover an enrolled learner's
effective lessons with Check history, including started lessons retained
from older releases. An authorized guardian supplies one enrollment and
can pass `nextCursor` back to fetch the next page. The default page size is
25 and the maximum is 100. The list returns only enrollment and lesson
identifiers. A guardian reads the original snapshots through
`readLessonResponses`. To
correct an activity answer, pass `response: { activity: answer }` to
`recordGuardianCorrection`. The service applies the same marking rule to the
correction and appends a row in the original episode. An assistance-only
correction keeps the original answer and outcome. The original Check receipt
retains the history of assistance and the review flag.

The additive `question_responses.activity_check_json` column is nullable to
preserve legacy online responses. Apply it through the normal manifest
migration before using the new service.
