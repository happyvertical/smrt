/**
 * Databases created before 0.62 hold the system roles under random ids, and
 * `seedSystemRoles()` used to refuse them ("System role identity collision").
 * The migration rewrites those ids to the fixed ones, moving every reference.
 *
 * Runs on SQLite (text ids) always, and on PostgreSQL semantics (native uuid
 * columns, unique natural key with NULLS NOT DISTINCT, real foreign keys) via
 * in-process PGlite: `pnpm --filter @happyvertical/smrt-users test:pglite`.
 */

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../models/index.js';
import { GroupCollection } from '../collections/GroupCollection.js';
import { GroupRoleCollection } from '../collections/GroupRoleCollection.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import {
  LegacySystemRoleMigrationError,
  migrateLegacySystemRoleIds,
} from '../migrations/migrateLegacySystemRoleIds.js';
import { PermissionResolver } from '../services/PermissionResolver.js';
import { DEFAULT_ROLES } from '../types/index.js';

const usePglite = process.env.SMRT_TEST_PGLITE === '1';
const backends = [
  { type: 'sqlite' as const, run: true },
  { type: 'pglite' as const, run: usePglite },
  { type: 'duckdb' as const, run: true },
].filter(({ run }) => run);

const fixedId = (slug: string) =>
  DEFAULT_ROLES.find((role) => role.slug === slug)?.id as string;

