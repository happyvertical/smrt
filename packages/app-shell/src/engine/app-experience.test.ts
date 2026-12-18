import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import {
  type AppDefinition,
  type AppExperience,
  AppHost,
  type Command,
  createSqliteChangeEngine,
  enginePrincipal,
  exportUserApp,
  importUserApp,
  MemoryVersionStore,
  validate,
} from './index.ts';
import { onPglite } from './pglite-env.ts';

const root = mkdtempSync(join(tmpdir(), 'engine-experience-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const experience: AppExperience = {
  title: 'Operations',
  description: 'Sales, maintenance and customer records',
  navigation: [
    { model: 'Asset', visible: true },
    { model: 'Service', visible: false },
  ],
  tasks: [
    { id: 'assets', label: 'Find equipment', kind: 'browse', model: 'Asset' },
    {
      id: 'service',
      label: 'Log service',
      kind: 'related',
      model: 'Service',
      parentModel: 'Asset',
      parentField: 'asset',
    },
  ],
};

const definition: AppDefinition = {
  format: 1,
  name: 'Workbench',
  recipes: [],
  models: {
    Asset: { fields: { title: { type: 'text' } } },
    Service: {
      fields: {
        asset: { type: 'reference', ref: 'Asset' },
        notes: { type: 'text' },
      },
    },
  },
  experience,
};

it('validates bounded task settings and exact references even when navigation is secondary', () => {
  expect(validate(definition)).toEqual([]);
  const invalid = (patch: unknown) =>
    validate({
      ...definition,
      experience: { ...experience, ...(patch as object) },
    });
  expect(
    invalid({ navigation: [{ model: 'asset', visible: false }] }),
  ).not.toEqual([]);
  expect(
    invalid({ navigation: [{ model: 'Missing', visible: true }] }),
  ).toEqual([
    'Home navigation uses model "Missing", which is missing from the app.',
  ]);
  expect(
    invalid({ tasks: [experience.tasks[0], experience.tasks[0]] })[0],
  ).toContain('duplicate id');
  expect(
    invalid({ tasks: [{ ...experience.tasks[1], parentField: 'notes' }] })[0],
  ).toContain('Service.notes to Asset');
  expect(
    invalid({
      tasks: [{ ...experience.tasks[0], url: 'https://example.test' }],
    })[0],
  ).toContain('unsupported settings');
  expect(invalid({ title: 'x'.repeat(101) })).not.toEqual([]);
});

it('keeps internal models out of Home navigation and Home tasks', () => {
  const internal = {
    model: 'Service',
    visible: false,
    internal: true,
  } as const;
  const withInternal = (
    entry: AppExperience['navigation'][number],
    tasks = experience.tasks.slice(0, 1),
  ) =>
    validate({
      ...definition,
      experience: {
        ...experience,
        navigation: [experience.navigation[0], entry],
        tasks,
      },
    });
  expect(withInternal(internal)).toEqual([]);
  expect(withInternal({ ...internal, visible: true })[0]).toContain(
    'must be hidden from Home navigation',
  );
  expect(withInternal(internal, experience.tasks)[0]).toContain(
    'uses internal model "Service"',
  );
  expect(
    validate({
      ...definition,
      experience: {
        ...experience,
        navigation: [{ model: 'Asset', visible: false, internal: true }],
        tasks: experience.tasks.slice(1),
      },
    })[0],
  ).toContain('opens internal parent model "Asset"');
});

it.skipIf(onPglite)(
  'replays, applies, reopens and restores the approved experience alongside records',
  async () => {
    const withInternal: AppExperience = {
      ...experience,
      navigation: [
        ...experience.navigation,
        { model: 'ServiceSource', visible: false, internal: true },
      ],
    };
    const store = new MemoryVersionStore();
    const dataDir = join(root, 'live');
    const live = await AppHost.open(dataDir, { store });
    const actor = hostOwner(live);
    const author = { author: 'tester', approved: true };
    const commands: Command[] = [
      {
        type: 'defineModel',
        name: 'Asset',
        fields: definition.models.Asset.fields,
      },
      {
        type: 'defineModel',
        name: 'Service',
        fields: definition.models.Service.fields,
      },
      {
        type: 'defineModel',
        name: 'ServiceSource',
        fields: { notes: { type: 'text' } },
      },
      { type: 'setAppExperience', experience: withInternal },
    ];
    const engine = createSqliteChangeEngine();
    try {
      const rebuilt = await engine.rebuild(actor, live, {
        draftDir: join(root, 'draft'),
        store: new MemoryVersionStore(),
        author: 'tester',
        commands: commands.map((command, index) => ({
          key: String(index),
          command,
        })),
      });
      try {
        expect(rebuilt.blockers).toEqual([]);
        expect(live.describe().experience).toBeUndefined();
        expect(rebuilt.draft.describe().experience).toEqual(withInternal);
        const initial = await engine.checkBatch(actor, live, rebuilt.draft);
        expect(initial.ok).toBe(true);
        const revised = {
          ...withInternal,
          tasks: experience.tasks.map((task) =>
            task.id === 'service'
              ? { ...task, label: 'Record maintenance' }
              : task,
          ),
        };
        const update: Command = {
          type: 'setAppExperience',
          experience: revised,
        };
        const member = enginePrincipal({
          kind: 'user',
          tenantId: actor.tenantId,
          userId: 'staff',
          permissions: ['assets.list', 'services.create'],
        });
        await expect(
          rebuilt.draft.execute(member, update, author),
        ).rejects.toThrow();
        await rebuilt.draft.execute(actor, update, author);
        const current = await engine.checkBatch(actor, live, rebuilt.draft);
        expect(current.ok).toBe(true);
        if (!current.engineDigest) throw new Error('missing draft digest');
        expect(current.engineDigest).not.toBe(initial.engineDigest);
        await engine.publishDraft(actor, live, rebuilt.draft, {
          ...author,
          expect: current.engineDigest,
        });
        expect(live.describe().experience).toEqual(revised);
      } finally {
        await rebuilt.draft.discard();
      }

      const version = live.version;
      for (const command of [
        { type: 'hideField', model: 'Service', field: 'asset' },
        {
          type: 'renameField',
          model: 'Service',
          from: 'asset',
          to: 'equipment',
        },
        { type: 'removeField', model: 'Service', field: 'asset' },
        {
          type: 'changeFieldType',
          model: 'Service',
          field: 'asset',
          to: { type: 'text' },
        },
        { type: 'removeModel', model: 'Service' },
      ] satisfies Command[]) {
        await expect(live.plan(command)).rejects.toThrow(
          /Home (task|navigation)/,
        );
        await expect(live.execute(actor, command, author)).rejects.toThrow(
          /Home (task|navigation)/,
        );
      }
      expect(live.version).toBe(version);
      await live.execute(
        actor,
        {
          type: 'addField',
          model: 'Asset',
          field: 'notes',
          definition: { type: 'text' },
        },
        author,
      );
      await live.create(hostOwner(live), 'Asset', { title: 'Main pump' });
    } finally {
      await live.close();
    }

    const reopened = await AppHost.open(dataDir, { store });
    const saved = reopened.describe().experience;
    expect(saved?.navigation).toEqual(withInternal.navigation);
    expect(saved?.tasks[1].label).toBe('Record maintenance');
    const bundle = await exportUserApp({
      dataDir,
      versions: await store.list(),
    });
    await reopened.close();
    expect(bundle.definition.experience).toEqual(saved);

    const target = join(root, 'restore');
    const imported = await importUserApp({
      dataDir: target,
      bundle: JSON.parse(JSON.stringify(bundle)),
    });
    expect(imported.status).toBe('imported');
    const restoredStore = new MemoryVersionStore();
    for (const v of bundle.versions) await restoredStore.append(v);
    await restoredStore.setCurrent(bundle.version);
    const restored = await AppHost.open(target, { store: restoredStore });
    try {
      expect(restored.describe().experience).toEqual(saved);
      expect(await restored.list(hostOwner(restored), 'Asset')).toMatchObject([
        { title: 'Main pump' },
      ]);
    } finally {
      await restored.close();
    }
  },
);
