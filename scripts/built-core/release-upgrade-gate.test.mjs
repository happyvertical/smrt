import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  readdirSync,
  unlinkSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertSnapshotPlausible,
  capture,
  check,
  checkRetiredDeclarations,
  introspect,
  loadBuild,
  moveOldest,
  prune,
  rehearse,
  restore,
  save,
  seed,
  selectPrevious,
  stableJSON,
  validateLeftovers,
  validateOldest,
  validateSeedFiles,
  validateSeedPlan,
  readSeedPlan,
  registerBuiltManifest,
} from '../lib/release-upgrade-gate.mjs';
import {
  readOwnersOverlay,
  validateOwnersFiles,
} from '../lib/retired-table-facts.mjs';
import { validateRetainedSources } from '../lib/retained-source-tables.mjs';
import { ManifestGenerator } from '../../packages/core/dist/scanner/manifest-generator.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const build = await loadBuild(root, { manifests: false });
const release = '0.60.17';
const tableName = 'gate4933s';
const col = (type, notNull = false, defaultExpr = null) => ({
  type,
  notNull,
  default: defaultExpr,
  identity: '',
  generated: '',
});
function oldSnapshot(value = col('text'), extra = {}) {
  return {
    format: 1,
    release,
    engine: 'postgres',
    capturedFrom: 'migrateSmrtSchemas on an empty database',
    systemSchema: '1.15.0',
    tables: {
      [tableName]: {
        columns: {
          id: col('uuid', true),
          slug: col('text', true),
          context: col('text', true, "''::text"),
          created_at: col(
            'timestamp with time zone',
            true,
            'CURRENT_TIMESTAMP',
          ),
          updated_at: col(
            'timestamp with time zone',
            true,
            'CURRENT_TIMESTAMP',
          ),
          _sync_origin_device_id: col('text'),
          _sync_revision: col('bigint'),
          value,
          ...extra,
        },
        primaryKey: ['id'],
        constraints: [
          {
            name: 'gate4933s_pkey',
            type: 'p',
            definition: 'PRIMARY KEY (id)',
            columns: ['id'],
            referencesTable: null,
            referencesColumns: [],
          },
        ],
        indexes: [],
      },
    },
  };
}
function current(fields = { value: { type: 'text', required: false } }) {
  build.ObjectRegistry.clear();
  const manifest = new ManifestGenerator().generateManifest(
    [
      {
        filePath: '/gate4933',
        errors: [],
        objects: [
          {
            name: 'gate4933',
            className: 'Gate4933',
            collection: tableName,
            filePath: '/gate4933/model.ts',
            fields,
            methods: {},
            decoratorConfig: {},
            packageName: '@test/gate4933',
            extends: 'SmrtObject',
          },
        ],
      },
    ],
    { packageName: '@test/gate4933' },
  );
  for (const [key, definition] of Object.entries(manifest.objects))
    build.ObjectRegistry.registerFromManifest(
      key,
      definition,
      '@test/gate4933',
    );
  return build;
}
const run = (snapshot, options = {}) =>
  rehearse({ root, snapshot, build, ...options });
const textOf = (result) => result.failures.join('\n');

test('required to optional with rows (#4920) passes and physically drops NOT NULL', async () => {
  current();
  const result = await run(oldSnapshot(col('text', true)), {
    inspect: async (db) => {
      const live = await introspect(db, release);
      assert.equal(live.tables[tableName].columns.value.notNull, false);
      assert.equal(
        (await db.query(`SELECT value FROM ${tableName}`)).rows.length,
        1,
      );
    },
  });
  assert.equal(result.ok, true, textOf(result));
  assert.equal(result.seededTables, 1);
  assert.deepEqual(result.seedFailures, []);
});
test('optional to required with NULL and no data step fails naming table.column', async () => {
  current({ value: { type: 'text', required: true } });
  const result = await run(oldSnapshot());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s\.value/);
  assert.match(textOf(result), /invent|NULL/i);
});
test('optional to required with a shipped default passes and fills the row', async () => {
  current({ value: { type: 'text', required: true, default: 'repaired' } });
  const result = await run(oldSnapshot(), {
    inspect: async (db) => {
      assert.deepEqual(
        (await db.query(`SELECT value FROM ${tableName}`)).rows,
        [{ value: 'repaired' }],
      );
    },
  });
  assert.equal(result.ok, true, textOf(result));
});
test('optional to required with a shipped per-row backfill passes', async () => {
  current({ value: { type: 'text', required: true, backfill: 'slug' } });
  const result = await run(oldSnapshot(), {
    inspect: async (db) => {
      assert.equal(
        (await db.query(`SELECT value=slug AS filled FROM ${tableName}`))
          .rows[0].filled,
        true,
      );
    },
  });
  assert.equal(result.ok, true, textOf(result));
});
test('new required column with no default on a populated table fails by name', async () => {
  current({ value: { type: 'text' }, added: { type: 'text', required: true } });
  const result = await run(oldSnapshot());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s\.added/);
});
test('new required column with a shipped backfill passes', async () => {
  current({
    value: { type: 'text' },
    added: { type: 'text', required: true, backfill: 'slug' },
  });
  const result = await run(oldSnapshot());
  assert.equal(result.ok, true, textOf(result));
});
test('removed column holding old data fails naming table.column and old release', async () => {
  current({});
  const result = await run(oldSnapshot(col('text', true)));
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s\.value.*0\.60\.17/);
});
test('recorded leftover with a reason permits the same retained column', async () => {
  current({});
  const result = await run(
    oldSnapshot(col('text', false, "'retained'::text")),
    {
      leftovers: [
        {
          table: tableName,
          column: 'value',
          since: release,
          reason: 'Historical import provenance retained for audit.',
        },
      ],
    },
  );
  assert.equal(result.ok, true, textOf(result));
  assert.deepEqual(result.matchedLeftovers, [`${tableName}.value`]);
});
test('stale leftover entry fails, and missing reasons are refused', async () => {
  current();
  const result = await run(oldSnapshot(), {
    leftovers: [
      {
        table: tableName,
        column: 'gone',
        since: release,
        reason: 'Previously retained audit data.',
      },
    ],
  });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /Stale leftover.*gate4933s.gone/);
  assert.throws(
    () =>
      validateLeftovers([
        { table: tableName, column: 'value', since: release, reason: ' ' },
      ]),
    /non-empty reason/,
  );
});
/** A table the generic row cannot satisfy: it leaves `value` NULL, the CHECK demands one. */
const needsValue = (snapshot) => {
  snapshot.tables[tableName].constraints.push({
    name: 'value_required',
    type: 'c',
    definition: 'CHECK ((value IS NOT NULL))',
    columns: ['value'],
  });
  return snapshot;
};
const suppliedRow = {
  table: tableName,
  row: {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'supplied',
    value: 'supplied',
  },
  reason: 'The CHECK on value needs a non-NULL value.',
};

