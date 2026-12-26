import { randomUUID } from 'node:crypto';
import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { SchemaManager } from '@happyvertical/smrt-core/schema';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  createIsolatedTestDbFromManifest,
  getTestAdapter,
} from '@happyvertical/smrt-vitest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AttestationCollection,
  EditorialProgressionMapping,
  EditorialProgressionRevision,
  ProgressionEditorialAuthorizationError,
  ProgressionEditorialConflictError,
  ProgressionEditorialService,
  ProgressionEditorialValidationError,
} from '../index.js';
import { learnerClasses, learnerFixture } from './learner-workflows.js';

const closedModels = [
  EditorialProgressionRevision,
  EditorialProgressionMapping,
];
const models = closedModels.map((model) => model.name);
const existingModels = [...learnerClasses, 'Attestation'];
type Actor = Parameters<ProgressionEditorialService['appendProgression']>[0];
type Progression = Parameters<
  ProgressionEditorialService['appendProgression']
>[1];
type Mapping = Parameters<ProgressionEditorialService['appendMapping']>[1];
type Authorizer = ConstructorParameters<typeof ProgressionEditorialService>[1];
type MappingQuery = Parameters<ProgressionEditorialService['getMapping']>[1];
type LearnerFixture = Awaited<ReturnType<typeof learnerFixture>>;

function progression(progressionKey: string) {
  return {
    progressionKey,
    expectedRevision: null,
    title: 'Decimal reasoning',
    stages: [
      { stageKey: 'entry', title: 'Entry check' },
      { stageKey: 'practice', title: 'Practice' },
    ],
    lessons: [
      { lessonKey: 'size', title: 'Compare quantities', skillKeys: ['value'] },
      {
        lessonKey: 'notation',
        title: 'Read written quantities',
        skillKeys: ['separator'],
      },
      { lessonKey: 'discussion', title: 'Discussion', skillKeys: [] },
    ],
    skills: [
      {
        skillKey: 'whole',
        skillRevision: 'v1',
        title: 'Identify whole units',
        stageKeys: ['entry'],
        prerequisiteSkillKeys: [],
      },
      {
        skillKey: 'value',
        skillRevision: 'v1',
        title: 'Interpret a decimal value',
        stageKeys: ['entry', 'practice'],
        prerequisiteSkillKeys: ['whole'],
      },
      {
        skillKey: 'separator',
        skillRevision: 'v1',
        title: 'Recognize the written separator',
        stageKeys: ['practice'],
        prerequisiteSkillKeys: ['value'],
      },
    ],
    items: [
      {
        itemKey: 'same-quantity',
        itemRevision: 1,
        evidenceKey: 'compare-value-v1',
        skillRefs: [
          { skillKey: 'value', skillRevision: 'v1', stageKey: 'practice' },
        ],
      },
    ],
    editions: [
      {
        editionKey: 'comparison-sheet',
        editionRevision: 1,
        itemRefs: [{ itemKey: 'same-quantity', itemRevision: 1 }],
      },
    ],
  } satisfies Progression;
}

function mapping(progressionKey: string, revision: number): Mapping {
  return {
    progressionKey,
    revision,
    expectedRevision: null,
    jurisdiction: 'region-north',
    source: 'example-education-office',
    effectivePeriod: '2026',
    sourceUrl: 'https://curriculum.example/2026',
    reviewStatus: 'reviewed',
    reviewedOn: '2026-09-01',
    outcomes: [
      { outcomeKey: 'read-decimals', title: 'Read decimals' },
      { outcomeKey: 'compare-decimals', title: 'Compare decimals' },
      {
        outcomeKey: 'regional-extension',
        title: 'Discuss additional examples',
        localAddition: true,
      },
    ],
    decisions: [
      {
        stageKey: 'practice',
        skillKey: 'value',
        outcomeKey: 'read-decimals',
        coverage: 'direct',
      },
      {
        stageKey: 'practice',
        skillKey: 'value',
        outcomeKey: 'compare-decimals',
        coverage: 'partial',
      },
      {
        stageKey: 'practice',
        skillKey: 'separator',
        outcomeKey: 'read-decimals',
        coverage: 'conditional',
        note: 'The local notation must be familiar.',
      },
      {
        stageKey: 'entry',
        skillKey: 'whole',
        outcomeKey: null,
        coverage: 'absent',
      },
    ],
    lessonOrder: ['notation', 'size', 'discussion'],
    orderRationale: 'Introduce local notation early.',
  };
}

