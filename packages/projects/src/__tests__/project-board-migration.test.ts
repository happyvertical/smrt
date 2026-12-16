import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { BackfillTracker } from '@happyvertical/smrt-core/migrations';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectBoardCollection, ProjectCollection } from '../index.js';
import {
  migrateProjectBoards,
  PROJECT_BOARDS_BACKFILL,
} from '../migrations/projectBoards.js';

const DEFAULTS = [
  "project_id TEXT DEFAULT ''",
  'project_number INTEGER DEFAULT 0',
  "provider_type TEXT DEFAULT 'github'",
  "token_config_key TEXT DEFAULT 'GITHUB_TOKEN'",
  "statuses JSON DEFAULT '[]'",
  "fields JSON DEFAULT '[]'",
  "status_field_id TEXT DEFAULT ''",
  "status_options JSON DEFAULT '{}'",
  'last_synced_at TIMESTAMP',
];

describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('project board data migration (%s)', (type) => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: ':memory:',
      classes: [
        '@happyvertical/smrt-projects:Project',
        '@happyvertical/smrt-projects:ProjectBoard',
      ],
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close?.();
  });

  const installLegacyColumns = async () => {
    for (const column of DEFAULTS)
      await db.query(`ALTER TABLE projects ADD COLUMN ${column}`);
  };

  async function seed(slug: string, tenantId: string | null) {
    const id = randomUUID();
    await db.query(
      'INSERT INTO projects (id, slug, title, tenant_id) VALUES (?, ?, ?, ?)',
      id,
      slug,
      slug,
      tenantId,
    );
    return id;
  }

  it('skips a new schema with no legacy tracker fields', async () => {
    await seed('canonical', null);
    expect(await migrateProjectBoards(db)).toEqual({ ran: true, result: 0 });
    expect(await migrateProjectBoards(db)).toEqual({
      ran: false,
      result: null,
    });
    expect((await db.query('SELECT id FROM project_boards')).rows).toEqual([]);
  });

  it('preserves distinct real, partial and global tracker rows and skips default-only mirrors', async () => {
    await installLegacyColumns();
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const a = await seed('Canonical A', tenantA);
    const b = await seed('Canonical B', tenantB);
    const global = await seed('Global', null);
    const partial = await seed('Incomplete', tenantA);
    const mirror = await seed('Work mirror', tenantA);
    const boardless = await seed('Boardless', null);

    await db.query(
      'UPDATE projects SET project_id = ?, token_config_key = ?, statuses = ?, fields = ?, status_field_id = ?, status_options = ?, project_number = ?, last_synced_at = CURRENT_TIMESTAMP WHERE id = ?',
      'opaque/0007',
      'TRACKER_CONFIG',
      '[{"name":"Todo"}]',
      '[{"id":"f","name":"Priority"}]',
      'state',
      '{"Todo":"opt-1"}',
      7,
      a,
    );
    await db.query(
      'UPDATE projects SET project_id = ?, provider_type = ? WHERE id = ?',
      'opaque/0007',
      'linear',
      b,
    );
    await db.query(
      'UPDATE projects SET project_id = ? WHERE id = ?',
      'opaque/0007',
      global,
    );
    await db.query(
      'UPDATE projects SET project_id = NULL, status_options = ? WHERE id = ?',
      '{"Waiting":"wait"}',
      partial,
    );
    await db.query(
      'UPDATE projects SET statuses = ?, fields = ?, status_options = ? WHERE id = ?',
      '[ ]',
      '[ ]',
      '{ }',
      mirror,
    );

    const running = await Promise.all([
      migrateProjectBoards(db),
      migrateProjectBoards(db),
    ]);
    expect(running).toContainEqual({ ran: true, result: 4 });
    expect(running).toContainEqual({ ran: false, result: null });
    expect(await migrateProjectBoards(db)).toEqual({
      ran: false,
      result: null,
    });

    const projects = await ProjectCollection.create({ db });
    const boards = await ProjectBoardCollection.create({ db });
    expect((await projects.get(a))?.title).toBe('Canonical A');
    expect((await projects.get(a))?.id).toBe(a);
    expect(await boards.resolve(a, tenantA)).toMatchObject({
      projectId: a,
      providerProjectId: 'opaque/0007',
      isDefault: true,
      tokenConfigKey: 'TRACKER_CONFIG',
      projectNumber: 7,
      statuses: [{ name: 'Todo' }],
      fields: [{ id: 'f', name: 'Priority' }],
      statusFieldId: 'state',
      statusOptions: { Todo: 'opt-1' },
      lastSyncedAt: expect.any(Date),
    });
    expect(
      await boards.findByProviderProjectId('opaque/0007', tenantB),
    ).toMatchObject({ projectId: b, providerType: 'linear' });
    expect(
      await boards.findByProviderProjectId('opaque/0007', null),
    ).toMatchObject({ projectId: global, tenantId: null });
    const incomplete = await boards.resolve(partial, tenantA);
    expect(incomplete).toMatchObject({
      projectId: partial,
      providerProjectId: '',
      statusOptions: { Waiting: 'wait' },
    });
    await expect(incomplete?.getClient()).rejects.toThrow(
      /no provider project ID/,
    );
    expect(await boards.resolve(mirror, tenantA)).toBeNull();
    expect(await boards.resolve(boardless, null)).toBeNull();
    const original = await db.query(
      'SELECT project_id, token_config_key FROM projects WHERE id = ?',
      a,
    );
    expect(original.rows[0]).toMatchObject({
      project_id: 'opaque/0007',
      token_config_key: 'TRACKER_CONFIG',
    });
  });

  it('rolls back board rows with the marker when a write fails, then retries', async () => {
    await installLegacyColumns();
    await seed('One', null);
    await seed('Two', null);
    await db.query("UPDATE projects SET project_id = 'provider-board'");
    const original = db.transaction?.bind(db);
    if (!original) throw new Error('Expected transactional test database');
    const tracker = new BackfillTracker({ db });
    await tracker.initialize();
    let inserts = 0;
    vi.spyOn(db, 'transaction').mockImplementationOnce((operation) =>
      original(async (tx) => {
        const intercepted = new Proxy(tx, {
          get(target, property, receiver) {
            const value = Reflect.get(target, property, receiver);
            if (property === 'query') {
              return (sql: string, ...parameters: unknown[]) => {
                if (
                  sql.startsWith('INSERT INTO project_boards') &&
                  ++inserts === 2
                ) {
                  throw new Error('synthetic board insert failure');
                }
                return target.query(sql, ...parameters);
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return operation(intercepted);
      }),
    );
    await expect(migrateProjectBoards(db)).rejects.toThrow(
      /synthetic board insert failure/,
    );
    expect(inserts).toBe(2);
    expect((await db.query('SELECT id FROM project_boards')).rows).toHaveLength(
      0,
    );
    expect(await tracker.isApplied(PROJECT_BOARDS_BACKFILL)).toBe(false);
    expect(await migrateProjectBoards(db)).toEqual({ ran: true, result: 2 });
    expect(await tracker.isApplied(PROJECT_BOARDS_BACKFILL)).toBe(true);
  });
});
