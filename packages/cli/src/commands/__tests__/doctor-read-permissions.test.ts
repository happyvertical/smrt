/** `smrt doctor --db`: roles that lack a catalogued `<collection>.read`. */

import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatReadPermissionCheck,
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

  it('says nothing of a database without roles', async () => {
    db = await getDatabase({ type: 'sqlite', url: ':memory:' });
    expect(await runReadPermissionCheck({ db })).toEqual({
      roles: null,
      error: null,
    });
  });
});
