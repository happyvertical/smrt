/**
 * `seedNewCatalogPermissions()` grants only slugs without a Permission row, so
 * a row that outlives an interrupted call would never be granted again. The
 * rows and their grants therefore commit together.
 *
 * Runs on SQLite and DuckDB always, and on PostgreSQL semantics through
 * in-process PGlite: `pnpm --filter @happyvertical/smrt-users test:pglite`.
 */

import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { PermissionCatalogService } from '../services/index.js';

const backends = [
  { type: 'sqlite' as const, run: true },
  { type: 'pglite' as const, run: process.env.SMRT_TEST_PGLITE === '1' },
  { type: 'duckdb' as const, run: true },
].filter(({ run }) => run);

describe.each(backends)('new permission seeding ($type)', ({ type }) => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: ':memory:',
      // DuckDB cannot create users' ON UPDATE CASCADE relationships.
      ...(type === 'duckdb' && { omitForeignKeyConstraints: true }),
    });
    const roles = await RoleCollection.create({ db });
    await roles.seedSystemRoles();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db?.close?.();
  });

  const seed = async (database: DatabaseInterface = db) =>
    (
      await RolePermissionCollection.create({ db: database })
    ).seedNewCatalogPermissions();

  async function stored() {
    const role = await (
      await RoleCollection.create({ db })
    ).findSystemRoleBySlug('owner');
    const grants = await RolePermissionCollection.create({ db });
    return {
      permissions: (await (await PermissionCollection.create({ db })).list({}))
        .length,
      ownerGrants: (await grants.getPermissionIds(role?.id as string)).length,
    };
  }

  /** Every catalogued slug has a row, and the owner holds all of them. */
  function complete() {
    const count = PermissionCatalogService.create({ db }).getCatalog()
      .permissions.length;
    return { permissions: count, ownerGrants: count };
  }

  /** Fail the grant write number `nth`, as a crash at that point would. */
  function failGrant(nth: number) {
    const original = RolePermissionCollection.prototype.create;
    let writes = 0;
    return vi
      .spyOn(RolePermissionCollection.prototype, 'create')
      .mockImplementation(async function (
        this: RolePermissionCollection,
        ...args: Parameters<typeof original>
      ) {
        writes += 1;
        if (writes === nth) throw new Error('interrupted');
        return original.apply(this, args);
      } as typeof original);
  }

  // The first grant, and one after a whole batch of grants was written.
  it.each([
    1, 60,
  ])('interrupted at grant %i: a rerun grants everything', async (nth) => {
    const failure = failGrant(nth);
    await expect(seed()).rejects.toThrow('interrupted');
    failure.mockRestore();
    expect(await stored()).toEqual({ permissions: 0, ownerGrants: 0 });

    expect((await seed()).length).toBe(complete().permissions);
    expect(await stored()).toEqual(complete());
    expect(await seed()).toEqual([]);
  });

  it("commits and rolls back with the caller's transaction", async () => {
    await expect(
      db.transaction?.(async (tx) => {
        expect((await seed(tx)).length).toBeGreaterThan(0);
        throw new Error('caller failed');
      }),
    ).rejects.toThrow('caller failed');
    expect(await stored()).toEqual({ permissions: 0, ownerGrants: 0 });

    const failure = failGrant(1);
    await expect(db.transaction?.((tx) => seed(tx))).rejects.toThrow(
      'interrupted',
    );
    failure.mockRestore();
    expect(await stored()).toEqual({ permissions: 0, ownerGrants: 0 });

    await db.transaction?.((tx) => seed(tx));
    expect(await stored()).toEqual(complete());
  });
});
