import { randomUUID } from 'node:crypto';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTestDatabase } from '../../testing/database.js';
import { MigrationTracker } from '../tracker.js';
import type { DatabaseInterface } from '../types.js';

describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('migration bootstrap on %s (#5895)', (engine) => {
  let db: DatabaseInterface;
  let tracker: MigrationTracker;
  beforeEach(async () => {
    db =
      engine === 'pglite'
        ? await getTestDatabase({
            type: 'pglite',
            classes: [],
            includeSystemTables: false,
          })
        : await getDatabase({
            type: engine,
            url: ':memory:',
            dbid: `bootstrap-${randomUUID()}`,
          });
    tracker = new MigrationTracker({
      db,
      engineHint: engine === 'pglite' ? 'postgres' : engine,
    });
  });
  afterEach(async () => {
    await db.close?.();
  });

  it('initializes idempotently and commits an atomic migration', async () => {
    await tracker.initialize();
    await tracker.initialize();
    const results = await tracker.applyAll(
      [
        {
          id: 'committed',
          description: 'committed',
          version: '1.0.0',
          up: ['CREATE TABLE bootstrap_committed (id TEXT PRIMARY KEY)'],
          down: [],
        },
      ],
      { atomic: true },
    );
    expect(results[0].success).toBe(true);
    await db.query('INSERT INTO bootstrap_committed VALUES (?)', 'saved');
    expect(
      (await db.query('SELECT * FROM bootstrap_committed')).rows,
    ).toHaveLength(1);
    expect((await tracker.getHistory()).length).toBe(1);
  });

  it('rolls back the complete failed batch without migration history', async () => {
    const results = await tracker.applyAll(
      [
        {
          id: 'failed',
          description: 'failed',
          version: '1.0.0',
          up: [
            'CREATE TABLE bootstrap_rolled_back (id TEXT PRIMARY KEY)',
            'INSERT INTO missing_bootstrap_table VALUES (1)',
          ],
          down: [],
        },
      ],
      { atomic: true },
    );
    expect(results[0].success).toBe(false);
    await expect(
      db.query('SELECT * FROM bootstrap_rolled_back'),
    ).rejects.toThrow();
    expect(await tracker.getHistory()).toEqual([]);
  });
});

it('keeps PostgreSQL timestamp compatibility validation after PGlite bootstrap', async () => {
  const db = await getTestDatabase({
    type: 'pglite',
    classes: [],
    includeSystemTables: false,
  });
  try {
    await db.query(
      'CREATE TABLE _smrt_legacy_timestamp (created_at TIMESTAMP WITHOUT TIME ZONE)',
    );
    const tracker = new MigrationTracker({ db, engineHint: 'postgres' });
    await expect(tracker.initialize()).rejects.toThrow(
      /Legacy SMRT system timestamps remain/,
    );
  } finally {
    await db.close?.();
  }
});
