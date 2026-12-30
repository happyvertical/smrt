# Interactive activities

Import versioned activity definitions, answers, and validators from the
browser-safe `@happyvertical/smrt-education/activity` entry. The data format
is shared by programs and the `@happyvertical/smrt-education-ui` preview.
Authorization and durable writes live in `@happyvertical/smrt-education`.

Publish a question with `responseType: 'activity'`, its public `activity`,
and optional private `teachingMaterial`. The immutable question revision
carries the prompt and stable learning objective. The activity names the
component version and settings, accessible instructions, optional context and
theme revision, and paper equivalent. Group answers retain individual tile
placements, while the group-count marking rule can accept any arrangement
with the correct quantities. See [question records](question-records.md)
for publication rules and how to place prepared follow-ups.

The learner worksheet includes public definitions. Its version can be
reproduced from the visible questions and layout. The exact lesson revision
pins held practice independently of the visible worksheet. See
[Check a structured activity](activity-check.md) for request replay,
prepared practice, parent review, and schema migration.

The regular tutor context reports worksheet affinity before truncating
questions. It excludes held practice questions. Hosts can apply separate
activity tutor policy using the exact version and explicit focus without
receiving keys, solution text, or private practice targets.