describe.each(backends)('legacy system role ids ($type)', ({ type }) => {
  let db: DatabaseInterface;
  let roles: RoleCollection;
  let ids: Record<string, string>;
  let tenantA: string;
  let tenantB: string;
  let customOwner: string;
  let users: Record<string, string>;
  let permissionIds: Record<string, string>;
  let groupId: string;

  const options = () => ({ db });

  beforeEach(async () => {
    db = await getTestDatabase({
      type,
      url: ':memory:',
      // DuckDB cannot create users' ON UPDATE CASCADE relationships.
      ...(type === 'duckdb' && { omitForeignKeyConstraints: true }),
    });
    roles = await RoleCollection.create(options());
    ids = {};
    permissionIds = {};
    users = {};
  });

  afterEach(async () => {
    await db?.close?.();
  });

  /** The database as a pre-0.62 version left it. */
  async function buildLegacyDatabase(
    overrides: { isSystem?: boolean } = {},
  ): Promise<void> {
    for (const def of DEFAULT_ROLES) {
      ids[def.slug] = randomUUID();
      await roles.create({
        id: ids[def.slug],
        slug: def.slug,
        name: def.name,
        description: def.description,
        tenantId: null,
        isSystem: overrides.isSystem ?? true,
        inheritsToDescendants: def.slug === 'owner',
      });
    }
    const tenants = await TenantCollection.create(options());
    tenantA = String((await tenants.create({ name: 'Alpha' })).id);
    tenantB = String((await tenants.create({ name: 'Beta' })).id);
    // A tenant custom role that shares a system name: must never be touched.
    customOwner = String(
      (
        await roles.create({
          slug: 'owner',
          name: 'Alpha owner',
          tenantId: tenantA,
          isSystem: false,
        })
      ).id,
    );
    const permissions = await PermissionCollection.create(options());
    const grants = await RolePermissionCollection.create(options());
    for (const slug of ['posts.read', 'posts.write', 'posts.delete']) {
      permissionIds[slug] = String(
        (await permissions.create({ slug, name: slug })).id,
      );
    }
    for (const [role, slugs] of Object.entries({
      owner: ['posts.read', 'posts.write', 'posts.delete'],
      admin: ['posts.read', 'posts.write'],
      viewer: ['posts.read'],
    })) {
      for (const slug of slugs) {
        await grants.create({
          roleId: ids[role],
          permissionId: permissionIds[slug],
        });
      }
    }
    await grants.create({
      roleId: customOwner,
      permissionId: permissionIds['posts.read'],
    });
    const userCollection = await UserCollection.create(options());
    const memberships = await MembershipCollection.create(options());
    const member = async (name: string, tenantId: string, roleId: string) => {
      users[name] = String(
        (await userCollection.create({ email: `${name}@example.com` })).id,
      );
      await memberships.create({ userId: users[name], tenantId, roleId });
    };
    await member('olivia', tenantA, ids.owner);
    await member('adam', tenantA, ids.admin);
    await member('viv', tenantB, ids.viewer);
    await member('cara', tenantA, customOwner);
    const groups = await GroupCollection.create(options());
    groupId = String(
      (await groups.create({ name: 'Editors', tenantId: tenantA })).id,
    );
    await (await GroupRoleCollection.create(options())).create({
      groupId,
      roleId: ids.member,
    });
  }

  /** Insert straight into the table: the model upsert needs the natural-key index. */
  async function insertRole(
    id: string,
    slug: string,
    name: string,
    isSystem: boolean,
  ): Promise<void> {
    const flag = (on: boolean) =>
      type === 'pglite' ? (on ? 'TRUE' : 'FALSE') : on ? '1' : '0';
    await db.query(
      `INSERT INTO roles (id, slug, name, description, tenant_id, is_system, inherits_to_descendants)
       VALUES (?, ?, ?, '', NULL, ${flag(isSystem)}, ${flag(false)})`,
      id,
      slug,
      name,
    );
  }

  async function snapshot() {
    const names = async (sql: string) =>
      (await db.query(sql)).rows.map((row: Record<string, unknown>) =>
        Object.values(row).join('|'),
      );
    return {
      membershipRoles: await names(
        `SELECT m.user_id, m.tenant_id, r.slug, r.name FROM memberships m
         JOIN roles r ON r.id = m.role_id ORDER BY m.user_id`,
      ),
      grants: await names(
        `SELECT r.slug, r.tenant_id, p.slug FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id ORDER BY 1, 2, 3`,
      ),
      groupRoles: await names(
        `SELECT g.group_id, r.slug FROM group_roles g JOIN roles r ON r.id = g.role_id`,
      ),
    };
  }

  async function permissionsOf(name: string, tenantId: string) {
    const resolver = await PermissionResolver.create(options());
    const resolved = await resolver.resolvePermissions(users[name], tenantId);
    return [...resolved.permissions].sort();
  }

  async function count(sql: string, ...params: string[]): Promise<number> {
    return Number((await db.query(sql, ...params)).rows[0].count);
  }

  it('reproduces the 0.62 identity collision for a legacy database', async () => {
    await buildLegacyDatabase();
    // What the seed's identity check sees: global owner role, wrong id.
    expect(await roles.findSystemRoleBySlug('owner')).toBeNull();
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM roles WHERE id = ?',
        ids.owner,
      ),
    ).toBe(1);
    expect(ids.owner).not.toBe(fixedId('owner'));
  });

  it('seedSystemRoles migrates and succeeds, keeping every reference', async () => {
    await buildLegacyDatabase();
    const before = await snapshot();
    const beforePermissions = {
      olivia: await permissionsOf('olivia', tenantA),
      adam: await permissionsOf('adam', tenantA),
      viv: await permissionsOf('viv', tenantB),
      cara: await permissionsOf('cara', tenantA),
    };
    expect(beforePermissions.olivia).toContain('posts.delete');

    const seeded = await roles.seedSystemRoles({ seedPermissions: false });
    expect(seeded.map(({ id }) => id)).toEqual(
      DEFAULT_ROLES.map(({ id }) => id),
    );
    for (const def of DEFAULT_ROLES) {
      expect(await roles.findSystemRoleBySlug(def.slug)).toMatchObject({
        id: def.id,
        isSystem: true,
        name: def.name,
      });
      expect(
        await count(
          'SELECT COUNT(*) AS count FROM roles WHERE id = ?',
          ids[def.slug],
        ),
      ).toBe(0);
    }
    expect(await snapshot()).toEqual(before);
    expect({
      olivia: await permissionsOf('olivia', tenantA),
      adam: await permissionsOf('adam', tenantA),
      viv: await permissionsOf('viv', tenantB),
      cara: await permissionsOf('cara', tenantA),
    }).toEqual(beforePermissions);
    // The owner's opt-in inheritance flag survives the id change.
    expect(
      (await roles.findSystemRoleBySlug('owner'))?.inheritsToDescendants,
    ).toBe(true);
  });

  it('never touches a tenant custom role that shares a system name', async () => {
    await buildLegacyDatabase();
    const before = (
      await db.query('SELECT * FROM roles WHERE id = ?', customOwner)
    ).rows[0];
    await roles.seedSystemRoles();
    expect(
      (await db.query('SELECT * FROM roles WHERE id = ?', customOwner)).rows[0],
    ).toEqual(before);
    expect((await roles.findBySlug('owner', tenantA))?.id).toBe(customOwner);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM memberships WHERE role_id = ?',
        customOwner,
      ),
    ).toBe(1);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM role_permissions WHERE role_id = ?',
        customOwner,
      ),
    ).toBe(1);
  });

  it('reports what it rewrote, and a second run changes nothing', async () => {
    await buildLegacyDatabase();
    expect(await migrateLegacySystemRoleIds(db)).toEqual({
      rewritten: 4,
      merged: 0,
      references: { memberships: 3, group_roles: 1, role_permissions: 6 },
      duplicatesRemoved: 0,
    });
    const after = await snapshot();
    const rows = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    expect(await migrateLegacySystemRoleIds(db)).toEqual({
      rewritten: 0,
      merged: 0,
      references: { memberships: 0, group_roles: 0, role_permissions: 0 },
      duplicatesRemoved: 0,
    });
    await roles.seedSystemRoles();
    await roles.seedSystemRoles();
    expect(await snapshot()).toEqual(after);
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      rows,
    );
  });

  it('does nothing on a fresh or already seeded database', async () => {
    expect((await migrateLegacySystemRoleIds(db)).rewritten).toBe(0);
    await roles.seedSystemRoles();
    const rows = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    expect((await migrateLegacySystemRoleIds(db)).rewritten).toBe(0);
    await roles.seedSystemRoles();
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      rows,
    );
  });

  it('migrates a legacy role that is not flagged as a system role', async () => {
    await buildLegacyDatabase({ isSystem: false });
    await roles.seedSystemRoles();
    for (const def of DEFAULT_ROLES) {
      expect(await roles.findSystemRoleBySlug(def.slug)).toMatchObject({
        id: def.id,
        isSystem: true,
      });
    }
  });

  it('merges into a fixed-id role that already exists without duplicates', async () => {
    await buildLegacyDatabase();
    // The fixed-id owner exists too (a database whose natural-key index let a
    // second global owner in): it shares one grant with the legacy role.
    await db.query('DROP INDEX IF EXISTS roles_tenant_id_slug_idx');
    await insertRole(fixedId('owner'), 'owner', 'Owner', true);
    const grants = await RolePermissionCollection.create(options());
    await grants.create({
      roleId: fixedId('owner'),
      permissionId: permissionIds['posts.read'],
    });
    const memberships = await MembershipCollection.create(options());
    const extra = String(
      (
        await (
          await UserCollection.create(options())
        ).create({
          email: 'fixed@example.com',
        })
      ).id,
    );
    await memberships.create({
      userId: extra,
      tenantId: tenantB,
      roleId: fixedId('owner'),
    });

    const result = await migrateLegacySystemRoleIds(db);
    expect(result).toMatchObject({ rewritten: 3, merged: 1 });
    expect(result.duplicatesRemoved).toBe(1);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM roles WHERE id = ?',
        ids.owner,
      ),
    ).toBe(0);
    expect(
      (
        await db.query(
          `SELECT p.slug FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
           WHERE rp.role_id = ? ORDER BY p.slug`,
          fixedId('owner'),
        )
      ).rows.map((row: Record<string, unknown>) => row.slug),
    ).toEqual(['posts.delete', 'posts.read', 'posts.write']);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM memberships WHERE role_id = ?',
        fixedId('owner'),
      ),
    ).toBe(2);
    await roles.seedSystemRoles();
    expect(await permissionsOf('olivia', tenantA)).toContain('posts.delete');
  });

  it('merges a group that holds both the legacy and the fixed role', async () => {
    await buildLegacyDatabase();
    await db.query('DROP INDEX IF EXISTS roles_tenant_id_slug_idx');
    await insertRole(fixedId('member'), 'member', 'Member', true);
    await (await GroupRoleCollection.create(options())).create({
      groupId,
      roleId: fixedId('member'),
    });
    const result = await migrateLegacySystemRoleIds(db);
    expect(result.duplicatesRemoved).toBe(1);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM group_roles WHERE group_id = ?',
        groupId,
      ),
    ).toBe(1);
  });

  it('fails closed, changing nothing, when the fixed id is held by another role', async () => {
    await buildLegacyDatabase();
    await roles.create({
      id: fixedId('admin'),
      slug: 'impostor',
      name: 'Impostor',
      tenantId: null,
      isSystem: false,
    });
    const before = await snapshot();
    const rows = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    await expect(migrateLegacySystemRoleIds(db)).rejects.toMatchObject({
      name: 'LegacySystemRoleMigrationError',
      code: 'fixed_id_occupied',
    });
    await expect(roles.seedSystemRoles()).rejects.toThrow(
      "System role identity collision for 'admin'",
    );
    expect(await snapshot()).toEqual(before);
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      rows,
    );
  });

  it('checks every reserved id before migrating any legacy role', async () => {
    await buildLegacyDatabase();
    // Only the owner is legacy; the admin's reserved id is held by an impostor.
    await db.query('DELETE FROM role_permissions WHERE role_id = ?', ids.admin);
    await db.query('DELETE FROM memberships WHERE role_id = ?', ids.admin);
    await db.query('DELETE FROM roles WHERE id = ?', ids.admin);
    await insertRole(fixedId('admin'), 'impostor', 'Impostor', false);
    const before = await snapshot();
    await expect(migrateLegacySystemRoleIds(db)).rejects.toMatchObject({
      code: 'fixed_id_occupied',
    });
    expect(await snapshot()).toEqual(before);
    expect(
      await count(
        'SELECT COUNT(*) AS count FROM roles WHERE id = ?',
        ids.owner,
      ),
    ).toBe(1);
  });

  it('fails closed when two legacy roles share a system slug', async () => {
    await buildLegacyDatabase();
    await db.query('DROP INDEX IF EXISTS roles_tenant_id_slug_idx');
    await insertRole(randomUUID(), 'viewer', 'Second viewer', true);
    const rows = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    await expect(migrateLegacySystemRoleIds(db)).rejects.toMatchObject({
      code: 'ambiguous_legacy_role',
    });
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      rows,
    );
  });

  it('skips a related table that does not exist', async () => {
    await buildLegacyDatabase();
    await db.query('DROP TABLE group_roles');
    await expect(migrateLegacySystemRoleIds(db)).resolves.toMatchObject({
      rewritten: 4,
      references: { group_roles: 0 },
    });
  });

  it('refuses when a table it must rewrite lacks the role column', async () => {
    await buildLegacyDatabase();
    await db.query('DROP TABLE group_roles');
    await db.query(
      'CREATE TABLE group_roles (id TEXT PRIMARY KEY, group_id TEXT, created_at TEXT)',
    );
    const before = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    await expect(migrateLegacySystemRoleIds(db)).rejects.toBeInstanceOf(
      LegacySystemRoleMigrationError,
    );
    await expect(roles.seedSystemRoles()).rejects.toMatchObject({
      code: 'unsupported_shape',
    });
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      before,
    );
  });

  it('refuses when another table has a role_id column', async () => {
    await buildLegacyDatabase();
    await db.query(
      'CREATE TABLE app_role_pins (id TEXT PRIMARY KEY, role_id TEXT)',
    );
    const before = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    await expect(migrateLegacySystemRoleIds(db)).rejects.toMatchObject({
      code: 'unsupported_shape',
      message: expect.stringContaining('app_role_pins.role_id'),
    });
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      before,
    );
  });

  it('ignores a view that exposes a role_id column', async () => {
    await buildLegacyDatabase();
    await db.query(
      'CREATE VIEW member_roles AS SELECT id, role_id FROM memberships',
    );
    await expect(migrateLegacySystemRoleIds(db)).resolves.toMatchObject({
      rewritten: 4,
    });
  });

  it('keeps the fixed role flags when merging', async () => {
    await buildLegacyDatabase();
    await db.query('DROP INDEX IF EXISTS roles_tenant_id_slug_idx');
    await insertRole(fixedId('owner'), 'owner', 'Owner', true);
    await migrateLegacySystemRoleIds(db);
    // The legacy owner inherited to descendants; the existing fixed one did not.
    expect(
      (await roles.findSystemRoleBySlug('owner'))?.inheritsToDescendants,
    ).toBe(false);
  });

  it('refuses when another table has a foreign key to roles', async () => {
    if (type !== 'pglite') return;
    await buildLegacyDatabase();
    await db.query(
      'CREATE TABLE app_role_pins (id uuid PRIMARY KEY, role_id uuid REFERENCES roles(id))',
    );
    const before = (await db.query('SELECT * FROM roles ORDER BY id')).rows;
    await expect(migrateLegacySystemRoleIds(db)).rejects.toMatchObject({
      code: 'unsupported_shape',
    });
    expect((await db.query('SELECT * FROM roles ORDER BY id')).rows).toEqual(
      before,
    );
  });
});

