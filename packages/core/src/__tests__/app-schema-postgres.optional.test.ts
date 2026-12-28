import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { describe, expect, it, vi } from 'vitest';
import { withTenant } from '../../../tenancy/src/context.js';
import {
  disableTenancy,
  enableTenancy,
} from '../../../tenancy/src/interceptor.js';
import { SmrtClass } from '../class.js';
import { createAppModelEditor } from '../cookbook/model-editor.js';
import { COOKBOOK_SCHEMA_URL } from '../cookbook/validate.js';
import { registerBuildSchema } from '../migrations/build-schema.js';
import { generateSchemaDiff } from '../migrations/differ.js';
import { readLastMigrateRecord } from '../migrations/migrate-record.js';
import { migrateSmrtSchemas } from '../migrations/orchestrate.js';
import { assertDatabaseMigratedForBuild } from '../migrations/startup-guard.js';
import { ObjectRegistry } from '../registry.js';
import { setRuntimeExposureGate } from '../runtime-exposure.js';
import { registerRuntimeModel } from '../runtime-model.js';
import { checkLiveSchemaParity } from '../schema/live-parity.js';
import { verifyPersistenceTable } from '../schema/table-verifier.js';
import { ensureSystemTables } from '../system/bootstrap.js';
import { snapshotObjectRegistryState } from '../test-utils.js';
import { getTestDatabase } from '../testing/database.js';
import { dropScratchDatabase } from './fixtures/postgres-scratch-database.js';

class BootstrapProbe extends SmrtClass {
  ready(): Promise<void> {
    return this.initializeCoreResources();
  }
}

const pgUrl =
  process.env.SMRT_TEST_POSTGRES_ADMIN_URL ??
  process.env.SMRT_TEST_POSTGRES_URL;
const pglite = process.env.SMRT_TEST_PGLITE === '1';
const APP = '@fixture/app-schema';
const SOURCE = '@fixture/schema-source';
const MODEL = `${SOURCE}:Customer`;
const TENANT = '44444444-4444-4444-8444-444444444444';
const TABLE = 'customers';
const PASSWORD = 'app-schema-fixture-password';

const connect = (url: string, dbid: string = randomUUID()) =>
  getDatabase({
    type: 'postgres',
    url,
    dbid,
    __smrtSkipVitestSchemaPreparation: true,
  } as Parameters<typeof getDatabase>[0]);