function mappingQuery({
  progressionKey,
  revision,
  jurisdiction,
  source,
  effectivePeriod,
}: MappingQuery) {
  return { progressionKey, revision, jurisdiction, source, effectivePeriod };
}

function runAs<T>(actor: Actor, action: () => Promise<T>) {
  return withTenant(
    { tenantId: actor.tenantId, userId: actor.actorUserId },
    action,
  );
}

async function retainExistingEvidence(f: LearnerFixture) {
  const progress = await f.as(f.own, () =>
    f.service.startLesson({
      ...f.own,
      enrollmentId: String(f.enrollment.id),
      lessonId: String(f.lesson.id),
    }),
  );
  const attestations = await AttestationCollection.create({ db: f.db });
  const evidence = await f.as(f.own, () =>
    attestations.create({
      tenantId: f.own.tenantId,
      learnerId: f.own.learnerId,
      lessonId: String(f.lesson.id),
      progressId: String(progress.id),
      notes: 'Compared the quantity shown in two pictures.',
    }),
  );
  const records = [
    ['Learner', f.learner.id],
    ['Curriculum', f.curriculum.id],
    ['Enrollment', f.enrollment.id],
    ['LessonProgress', progress.id],
    ['Submission', evidence.id],
    ['Course', f.course.id],
  ] as const;
  const read = () =>
    Promise.all(
      records.map(([model, id]) => {
        const tableName = ObjectRegistry.getTableName(model);
        if (!tableName) throw new Error(`Missing table for ${model}`);
        return f.db.get(tableName, { id, tenant_id: f.own.tenantId });
      }),
    );
  const before = await read();
  for (const row of before) expect(row).toBeTruthy();
  return async () => expect(await read()).toEqual(before);
}

beforeAll(() => enableTenancy());
afterAll(() => disableTenancy());