describe('legacy roles table with a different column order', () => {
  it('binds the copied id and slug by column, not position', async () => {
    const path = join(tmpdir(), `smrt-5220-${randomUUID()}.db`);
    const db = await getDatabase({ type: 'sqlite', url: path });
    try {
      const legacyId = randomUUID();
      // Replace the registered models' tables with a pre-0.62 shape.
      await db.query('PRAGMA foreign_keys = OFF');
      for (const table of [
        'group_roles',
        'role_permissions',
        'memberships',
        'roles',
      ]) {
        await db.query(`DROP TABLE IF EXISTS ${table}`);
      }
      await db.query(
        'CREATE TABLE roles (slug TEXT NOT NULL, id TEXT PRIMARY KEY, tenant_id TEXT, is_system INTEGER, created_at TEXT)',
      );
      await db.query(
        'CREATE TABLE memberships (id TEXT PRIMARY KEY, role_id TEXT, created_at TEXT)',
      );
      await db.query(
        "INSERT INTO roles VALUES ('owner', ?, NULL, 1, '2020-01-01')",
        legacyId,
      );
      await db.query(
        "INSERT INTO memberships VALUES ('m1', ?, '2020-01-01')",
        legacyId,
      );
      await migrateLegacySystemRoleIds(db);
      expect((await db.query('SELECT id, slug FROM roles')).rows).toEqual([
        { id: fixedId('owner'), slug: 'owner' },
      ]);
      expect((await db.query('SELECT role_id FROM memberships')).rows).toEqual([
        { role_id: fixedId('owner') },
      ]);
    } finally {
      await db.close?.();
      rmSync(path, { force: true });
    }
  });
});
