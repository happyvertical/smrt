/** A lazily activated local database passes the startup check (#5732). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildActivationManifest } from '../../activation/generate.js';
import { createActivationCoordinator } from '../../activation.js';
import { SmrtObject } from '../../object.js';
import { manifestEntry } from '../../registry/__tests__/helpers/consumer-workspace.js';
import { ObjectRegistry } from '../../registry.js';
import { ManifestGenerator } from '../../scanner/manifest-generator.js';
import type {
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../../scanner/types.js';
import { snapshotObjectRegistryState } from '../../test-utils.js';
import { registerBuildSchema } from '../build-schema.js';
import { assertDatabaseMigratedForBuild } from '../startup-guard.js';

const ITEM = '@test5732/app:Item';
const TABLE = 'items5732';
const REFUSED = { code: 'DB_MIGRATION_REQUIRED' };

/** A stamped build; `field` changes the stamp. */
function registerBuild(field = 'name') {
  const definition = {
    name: 'probe5732',
    className: 'Probe5732',
    collection: 'probes5732',
    filePath: 'src/probe.ts',
    extends: 'SmrtObject',
    fields: { [field]: { type: 'text' } },
    methods: {},
    decoratorConfig: { tableName: 'probes5732' },
    packageName: '@test5732/app',
  } as SmartObjectDefinition;
  registerBuildSchema(
    new ManifestGenerator().generateManifest(
      [{ filePath: definition.filePath, objects: [definition], errors: [] }],
      { packageName: '@test5732/app' },
    ),
  );
}

