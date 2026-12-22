import { randomUUID } from 'node:crypto';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectRegistry } from '../../registry.js';
import { generateDDLForEngine } from '../../schema/ddl/index.js';
import type { SchemaDefinition } from '../../schema/types.js';
import { getTestDatabase } from '../../testing/database.js';
import {
  getPendingSchemaStatements,
  migrateSmrtSchemas,
} from '../orchestrate.js';
import { MigrationTracker } from '../tracker.js';

const pgUrl = process.env.SMRT_TEST_POSTGRES_URL;
const usePglite = process.env.SMRT_TEST_PGLITE === '1';

describe.skipIf(!pgUrl && !usePglite)(
  'new-table NULL-equal indexes (#6431)',
  () => {
    let db: DatabaseInterface;
    let table: string;
    let index: string;
    let otherSchema: string;
    let schema: SchemaDefinition;

    beforeEach(async () => {
      const prefix = `i6431_${randomUUID().slice(0, 8)}`;
      table = `${prefix}_records`;
      index = `${prefix}_identity_idx`;
      otherSchema = `${prefix}_shadow`;
      db = pgUrl
        ? await getDatabase({ type: 'postgres', url: pgUrl, cache: false })
        : await getTestDatabase({
            type: 'pglite',
            classes: [],
            includeSystemTables: false,
          });
      schema = {
        tableName: table,
        columns: {
          id: { type: 'UUID', primaryKey: true, notNull: true },
          slug: { type: 'TEXT', notNull: true },
          tenant_id: { type: 'UUID' },
        },
        indexes: [
          {
            name: index,
            columns: ['tenant_id', 'slug'],
            unique: true,
            nullsNotDistinct: true,
          },
        ],
        triggers: [],
        foreignKeys: [],
        dependencies: [],
        version: '1.0.0',
      };
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await db?.query(`DROP SCHEMA IF EXISTS "${otherSchema}" CASCADE`);
      await db?.query(`DROP TABLE IF EXISTS public."${table}"`);
      await db?.close?.();
    });

    const pending = () =>
      getPendingSchemaStatements(db, {
        engineHint: 'postgres',
        tables: [table],
      });

    const apply = (up: string[]) =>
      new MigrationTracker({ db, engineHint: 'postgres' }).applyAll(
        [{ id: table, description: table, version: '1.0.0', up, down: [] }],
        { atomic: true, postgresSafe: true },
      );

    function inspectIndex(qualifiedTable: string) {
      return db.query(
        `SELECT c.relname AS name, i.indisunique AS is_unique, i.indisvalid AS is_valid,
              current_setting('server_version_num')::integer >= 150000 AS supported,
              COALESCE((to_jsonb(i)->>'indnullsnotdistinct')::boolean, false) AS nulls_equal
        FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = to_regclass(?) AND c.relname = ?`,
        qualifiedTable,
        index,
      );
    }

    it('creates the catalog identity through ordinary migrate and repeats with no DDL', async () => {
      vi.spyOn(ObjectRegistry, 'getAllSchemasAsDefinitions').mockReturnValue({
        [table]: schema,
      });
      const options = {
        db,
        engineHint: 'postgres' as const,
        packageName: '@test/new-table',
        tables: [table],
      };
      const first = await migrateSmrtSchemas(options);
      expect(first).toMatchObject({ applied: true, refused: false });
      const [created] = (await inspectIndex(`public.${table}`)).rows;
      expect(created).toMatchObject({
        name: index,
        is_unique: true,
        is_valid: true,
        nulls_equal: created.supported,
      });
      if (created.supported) {
        await db.query(
          `INSERT INTO "${table}" (id, slug) VALUES ('00000000-0000-4000-8000-000000000001', 'same')`,
        );
        await expect(
          db.query(
            `INSERT INTO "${table}" (id, slug) VALUES ('00000000-0000-4000-8000-000000000002', 'same')`,
          ),
        ).rejects.toThrow();
      }
      expect(await migrateSmrtSchemas(options)).toMatchObject({
        applied: false,
        refused: false,
        statements: [],
      });
    });

    it('refuses a stale addition if the exact table already exists without its index', async () => {
      vi.spyOn(ObjectRegistry, 'getAllSchemasAsDefinitions').mockReturnValue({
        [table]: schema,
      });
      const absent = await pending();
      expect(absent.diff.added_tables.map((item) => item.tableName)).toEqual([
        table,
      ]);
      await db.query(
        `CREATE TABLE "${table}" (id uuid PRIMARY KEY, slug text NOT NULL, tenant_id uuid)`,
      );
      await db.query(
        `INSERT INTO "${table}" (id, slug) VALUES ('00000000-0000-4000-8000-000000000001', 'keep')`,
      );
      expect(await apply(absent.statements)).toEqual([
        expect.objectContaining({ success: false }),
      ]);
      const present = await pending();
      expect(present.diff.added_tables).toEqual([]);
      await expect(apply(present.statements)).rejects.toThrow(
        'retry without --postgres-safe',
      );
      expect((await inspectIndex(`public.${table}`)).rows).toEqual([]);
      expect((await db.query(`SELECT slug FROM "${table}"`)).rows).toEqual([
        { slug: 'keep' },
      ]);
    });

    it('qualifies the new relation against a shadow table and index in another schema', async () => {
      await db.query(`CREATE SCHEMA "${otherSchema}"`);
      await db.query(`CREATE TABLE public."${table}" (key text)`);
      await db.query(`CREATE INDEX "${index}" ON public."${table}" (key)`);
      const { createTable } = generateDDLForEngine(schema, 'postgres', {
        newTable: true,
      });
      expect(
        await apply([
          `SET LOCAL search_path = "${otherSchema}", public`,
          `CREATE TEMP TABLE "${table}" (key text) ON COMMIT DROP`,
          createTable,
        ]),
      ).toEqual([expect.objectContaining({ success: true })]);
      expect((await inspectIndex(`public.${table}`)).rows).toEqual([
        expect.objectContaining({
          name: index,
          is_unique: false,
          nulls_equal: false,
        }),
      ]);
      expect((await inspectIndex(`${otherSchema}.${table}`)).rows).toEqual([
        expect.objectContaining({ name: index, is_unique: true }),
      ]);
    });

    it('rolls back the new table on index collision or later regular-phase failure', async () => {
      const witness = `${table}_witness`;
      const { createTable } = generateDDLForEngine(schema, 'postgres', {
        newTable: true,
      });
      try {
        await db.query(`CREATE TABLE "${witness}" (id int)`);
        await db.query(`CREATE INDEX "${index}" ON "${witness}" (id)`);
        expect(await apply([createTable])).toEqual([
          expect.objectContaining({ success: false }),
        ]);
        expect((await inspectIndex(`public.${witness}`)).rows).toEqual([
          expect.objectContaining({ is_unique: false }),
        ]);
        await db.query(`DROP INDEX "${index}"`);
        expect(
          await apply([
            createTable,
            `ALTER TABLE "${table}" ADD COLUMN slug text`,
          ]),
        ).toEqual([expect.objectContaining({ success: false })]);
        expect(
          (
            await db.query(
              'SELECT to_regclass(?)::text AS relation',
              `public.${table}`,
            )
          ).rows,
        ).toEqual([{ relation: null }]);
        expect(await apply([createTable])).toEqual([
          expect.objectContaining({ success: true }),
        ]);
      } finally {
        await db.query(`DROP TABLE IF EXISTS "${witness}"`);
      }
    });

    it.skipIf(!pgUrl)(
      'refuses a table created by an overlapping transaction',
      async () => {
        const peer = await getDatabase({
          type: 'postgres',
          url: pgUrl,
          cache: false,
        });
        const { createTable } = generateDDLForEngine(schema, 'postgres', {
          newTable: true,
        });
        // Initialize tracker bookkeeping before the concurrent DDL so the observed
        // lock waiter is the application table's CREATE, not a tracker bootstrap.
        await new MigrationTracker({ db, engineHint: 'postgres' }).initialize();
        let attempt: ReturnType<typeof apply> | undefined;
        try {
          if (!peer.transaction)
            throw new Error('Expected a PostgreSQL transaction');
          await peer.transaction(async (tx) => {
            await tx.query(`CREATE TABLE "${table}" (id int)`);
            attempt = apply([createTable]);
            await vi.waitFor(
              async () => {
                // Activity snapshots persist across reads in this transaction.
                await tx.query('SELECT pg_stat_clear_snapshot()');
                const { rows } = await tx.query(
                  `SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid()
              AND wait_event_type = 'Lock' AND query LIKE ?
              AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`,
                  `%${table}%`,
                );
                expect(rows.length).toBeGreaterThan(0);
              },
              { timeout: 10000 },
            );
          });
          expect(await attempt).toEqual([
            expect.objectContaining({ success: false }),
          ]);
          expect((await inspectIndex(`public.${table}`)).rows).toEqual([]);
        } finally {
          await attempt?.catch(() => {});
          await peer.close?.();
        }
      },
    );
  },
);
