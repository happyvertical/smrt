import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isTransactionHandle,
  NestedTransactionError,
  type TransactionHandle,
} from '@happyvertical/sql/query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertValidSqliteProfileId,
  openCapacitorSqlite,
  type SmrtSqlitePlugin,
} from '../sqlite.js';
import { nodeSqlitePlugin } from './helpers/node-sqlite.js';

describe('Capacitor SQLite bridge', () => {
  let directory: string;
  let plugin: SmrtSqlitePlugin;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'smrt-sqlite-'));
    plugin = nodeSqlitePlugin(directory);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('rejects unsafe and ambiguous identifiers before contacting native storage', async () => {
    const open = vi.spyOn(plugin, 'open');
    for (const profileId of [
      '../data',
      'a/b',
      'a\\b',
      'a\n',
      'a.b',
      '',
      'A',
      'a'.repeat(65),
    ]) {
      expect(() => assertValidSqliteProfileId(profileId)).toThrow(TypeError);
      await expect(openCapacitorSqlite({ plugin, profileId })).rejects.toThrow(
        TypeError,
      );
    }
    expect(open).not.toHaveBeenCalled();
    await expect(
      openCapacitorSqlite({ profileId: 'household' }),
    ).rejects.toThrow('Native SQLite is unavailable');
  });

  it('persists bound values through reopen and keeps profile files separate', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'first' });
    const data = Uint8Array.of(0, 191, 255);
    const label = "family's 🚀";
    try {
      await db.query(
        'CREATE TABLE items (id TEXT PRIMARY KEY, label TEXT, data BLOB, quantity REAL)',
      );
      expect(
        (
          await db.query('INSERT INTO items VALUES (?, ?, ?, ?)', [
            'item',
            label,
            data,
            1.25,
          ])
        ).rowCount,
      ).toBe(1);
    } finally {
      await db.close();
    }
    // Recreate the bridge as well as the adapter, so both reopen the on-disk file.
    const restartedPlugin = nodeSqlitePlugin(directory);
    const restarted = await openCapacitorSqlite({
      plugin: restartedPlugin,
      profileId: 'first',
    });
    const separate = await openCapacitorSqlite({
      plugin: restartedPlugin,
      profileId: 'second',
    });
    try {
      expect((await restarted.query('SELECT * FROM items')).rows).toEqual([
        { id: 'item', label, data, quantity: 1.25 },
      ]);
      expect(await separate.tableExists('items')).toBe(false);
    } finally {
      await restarted.close();
      await separate.close();
    }
  });

  it('exposes SDK CRUD with bound conditions and affected counts', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'crud' });
    try {
      await db.execute`CREATE TABLE items (id TEXT UNIQUE, value TEXT NOT NULL)`;
      expect(await db.insert('items', { id: 'a', value: 'first' })).toEqual({
        operation: 'insert',
        affected: 1,
      });
      expect(
        await db.update('items', { id: 'a' }, { value: 'updated' }),
      ).toEqual({ operation: 'update', affected: 1 });
      expect(await db.get('items', { id: 'a' })).toEqual({
        id: 'a',
        value: 'updated',
      });
      expect(
        await db.getOrInsert(
          'items',
          { id: 'b' },
          { id: 'b', value: 'second' },
        ),
      ).toEqual({ id: 'b', value: 'second' });
      await db.upsert('items', ['id'], { id: 'b', value: 'third' });
      await db.upsert('items', ['id'], { id: null, value: 'null-row' });
      await db.upsert('items', ['id'], { id: null, value: 'changed' });
      expect(await db.count('items')).toBe(3);
      expect(await db.list('items', { 'value contains': 'hang' })).toEqual([
        { id: null, value: 'changed' },
      ]);
      await expect(db.delete('items', {})).rejects.toThrow('requires a WHERE');
      expect(await db.delete('items', { id: 'a' })).toEqual({
        operation: 'delete',
        affected: 1,
      });
    } finally {
      await db.close();
    }
  });

  it('serializes root calls, marks the scoped executor, and expires it after commit', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'commit' });
    let tx: TransactionHandle | undefined;
    try {
      await db.query('CREATE TABLE items (id TEXT PRIMARY KEY)');
      tx = await db.beginTransaction();
      expect(isTransactionHandle(tx)).toBe(true);
      await tx.query("INSERT INTO items VALUES ('confirmed')");
      const query = vi.spyOn(plugin, 'query');
      const rootRead = db.query('SELECT * FROM items');
      const close = db.close();
      await expect(db.query('SELECT 1')).rejects.toThrow(
        'connection is closed',
      );
      await Promise.resolve();
      expect(query).not.toHaveBeenCalled();
      await tx.commit();
      expect(await rootRead).toEqual({
        rows: [{ id: 'confirmed' }],
        rowCount: 1,
      });
      await close;
      expect(tx.isActive()).toBe(false);
      await expect(tx.query('SELECT 1')).rejects.toThrow(
        'transaction is closed',
      );
    } finally {
      if (tx?.isActive()) await tx.rollback();
      await db.close();
    }
  });

  it('rejects nesting through the SDK contract without disturbing the transaction', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'nesting' });
    const begin = vi.spyOn(plugin, 'begin');
    const entered = vi.fn();
    try {
      await db.query('CREATE TABLE items (id TEXT PRIMARY KEY)');
      await db.transaction(async (tx) => {
        await tx.query("INSERT INTO items VALUES ('before')");
        await expect(tx.transaction?.(entered)).rejects.toBeInstanceOf(
          NestedTransactionError,
        );
        await expect(tx.beginTransaction?.()).rejects.toBeInstanceOf(
          NestedTransactionError,
        );
        await tx.query("INSERT INTO items VALUES ('after')");
      });
      expect(entered).not.toHaveBeenCalled();
      expect(begin).toHaveBeenCalledOnce();
      expect(await db.count('items')).toBe(2);
    } finally {
      await db.close();
    }
  });

  it('rolls back on SQL and binding errors even if the callback catches them', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'rollback' });
    try {
      await db.query('CREATE TABLE items (id TEXT PRIMARY KEY)');
      await expect(
        db.transaction(async (tx) => {
          expect(isTransactionHandle(tx)).toBe(true);
          await tx.query("INSERT INTO items VALUES ('dup')");
          await expect(
            tx.query("INSERT INTO items VALUES ('dup')"),
          ).rejects.toThrow();
        }),
      ).rejects.toThrow();
      expect(await db.count('items')).toBe(0);
      await expect(
        db.transaction(async (tx) => {
          await tx.query("INSERT INTO items VALUES ('bound')");
          await expect(
            tx.query('SELECT ?', Number.MAX_SAFE_INTEGER + 1),
          ).rejects.toThrow(RangeError);
        }),
      ).rejects.toThrow(RangeError);
      expect(await db.count('items')).toBe(0);
      await expect(
        db.transaction(async (tx) => {
          await tx.query('ALTER TABLE items ADD COLUMN added TEXT');
          await tx.query("INSERT INTO items VALUES ('migration', 'data')");
          throw new Error('migration failed');
        }),
      ).rejects.toThrow('migration failed');
      expect(
        (await db.query("PRAGMA table_info('items')")).rows.map(
          (row) => row.name,
        ),
      ).toEqual(['id']);
      expect(await db.count('items')).toBe(0);
    } finally {
      await db.close();
    }
  });

  it.each([
    false,
    true,
  ])('preserves SQLITE_FULL after native auto-rollback, with callback catch = %s', async (catchInCallback) => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'disk-full' });
    await db.query('CREATE TABLE items (id TEXT PRIMARY KEY)');
    await db.query("INSERT INTO items VALUES ('persistent')");
    const full = Object.assign(new Error('Insufficient space'), {
      code: 'SQLITE_FULL',
    });
    vi.spyOn(plugin, 'finish').mockRejectedValueOnce(
      new Error('cannot rollback - no transaction is active'),
    );
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO items VALUES ('unconfirmed')");
        vi.spyOn(plugin, 'query').mockRejectedValueOnce(full);
        const failingWrite = tx.query("INSERT INTO items VALUES ('full')");
        if (catchInCallback) await expect(failingWrite).rejects.toBe(full);
        else await failingWrite;
      }),
    ).rejects.toBe(full);
    await expect(db.query('SELECT 1')).rejects.toThrow('connection is closed');

    const reopened = await openCapacitorSqlite({
      plugin,
      profileId: 'disk-full',
    });
    try {
      expect((await reopened.query('SELECT * FROM items')).rows).toEqual([
        { id: 'persistent' },
      ]);
    } finally {
      await reopened.close();
    }
  });

  it('closes an ambiguous commit and keeps the existing data recoverable', async () => {
    const db = await openCapacitorSqlite({ plugin, profileId: 'recoverable' });
    await db.query('CREATE TABLE items (id TEXT PRIMARY KEY)');
    await db.query("INSERT INTO items VALUES ('persistent')");
    vi.spyOn(plugin, 'finish').mockRejectedValueOnce(
      new Error('storage I/O failed'),
    );
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO items VALUES ('unconfirmed')");
      }),
    ).rejects.toThrow('storage I/O failed');
    await expect(db.query('SELECT 1')).rejects.toThrow('connection is closed');

    const restarted = await openCapacitorSqlite({
      plugin,
      profileId: 'recoverable',
    });
    try {
      expect((await restarted.query('SELECT * FROM items')).rows).toEqual([
        { id: 'persistent' },
      ]);
    } finally {
      await restarted.close();
    }
  });
});
