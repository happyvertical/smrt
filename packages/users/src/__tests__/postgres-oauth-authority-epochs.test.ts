import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPostgresOAuthAuthorityEpochMigration,
  bumpPostgresOAuthAuthorityEpoch,
  type PostgresOAuthAuthorityDimension,
  type PostgresOAuthAuthorityEpochSource,
  readPostgresOAuthAuthorityVersion,
} from '../postgres-policies.js';

const sources = [
  {
    kind: 'membership',
    tableName: 'memberships',
    keyColumn: 'id',
    watchedColumns: ['status', 'role_id'],
  },
  {
    kind: 'role',
    tableName: 'roles',
    keyColumn: 'id',
    watchedColumns: ['status'],
  },
  {
    kind: 'role',
    tableName: 'role_permissions',
    keyColumn: 'role_id',
    watchedColumns: ['permission'],
    mode: 'dependent',
  },
] satisfies readonly PostgresOAuthAuthorityEpochSource[];

const membership = { kind: 'membership', id: 'member' };
const firstRole = { kind: 'role', id: 'role-a' };
const secondRole = { kind: 'role', id: 'role-b' };

function uniqueVersion(value: string | null, previous: (string | null)[]) {
  expect(value).toMatch(/^[a-f0-9]{64}$/);
  expect(previous).not.toContain(value);
  previous.push(value);
}

const postgres = process.env.TEST_DB_ADAPTER === 'postgres';