test('NOT NULL orphan without default fails even if its table could not be seeded', async () => {
  current();
  const snapshot = oldSnapshot(col('text'), { orphan: col('text', true) });
  snapshot.tables[tableName].constraints.push({
    name: 'unseedable',
    type: 'c',
    definition: 'CHECK (false)',
    columns: [],
  });
  const result = await run(snapshot);
  assert.equal(result.ok, false);
  assert.equal(result.seededTables, 0);
  assert.match(textOf(result), /gate4933s.orphan.*blocks new inserts/);
});
test('an unseedable table fails the gate, naming the table and the insert error, and nothing else', async () => {
  current();
  const result = await run(needsValue(oldSnapshot()));
  assert.equal(result.ok, false);
  assert.equal(result.seededTables, 0);
  assert.equal(result.failures.length, 1, textOf(result));
  assert.match(
    textOf(result),
    /^Seeding smrt 0\.60\.17: gate4933s: could not seed a row: .*value_required.*seed\/0\.60\.17\.json/s,
  );
  assert.equal(result.seedFailures.length, 1);
});
test('optional to required on a table that could not be seeded no longer passes', async () => {
  current({ value: { type: 'text', required: true } });
  const result = await run(needsValue(oldSnapshot()));
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s: could not seed a row/);
});
test('a supplied row seeds the table and the upgrade is rehearsed on it', async () => {
  current({ value: { type: 'text', required: true } });
  let stored;
  const result = await run(needsValue(oldSnapshot()), {
    seedPlan: { suppliedRows: [suppliedRow], emptyByDesign: [] },
    inspect: async (db) => {
      stored = (await db.query(`SELECT slug, value FROM ${tableName}`)).rows;
    },
  });
  assert.equal(result.ok, true, textOf(result));
  assert.equal(result.seededTables, 1);
  assert.deepEqual(stored, [{ slug: 'supplied', value: 'supplied' }]);
});
test('a supplied row for a table that now seeds, or for nothing real, is stale and fails', async () => {
  current();
  const seedable = await run(oldSnapshot(), {
    seedPlan: { suppliedRows: [suppliedRow], emptyByDesign: [] },
  });
  assert.equal(seedable.ok, false);
  assert.match(textOf(seedable), /gate4933s: stale supplied row.*generic seeder now seeds/);
  const unknownTable = await run(oldSnapshot(), {
    seedPlan: {
      suppliedRows: [{ ...suppliedRow, table: 'no_such_table' }],
      emptyByDesign: [],
    },
  });
  assert.match(textOf(unknownTable), /no_such_table: stale entry.*not a model table/);
  const unknownColumn = await run(needsValue(oldSnapshot()), {
    seedPlan: {
      suppliedRows: [
        { ...suppliedRow, row: { ...suppliedRow.row, gone: 'x' } },
      ],
      emptyByDesign: [],
    },
  });
  assert.equal(unknownColumn.ok, false);
  assert.match(textOf(unknownColumn), /gate4933s\.gone: stale supplied row.*no such column/);
});
test('a supplied row that the table refuses fails with both errors', async () => {
  current();
  const result = await run(needsValue(oldSnapshot()), {
    seedPlan: {
      suppliedRows: [
        { ...suppliedRow, row: { ...suppliedRow.row, value: null } },
      ],
      emptyByDesign: [],
    },
  });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s: the supplied row.*could not be inserted.*generic row failed/s);
});
test('a table listed as empty by design is allowed to stay empty; a stale entry fails', async () => {
  current();
  const empty = {
    emptyByDesign: [{ table: tableName, reason: 'Rows are written by a trigger.' }],
    suppliedRows: [],
  };
  const allowed = await run(needsValue(oldSnapshot()), { seedPlan: empty });
  assert.equal(allowed.ok, true, textOf(allowed));
  assert.equal(allowed.seededTables, 0);
  const stale = await run(oldSnapshot(), { seedPlan: empty });
  assert.equal(stale.ok, false);
  assert.match(textOf(stale), /gate4933s: stale emptyByDesign.*accepts a seeded row/);
  const unknown = await run(oldSnapshot(), {
    seedPlan: {
      emptyByDesign: [{ table: 'no_such_table', reason: 'Gone.' }],
      suppliedRows: [],
    },
  });
  assert.match(textOf(unknown), /no_such_table: stale entry.*not a model table/);
});
test('a seeded reference that points at no row fails the gate', async () => {
  current();
  const snapshot = oldSnapshot(col('text'), { owner_id: col('uuid', true) });
  snapshot.tables[tableName].constraints.push({
    name: 'gate4933s_owner_fk',
    type: 'f',
    definition: 'FOREIGN KEY (owner_id) REFERENCES elsewhere(id)',
    columns: ['owner_id'],
    referencesTable: 'elsewhere',
    referencesColumns: ['id'],
  });
  snapshot.tables.elsewhere = {
    columns: { id: col('uuid', true) },
    primaryKey: ['id'],
    indexes: [],
    constraints: [
      {
        name: 'elsewhere_pkey',
        type: 'p',
        definition: 'PRIMARY KEY (id)',
        columns: ['id'],
      },
    ],
  };
  // `elsewhere` is not a model table, so nothing is seeded for the reference.
  snapshot.modelTables = [tableName];
  const result = await run(snapshot);
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s\.owner_id: the seeded value points at no row in elsewhere/);
});
test('seed plans are validated: a reason is required, tables are listed once, rows are objects', () => {
  assert.deepEqual(validateSeedPlan(), { suppliedRows: [], emptyByDesign: [] });
  assert.throws(
    () => validateSeedPlan({ emptyByDesign: [{ table: 't', reason: ' ' }] }),
    /non-empty reason/,
  );
  assert.throws(
    () => validateSeedPlan({ suppliedRows: [{ table: 't', row: {}, reason: 'r' }] }),
    /non-empty object/,
  );
  assert.throws(
    () =>
      validateSeedPlan({
        suppliedRows: [{ table: 't', row: { a: 1 }, reason: 'r' }],
        emptyByDesign: [{ table: 't', reason: 'r' }],
      }),
    /listed twice/,
  );
  assert.throws(() => validateSeedPlan({ extra: [] }), /unknown key/);
  assert.throws(() => validateSeedPlan([]), /must be an object/);
});
test('seed files are read per snapshot and one without a snapshot is stale', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-seed-'));
  try {
    assert.deepEqual(readSeedPlan(dir, '1.0.0'), { suppliedRows: [], emptyByDesign: [] });
    mkdirSync(path.join(dir, 'seed'));
    writeFileSync(
      path.join(dir, 'seed/1.0.0.json'),
      JSON.stringify({ suppliedRows: [], emptyByDesign: [{ table: 't', reason: 'r' }] }),
    );
    assert.equal(readSeedPlan(dir, '1.0.0').emptyByDesign[0].table, 't');
    validateSeedFiles(dir, ['1.0.0', '1.0.1']);
    assert.throws(() => validateSeedFiles(dir, ['1.0.1']), /Stale seed file seed\/1\.0\.0\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('a migrator that leaves actionable changes fails convergence', async () => {
  current();
  const result = await run(oldSnapshot(), {
    build: { ...build, migrateSmrtSchemas: async () => ({ refused: false }) },
  });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /did not converge/);
});
test('a thrown migrate error reports the release and planned statements', async () => {
  current();
  const result = await run(oldSnapshot(), {
    build: {
      ...build,
      migrateSmrtSchemas: async () => {
        throw new Error('table.column migration failed');
      },
    },
  });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /0.60.17.*table.column/);
  assert.match(textOf(result), /Planned statement/);
});
test('capture is stable and restore round trips catalogs and bookkeeping', async () => {
  current();
  const first = await capture({ root, build });
  const second = await capture({ root, build });
  assert.equal(stableJSON(first), stableJSON(second));
  // A capture names the release's system-table schema version; the catalogs
  // themselves do not hold it.
  assert.equal(first.systemSchema, build.SMRT_SCHEMA_VERSION);
  assert.match(first.systemSchema, /^\d+\.\d+\.\d+$/);
  const db = await restore(first, { root });
  try {
    assert.equal(
      stableJSON({
        ...(await introspect(db, first.release, {
          modelTables: first.modelTables,
        })),
        systemSchema: first.systemSchema,
      }),
      stableJSON(first),
    );
  } finally {
    await db.close();
  }
});
test('seed supports FK cycles, enum CHECKs, uuid/json/timestamps, arrays and bytea', async () => {
  const tables = {};
  for (const name of ['cycle_a', 'cycle_b']) {
    const other = name === 'cycle_a' ? 'cycle_b' : 'cycle_a';
    tables[name] = {
      columns: {
        id: col('uuid', true),
        parent_id: col('uuid', true),
        status: col('text', true),
        payload: col('jsonb', true),
        stamp: col('timestamp with time zone', true),
        day: col('date', true),
        tags: col('text[]', true),
        bytes: col('bytea', true),
        count: col('bigint', true),
        amount: col('numeric', true),
        flag: col('boolean', true),
      },
      primaryKey: ['id'],
      indexes: [],
      constraints: [
        {
          name: `${name}_pkey`,
          type: 'p',
          definition: 'PRIMARY KEY (id)',
          columns: ['id'],
        },
        {
          name: `${name}_parent`,
          type: 'f',
          definition: `FOREIGN KEY (parent_id) REFERENCES ${other}(id)`,
          columns: ['parent_id'],
          referencesTable: other,
          referencesColumns: ['id'],
        },
        {
          name: `${name}_status`,
          type: 'c',
          definition:
            "CHECK ((status = ANY (ARRAY['ready'::text, 'done'::text])))",
          columns: ['status'],
        },
      ],
    };
  }
  const snapshot = { format: 1, release, engine: 'postgres', tables };
  const db = await restore(snapshot, { root });
  try {
    const seeded = await seed(db, snapshot);
    assert.deepEqual(seeded, { seededTables: 2, seedFailures: [] });
    const rows = (
      await db.query(
        'SELECT a.status, a.payload, a.parent_id=b.id AS linked FROM cycle_a a CROSS JOIN cycle_b b',
      )
    ).rows;
    assert.deepEqual(rows, [{ status: 'ready', payload: {}, linked: true }]);
    assert.equal(
      (
        await db.query(
          'SELECT a.parent_id=b.id AS linked FROM cycle_b a CROSS JOIN cycle_a b',
        )
      ).rows[0].linked,
      true,
    );
    assert.equal(
      (await db.query('SHOW session_replication_role')).rows[0]
        .session_replication_role,
      'origin',
    );
  } finally {
    await db.close();
  }
});

test('previous selection uses numeric versions and includes current version', () => {
  const versions = ['0.60.9', '0.60.17', '0.60.10', '0.61.0-rc.1', '0.61.0'];
  assert.equal(
    selectPrevious(versions, '0.60.17', build.compareReleases),
    '0.60.17',
  );
  assert.equal(
    selectPrevious(versions, '0.60.18', build.compareReleases),
    '0.60.17',
  );
  assert.equal(
    selectPrevious(versions, '0.61.0-rc.2', build.compareReleases),
    '0.61.0-rc.1',
  );
  assert.throws(
    () => selectPrevious([], release, build.compareReleases),
    /No release snapshot/,
  );
});
const scratch = mkdtempSync(path.join(tmpdir(), 'release-upgrade-4933-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
function records(
  name,
  versions = ['0.60.17', '0.60.18', '0.60.19', '0.60.20'],
) {
  const directory = path.join(scratch, name);
  mkdirSync(path.join(directory, 'snapshots'), { recursive: true });
  for (const version of versions)
    writeFileSync(
      path.join(directory, `snapshots/${version}.json`),
      stableJSON({ ...oldSnapshot(), release: version }),
    );
  writeFileSync(
    path.join(directory, 'oldest-supported.json'),
    stableJSON({
      release,
      snapshot: `snapshots/${release}.json`,
      systemSchema: '1.15.0',
      decision: 'First release whose schema was saved.',
      recordedAt: '2026-11-12',
      history: [],
    }),
  );
  return directory;
}
test('move-oldest requires first hop, reason and existing snapshots; records history', () => {
  const directory = records('move');
  const options = {
    directory,
    to: '0.60.19',
    upgradeFirstTo: '0.60.18',
    reason: 'Remove the old data step.',
    compare: build.compareReleases,
  };
  assert.throws(() => moveOldest({ ...options, reason: '' }), /--reason/);
  assert.throws(
    () => moveOldest({ ...options, upgradeFirstTo: undefined }),
    /--upgrade-first-to/,
  );
  assert.throws(() => moveOldest({ ...options, to: '0.60.99' }), /ENOENT/);
  assert.throws(
    () => moveOldest({ ...options, upgradeFirstTo: '0.60.99' }),
    /ENOENT/,
  );
  assert.throws(() => moveOldest({ ...options, to: release }), /move forward/);
  const next = moveOldest(options);
  assert.equal(next.history[0].release, release);
  assert.match(next.decision, /smrt 0.60.18/);
  // The new floor carries its snapshot's system-table schema version.
  assert.equal(next.systemSchema, '1.15.0');
  assert.equal(
    validateOldest(directory, build.compareReleases).release,
    '0.60.19',
  );
  next.decision = 'No first hop';
  writeFileSync(
    path.join(directory, 'oldest-supported.json'),
    stableJSON(next),
  );
  assert.throws(
    () => validateOldest(directory, build.compareReleases),
    /must name the release/,
  );
});
test('the floor names its system schema, and a floor move takes it from the snapshot', () => {
  const directory = records('system-schema');
  const file = path.join(directory, 'oldest-supported.json');
  const record = JSON.parse(readFileSync(file));
  for (const systemSchema of [undefined, 'latest', '1.14.0']) {
    writeFileSync(file, stableJSON({ ...record, systemSchema }));
    assert.throws(
      () => validateOldest(directory, build.compareReleases),
      /systemSchema/,
    );
  }
  writeFileSync(file, stableJSON(record));
  assert.equal(
    validateOldest(directory, build.compareReleases).systemSchema,
    '1.15.0',
  );

  const { systemSchema: _dropped, ...undated } = {
    ...oldSnapshot(),
    release: '0.60.19',
  };
  writeFileSync(
    path.join(directory, 'snapshots/0.60.19.json'),
    stableJSON(undated),
  );
  const move = {
    directory,
    upgradeFirstTo: '0.60.18',
    reason: 'Remove the old data step.',
    compare: build.compareReleases,
  };
  assert.throws(
    () => moveOldest({ ...move, to: '0.60.19' }),
    /Snapshot 0\.60\.19 must record systemSchema/,
  );
  // A malformed value is refused before the floor record is written.
  const before = readFileSync(file, 'utf8');
  for (const systemSchema of ['1.16', 'latest', '1.16.0-beta', 16]) {
    writeFileSync(
      path.join(directory, 'snapshots/0.60.19.json'),
      stableJSON({ ...oldSnapshot(), release: '0.60.19', systemSchema }),
    );
    assert.throws(
      () => moveOldest({ ...move, to: '0.60.19' }),
      /Snapshot 0\.60\.19 must record systemSchema/,
    );
    assert.equal(readFileSync(file, 'utf8'), before);
  }
  writeFileSync(
    path.join(directory, 'snapshots/0.60.20.json'),
    stableJSON({ ...oldSnapshot(), release: '0.60.20', systemSchema: '1.16.0' }),
  );
  assert.equal(moveOldest({ ...move, to: '0.60.20' }).systemSchema, '1.16.0');
  assert.equal(
    validateOldest(directory, build.compareReleases).systemSchema,
    '1.16.0',
  );
});
test('oldest record validator refuses mismatched file name, release and empty decision', () => {
  const directory = records('invalid');
  const file = path.join(directory, 'oldest-supported.json');
  const record = JSON.parse(readFileSync(file));
  for (const change of [
    { snapshot: 'snapshots/0.60.18.json' },
    { decision: '' },
  ]) {
    writeFileSync(file, stableJSON({ ...record, ...change }));
    assert.throws(() => validateOldest(directory, build.compareReleases));
  }
  writeFileSync(file, stableJSON(record));
  writeFileSync(
    path.join(directory, record.snapshot),
    stableJSON({ ...oldSnapshot(), release: '0.60.18' }),
  );
  assert.throws(
    () => validateOldest(directory, build.compareReleases),
    /does not match/,
  );
});
test('an owners file goes with its snapshot: pruned with it, stale without it (#5005)', () => {
  const directory = records('owners');
  const overlay = (version, owners = { [tableName]: ['@test/gate4933:Gate4933'] }) => {
    mkdirSync(path.join(directory, 'owners'), { recursive: true });
    writeFileSync(
      path.join(directory, `owners/${version}.json`),
      stableJSON({ release: version, source: 'published package manifests', owners }),
    );
  };
  const snapshots = () =>
    new Map(
      ['0.60.17', '0.60.18', '0.60.19', '0.60.20']
        .filter((version) =>
          existsSync(path.join(directory, `snapshots/${version}.json`)),
        )
        .map((version) => [
          version,
          JSON.parse(
            readFileSync(path.join(directory, `snapshots/${version}.json`)),
          ),
        ]),
    );
  // A snapshot without its owners file is refused, naming the command.
  assert.throws(
    () => validateOwnersFiles(directory, snapshots()),
    /Missing owners file owners\/0\.60\.17\.json.*release-upgrade:refresh-owners/,
  );
  for (const version of snapshots().keys())
    if (!existsSync(path.join(directory, `owners/${version}.json`)))
      overlay(version, {});
  overlay('0.60.18');
  validateOwnersFiles(directory, snapshots());
  assert.deepEqual(readOwnersOverlay(directory, '0.60.18').owners, {
    [tableName]: ['@test/gate4933:Gate4933'],
  });
  prune(directory, release, build.compareReleases);
  assert.equal(existsSync(path.join(directory, 'owners/0.60.18.json')), false);
  // Without its snapshot an owners file is stale.
  overlay('0.60.18');
  assert.throws(
    () => validateOwnersFiles(directory, snapshots()),
    /Stale owners file owners\/0\.60\.18\.json.*release-upgrade:refresh-owners/,
  );
  unlinkSync(path.join(directory, 'owners/0.60.18.json'));
  // A table its snapshot does not hold, or a hand-added key, is refused.
  overlay('0.60.19', { not_in_snapshot: ['@x/y:Z'] });
  assert.throws(
    () => validateOwnersFiles(directory, snapshots()),
    /not_in_snapshot.*does not hold/,
  );
  writeFileSync(
    path.join(directory, 'owners/0.60.19.json'),
    stableJSON({
      release: '0.60.19',
      source: 'published package manifests',
      owners: {},
      note: 'hand edit',
    }),
  );
  assert.throws(
    () => readOwnersOverlay(directory, '0.60.19'),
    /must have exactly owners, release, source/,
  );
});

/**
 * A built checkout: core's built dist (this build's) under a release
 * version, a package with a built manifest at that version, one at another
 * version and a private one, neither of which was published at it.
 */
function checkout(name, version) {
  const dir = path.join(scratch, name);
  const pkg = (folder, json, manifestJson) => {
    mkdirSync(path.join(dir, 'packages', folder), { recursive: true });
    writeFileSync(
      path.join(dir, 'packages', folder, 'package.json'),
      JSON.stringify(json),
    );
    if (!manifestJson) return;
    mkdirSync(path.join(dir, 'packages', folder, 'dist'), { recursive: true });
    writeFileSync(
      path.join(dir, 'packages', folder, 'dist/manifest.json'),
      JSON.stringify(manifestJson),
    );
  };
  pkg('core', { name: '@happyvertical/smrt-core', version });
  symlinkSync(
    path.join(root, 'packages/core/dist'),
    path.join(dir, 'packages/core/dist'),
  );
  const generated = (packageName, className, table) =>
    JSON.parse(
      JSON.stringify(
        new ManifestGenerator().generateManifest(
          [
            {
              filePath: `/${packageName}`,
              errors: [],
              objects: [
                {
                  name: className.toLowerCase(),
                  className,
                  collection: table,
                  filePath: `/${packageName}/model.ts`,
                  fields: { value: { type: 'text' } },
                  methods: {},
                  decoratorConfig: {},
                  packageName,
                  extends: 'SmrtObject',
                },
              ],
            },
          ],
          { packageName },
        ),
      ),
    );
  pkg(
    'gate',
    { name: '@test/gate4933', version },
    generated('@test/gate4933', 'Gate4933', tableName),
  );
  pkg(
    'older',
    { name: '@test/older', version: '0.0.1' },
    generated('@test/older', 'Older', tableName),
  );
  pkg(
    'private',
    { name: '@test/private', version, private: true },
    generated('@test/private', 'Hidden', tableName),
  );
  return dir;
}
test('save writes the snapshot\'s owners overlay from the checkout it captured, offline (#5005)', async () => {
  const directory = records('save');
  const version = '0.60.21';
  const root = checkout('save-checkout', version);
  const lines = [];
  const checked = [];
  const result = await save({
    root,
    directory,
    captureSnapshot: async () => ({
      ...oldSnapshot(),
      release: version,
      modelTables: [tableName],
    }),
    verify: async (options) => {
      checked.push(options.releases);
      return {
        state: 'skipped',
        failures: [],
        message: 'Owners check skipped: npm is not reachable (offline).',
      };
    },
    report: (line) => lines.push(line),
  });
  assert.equal(result.verified, 'skipped');
  assert.deepEqual(checked, [[version]]);
  assert.deepEqual(lines, [
    'Owners check skipped: npm is not reachable (offline).',
  ]);
  // Only the package published at the release owns the table.
  assert.deepEqual(readOwnersOverlay(directory, version), {
    release: version,
    source: 'published package manifests',
    owners: { [tableName]: ['@test/gate4933:Gate4933'] },
  });
  assert.equal(existsSync(path.join(directory, `seed/${version}.json`)), true);
  // Pruned with its snapshot: 0.60.18 and 0.60.19 go, with their overlays.
  assert.deepEqual(result.kept, ['0.60.17', '0.60.20', '0.60.21']);
  const versions = ['0.60.17', '0.60.20', '0.60.21'];
  for (const kept of ['0.60.17', '0.60.20'])
    writeFileSync(
      path.join(directory, `owners/${kept}.json`),
      stableJSON({
        release: kept,
        source: 'published package manifests',
        owners: {},
      }),
    );
  validateOwnersFiles(
    directory,
    new Map(
      versions.map((v) => [
        v,
        JSON.parse(readFileSync(path.join(directory, `snapshots/${v}.json`))),
      ]),
    ),
  );
  // A later save prunes this one's overlay with its snapshot.
  for (const next of ['0.60.22', '0.60.23']) {
    const again = checkout(`save-checkout-${next}`, next);
    await save({
      root: again,
      directory,
      captureSnapshot: async () => ({
        ...oldSnapshot(),
        release: next,
        modelTables: [tableName],
      }),
      verify: async () => ({ state: 'skipped', failures: [], message: '' }),
      report: () => {},
    });
  }
  assert.equal(existsSync(path.join(directory, `snapshots/${version}.json`)), false);
  assert.equal(existsSync(path.join(directory, `owners/${version}.json`)), false);
  assert.equal(existsSync(path.join(directory, 'owners/0.60.23.json')), true);
});
test('save fails after writing when the online owners check disagrees', async () => {
  const directory = records('save-fail');
  const version = '0.60.21';
  await assert.rejects(
    save({
      root: checkout('save-fail-checkout', version),
      directory,
      captureSnapshot: async () => ({
        ...oldSnapshot(),
        release: version,
        modelTables: [tableName],
      }),
      verify: async () => ({
        state: 'failed',
        failures: ['owners/0.60.21.json is not what release 0.60.21 gives'],
        message: 'Owners check: FAIL for 0.60.21 (1 failure(s))',
      }),
      report: () => {},
    }),
    /Owners check: FAIL for 0\.60\.21[\s\S]*owners\/0\.60\.21\.json is not what/,
  );
  assert.equal(existsSync(path.join(directory, `owners/${version}.json`)), true);
});

test('save refuses an undated snapshot that is already saved, before writing or pruning anything', async () => {
  const directory = records('save-undated');
  const version = '0.60.21';
  const file = path.join(directory, 'snapshots/0.60.19.json');
  const { systemSchema: _dropped, ...undated } = JSON.parse(
    readFileSync(file, 'utf8'),
  );
  writeFileSync(file, stableJSON(undated));
  const before = readdirSync(path.join(directory, 'snapshots')).sort();
  await assert.rejects(
    save({
      root: checkout('save-undated-checkout', version),
      directory,
      captureSnapshot: async () => ({
        ...oldSnapshot(),
        release: version,
        modelTables: [tableName],
      }),
      verify: async () => ({ state: 'skipped', failures: [], message: '' }),
      report: () => {},
    }),
    /release snapshot 0\.60\.19 must record systemSchema/,
  );
  // Nothing was written and nothing was pruned.
  assert.deepEqual(readdirSync(path.join(directory, 'snapshots')).sort(), before);
  assert.equal(existsSync(path.join(directory, `snapshots/${version}.json`)), false);
  assert.equal(existsSync(path.join(directory, 'snapshots/0.60.18.json')), true);
  // Saving the undated release itself again is how it is repaired.
  await save({
    root: checkout('save-undated-repair-checkout', '0.60.19'),
    directory,
    captureSnapshot: async () => ({
      ...oldSnapshot(),
      release: '0.60.19',
      modelTables: [tableName],
    }),
    verify: async () => ({ state: 'skipped', failures: [], message: '' }),
    report: () => {},
  });
  assert.equal(
    JSON.parse(readFileSync(file, 'utf8')).systemSchema,
    oldSnapshot().systemSchema,
  );
});

test('prune keeps oldest supported snapshot and the newest two others', () => {
  const directory = records('prune');
  assert.deepEqual(prune(directory, release, build.compareReleases), [
    release,
    '0.60.19',
    '0.60.20',
  ]);
  assert.equal(
    existsSync(path.join(directory, 'snapshots/0.60.18.json')),
    false,
  );
});

test('prune preserves the first-hop snapshot required by a recorded floor move', () => {
  const directory = records('prune-hop', [
    '0.60.17',
    '0.60.18',
    '0.60.19',
    '0.60.20',
    '0.60.21',
  ]);
  moveOldest({
    directory,
    to: '0.60.20',
    upgradeFirstTo: '0.60.17',
    reason: 'Remove the older conversion.',
    compare: build.compareReleases,
  });
  assert.deepEqual(prune(directory, '0.60.20', build.compareReleases), [
    '0.60.17',
    '0.60.19',
    '0.60.20',
    '0.60.21',
  ]);
  assert.equal(
    validateOldest(directory, build.compareReleases).upgradeFirstTo,
    '0.60.17',
  );
});

test('required FK uses the actual default in a seeded non-PK unique parent column', async () => {
  const snapshot = {
    format: 1,
    release,
    engine: 'postgres',
    tables: {
      parents: {
        columns: {
          id: col('integer', true),
          code: col('text', true, "'default-code'::text"),
        },
        primaryKey: ['id'],
        indexes: [],
        constraints: [
          {
            name: 'parents_pkey',
            type: 'p',
            definition: 'PRIMARY KEY (id)',
            columns: ['id'],
          },
          {
            name: 'parents_code_key',
            type: 'u',
            definition: 'UNIQUE (code)',
            columns: ['code'],
          },
        ],
      },
      children: {
        columns: { id: col('integer', true), parent_code: col('text', true) },
        primaryKey: ['id'],
        indexes: [],
        constraints: [
          {
            name: 'children_pkey',
            type: 'p',
            definition: 'PRIMARY KEY (id)',
            columns: ['id'],
          },
          {
            name: 'children_parent_fk',
            type: 'f',
            definition: 'FOREIGN KEY (parent_code) REFERENCES parents(code)',
            columns: ['parent_code'],
            referencesTable: 'parents',
            referencesColumns: ['code'],
          },
        ],
      },
    },
  };
  const db = await restore(snapshot, { root });
  try {
    assert.deepEqual(await seed(db, snapshot), {
      seededTables: 2,
      seedFailures: [],
    });
    assert.deepEqual(
      (await db.query('SELECT parent_code FROM children')).rows,
      [{ parent_code: 'default-code' }],
    );
  } finally {
    await db.close();
  }
});

const archiveTable = 'gate_legacy_sources';
const archiveOwner = '@test/gate4933:GateLegacy';
const archivePolicy = {
  table: archiveTable,
  packageName: '@test/gate4933',
  publishedOwners: [archiveOwner],
  targets: [{ model: '@test/gate4933:Gate4933', table: tableName }],
  reason: 'Preserve the legacy source for the copy and rollback.',
};

function archiveSnapshot() {
  const snapshot = oldSnapshot();
  const legacy = oldSnapshot(col('text', true)).tables[tableName];
  legacy.columns.parent_id = col('uuid', true);
  legacy.constraints[0].name = 'gate_legacy_pkey';
  legacy.constraints.push({
    name: 'gate_legacy_parent_fk',
    type: 'f',
    definition: `FOREIGN KEY (parent_id) REFERENCES ${tableName}(id)`,
    columns: ['parent_id'],
    referencesTable: tableName,
    referencesColumns: ['id'],
  });
  legacy.constraints.sort((left, right) => left.name.localeCompare(right.name));
  legacy.indexes.push({
    name: 'gate_legacy_value_idx',
    definition: `CREATE INDEX gate_legacy_value_idx ON public.${archiveTable} USING btree (value)`,
  });
  snapshot.tables[archiveTable] = legacy;
  snapshot.modelTables = [tableName, archiveTable];
  return snapshot;
}

function validateArchive(entries, options = {}) {
  return validateRetainedSources(entries, {
    snapshots: [archiveSnapshot()],
    owners: new Map([
      [release, { owners: { [archiveTable]: [archiveOwner] } }],
    ]),
    registry: build.ObjectRegistry,
    systemTables: new Set(),
    ...options,
  });
}

test('retained source policy checks published owners, source claims, and exact model targets', () => {
  current();
  assert.deepEqual(validateArchive([archivePolicy]), [archivePolicy]);
  assert.throws(
    () => validateArchive([archivePolicy, archivePolicy]),
    /duplicate/,
  );
  assert.throws(
    () => validateArchive([archivePolicy], { snapshots: [] }),
    /stale/,
  );
  assert.throws(
    () => validateArchive([archivePolicy], { owners: new Map() }),
    /published owners do not match/,
  );
  assert.throws(
    () =>
      validateArchive([
        {
          ...archivePolicy,
          publishedOwners: ['@test/gate4933:WrongOwner'],
        },
      ]),
    /published owners do not match/,
  );
  assert.throws(
    () =>
      validateArchive([
        {
          ...archivePolicy,
          publishedOwners: ['@test/another:WrongOwner'],
        },
      ]),
    /invalid declaration/,
  );
  assert.throws(
    () => validateArchive([{ ...archivePolicy, table: tableName }]),
    /source is still active/,
  );
  assert.throws(
    () =>
      validateArchive([archivePolicy], {
        systemTables: new Set([archiveTable]),
      }),
    /system-owned/,
  );
  const registry = Object.create(build.ObjectRegistry);
  registry.getRetiredTables = () => [{ table: archiveTable }];
  assert.throws(
    () => validateArchive([archivePolicy], { registry }),
    /declared retired/,
  );
  assert.throws(
    () =>
      validateArchive([
        {
          ...archivePolicy,
          targets: [{ model: '@test/gate4933:Gate4933', table: 'wrong_table' }],
        },
      ]),
    /does not own active table/,
  );
  assert.throws(
    () =>
      validateArchive([
        {
          ...archivePolicy,
          targets: [{ model: '@test/gate4933:WrongModel', table: tableName }],
        },
      ]),
    /does not own active table/,
  );
  const changed = archiveSnapshot();
  changed.modelTables = [tableName];
  assert.throws(
    () => validateArchive([archivePolicy], { snapshots: [changed] }),
    /does not record a published model table/,
  );
});

test('removed-package archives require an absent package and exact historical ownership', async () => {
  current();
  const { targets, ...source } = archivePolicy;
  const entry = { ...source, removedPackage: true };
  const inventory = { workspaceNames: new Set(['@test/other']) };
  assert.throws(() => validateArchive([entry]), /workspace inventory/);
  assert.throws(() => validateArchive([entry], {
    workspaceNames: new Set([entry.packageName]),
  }), /workspace inventory/);
  for (const invalid of [source, { ...entry, targets }, { ...entry, removedPackage: false }])
    assert.throws(() => validateArchive([invalid], inventory), /invalid declaration/);
  assert.throws(() => validateArchive([entry], {
    ...inventory, owners: new Map(),
  }), /published owners/);
  assert.throws(() => validateArchive([entry], {
    ...inventory, snapshots: [],
  }), /stale declaration/);
  const registry = Object.create(build.ObjectRegistry);
  registry.getClassByQualifiedName = () => ({ qualifiedName: archiveOwner });
  assert.throws(() => validateArchive([entry], { ...inventory, registry }), /still registered/);
  const retainedSources = validateArchive([entry], inventory);
  const result = await run(archiveSnapshot(), { retainedSources });
  assert.equal(result.ok, true, textOf(result));
  assert.deepEqual(result.retainedChecked, [archiveTable]);
});

test('retained source preserves a populated published table and its NOT NULL columns', async () => {
  current();
  const retainedSources = validateArchive([archivePolicy]);
  const result = await run(archiveSnapshot(), {
    retainedSources,
    inspect: async (db) => {
      const live = await introspect(db, release, { normalize: false });
      assert.deepEqual(
        live.tables[archiveTable],
        archiveSnapshot().tables[archiveTable],
      );
      assert.equal(live.tables[archiveTable].columns.value.notNull, true);
      assert.equal(
        (await db.query(`SELECT * FROM ${archiveTable}`)).rows.length,
        1,
      );
    },
  });
  assert.equal(result.ok, true, textOf(result));
  assert.deepEqual(result.retainedChecked, [archiveTable]);
  const before = await run(archiveSnapshot());
  assert.equal(before.ok, false);
  assert.match(textOf(before), /gate_legacy_sources.value: NOT NULL orphan/);
  const active = archiveSnapshot();
  active.tables[tableName].columns.old_required = col('text', true);
  const after = await run(active, {
    retainedSources,
    leftovers: [
      {
        table: tableName,
        column: 'old_required',
        since: release,
        reason: 'Test',
      },
    ],
  });
  assert.deepEqual(after.retainedChecked, [archiveTable]);
  assert.equal(after.ok, false);
  assert.match(textOf(after), /gate4933s.old_required: NOT NULL orphan/);
  const activeSource = await run(active, {
    retainedSources: [{ ...archivePolicy, table: tableName }],
  });
  assert.equal(activeSource.ok, false);
  assert.match(textOf(activeSource), /gate4933s: the source has active or system storage/);
  assert.match(textOf(activeSource), /gate4933s.old_required: NOT NULL orphan/);
});

test('retained source refuses a physical shape different from its snapshot', async () => {
  current();
  const snapshot = archiveSnapshot();
  snapshot.tables[archiveTable].columns.value.type = 'varchar';
  const result = await run(snapshot, { retainedSources: [archivePolicy] });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /restored schema differs/);
});

for (const [name, sql, failure] of [
  [
    'updated row',
    `UPDATE ${archiveTable} SET value='changed'`,
    'changed or removed its seeded rows',
  ],
  [
    'deleted row',
    `DELETE FROM ${archiveTable}`,
    'changed or removed its seeded rows',
  ],
  [
    'removed table',
    `DROP TABLE ${archiveTable}`,
    'changed or removed its published schema',
  ],
  [
    'removed index',
    'DROP INDEX gate_legacy_value_idx',
    'changed or removed its published schema',
  ],
  [
    'removed foreign key',
    `ALTER TABLE ${archiveTable} DROP CONSTRAINT gate_legacy_parent_fk`,
    'changed or removed its published schema',
  ],
]) {
  test(`retained source refuses a ${name}`, async () => {
    current();
    const result = await run(archiveSnapshot(), {
      retainedSources: [archivePolicy],
      build: {
        ...build,
        async migrateSmrtSchemas(options) {
          const result = await build.migrateSmrtSchemas(options);
          await options.db.query(sql);
          return result;
        },
      },
    });
    assert.equal(result.ok, false);
    assert.match(
      textOf(result),
      new RegExp(`Retained source ${archiveTable}:.*${failure}`),
    );
    assert.deepEqual(result.retainedChecked, []);
  });
}

test('a leftover reason cannot waive an orphan that blocks new inserts', async () => {
  current({});
  const result = await run(oldSnapshot(col('text', true)), {
    leftovers: [
      {
        table: tableName,
        column: 'value',
        since: release,
        reason: 'Retained import provenance.',
      },
    ],
  });
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s.value.*blocks new inserts/);
});

test('_smrt_ model tables are seeded and checked for orphan data; prefix is not bookkeeping', async () => {
  current();
  const snapshot = oldSnapshot(col('text', true));
  const original = snapshot.tables[tableName];
  delete snapshot.tables[tableName];
  snapshot.tables._smrt_gate4933 = original;
  original.constraints[0].name = '_smrt_gate4933_pkey';
  const result = await run(snapshot);
  assert.equal(result.seededTables, 1);
  assert.deepEqual(result.seedFailures, []);
  assert.equal(result.ok, false);
  assert.match(textOf(result), /_smrt_gate4933.value.*0.60.17/);
});

test('snapshot model ownership excludes private bookkeeping from seed and orphan checks', async () => {
  current();
  const snapshot = oldSnapshot();
  snapshot.modelTables = [tableName];
  snapshot.tables._smrt_private_queue = {
    columns: { id: col('text', true), release: col('text', true) },
    primaryKey: ['id'],
    indexes: [],
    constraints: [
      {
        name: '_smrt_private_queue_pkey',
        type: 'p',
        definition: 'PRIMARY KEY (id)',
        columns: ['id'],
      },
    ],
    rows: [],
  };
  const result = await run(snapshot);
  assert.equal(result.seededTables, 1);
  assert.deepEqual(result.seedFailures, []);
  assert.equal(result.ok, true, textOf(result));
});

function plausible(count, version = release) {
  const modelTables = Array.from({ length: count }, (_, i) => `t${i}`);
  return {
    release: version,
    systemSchema: '1.15.0',
    modelTables,
    tables: Object.fromEntries(modelTables.map((name) => [name, {}])),
  };
}
test('an empty or shrunken snapshot is refused by the plausibility rule', () => {
  assert.throws(
    () =>
      assertSnapshotPlausible({
        release: '0.61.3',
        systemSchema: '1.15.0',
        modelTables: [],
        tables: {},
      }),
    /Refusing release snapshot 0\.61\.3: it holds 0 model table/,
  );
  assert.throws(
    () => assertSnapshotPlausible(plausible(89), plausible(100)),
    /89 model table\(s\) is fewer than 90% of the 100 in 0\.60\.17/,
  );
  assertSnapshotPlausible(plausible(90, '0.60.18'), plausible(100));
  assertSnapshotPlausible(plausible(5));
});
test('every snapshot must record a well-formed system schema, at capture and in the plausibility rule check and save apply to all of them', async () => {
  const { systemSchema: _dropped, ...undated } = plausible(5);
  for (const systemSchema of [undefined, '', '1.15', 'x.y.z', 1.15]) {
    assert.throws(
      () => assertSnapshotPlausible({ ...undated, systemSchema }),
      /release snapshot 0\.60\.17 must record systemSchema/,
    );
  }
  assert.throws(
    () => assertSnapshotPlausible(undated),
    /must record systemSchema/,
  );
  // A build that names no system schema cannot be captured.
  for (const SMRT_SCHEMA_VERSION of [undefined, 'latest']) {
    await assert.rejects(
      capture({ root, build: { ...build, SMRT_SCHEMA_VERSION } }),
      /must record systemSchema/,
    );
  }
  // `check` and `save` both run every snapshot through assertSnapshotPlausible,
  // so an undated snapshot that is not the floor is refused there too.
});
test('save refuses a capture far smaller than the newest snapshot and writes nothing', async () => {
  const directory = records('save-shrunk', ['0.60.17']);
  writeFileSync(
    path.join(directory, 'snapshots/0.60.17.json'),
    stableJSON(plausible(100000)),
  );
  await assert.rejects(
    save({ root, directory }),
    /Refusing release snapshot .*fewer than 90% of the 100000 in 0\.60\.17/,
  );
  assert.deepEqual(
    readdirSync(path.join(directory, 'snapshots')),
    ['0.60.17.json'],
  );
});
test('check refuses to rehearse from a hand-placed empty snapshot', async () => {
  const directory = records('check-empty', ['0.60.17']);
  writeFileSync(
    path.join(directory, 'snapshots/0.60.17.json'),
    stableJSON({ ...oldSnapshot(), modelTables: [], tables: {} }),
  );
  writeFileSync(
    path.join(directory, 'leftover-columns.json'),
    readFileSync(
      path.join(root, 'packages/core/release-upgrade/leftover-columns.json'),
    ),
  );
  mkdirSync(path.join(directory, 'seed'), { recursive: true });
  writeFileSync(
    path.join(directory, 'seed/0.60.17.json'),
    stableJSON({ emptyByDesign: [], suppliedRows: [] }),
  );
  await assert.rejects(
    check({ root, directory, report: () => {} }),
    /Refusing release snapshot 0\.60\.17: it holds 0 model table/,
  );
});
// The retire step (#5005): the gate seeds a snapshot that holds the table,
// migrates, asserts the table is gone and the schema converges; a stale
// declaration and a wrong owner fail. The retired table is a real one: the
// table smrt 0.61.2 created for a model (its uuid id, timestamptz and bigint
// columns, text defaults, NOT NULLs and indexes), restored from that
// release's snapshot under another name, and its definition is what
// scripts/retired-table-facts.mjs projects from that release's published
// manifests. So the rehearsal compares the definition with a real table's
// PostgreSQL shape, not with a fixture made to match.
const retiredTable = 'gate5005_old';
const retiredOwner = '@test/gate4933:OldThing';
const realRetired = JSON.parse(
  JSON.stringify(
    JSON.parse(
      readFileSync(
        path.join(root, 'packages/core/release-upgrade/snapshots/0.61.2.json'),
        'utf8',
      ),
    ).tables._smrt_inference_design_runs,
  )
    .replaceAll('_smrt_inference_design_runs', retiredTable)
    .replaceAll('idx_inference_design_runs_owner', `${retiredTable}_owner_idx`),
);
function snapshotWithRetiredTable(extra = {}) {
  const snapshot = oldSnapshot();
  snapshot.tables[retiredTable] = { ...structuredClone(realRetired), ...extra };
  snapshot.modelTables = [tableName, retiredTable];
  return snapshot;
}
// The release's owners file (owners/<release>.json), as
// scripts/retired-table-facts.mjs writes it from published manifests.
const ownersOf = (snapshot, recorded = [retiredOwner]) =>
  new Map([
    [
      snapshot.release,
      {
        release: snapshot.release,
        source: 'published package manifests',
        owners: {
          [tableName]: ['@test/gate4933:Gate4933'],
          ...(recorded ? { [retiredTable]: recorded } : {}),
        },
      },
    ],
  ]);
// node scripts/retired-table-facts.mjs projects _smrt_inference_design_runs
// from the published 0.61.2 manifests to these columns.
const realColumns = {
  _sync_origin_device_id: { type: 'TEXT' },
  _sync_revision: { type: 'INTEGER' },
  context: { type: 'TEXT' },
  created_at: { type: 'TIMESTAMP' },
  id: { type: 'UUID', referenceKind: 'id' },
  owner_id: { type: 'TEXT' },
  payload: { type: 'TEXT' },
  revision: { type: 'INTEGER' },
  slug: { type: 'TEXT' },
  tenant_id: { type: 'UUID' },
  updated_at: { type: 'TIMESTAMP' },
};
const retiredDefinitions = [{ release: '0.60.17', columns: realColumns }];
const declareRetired = (extra = {}) =>
  build.ObjectRegistry.registerManifestRetiredTables({
    packageName: '@test/gate4933',
    retiredTables: [
      {
        table: retiredTable,
        lastOwner: retiredOwner,
        since: '0.61.2',
        reason: 'Folded into gate4933s.',
        rows: 'discard',
        definitions: retiredDefinitions,
        packageName: '@test/gate4933',
        ...extra,
      },
    ],
  });

test('a built app manifest carrying a consumed package\'s retirement loads as CLI discovery loads it (#5005)', () => {
  build.ObjectRegistry.clear();
  const consumed = {
    table: retiredTable,
    lastOwner: retiredOwner,
    since: '0.61.2',
    reason: 'Folded into gate4933s.',
    rows: 'discard',
    definitions: retiredDefinitions,
    packageName: '@test/gate4933',
  };
  // An app-mode package's dist/manifest.json (app-shell): its own objects,
  // the packages it consumes, and their retirements.
  const appManifest = {
    packageName: '@test/gate-app',
    objects: {},
    smrtDependencies: ['@test/gate4933'],
    retiredTables: [consumed],
  };
  registerBuiltManifest(build, appManifest, 'gate-app/dist/manifest.json');
  assert.deepEqual(
    build.ObjectRegistry.getRetiredTables().map((entry) => [
      entry.table,
      entry.packageName,
    ]),
    [[retiredTable, '@test/gate4933']],
  );
  // Without the dependency the entry is not the package's to carry.
  build.ObjectRegistry.clear();
  assert.throws(
    () =>
      registerBuiltManifest(
        build,
        { ...appManifest, smrtDependencies: undefined },
        'gate-app/dist/manifest.json',
      ),
    /carries only its own retirements/,
  );
  build.ObjectRegistry.clear();
});
test('a declared retired table is seeded, dropped by the upgrade, and the schema converges', async () => {
  current();
  declareRetired();
  const result = await run(snapshotWithRetiredTable(), {
    inspect: async (db) => {
      const live = await introspect(db, release, { normalize: false });
      assert.equal(live.tables[retiredTable], undefined);
      assert.ok(live.tables[tableName]);
    },
  });
  assert.equal(result.ok, true, textOf(result));
  assert.equal(result.seededTables, 2);
  assert.deepEqual(result.retiredChecked, [retiredTable]);
});
test("a retirement that does not say rows: 'discard' fails the gate with the named stop", async () => {
  current();
  declareRetired({ rows: undefined });
  const result = await run(snapshotWithRetiredTable());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate5005_old.*holds 1 row\(s\)/);
  assert.match(textOf(result), /rows: 'discard'/);
});
test('a table both declared by a model and retired fails the gate by name', async () => {
  current();
  declareRetired({ table: tableName });
  const result = await run(snapshotWithRetiredTable());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate4933s is declared retired/);
});
test('a table that is simply no longer declared still fails; only a declaration lets it go', async () => {
  current();
  const result = await run(snapshotWithRetiredTable());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate5005_old\.\w+.*0\.60\.17/);
});
test('retired declarations are checked against the supported snapshots', () => {
  const retired = [
    {
      table: retiredTable,
      lastOwner: retiredOwner,
      since: '0.61.2',
      reason: 'x',
      rows: 'discard',
      definitions: retiredDefinitions,
      packageName: '@test/gate4933',
    },
  ];
  const holding = snapshotWithRetiredTable();
  assert.deepEqual(
    checkRetiredDeclarations({
      retired,
      supported: [holding],
      owners: ownersOf(holding),
    }),
    [],
  );
  // Stale: the table is in no supported snapshot.
  const stale = checkRetiredDeclarations({
    retired,
    supported: [oldSnapshot()],
    owners: new Map(),
  });
  assert.equal(stale.length, 1);
  assert.match(stale[0], /gate5005_old.*stale.*no supported release snapshot/);
  // The recorded owner is not the declared lastOwner.
  assert.match(
    checkRetiredDeclarations({
      retired,
      supported: [holding],
      owners: ownersOf(holding, ['@test/gate4933:Other']),
    }).join('\n'),
    /did not declare the table.*@test\/gate4933:Other/,
  );
  // Without the release's owners file nothing vouches for the owner; the
  // fix is the script, never an edit of the snapshot.
  for (const owners of [new Map(), ownersOf(holding, null)])
    assert.match(
      checkRetiredDeclarations({ retired, supported: [holding], owners }).join(
        '\n',
      ),
      /no owners file.*retired-table-facts\.mjs owners --release 0\.60\.17.*Never edit the snapshot/,
    );
  // A package retires only its own tables.
  assert.match(
    checkRetiredDeclarations({
      retired: [{ ...retired[0], packageName: '@test/elsewhere' }],
      supported: [holding],
      owners: ownersOf(holding),
    }).join('\n'),
    /not a class of @test\/elsewhere/,
  );
});