/** A disposable database with app roles that do not own the database or public schema. */
async function withDatabase(
  test: (
    open: (scope: 'public' | 'app_a' | 'app_b') => Promise<DatabaseInterface>,
  ) => Promise<void>,
): Promise<void> {
  const suffix = randomUUID().replaceAll('-', '');
  const database = `smrt_app_schema_${suffix}`;
  const roles = { app_a: `a_${suffix}`, app_b: `b_${suffix}` };
  const directory = pglite
    ? await mkdtemp(join(tmpdir(), 'smrt-app-schema-'))
    : undefined;
  const target = pglite ? undefined : new URL(pgUrl!);
  if (target) target.pathname = `/${database}`;
  const admin = pglite ? undefined : await connect(pgUrl!, database);
  let active: DatabaseInterface | undefined;
  const openPglite = () =>
    getTestDatabase({
      type: 'pglite',
      url: join(directory!, 'db'),
      classes: [],
      includeSystemTables: false,
    });
  const open = async (scope: 'public' | 'app_a' | 'app_b') => {
    await active?.close?.();
    active = undefined;
    if (pglite) {
      active = await openPglite();
      if (scope !== 'public') {
        await active.query(`SET ROLE ${roles[scope]}`);
        await active.query(`SET search_path TO ${scope}, public`);
      }
    } else {
      const url = new URL(target!);
      if (scope !== 'public') {
        url.username = roles[scope];
        url.password = PASSWORD;
      }
      active = await connect(url.toString());
    }
    expect(
      (await active.query('SELECT current_schema() AS schema')).rows[0].schema,
    ).toBe(scope);
    return active;
  };

  try {
    await admin?.query(`CREATE DATABASE ${database}`);
    const setup = await open('public');
    for (const scope of ['app_a', 'app_b'] as const) {
      const role = roles[scope];
      await (admin ?? setup).query(
        `CREATE ROLE ${role} LOGIN PASSWORD '${PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      );
      await setup.query(`CREATE SCHEMA ${scope} AUTHORIZATION ${role}`);
      if (admin)
        await admin.query(
          `ALTER ROLE ${role} IN DATABASE ${database} SET search_path TO ${scope}, public`,
        );
    }
    await setup.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await test(open);
  } finally {
    await active?.close?.();
    if (admin) {
      try {
        await dropScratchDatabase(admin, database);
        for (const role of Object.values(roles))
          await admin.query(`DROP ROLE IF EXISTS ${role}`);
      } finally {
        await admin.close?.();
      }
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

function registerCustomer(): void {
  registerRuntimeModel({
    name: 'Customer',
    packageName: SOURCE,
    fields: { name: { type: 'text' } },
    conflictColumns: ['name'],
  });
}

const migrate = (db: DatabaseInterface) =>
  migrateSmrtSchemas({
    db,
    packageName: APP,
    engineHint: 'postgres',
    postgresSafe: false,
    useConcurrentIndexes: false,
  });

const editor = (db: DatabaseInterface) =>
  createAppModelEditor({
    db,
    application: 'schema-fixture',
    tenantId: TENANT,
    packageName: APP,
    cookbook: {
      $schema: COOKBOOK_SCHEMA_URL,
      version: 1,
      recipes: [],
      features: [MODEL],
      policies: [],
    },
    catalog: {
      recipes: [],
      models: [
        {
          id: MODEL,
          packageId: 'schema-source',
          name: 'Customer',
          exposed: true,
          fields: [{ name: 'name' }],
        },
      ],
    },
    authorize: () => true,
  });

const recordId = 'd19e3019-325b-475f-923f-41ff9d087807';
const columns = async (db: DatabaseInterface) =>
  (
    await db.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
      [TABLE],
    )
  ).rows.map((row) => row.column_name);

describe.runIf(pglite || Boolean(pgUrl))(
  'PostgreSQL app schema migrations',
  () => {
    it('initializes system tables for each app handle sharing a database URL', async () => {
      await withDatabase(async (open) => {
        const db = await open('public');
        const sharedUrl = db.url;
        await new BootstrapProbe({ db }).ready();

        const assertAppBootstrap = async (app: DatabaseInterface) => {
          expect(app.url).toBe(sharedUrl);
          const check = () =>
            app.query(
              "SELECT to_regclass('app_a._smrt_changes') IS NOT NULL AS initialized",
            );
          expect((await check()).rows[0].initialized).toBe(false);
          await new BootstrapProbe({ db: app }).ready();
          expect((await check()).rows[0].initialized).toBe(true);
        };

        if (pglite) {
          await assertAppBootstrap(await open('app_a'));
        } else {
          assert(db.transaction);
          await db.transaction(async (app) => {
            await app.query('SET LOCAL search_path TO app_a, public');
            await assertAppBootstrap(app);
          });
        }
      });
    });

    it.runIf(!pglite)(
      'runs deferred compatibility outside caller transactions and retries a rolled-back pass',
      async () => {
        await withDatabase(async (open) => {
          const app = await open('app_a');
          await ensureSystemTables(app, 'postgres');
          await app.query('CREATE TABLE _smrt_jobs (status TEXT)');
          await app.query(`CREATE TABLE _smrt_job_events (
            job_id UUID, tenant_id UUID, type TEXT, created_at TIMESTAMP
          )`);

          const db = await open('public');
          assert(db.url);
          assert(db.transaction);
          const peer = await connect(db.url);
          try {
            assert(peer.transaction);
            await ensureSystemTables(db, 'postgres');
            await db.query('CREATE TABLE public._smrt_jobs (status TEXT)');
            // The absent type column makes the legacy pass fail after its first
            // index creation. The failed transaction must roll that index back.
            await db.query(`CREATE TABLE public._smrt_job_events (
            job_id UUID, tenant_id UUID, created_at TIMESTAMP
          )`);

            const indexExists = async (scope: string) =>
              (
                await db.query(
                  "SELECT to_regclass(format('%I.idx_smrt_job_events_tenant_id', $1::text)) IS NOT NULL AS present",
                  [scope],
                )
              ).rows[0].present;

            await Promise.all([
              db.transaction(async (tx) => {
                await new BootstrapProbe({ db: tx }).ready();
                await tx.query('SELECT 1');
              }),
              peer.transaction(async (tx) => {
                await new BootstrapProbe({ db: tx }).ready();
                await tx.query('SELECT 1');
              }),
              db.transaction(async (tx) => {
                await tx.query('SET LOCAL search_path TO app_a, public');
                await new BootstrapProbe({ db: tx }).ready();
                await tx.query('SELECT 1');
              }),
            ]);
            expect(await indexExists('public')).toBe(false);
            expect(await indexExists('app_a')).toBe(false);

            await new BootstrapProbe({ db }).ready();
            expect(await indexExists('public')).toBe(false);
            await db.query(
              'ALTER TABLE public._smrt_job_events ADD COLUMN type TEXT',
            );
            await Promise.all([
              new BootstrapProbe({ db }).ready(),
              new BootstrapProbe({ db: peer }).ready(),
            ]);
            expect(await indexExists('public')).toBe(true);
            expect(await indexExists('app_a')).toBe(false);

            const reopened = await open('app_a');
            await new BootstrapProbe({ db: reopened }).ready();
            expect(
              (
                await reopened.query(
                  "SELECT to_regclass('app_a.idx_smrt_job_events_tenant_id') IS NOT NULL AS present",
                )
              ).rows[0].present,
            ).toBe(true);
          } finally {
            await peer.close?.();
          }
        });
      },
    );

    it('adds a live field and reuses the stored schema and edit on restart', async () => {
      const restore = snapshotObjectRegistryState();
      try {
        ObjectRegistry.clear();
        globalThis.__smrtModelReadiness?.clear();
        registerCustomer();
        enableTenancy();
        await withDatabase(async (open) => {
          let db = await open('app_a');
          expect(
            (
              await db.query(
                "SELECT has_schema_privilege('public', 'CREATE') AS allowed",
              )
            ).rows[0].allowed,
          ).toBe(false);
          expect(await migrate(db)).toMatchObject({
            applied: true,
            refused: false,
          });
          const initial = await editor(db);
          const edited = await initial.apply(
            {
              type: 'add_field',
              model: MODEL,
              name: 'appNote',
              field: { type: 'text' },
            },
            {
              actor: 'owner',
              tenantId: TENANT,
              expectedRevision: 0,
              requestId: 'add-app-note',
            },
          );
          expect(edited.revision).toBe(1);
          const liveColumns = await columns(db);
          // On the old planner the edit reports success, but the column is absent.
          // Keep going so the same run also reproduces the duplicate-table restart.
          expect.soft(liveColumns).toContain('app_note');
          if (liveColumns.includes('app_note')) {
            await withTenant({ tenantId: TENANT }, async () => {
              const customers = await ObjectRegistry.getCollection(MODEL, {
                db,
              });
              await customers.create({
                id: recordId,
                name: 'Local customer',
                appNote: 'stored value',
              });
            });
          }
          const before = await readLastMigrateRecord(db, {
            engineHint: 'postgres',
          });
          expect(before.state).toBe('recorded');
          ObjectRegistry.clear();
          globalThis.__smrtModelReadiness?.clear();
          registerCustomer();
          db = await open('app_a');
          expect(await migrate(db)).toMatchObject({
            applied: false,
            refused: false,
            statements: [],
          });
          const reopened = await editor(db);
          expect(reopened.snapshot().revision).toBe(1);
          expect(
            (await db.query('SELECT name, app_note FROM customers')).rows,
          ).toEqual([{ name: 'Local customer', app_note: 'stored value' }]);
          expect(
            await readLastMigrateRecord(db, { engineHint: 'postgres' }),
          ).toEqual(before);
          const parity = await checkLiveSchemaParity({
            db,
            schemas: ObjectRegistry.getAllSchemasAsDefinitions(),
            includeSystemTables: false,
            engineHint: 'postgres',
          });
          expect(parity.findings).toEqual([]);
        });
      } finally {
        setRuntimeExposureGate(undefined);
        globalThis.__smrtModelReadiness?.clear();
        disableTenancy();
        restore();
      }
    });

    it('keeps same-named applications and migration state in their own schema', async () => {
      const restore = snapshotObjectRegistryState();
      try {
        ObjectRegistry.clear();
        registerCustomer();
        registerBuildSchema({ objects: {} });
        await withDatabase(async (open) => {
          if (!pglite) vi.stubEnv('NODE_ENV', 'production');
          let db = await open('public');
          expect(await migrate(db)).toMatchObject({
            applied: true,
            refused: false,
          });
          expect(await migrate(db)).toMatchObject({
            applied: false,
            refused: false,
            statements: [],
          });
          await db.query(
            `INSERT INTO customers (id, name, slug) VALUES ('${recordId}', 'Public customer', 'public')`,
          );
          await db.query(
            'GRANT SELECT ON customers, _smrt_migrate_runs, _smrt_migrations TO PUBLIC',
          );
          // The app role must never drop a legacy helper that belongs to public.
          await db.query(
            `CREATE FUNCTION public._smrt_append_change(text,text,text,text,timestamp without time zone)
           RETURNS bigint LANGUAGE sql AS 'SELECT 0::bigint'`,
          );
          const publicRecord = await readLastMigrateRecord(db, {
            engineHint: 'postgres',
          });
          await verifyPersistenceTable(db, TABLE, MODEL, 'postgres');
          if (!pglite) {
            assert(db.beginTransaction);
            const tx = await db.beginTransaction();
            try {
              await expect(tx.query('SELECT 1 / 0')).rejects.toThrow();
              await expect(
                verifyPersistenceTable(tx, TABLE, MODEL, 'postgres'),
              ).rejects.toMatchObject({ phase: 'ledger-read', code: '22012' });
            } finally {
              await tx.rollback();
            }
          }
          await db.query(
            'CREATE TABLE public.fallback_only (id UUID PRIMARY KEY)',
          );
          await db.query(
            'GRANT SELECT, REFERENCES ON public.fallback_only TO PUBLIC',
          );

          db = await open('app_b');
          expect(await migrate(db)).toMatchObject({
            applied: true,
            refused: false,
          });
          await db.query(
            `INSERT INTO customers (id, name, slug) VALUES ('${recordId}', 'Other customer', 'other')`,
          );
          await db.query('ALTER TABLE customers ADD COLUMN other_note TEXT');

          db = await open('app_a');
          expect(
            await readLastMigrateRecord(db, { engineHint: 'postgres' }),
          ).toEqual({ state: 'none' });
          if (!pglite) {
            await expect(
              assertDatabaseMigratedForBuild(db, { engineHint: 'postgres' }),
            ).rejects.toMatchObject({ code: 'DB_MIGRATION_REQUIRED' });
          }
          await expect(
            verifyPersistenceTable(db, TABLE, MODEL, 'postgres'),
          ).rejects.toThrow();
          const options = {
            db,
            engineHint: 'postgres',
            schemas: ObjectRegistry.getAllSchemasAsDefinitions(),
            includeSystemTables: false,
          };
          expect(
            (await checkLiveSchemaParity(options)).findings,
          ).toContainEqual(
            expect.objectContaining({ kind: 'missing_table', table: TABLE }),
          );
          const customers = options.schemas[TABLE];
          await expect(
            generateSchemaDiff(
              db,
              {
                [TABLE]: {
                  ...customers,
                  columns: {
                    ...customers.columns,
                    fallback_id: { type: 'UUID' },
                  },
                  foreignKeys: [
                    {
                      column: 'fallback_id',
                      referencesTable: 'fallback_only',
                      referencesColumn: 'id',
                    },
                  ],
                },
              },
              { engineHint: 'postgres' },
            ),
          ).rejects.toThrow(
            /fallback_only.*resolves outside the application schema/,
          );
          expect(await migrate(db)).toMatchObject({
            applied: true,
            refused: false,
          });
          expect((await db.query('SELECT name FROM customers')).rows).toEqual(
            [],
          );
          expect(await columns(db)).not.toContain('other_note');
          expect(await migrate(db)).toMatchObject({
            applied: false,
            refused: false,
            statements: [],
          });
          expect((await checkLiveSchemaParity(options)).findings).toEqual([]);
          await expect(
            assertDatabaseMigratedForBuild(db, { engineHint: 'postgres' }),
          ).resolves.toBeUndefined();
          if (!db.transaction)
            throw new Error('Expected a PostgreSQL transaction');
          await db.transaction(async (tx) => {
            await tx.query('CREATE TEMP TABLE customers (id TEXT)');
            await expect(
              generateSchemaDiff(tx, options.schemas, {
                engineHint: 'postgres',
              }),
            ).rejects.toThrow(/temporary table.*customers.*shadows/);
            await tx.query('DROP TABLE pg_temp.customers');
          });

          db = await open('app_b');
          expect((await db.query('SELECT name FROM customers')).rows).toEqual([
            { name: 'Other customer' },
          ]);
          expect(await columns(db)).toContain('other_note');
          db = await open('public');
          expect((await db.query('SELECT name FROM customers')).rows).toEqual([
            { name: 'Public customer' },
          ]);
          expect(await columns(db)).not.toContain('other_note');
          expect(
            await readLastMigrateRecord(db, { engineHint: 'postgres' }),
          ).toEqual(publicRecord);
          expect(
            (
              await db.query(
                "SELECT to_regprocedure('public._smrt_append_change(text,text,text,text,timestamp without time zone)') IS NOT NULL AS exists",
              )
            ).rows[0].exists,
          ).toBe(true);
        });
      } finally {
        vi.unstubAllEnvs();
        registerBuildSchema(undefined);
        restore();
      }
    });
  },
);