describe('lazy activation and the startup check (#5732)', () => {
  let restore: () => void;
  let dir: string;
  let file: string;
  let sequence = 0;
  const handles: DatabaseInterface[] = [];

  async function open(): Promise<DatabaseInterface> {
    const db = await getDatabase({
      type: 'sqlite',
      url: file,
      __smrtSkipVitestSchemaPreparation: true,
    } as Parameters<typeof getDatabase>[0]);
    handles.push(db);
    return db;
  }

  function coordinator(
    db: DatabaseInterface,
    options: {
      provisionsDatabase?: boolean;
      fail?: boolean;
      addedColumn?: boolean;
      readEnabled?: () => Promise<string[]>;
    } = {},
  ) {
    const entry = manifestEntry({
      className: 'Item',
      packageName: '@test5732/app',
      filePath: '/fixture/Item.ts',
      tableName: TABLE,
      fields: {},
    });
    entry.schema!.columns = {
      id: { type: 'UUID', primaryKey: true },
      title: { type: 'TEXT' },
    };
    entry.fields = { title: { type: 'text' } };
    if (options.addedColumn) {
      entry.schema!.columns.note = { type: 'TEXT' };
      entry.fields.note = { type: 'text' };
    }
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      packageName: '@test5732/app',
      objects: { [ITEM]: entry },
    };
    const graph = buildActivationManifest(manifest, {
      [ITEM]: { specifier: ITEM, models: [ITEM], dependencies: [] },
    });
    return createActivationCoordinator({
      scope: `issue-5732-${sequence++}`,
      db,
      manifest: graph,
      packageName: '@test5732/app',
      provisionsDatabase: options.provisionsDatabase,
      loaders: {
        [ITEM]: async () => {
          if (options.fail) throw new Error('loader failed');
          class Item extends SmrtObject {}
          ObjectRegistry.register(Item, {
            ...entry.decoratorConfig,
            name: 'Item',
            packageName: '@test5732/app',
            _manifest: manifest,
            _manifestKey: ITEM,
          });
        },
      },
      alwaysOn: [ITEM],
      readEnabled: options.readEnabled ?? (async () => []),
    });
  }

  beforeEach(() => {
    restore = snapshotObjectRegistryState();
    ObjectRegistry.clear();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SMRT_ALLOW_UNMIGRATED_START', '');
    dir = mkdtempSync(join(tmpdir(), 'smrt-5732-'));
    file = join(dir, 'app.db');
    registerBuild();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    registerBuildSchema(undefined);
    for (const db of handles.splice(0)) await db.close?.();
    restore();
    rmSync(dir, { recursive: true, force: true });
  });

  it('accepts the handle and its transactions only after boot, writing no record', async () => {
    const db = await open();
    const host = coordinator(db, { provisionsDatabase: true });
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
    await host.boot();
    await assertDatabaseMigratedForBuild(db);
    await db.transaction!(async (tx: DatabaseInterface) => {
      await assertDatabaseMigratedForBuild(tx);
    });
    expect(await db.tableExists(TABLE)).toBe(true);
    const records = (await db.tableExists('_smrt_migrate_runs'))
      ? (await db.query('SELECT * FROM _smrt_migrate_runs')).rows
      : [];
    expect(records).toEqual([]);
  });

  it('accepts a later start on the existing database, per handle', async () => {
    const first = await open();
    await coordinator(first, { provisionsDatabase: true }).boot();
    await assertDatabaseMigratedForBuild(first);
    await first.close?.();
    handles.length = 0;
    const second = await open();
    await expect(assertDatabaseMigratedForBuild(second)).rejects.toMatchObject(
      REFUSED,
    );
    await coordinator(second, { provisionsDatabase: true }).boot();
    await assertDatabaseMigratedForBuild(second);
  });

  it('migrates and accepts the database again after an app update', async () => {
    const first = await open();
    await coordinator(first, { provisionsDatabase: true }).boot();
    await first.query(
      `INSERT INTO ${TABLE} (id, slug, title) VALUES ('1', 'one', 'kept')`,
    );
    await first.close?.();
    handles.length = 0;
    ObjectRegistry.clear();
    registerBuild('changed');
    const updated = await open();
    await coordinator(updated, {
      provisionsDatabase: true,
      addedColumn: true,
    }).boot();
    await assertDatabaseMigratedForBuild(updated);
    const { rows } = await updated.query(`SELECT title, note FROM ${TABLE}`);
    expect(rows).toEqual([{ title: 'kept', note: null }]);
  });

  it('holds for the build it migrated for, and no other', async () => {
    const db = await open();
    await coordinator(db, { provisionsDatabase: true }).boot();
    registerBuild('changed');
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
    registerBuildSchema(undefined);
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('withdraws the acceptance when a later boot fails', async () => {
    const db = await open();
    let broken = false;
    const host = coordinator(db, {
      provisionsDatabase: true,
      readEnabled: async () => {
        if (broken) throw new Error('state unreadable');
        return [];
      },
    });
    await host.boot();
    broken = true;
    await expect(host.boot()).rejects.toThrow('state unreadable');
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
    await db.transaction!(async (tx: DatabaseInterface) => {
      await expect(assertDatabaseMigratedForBuild(tx)).rejects.toMatchObject(
        REFUSED,
      );
    });
  });

  it('withdraws the acceptance from a transaction opened earlier', async () => {
    const db = await open();
    let broken = false;
    const host = coordinator(db, {
      provisionsDatabase: true,
      readEnabled: async () => {
        if (broken) throw new Error('state unreadable');
        return [];
      },
    });
    await host.boot();
    await db.transaction!(async (tx: DatabaseInterface) => {
      await assertDatabaseMigratedForBuild(tx);
      broken = true;
      await expect(host.boot()).rejects.toThrow('state unreadable');
      await expect(assertDatabaseMigratedForBuild(tx)).rejects.toMatchObject(
        REFUSED,
      );
    });
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it.each([
    ['the older boot resumes last', false],
    ['the older boot resumes first', true],
  ])('lets the newest boot decide when %s', async (_name, releaseFirst) => {
    const db = await open();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const host = coordinator(db, {
      provisionsDatabase: true,
      readEnabled: async () => {
        if (++calls > 1) throw new Error('state unreadable');
        await held;
        return [];
      },
    });
    const older = host.boot();
    if (releaseFirst) release();
    const newer = host.boot();
    const refused = expect(newer).rejects.toThrow('state unreadable');
    if (!releaseFirst) setTimeout(release, 0);
    await Promise.all([older, refused]);
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('never vouches for a build its tables were not migrated under', async () => {
    const db = await open();
    const host = coordinator(db, { provisionsDatabase: true });
    await host.boot();
    registerBuild('changed');
    // The same coordinator finds every model ready and migrates nothing.
    await host.boot();
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('stays refused without the opt-in', async () => {
    const db = await open();
    await coordinator(db).boot();
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('stays refused when boot fails', async () => {
    const db = await open();
    await expect(
      coordinator(db, { provisionsDatabase: true, fail: true }).boot(),
    ).rejects.toThrow('loader failed');
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('stays refused when a boot cannot migrate an existing table', async () => {
    const db = await open();
    // The live table's column type differs: a change a limited run may not make.
    await db.query(
      `CREATE TABLE ${TABLE} (id TEXT PRIMARY KEY, title INTEGER NOT NULL)`,
    );
    await expect(
      coordinator(db, { provisionsDatabase: true }).boot(),
    ).rejects.toThrow(/manual schema migration/);
    await expect(assertDatabaseMigratedForBuild(db)).rejects.toMatchObject(
      REFUSED,
    );
  });

  it('provisions SQLite only', async () => {
    const deployed = { type: 'postgres', query: vi.fn() };
    expect(() =>
      coordinator(deployed as unknown as DatabaseInterface, {
        provisionsDatabase: true,
      }),
    ).toThrow(/smrt db:migrate/);
  });
});