test('a definition that does not have the columns a supported release created fails the gate by name (projection drift)', () => {
  const holding = snapshotWithRetiredTable();
  const owners = ownersOf(holding);
  const base = {
    table: retiredTable,
    lastOwner: retiredOwner,
    since: '0.61.2',
    reason: 'x',
    rows: 'discard',
    packageName: '@test/gate4933',
  };
  // A base column core gained after the release shows in the definition and
  // not in the release's table.
  const drifted = checkRetiredDeclarations({
    retired: [
      {
        ...base,
        definitions: [
          {
            release: '0.60.17',
            columns: { ...realColumns, _added_later: { type: 'TEXT' } },
          },
        ],
      },
    ],
    supported: [holding],
    owners,
  }).join('\n');
  assert.match(
    drifted,
    /gate5005_old.*no definition has the columns smrt 0\.60\.17 created.*release 0\.60\.17 has _added_later/,
  );
  assert.match(drifted, /--table gate5005_old --release 0\.60\.17/);
  // One matching definition among several releases is enough.
  const { owner_id: _dropped, ...older } = realColumns;
  assert.deepEqual(
    checkRetiredDeclarations({
      retired: [
        {
          ...base,
          definitions: [
            { release: '0.59.0', columns: older },
            { release: '0.60.17', columns: realColumns },
          ],
        },
      ],
      supported: [holding],
      owners,
    }),
    [],
  );
});
test("a retired table whose definitions do not match the restored table's real shape fails the rehearsal with the named stop", async () => {
  current();
  const { owner_id: _dropped, ...older } = realColumns;
  declareRetired({ definitions: [{ release: '0.60.17', columns: older }] });
  const result = await run(snapshotWithRetiredTable());
  assert.equal(result.ok, false);
  assert.match(textOf(result), /gate5005_old.*column owner_id is not in the definition/);
});
