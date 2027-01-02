// Exercise the interceptor installed by the actual education mobile host.
import '../../../education/src/catalog.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { PermissionCatalogService } from '../services/PermissionCatalogService.js';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

// Count the public data operations used by seeding. SQLite gives each
// savepoint its own handle. Keep those exact handles and let the adapter
// execute every operation, including nested commits and rollbacks.
async function countSeedCalls(
  db: DatabaseInterface,
  seed: (tx: DatabaseInterface) => Promise<void>,
) {
  if (!db.transaction) throw new Error('SQLite transaction required');
  let calls = 0;
  async function observe<T>(
    tx: DatabaseInterface,
    operation: (handle: DatabaseInterface) => Promise<T>,
  ): Promise<T> {
    const methods = [
      'query',
      'insert',
      'get',
      'list',
      'update',
      'upsert',
      'getOrInsert',
      'delete',
      'count',
      'many',
      'single',
      'pluck',
      'execute',
    ] as const;
    const spies = methods.map((method) => vi.spyOn(tx, method));
    const nested = tx.transaction;
    if (nested) {
      tx.transaction = (callback) =>
        nested((child) => observe(child, callback));
    }
    try {
      return await operation(tx);
    } finally {
      tx.transaction = nested;
      for (const spy of spies) {
        calls += spy.mock.calls.length;
        spy.mockRestore();
      }
    }
  }
  await db.transaction((tx) => observe(tx, seed));
  return calls;
}

async function seed(bulkCreates: boolean, rollback = false) {
  const directory = await mkdtemp(join(tmpdir(), 'smrt-local-seed-'));
  directories.push(directory);
  const db = await getTestDatabase({
    type: 'sqlite',
    url: join(directory, 'family.db'),
  });
  try {
    const run = () =>
      countSeedCalls(db, async (tx) => {
        const roles = await RoleCollection.create({ db: tx });
        await roles.seedSystemRoles({ seedPermissions: true, bulkCreates });
        if (rollback) throw new Error('caller interrupted');
      });
    if (rollback) {
      await expect(run()).rejects.toThrow('caller interrupted');
      for (const table of [
        'roles',
        'permissions',
        'role_permissions',
        '_smrt_changes',
      ]) {
        expect(
          (await db.query(`SELECT COUNT(*) AS count FROM ${table}`)).rows[0]
            .count,
        ).toBe(0);
      }
      rollback = false;
    }
    const firstCalls = await run();
    const permissions = (
      await db.query(
        'SELECT slug, name, description, category FROM permissions ORDER BY slug',
      )
    ).rows;
    const grants = (
      await db.query(
        'SELECT r.slug AS role, p.slug AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id ORDER BY r.slug, p.slug',
      )
    ).rows;
    const changes = (
      await db.query(
        'SELECT table_name, operation, COUNT(*) AS count FROM _smrt_changes GROUP BY table_name, operation ORDER BY table_name, operation',
      )
    ).rows;
    const trackedPermissions = (
      await db.query(
        "SELECT p.slug FROM permissions p JOIN _smrt_changes c ON c.table_name = 'permissions' AND c.row_id = p.id AND c.operation = 'create' ORDER BY p.slug",
      )
    ).rows;
    const trackedGrants = (
      await db.query(
        "SELECT r.slug AS role, p.slug AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id JOIN _smrt_changes c ON c.table_name = 'role_permissions' AND c.row_id = rp.id AND c.operation = 'create' ORDER BY r.slug, p.slug",
      )
    ).rows;
    const retryCalls = await run();
    expect(
      (
        await db.query(
          'SELECT table_name, operation, COUNT(*) AS count FROM _smrt_changes GROUP BY table_name, operation ORDER BY table_name, operation',
        )
      ).rows,
    ).toEqual(changes);
    return {
      firstCalls,
      retryCalls,
      permissions,
      grants,
      changes,
      trackedPermissions,
      trackedGrants,
    };
  } finally {
    await db.close?.();
  }
}