describe('editorial progression', () => {
  let handle: Awaited<ReturnType<typeof createIsolatedTestDbFromManifest>>;
  let f: LearnerFixture;
  let actor: Actor;
  let foreign: Actor;
  let service: ProgressionEditorialService;

  beforeAll(async () => {
    handle = await createIsolatedTestDbFromManifest({
      includeObjects: [...existingModels, ...models],
    });
    // The service owns its transactions, including committed writes.
    await handle.db.rollback();
    f = await learnerFixture(handle.baseDb);
    actor = { tenantId: f.parent.tenantId, actorUserId: f.parent.actorUserId };
    foreign = {
      tenantId: String(f.foreign.tenantId),
      actorUserId: String(f.stranger.user.id),
    };
    service = new ProgressionEditorialService(handle.baseDb, () => true);
  });

  afterAll(async () => {
    await handle?.cleanup();
  });

  it('uses tenant-required persistence with all generated surfaces closed', async () => {
    for (const Model of closedModels) {
      const name = Model.name;
      expect(ObjectRegistry.getConfig(name)).toMatchObject({
        api: false,
        cli: false,
        mcp: false,
        ai: { callable: [] },
      });
      expect(ObjectRegistry.getSchema(name)?.columns.tenant_id.notNull).toBe(
        true,
      );
      const model = new Model({ db: handle.baseDb });
      await expect(runAs(actor, () => model.save())).rejects.toThrow(
        'ProgressionEditorialService',
      );
      await expect(runAs(actor, () => model.delete())).rejects.toThrow(
        'immutable',
      );
    }
  });

  it('keeps dated regional projections and canonical evidence independent', async () => {
    const assertUnchanged = await retainExistingEvidence(f);
    const input = progression('decimal-sequence');
    const read = (revision: number) =>
      runAs(actor, () =>
        service.getProgression(actor, {
          progressionKey: input.progressionKey,
          revision,
        }),
      );
    const first = await runAs(actor, () =>
      service.appendProgression(actor, input),
    );
    const firstRead = await read(first.revision);
    expect(firstRead).toMatchObject({
      revision: 1,
      skills: input.skills,
      items: input.items,
      editions: input.editions,
      lessons: input.lessons,
    });
    const regional = mapping(input.progressionKey, first.revision);
    const query = mappingQuery(regional);
    const lookup = (overrides: Partial<MappingQuery> = {}) =>
      runAs(actor, () => service.getMapping(actor, { ...query, ...overrides }));
    expect(await lookup()).toBeNull();

    const reviewed = await runAs(actor, () =>
      service.appendMapping(actor, regional),
    );
    expect(await lookup()).toMatchObject({
      mappingRevision: reviewed.mappingRevision,
      decisions: regional.decisions,
      outcomes: regional.outcomes,
      lessonOrder: regional.lessonOrder,
    });
    for (const other of [
      { jurisdiction: 'region-south' },
      { source: 'another-source' },
      { effectivePeriod: '2027' },
      { mappingRevision: 99 },
    ])
      expect(await lookup(other)).toBeNull();

    // A shared outcome carries two distinct stage/skill decisions.
    expect(
      reviewed.decisions.filter(
        ({ outcomeKey }) => outcomeKey === 'read-decimals',
      ),
    ).toMatchObject([
      { skillKey: 'value', coverage: 'direct' },
      { skillKey: 'separator', coverage: 'conditional' },
    ]);
    expect(
      reviewed.decisions.some(
        ({ stageKey, skillKey }) =>
          stageKey === 'entry' && skillKey === 'value',
      ),
    ).toBe(false);
    const edition = { editionKey: 'comparison-sheet', editionRevision: 1 };
    expect(await lookup(edition)).toBeNull();
    const editionMapping = await runAs(actor, () =>
      service.appendMapping(actor, { ...regional, ...edition }),
    );
    expect(await lookup(edition)).toEqual(editionMapping);
    expect(await lookup()).toEqual(reviewed);
    expect(await read(first.revision)).toEqual(firstRead);

    const { reviewedOn: _, ...unreviewed } = regional;
    const draft = await runAs(actor, () =>
      service.appendMapping(actor, {
        ...unreviewed,
        expectedRevision: reviewed.mappingRevision,
        reviewStatus: 'draft',
      }),
    );
    expect(draft.mappingRevision).toBe(reviewed.mappingRevision + 1);
    expect(await lookup()).toBeNull();
    expect(await lookup({ mappingRevision: draft.mappingRevision })).toBeNull();
    expect(await lookup({ mappingRevision: reviewed.mappingRevision })).toEqual(
      reviewed,
    );
    expect(
      await runAs(actor, () => service.getEditorialMapping(actor, query)),
    ).toEqual(draft);
    expect(
      await runAs(actor, () =>
        service.getEditorialMapping(actor, {
          ...query,
          mappingRevision: draft.mappingRevision,
        }),
      ),
    ).toEqual(draft);

    const later = await runAs(actor, () =>
      service.appendProgression(actor, {
        ...input,
        expectedRevision: first.revision,
        title: 'Decimal reasoning with additional examples',
      }),
    );
    expect(await lookup({ revision: later.revision })).toBeNull();
    expect(await read(first.revision)).toEqual(firstRead);
    await assertUnchanged();
  });

  it('rejects cycles and unresolved references in each editorial layer', async () => {
    const input = progression('validate-sequence');
    const [whole, value, separator] = input.skills;
    const invalidProgressions = [
      {
        ...input,
        skills: [
          { ...whole, prerequisiteSkillKeys: [separator.skillKey] },
          value,
          separator,
        ],
      },
      {
        ...input,
        skills: [
          whole,
          { ...value, prerequisiteSkillKeys: ['not-defined'] },
          separator,
        ],
      },
      {
        ...input,
        skills: [whole, { ...value, stageKeys: ['not-defined'] }, separator],
      },
      {
        ...input,
        lessons: [
          {
            lessonKey: 'invalid',
            title: 'Invalid',
            skillKeys: ['not-defined'],
          },
        ],
      },
      {
        ...input,
        items: [
          {
            ...input.items[0],
            skillRefs: [
              { skillKey: 'value', skillRevision: 'v2', stageKey: 'practice' },
            ],
          },
        ],
      },
      {
        ...input,
        editions: [
          {
            ...input.editions[0],
            itemRefs: [{ itemKey: 'same-quantity', itemRevision: 2 }],
          },
        ],
      },
    ];
    for (const invalid of invalidProgressions) {
      await expect(
        runAs(actor, () => service.appendProgression(actor, invalid)),
      ).rejects.toBeInstanceOf(ProgressionEditorialValidationError);
    }
    const first = await runAs(actor, () =>
      service.appendProgression(actor, input),
    );
    expect(first.revision).toBe(1);

    const regional = mapping(input.progressionKey, first.revision);
    for (const invalid of [
      { ...regional, reviewStatus: 'published' as Mapping['reviewStatus'] },
      { ...regional, reviewedOn: '2026-02-30' },
      {
        ...regional,
        decisions: [{ ...regional.decisions[0], outcomeKey: 'not-defined' }],
      },
      {
        ...regional,
        decisions: [{ ...regional.decisions[0], stageKey: 'not-defined' }],
      },
      {
        ...regional,
        decisions: [
          {
            ...regional.decisions[0],
            coverage: 'full' as Mapping['decisions'][number]['coverage'],
          },
        ],
      },
      { ...regional, lessonOrder: ['not-defined'] },
      { ...regional, editionKey: 'comparison-sheet' },
      { ...regional, editionKey: 'comparison-sheet', editionRevision: 99 },
    ]) {
      await expect(
        runAs(actor, () => service.appendMapping(actor, invalid)),
      ).rejects.toBeInstanceOf(ProgressionEditorialValidationError);
    }
    expect(
      await runAs(actor, () =>
        service.getMapping(actor, mappingQuery(regional)),
      ),
    ).toBeNull();
  });

  it('requires new item and edition revisions for changed evidence or references', async () => {
    const input = progression('immutable-evidence');
    const first = await runAs(actor, () =>
      service.appendProgression(actor, input),
    );
    const item = input.items[0];
    const edition = input.editions[0];
    const changed = {
      ...input,
      expectedRevision: first.revision,
      items: [{ ...item, evidenceKey: 'identify-notation-v2' }],
    };
    await expect(
      runAs(actor, () => service.appendProgression(actor, changed)),
    ).rejects.toBeInstanceOf(ProgressionEditorialValidationError);

    const replacement = {
      ...item,
      itemRevision: 2,
      evidenceKey: 'identify-notation-v2',
      skillRefs: [
        { skillKey: 'separator', skillRevision: 'v1', stageKey: 'practice' },
      ],
    };
    const editionRefs = [{ itemKey: replacement.itemKey, itemRevision: 2 }];
    await expect(
      runAs(actor, () =>
        service.appendProgression(actor, {
          ...changed,
          items: [replacement],
          editions: [{ ...edition, itemRefs: editionRefs }],
        }),
      ),
    ).rejects.toBeInstanceOf(ProgressionEditorialValidationError);
    expect(
      await runAs(actor, () =>
        service.appendProgression(actor, {
          ...changed,
          items: [replacement],
          editions: [{ ...edition, editionRevision: 2, itemRefs: editionRefs }],
        }),
      ),
    ).toMatchObject({
      revision: 2,
      items: [replacement],
      editions: [{ ...edition, editionRevision: 2, itemRefs: editionRefs }],
    });
    expect(
      await runAs(actor, () =>
        service.getProgression(actor, {
          progressionKey: input.progressionKey,
          revision: first.revision,
        }),
      ),
    ).toMatchObject({ items: [item], editions: [edition] });

    // Restoring a historical reference must preserve its original evidence.
    await expect(
      runAs(actor, () =>
        service.appendProgression(actor, { ...changed, expectedRevision: 2 }),
      ),
    ).rejects.toBeInstanceOf(ProgressionEditorialValidationError);
    expect(
      await runAs(actor, () =>
        service.appendProgression(actor, { ...input, expectedRevision: 2 }),
      ),
    ).toMatchObject({ revision: 3, items: [item], editions: [edition] });
  });

  it('rolls back the progression when its combined mapping append fails', async () => {
    const input = progression('atomic-sequence');
    const first = await runAs(actor, () =>
      service.appendProgression(actor, input),
    );
    const {
      progressionKey,
      revision: _,
      ...regional
    } = mapping(input.progressionKey, 2);
    const update = { ...input, expectedRevision: first.revision };
    await expect(
      runAs(actor, () =>
        service.appendProgressionWithMapping(actor, update, {
          ...regional,
          expectedRevision: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(ProgressionEditorialConflictError);
    expect(
      await runAs(actor, () =>
        service.getLatestProgression(actor, { progressionKey }),
      ),
    ).toEqual(first);
    const result = await runAs(actor, () =>
      service.appendProgressionWithMapping(actor, update, regional),
    );
    expect(result.progression.revision).toBe(first.revision + 1);
    expect(result.mapping.mappingRevision).toBe(1);
    expect(
      await runAs(actor, () =>
        service.getMapping(actor, mappingQuery(result.mapping)),
      ),
    ).toEqual(result.mapping);
  });

  it('reports conflicts for competing progression and mapping revisions', async () => {
    const input = progression('competing-sequence');
    const first = await runAs(actor, () =>
      service.appendProgression(actor, input),
    );
    const updates = await Promise.allSettled(
      ['Draft A', 'Draft B'].map((title) =>
        runAs(actor, () =>
          service.appendProgression(actor, {
            ...input,
            expectedRevision: first.revision,
            title,
          }),
        ),
      ),
    );
    expect(updates).toContainEqual({
      status: 'fulfilled',
      value: expect.objectContaining({ revision: 2 }),
    });
    expect(updates).toContainEqual({
      status: 'rejected',
      reason: expect.any(ProgressionEditorialConflictError),
    });

    const regional = mapping(input.progressionKey, first.revision);
    const firstMapping = await runAs(actor, () =>
      service.appendMapping(actor, regional),
    );
    const mappingUpdates = await Promise.allSettled(
      ['Rationale A', 'Rationale B'].map((orderRationale) =>
        runAs(actor, () =>
          service.appendMapping(actor, {
            ...regional,
            expectedRevision: firstMapping.mappingRevision,
            orderRationale,
          }),
        ),
      ),
    );
    expect(mappingUpdates).toContainEqual({
      status: 'fulfilled',
      value: expect.objectContaining({ mappingRevision: 2 }),
    });
    expect(mappingUpdates).toContainEqual({
      status: 'rejected',
      reason: expect.any(ProgressionEditorialConflictError),
    });
  });

  it('uses live grants on the transaction executor and requires matching active context', async () => {
    type Authorization = Parameters<Authorizer>[0];
    const grants = new Set<Authorization['action']>();
    const calls: Authorization[] = [];
    const guarded = new ProgressionEditorialService(
      handle.baseDb,
      async (request) => {
        calls.push(request);
        expect(request.executor).not.toBe(handle.baseDb);
        const [membership] = await request.executor.list('memberships', {
          tenant_id: request.tenantId,
          user_id: request.actorUserId,
        });
        return membership?.status === 'active' && grants.has(request.action);
      },
    );
    const input = progression('protected-sequence');
    const regional = mapping(input.progressionKey, 1);
    const { progressionKey, revision: _, ...mappingBody } = regional;
    const append = () =>
      guarded.appendProgressionWithMapping(actor, input, mappingBody);
    for (const attempt of [
      append,
      () => runAs({ ...actor, actorUserId: foreign.actorUserId }, append),
      () => runAs({ ...actor, tenantId: foreign.tenantId }, append),
      () => withTenant({ tenantId: actor.tenantId }, append),
    ]) {
      await expect(attempt()).rejects.toBeInstanceOf(
        ProgressionEditorialAuthorizationError,
      );
    }
    expect(calls).toHaveLength(0);

    grants.add('education.progression.author');
    grants.add('education.progression.mapping.author');
    await expect(runAs(actor, append)).rejects.toBeInstanceOf(
      ProgressionEditorialAuthorizationError,
    );
    expect(calls.map(({ action }) => action)).toContain(
      'education.progression.mapping.review',
    );
    grants.add('education.progression.mapping.review');
    calls.length = 0;
    const saved = await runAs(actor, append);
    expect(saved.progression.revision).toBe(1);
    expect(new Set(calls.map(({ executor }) => executor)).size).toBe(1);
    expect(calls).toContainEqual(
      expect.objectContaining({
        ...actor,
        action: 'education.progression.mapping.review',
        ...mappingQuery(regional),
      }),
    );

    grants.add('education.progression.read');
    grants.add('education.progression.mapping.read');
    expect(
      await runAs(actor, () =>
        guarded.getMapping(actor, mappingQuery(regional)),
      ),
    ).toEqual(saved.mapping);
    expect(
      await runAs(foreign, () =>
        guarded.getLatestProgression(foreign, { progressionKey }),
      ),
    ).toBeNull();
    expect(
      await runAs(foreign, () =>
        guarded.getMapping(foreign, mappingQuery(regional)),
      ),
    ).toBeNull();
    expect(
      await runAs(foreign, () =>
        guarded.appendProgression(foreign, {
          ...input,
          title: 'Independent tenant sequence',
        }),
      ),
    ).toMatchObject({ revision: 1 });
    expect(
      await runAs(actor, () =>
        guarded.getLatestProgression(actor, { progressionKey }),
      ),
    ).toEqual(saved.progression);

    grants.delete('education.progression.mapping.read');
    await expect(
      runAs(actor, () => guarded.getMapping(actor, mappingQuery(regional))),
    ).rejects.toBeInstanceOf(ProgressionEditorialAuthorizationError);
    grants.delete('education.progression.mapping.author');
    await expect(
      runAs(actor, () =>
        guarded.getEditorialMapping(actor, mappingQuery(regional)),
      ),
    ).rejects.toBeInstanceOf(ProgressionEditorialAuthorizationError);

    await handle.baseDb.query(
      'UPDATE memberships SET status = ? WHERE tenant_id = ? AND user_id = ?',
      ['suspended', actor.tenantId, actor.actorUserId],
    );
    await expect(
      runAs(actor, () =>
        guarded.getLatestProgression(actor, { progressionKey }),
      ),
    ).rejects.toBeInstanceOf(ProgressionEditorialAuthorizationError);
  });
});

async function migrateExistingDatabase(
  db: Awaited<ReturnType<typeof getTestDatabase>>,
) {
  const schemas = models.map((model) => {
    const schema = ObjectRegistry.getSchema(model);
    if (!schema) throw new Error(`Missing schema for ${model}`);
    return schema;
  });
  for (const { tableName } of schemas)
    expect(await db.tableExists(tableName)).toBe(false);
  const f = await learnerFixture(db);
  const assertUnchanged = await retainExistingEvidence(f);
  const manager = new SchemaManager(db);
  await manager.ensureTables(schemas);
  await manager.ensureTables(schemas);
  for (const { tableName } of schemas)
    expect(await db.tableExists(tableName)).toBe(true);
  const service = new ProgressionEditorialService(db, () => true);
  const input = progression('post-migration-sequence');
  expect(
    await runAs(f.parent, () => service.appendProgression(f.parent, input)),
  ).toMatchObject({
    revision: 1,
    progressionKey: input.progressionKey,
  });
  await assertUnchanged();
}

it('adds the editorial tables through an explicit additive migration', async () => {
  if (getTestAdapter() === 'sqlite') {
    const db = await getTestDatabase({
      type: 'sqlite',
      classes: existingModels,
    });
    try {
      await migrateExistingDatabase(db);
    } finally {
      await db.close?.();
    }
    return;
  }

  // Other PostgreSQL tests install current tables in the shared test database.
  const adminUrl =
    process.env.SMRT_TEST_POSTGRES_ADMIN_URL ?? process.env.DATABASE_URL;
  if (!adminUrl) throw new Error('PostgreSQL migration requires an admin URL');
  const admin = await getTestDatabase({
    type: 'postgres',
    url: adminUrl,
    classes: [],
    includeSystemTables: false,
  });
  const name = `progression_upgrade_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    try {
      const db = await getTestDatabase({
        type: 'postgres',
        url: url.toString(),
        classes: existingModels,
      });
      try {
        await migrateExistingDatabase(db);
      } finally {
        await db.close?.();
      }
    } finally {
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    }
  } finally {
    await admin.close?.();
  }
});
