# Editorial progressions and regional mappings

`ProgressionEditorialService` owns a subject progression's definitions and
revision history. `LearnerService` owns learner curricula and evidence,
`CourseAuthoringService` owns assignment releases, and
`QuestionAuthoringService` owns question content and exact question revisions.

## Setup and authorization

Use the ordinary education package registration and run `smrt db:migrate`
before calling the service. This adds `editorial_progression_revisions` and
`editorial_progression_mappings`. Migration and service behavior are verified
on SQLite and PostgreSQL. The package root exports the model classes for
registration. Generic model saves and deletes are rejected, and the models have
no generated REST, MCP, CLI, or AI operations.

Construct the following inside the server's runtime. Pass the same database
executor used for the tenant's other education services.

```ts
import {
  ProgressionEditorialService,
  type ProgressionEditorialAuthorizer,
} from '@happyvertical/smrt-education';
import { withTenant } from '@happyvertical/smrt-tenancy';

const authorize: ProgressionEditorialAuthorizer = (request) =>
  checkCurrentEditorialGrant(request.executor, request);
const editorial = new ProgressionEditorialService(db, authorize);

const latest = await withTenant(
  { tenantId: actor.tenantId, userId: actor.actorUserId },
  () => editorial.getLatestProgression(actor, { progressionKey: 'numeracy' }),
);
```

Derive the actor and active tenant from the trusted server session. The host
implements `checkCurrentEditorialGrant` and checks current session, membership
and policy against the supplied transaction executor. The service checks that
the actor matches the active user and tenant and rejects bypass scope.
`education.progression.read` grants snapshot reads and
`education.progression.author` grants snapshot appends.
`education.progression.mapping.author` grants creating and reading editorial
mappings, including drafts. Recording a reviewed mapping also requires
`education.progression.mapping.review`. The separate
`education.progression.mapping.read` grant reads reviewed mappings.

## Progression snapshots and pins

`appendProgression` takes `expectedRevision: null` for a new progression, or
the exact current revision for an append. It returns the new, one-based
`revision`. Concurrent or stale appends report
`ProgressionEditorialConflictError`. To retry safely, read the head and
reconcile the edit before submitting it against a new expected revision.

Stages describe evidence, such as an entry check or practice. The ordered lessons
are separate and may contain zero or more skills. Skills can exist outside a
lesson. Each skill names valid stages and can depend on other stable skill keys.
A snapshot rejects unresolved prerequisites and dependency cycles.

Pin consumers to `{progressionKey, revision}` in their tenant. Item and edition
references within that progression use `{itemKey, itemRevision}` and
`{editionKey, editionRevision}`. An item's `evidenceKey` identifies the
host-owned task and answer semantics. An item can additionally pin one or more
exact skill revisions and evidence stages. Editions hold an ordered list of
item references. Reusing a skill, item, or edition revision with changed content
fails even if intervening snapshots omit that revision. If the task or expected
answer changes, use a distinct item revision and update the edition revision.
Locale and theme presentation belong to the host and can keep the same pin when
they preserve the evidence semantics.

`getProgression` reads an exact historical revision.
`getLatestProgression` reads the editorial head and is intended for editors
choosing a new revision. The two reads return null for missing snapshots. The
host advances a publication or assignment by explicitly adopting a pin and
rolls back by restoring an earlier pin. Existing learner records are untouched.

## Exact regional mappings

The mapping identity is the tenant, exact progression revision, jurisdiction,
source, effective-period label and optional exact edition key and revision. Both
edition fields must be supplied together. Sources can additionally carry an HTTP
or HTTPS provenance URL. A reviewed mapping must carry a valid ISO calendar
review date. The service stores that date and the authorized appender.

A mapping can link multiple skills to one outcome and a skill to multiple
outcomes. Each decision names the skill and its evidence stage. Direct, partial,
conditional and absent coverage are distinct. A null outcome explicitly records
absence for that skill and stage. Local additions can exist independently of
skills, and a skill can have no decisions. An optional local lesson order must
include each lesson once and requires a rationale when it changes canonical
order. Mapping reads never create evidence, transfer observations between
skills, or reorder the canonical progression.

`appendMapping` creates an immutable mapping revision using its independent
`expectedRevision`. To create a progression snapshot and its first mapping
in one operation, call `appendProgressionWithMapping`. Failure of either
validation, authorization, or insert rolls back both.

`getMapping` returns a reviewed mapping for the exact selector or null. It
does not search other periods, jurisdictions, sources, progression revisions,
or editions. If the latest exact mapping is a draft, the default read returns
null. To reproduce a previously reviewed mapping, include its exact
`mappingRevision`. Requests for an explicit draft return null.
`getEditorialMapping` is the author-only entrance for the exact head or
historical draft. A reader can omit the mapping entirely without changing the
progression or its pins.