describe('local bulk role seeding', () => {
  it('keeps the full catalog, role matrix and per-row change records with fewer SQLite operations', async () => {
    const ordinary = await seed(false);
    const bulk = await seed(true);
    expect(bulk.permissions).toEqual(ordinary.permissions);
    expect(bulk.grants).toEqual(ordinary.grants);
    expect(bulk.changes).toEqual(ordinary.changes);
    expect(bulk.trackedPermissions).toEqual(
      bulk.permissions.map(({ slug }) => ({ slug })),
    );
    expect(bulk.trackedGrants).toEqual(bulk.grants);
    expect(ordinary.firstCalls).toBeGreaterThanOrEqual(
      ordinary.permissions.length + ordinary.grants.length,
    );
    expect(bulk.firstCalls).toBeGreaterThan(bulk.retryCalls);
    expect(bulk.retryCalls).toBeGreaterThan(0);
    expect(bulk.firstCalls).toBeLessThan(ordinary.firstCalls / 3);
    expect(bulk.retryCalls).toBeLessThan(100);
    process.stdout.write(
      `Local seeding SQLite API calls: ${JSON.stringify({
        ordinary: ordinary.firstCalls,
        bulk: bulk.firstCalls,
        retry: bulk.retryCalls,
        permissions: bulk.permissions.length,
        grants: bulk.grants.length,
      })}\n`,
    );
  }, 60000);
  it('rolls back all bulk records and change entries with the caller transaction', async () => {
    await seed(true, true);
  });

  it('preserves collection lifecycle overrides through canonical per-row fallback', async () => {
    const create = vi.spyOn(PermissionCollection.prototype, 'create');
    try {
      const result = await seed(true);
      expect(create).toHaveBeenCalledTimes(result.permissions.length);
    } finally {
      create.mockRestore();
    }
  });
  it('lets duplicate catalog slugs observe earlier writes in the same batch', async () => {
    const catalog = PermissionCatalogService.create().getCatalog();
    const definitions = [
      {
        slug: 'local.duplicate',
        name: 'First',
        description: 'Before',
        category: 'local',
      },
      {
        slug: 'local.duplicate',
        name: 'Changed',
        description: 'After',
        category: 'local',
      },
      { slug: 'local.other', name: 'Other', category: 'local' },
      { slug: 'local.other', name: 'Other', category: 'local' },
    ];
    const getCatalog = vi
      .spyOn(PermissionCatalogService.prototype, 'getCatalog')
      .mockReturnValue({ ...catalog, permissions: definitions });
    const run = async (bulkCreates: boolean) => {
      const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
      try {
        const result = await PermissionCatalogService.create({
          db,
        }).syncPermissionCatalog({ bulkCreates });
        const rows = (
          await db.query(
            'SELECT slug, name, description, category FROM permissions ORDER BY slug',
          )
        ).rows;
        const changes = (
          await db.query(
            'SELECT table_name, operation, COUNT(*) AS count FROM _smrt_changes GROUP BY table_name, operation ORDER BY table_name, operation',
          )
        ).rows;
        return { result, rows, changes };
      } finally {
        await db.close?.();
      }
    };
    try {
      const ordinary = await run(false);
      const bulk = await run(true);
      expect(bulk).toEqual(ordinary);
      expect(bulk.result.created).toEqual(['local.duplicate', 'local.other']);
      expect(bulk.result.updated).toEqual(['local.duplicate']);
      expect(bulk.result.unchanged).toEqual(['local.other']);
    } finally {
      getCatalog.mockRestore();
    }
  });

  it('never groups a repeated role/permission pair into one bulk create', async () => {
    const run = async (bulkCreates: boolean) => {
      const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
      const roles = await RoleCollection.create({ db });
      await roles.seedSystemRoles();
      const owner = await roles.findSystemRoleBySlug('owner');
      const permissions = await PermissionCollection.create({ db });
      await permissions.create({
        slug: 'local.read',
        name: 'Read',
        category: 'local',
      });
      const catalog = PermissionCatalogService.create().getCatalog();
      catalog.permissions = [
        { slug: 'local.read', name: 'Read', category: 'local' },
      ];
      const findRole = vi
        .spyOn(RoleCollection.prototype, 'findBySlug')
        .mockResolvedValue(owner);
      const createMany = vi.spyOn(
        RolePermissionCollection.prototype,
        'createMany',
      );
      try {
        const grants = await RolePermissionCollection.create({ db });
        const result = await grants.seedRolePermissions(
          { owner: ['*'], alias: ['*'] },
          { catalog, syncCatalog: false, bulkCreates },
        );
        for (const [inputs] of createMany.mock.calls) {
          expect(
            new Set(
              inputs.map((input) =>
                JSON.stringify([input.roleId, input.permissionId]),
              ),
            ).size,
          ).toBe(inputs.length);
        }
        const changes = (
          await db.query(
            "SELECT operation, COUNT(*) AS count FROM _smrt_changes WHERE table_name = 'role_permissions' GROUP BY operation ORDER BY operation",
          )
        ).rows;
        expect(
          (await db.query('SELECT COUNT(*) AS count FROM role_permissions'))
            .rows[0].count,
        ).toBe(1);
        return { result, changes };
      } finally {
        findRole.mockRestore();
        createMany.mockRestore();
        await db.close?.();
      }
    };
    expect(await run(true)).toEqual(await run(false));
  });
});
