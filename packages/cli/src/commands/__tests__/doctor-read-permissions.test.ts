/** `smrt doctor --db`: roles that lack a catalogued `<collection>.read`. */

import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatReadPermissionCheck,
  formatRenamedPermissions,
  runReadPermissionCheck,
} from '../doctor-read-permissions.js';

describe('doctor role read permissions', () => {
  let db: DatabaseInterface;

  afterEach(async () => {
    await db?.close?.();
  });

  it('lists the roles that lack a read, telling built-in from custom', async () => {
    db = await getDatabase({ type: 'sqlite', url: ':memory:' });
    for (const statement of [
      'CREATE TABLE roles (id TEXT, slug TEXT, tenant_id TEXT, is_system INTEGER)',
      'CREATE TABLE permissions (id TEXT, slug TEXT)',
      'CREATE TABLE role_permissions (role_id TEXT, permission_id TEXT)',
      `INSERT INTO roles VALUES ('r1', 'owner', NULL, 1), ('r2', 'member', NULL, 1),
         ('r3', 'member', 't1', 0), ('r4', 'auditor', NULL, 0)`,
      `INSERT INTO permissions VALUES ('p1', 'notes.read'), ('p2', 'notes.update')`,
      `INSERT INTO role_permissions VALUES ('r1', 'p1'), ('r4', 'p1')`,
    ]) {
      await db.query(statement);
    }
    const { roles, error } = await runReadPermissionCheck({ db });
    expect(error).toBeNull();
    expect(roles).toEqual([
      { role: 'member', builtIn: true, missing: ['notes.read'] },
      { role: 'member', builtIn: false, missing: ['notes.read'] },
    ]);
    const text = formatReadPermissionCheck(roles ?? []).join('\n');
    expect(text).toContain('seedDefaultRoleReadPermissions');
    expect(text).toContain('member (custom) lacks notes.read');
    expect(formatReadPermissionCheck([])).toHaveLength(1);
  });

  it('lists grants and denials on an earlier spelling until the current one has them', async () => {
    db = await getDatabase({ type: 'sqlite', url: ':memory:' });
    for (const statement of [
      'CREATE TABLE roles (id TEXT, slug TEXT, tenant_id TEXT, is_system INTEGER)',
      'CREATE TABLE permissions (id TEXT, slug TEXT)',
      'CREATE TABLE role_permissions (role_id TEXT, permission_id TEXT)',
      `INSERT INTO roles VALUES ('r1', 'owner', NULL, 1), ('r2', 'dispatcher', 't1', 0)`,
      `INSERT INTO permissions VALUES ('p1', 'work_orders.update'),
         ('p2', 'workorders.update'), ('p3', 'audit_logs.read')`,
      `INSERT INTO role_permissions VALUES ('r1', 'p1'), ('r1', 'p2'),
         ('r2', 'p1'), ('r1', 'p3'), ('r2', 'p3')`,
      'CREATE TABLE membership_overrides (membership_id TEXT, permission_id TEXT, effect TEXT)',
      `INSERT INTO membership_overrides VALUES ('m1', 'p1', 'deny'), ('m2', 'p2', 'deny')`,
    ]) {
      await db.query(statement);
    }
    const { renamed } = await runReadPermissionCheck({ db });
    expect(renamed).toEqual([
      {
        holder: 'role dispatcher',
        effect: 'grant',
        held: 'work_orders.update',
        needed: 'workorders.update',
      },
      {
        holder: 'membership m1',
        effect: 'deny',
        held: 'work_orders.update',
        needed: 'workorders.update',
      },
    ]);
    const lines = formatRenamedPermissions(renamed).join('\n');
    expect(lines).toContain(
      'role dispatcher is granted work_orders.update, which no route checks: grant workorders.update',
    );
    expect(lines).toContain(
      'membership m1 denies work_orders.update, which no route checks: deny workorders.update',
    );
    // Diagnostic only.
    const { rows } = await db.query('SELECT * FROM role_permissions');
    expect(rows).toHaveLength(5);

    await db.query(`INSERT INTO role_permissions VALUES ('r2', 'p2')`);
    await db.query(
      `INSERT INTO membership_overrides VALUES ('m1', 'p2', 'deny')`,
    );
    expect((await runReadPermissionCheck({ db })).renamed).toEqual([]);
  });

  it('says nothing of a database without roles', async () => {
    db = await getDatabase({ type: 'sqlite', url: ':memory:' });
    expect(await runReadPermissionCheck({ db })).toEqual({
      roles: null,
      renamed: [],
      error: null,
    });
  });
});