describe('PostgreSQL OAuth authority epoch migration', () => {
  let db: DatabaseInterface & { close?: () => Promise<void> };
  let schemaName: string;
  let schema: string;

  async function version(
    dimensions: readonly PostgresOAuthAuthorityDimension[],
    tx: DatabaseInterface = db,
  ) {
    return readPostgresOAuthAuthorityVersion(tx, { schemaName, dimensions });
  }

  function transact<T>(action: (tx: DatabaseInterface) => Promise<T>) {
    if (!db.transaction) throw new Error('Fixture requires transactions.');
    return db.transaction(action);
  }

  async function apply(
    migration = buildPostgresOAuthAuthorityEpochMigration({
      schemaName,
      sources,
    }),
  ) {
    await transact(async (tx) => {
      for (const statement of migration.statements) await tx.query(statement);
    });
  }

  beforeEach(async () => {
    const { getDatabase } =
      await vi.importActual<typeof import('@happyvertical/sql')>(
        '@happyvertical/sql',
      );
    if (postgres && !process.env.DATABASE_URL)
      throw new Error(
        'PostgreSQL authority tests require an explicit DATABASE_URL.',
      );
    const config = postgres
      ? {
          type: 'postgres',
          url: process.env.DATABASE_URL,
          dbid: randomUUID(),
        }
      : { type: 'pglite', cache: false };
    db = (await getDatabase(config as never)) as typeof db;
    schemaName = `epochs_${randomUUID().replaceAll('-', '')}`;
    schema = `"${schemaName}"`;
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE ${schema}.memberships (
      id text PRIMARY KEY, status text, role_id text, updated_at timestamptz
    )`);
    await db.query(
      `CREATE TABLE ${schema}.roles (id text PRIMARY KEY, status text)`,
    );
    await db.query(
      `CREATE TABLE ${schema}.role_permissions (id text PRIMARY KEY, role_id text, permission json)`,
    );
    await db.query(
      `INSERT INTO ${schema}.roles VALUES ('role-a', 'active'), ('role-b', 'active')`,
    );
    await db.query(
      `INSERT INTO ${schema}.memberships VALUES ('member', 'active', 'role-a', now())`,
    );
    await db.query(
      `INSERT INTO ${schema}.role_permissions VALUES ('rp', 'role-a', '"watch"')`,
    );
  });

  afterEach(async () => {
    if (!db) return;
    try {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await db.close?.();
    }
  });

  it('backfills exact rows, retains tombstones and observes only authority changes', async () => {
    await apply();
    const dimensions = [membership, firstRole];
    const versions: (string | null)[] = [];
    const initial = await version(dimensions);
    uniqueVersion(initial, versions);
    expect(await version([firstRole, membership])).toBe(initial);
    expect(await version([])).toBeNull();
    expect(await version([firstRole, firstRole])).toBeNull();
    expect(
      await version([membership, { kind: 'role', id: 'missing' }]),
    ).toBeNull();
    expect(await version([membership, { kind: 'role', id: '' }])).toBeNull();
    expect(
      await version([{ kind: 'role', id: "role-a' OR TRUE --" }]),
    ).toBeNull();

    await db.query(
      `UPDATE ${schema}.memberships SET updated_at = now(), status = status`,
    );
    expect(await version(dimensions)).toBe(initial);
    await db.query(`UPDATE ${schema}.memberships SET status = 'suspended'`);
    uniqueVersion(await version(dimensions), versions);
    await db.query(`UPDATE ${schema}.memberships SET status = 'active'`);
    uniqueVersion(await version(dimensions), versions);
    await db.query(`UPDATE ${schema}.memberships SET role_id = 'role-b'`);
    uniqueVersion(await version(dimensions), versions);

    await db.query(`UPDATE ${schema}.memberships SET id = 'member-moved'`);
    expect(await version(dimensions)).toBeNull();
    const moved = { ...membership, id: 'member-moved' };
    uniqueVersion(await version([moved, secondRole]), versions);

    await db.query(`DELETE FROM ${schema}.memberships`);
    expect(await version([moved, secondRole])).toBeNull();
    await db.query(
      `INSERT INTO ${schema}.memberships VALUES ('member', 'active', 'role-a', now())`,
    );
    uniqueVersion(await version(dimensions), versions);

    await db.query(`DELETE FROM ${schema}.roles WHERE id = 'role-a'`);
    expect(await version(dimensions)).toBeNull();
    await db.query(
      `UPDATE ${schema}.role_permissions SET permission = '"edit"'`,
    );
    expect(await version(dimensions)).toBeNull();
    await db.query(`INSERT INTO ${schema}.roles VALUES ('role-a', 'active')`);
    uniqueVersion(await version(dimensions), versions);
    await expect(db.query(`TRUNCATE ${schema}.roles`)).rejects.toThrow(
      'OAuth authority sources must be removed with DELETE',
    );
    expect(await version(dimensions)).toBe(versions.at(-1));
  });

  it('tracks dependent insert, delete, and moves and rolls writes back with native changes', async () => {
    await apply();
    const a = await version([firstRole]);
    const b = await version([secondRole]);
    await db.query(`UPDATE ${schema}.role_permissions SET role_id = 'role-b'`);
    uniqueVersion(await version([firstRole]), [a]);
    uniqueVersion(await version([secondRole]), [b]);

    const afterMove = await version([secondRole]);
    await db.query(
      `UPDATE ${schema}.role_permissions SET permission = '"approve"'`,
    );
    const afterEdit = await version([secondRole]);
    uniqueVersion(afterEdit, [afterMove]);
    await db.query(`DELETE FROM ${schema}.role_permissions WHERE id = 'rp'`);
    const afterDelete = await version([secondRole]);
    uniqueVersion(afterDelete, [afterMove, afterEdit]);
    await db.query(
      `INSERT INTO ${schema}.role_permissions VALUES ('rp', 'role-b', '"approve"')`,
    );
    const restored = await version([secondRole]);
    uniqueVersion(restored, [afterMove, afterEdit, afterDelete]);

    let abortedVersion: string | null = null;
    await expect(
      transact(async (tx) => {
        await tx.query(
          `DELETE FROM ${schema}.role_permissions WHERE id = 'rp'`,
        );
        abortedVersion = await version([secondRole], tx);
        uniqueVersion(abortedVersion, [restored]);
        expect(
          await bumpPostgresOAuthAuthorityEpoch(tx, {
            schemaName,
            dimension: secondRole,
          }),
        ).toBe(true);
        uniqueVersion(await version([secondRole], tx), [
          restored,
          abortedVersion,
        ]);
        throw new Error('abort native authority change');
      }),
    ).rejects.toThrow('abort native authority change');
    expect(await version([secondRole])).toBe(restored);
    expect(
      (
        await db.query(
          `SELECT id FROM ${schema}.role_permissions WHERE id = 'rp'`,
        )
      ).rows,
    ).toHaveLength(1);

    expect(
      await bumpPostgresOAuthAuthorityEpoch(db, {
        schemaName,
        dimension: { kind: 'role', id: 'missing' },
      }),
    ).toBe(false);
    expect(
      await bumpPostgresOAuthAuthorityEpoch(db, {
        schemaName,
        dimension: secondRole,
      }),
    ).toBe(true);
    uniqueVersion(await version([secondRole]), [restored, abortedVersion]);
  });

  it.skipIf(!postgres)(
    'holds epoch locks through a caller-owned PostgreSQL transaction',
    async () => {
      await apply();
      const initial = await version([membership]);
      const { getDatabase } =
        await vi.importActual<typeof import('@happyvertical/sql')>(
          '@happyvertical/sql',
        );
      const writer = await getDatabase({
        type: 'postgres',
        url: process.env.DATABASE_URL,
        dbid: randomUUID(),
      } as never);
      try {
        if (!writer.transaction)
          throw new Error('Fixture requires transactions.');
        const update = `UPDATE ${schema}.memberships SET status = 'suspended'`;
        await transact(async (reader) => {
          expect(await version([membership], reader)).toBe(initial);
          await expect(
            writer.transaction?.(async (tx) => {
              await tx.query("SET LOCAL lock_timeout = '200ms'");
              await tx.query(update);
            }),
          ).rejects.toThrow('lock timeout');
          expect(await version([membership], reader)).toBe(initial);
        });
        await writer.query(update);
        uniqueVersion(await version([membership]), [initial]);
      } finally {
        await (writer as typeof db).close?.();
      }
    },
  );

  it('rejects unsafe or incomplete migration inputs and leaves no partial migration on DDL failure', async () => {
    const migration = (input: PostgresOAuthAuthorityEpochSource[]) =>
      buildPostgresOAuthAuthorityEpochMigration({ schemaName, sources: input });
    expect(() =>
      migration([{ ...sources[0], tableName: 'roles; DROP SCHEMA public' }]),
    ).toThrow('identifier');
    expect(() => migration([{ ...sources[0], kind: "role'--" }])).toThrow(
      'source',
    );
    expect(() => migration([sources[2]])).toThrow('no entity source');
    expect(() => migration([sources[0], sources[0]])).toThrow(
      'multiple entity sources',
    );

    const invalid = migration([
      sources[0],
      sources[1],
      { ...sources[2], watchedColumns: ['no_column'] },
    ]);
    await expect(apply(invalid)).rejects.toThrow('no_column');
    await apply();
    expect(await version([membership, firstRole])).toMatch(/^[a-f0-9]{64}$/);
  });
});
