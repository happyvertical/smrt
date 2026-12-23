/**
 * Replacing the application master key (#6464).
 *
 * The same scenarios run on SQLite always and on PostgreSQL when
 * `SMRT_TEST_POSTGRES_URL` is set. Every key is generated here, and no service
 * reads the AMK from a real environment variable.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateOpenAPISpec,
  MCPGenerator,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TenantKeyCollection } from '../collections/TenantKeyCollection.js';
import * as publicApi from '../index.js';
import {
  AmkReplacementError,
  replaceApplicationMasterKey,
} from '../maintenance/replaceApplicationMasterKey.js';
import { SecretService } from '../services/SecretService.js';

const postgresUrl = process.env.SMRT_TEST_POSTGRES_URL;
const UNSET_ENV = 'SMRT_TEST_AMK_NEVER_SET';
const TABLE_NAMES = ['tenant_encryption_keys', 'secrets', 'tenant_keys'];

interface Fixture {
  db: DatabaseInterface;
  postgres?: {
    schema: string;
    url: string;
    open(url: string): Promise<DatabaseInterface>;
  };
  /** A separate connection to the same database. */
  connect(): Promise<DatabaseInterface>;
  close(): Promise<void>;
}

async function sqliteFixture(): Promise<Fixture> {
  const path = join(tmpdir(), `smrt-amk-${randomUUID()}.db`);
  const db = await getTestDatabase({ type: 'sqlite', url: path });
  return {
    db,
    connect: async () => db,
    close: async () => {
      await db.close?.();
      for (const suffix of ['', '-wal', '-shm']) {
        rmSync(`${path}${suffix}`, { force: true });
      }
    },
  };
}

async function postgresFixture(): Promise<Fixture> {
  const url = postgresUrl as string;
  const schema = `amk_${randomUUID().replaceAll('-', '')}`;
  const handles: DatabaseInterface[] = [];
  const open = async (target: string) => {
    const handle = await getDatabase({
      type: 'postgres',
      url: target,
      dbid: `smrt-test-amk-${randomUUID()}`,
      __smrtSkipVitestSchemaPreparation: true,
    } as Parameters<typeof getDatabase>[0]);
    handles.push(handle);
    return handle;
  };
  const admin = await open(url);
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const separator = url.includes('?') ? '&' : '?';
  const scoped = `${url}${separator}options=-c%20search_path%3D${schema}`;
  const db = await getTestDatabase({
    db: await open(scoped),
    classes: ['Secret', 'TenantKey', 'SecretAuditLog'],
  });
  return {
    db,
    postgres: { schema, url: scoped, open },
    connect: () => open(scoped),
    close: async () => {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      for (const handle of handles) await handle.close?.();
    },
  };
}

/** A handle whose transaction queries pass through `intercept`. */
function intercepted(
  db: DatabaseInterface,
  intercept: (sql: string) => Promise<'run' | 'skip'>,
): DatabaseInterface {
  const override = (target: DatabaseInterface, key: string, value: unknown) =>
    new Proxy(target, {
      get(object, property) {
        if (property === key) return value;
        const member = Reflect.get(object, property);
        return typeof member === 'function' ? member.bind(object) : member;
      },
    });
  return override(db, 'transaction', (callback: any) =>
    (db.transaction as any).call(db, (tx: DatabaseInterface) =>
      callback(
        override(tx, 'query', async (sql: string, ...values: unknown[]) =>
          (await intercept(sql)) === 'skip'
            ? { rows: [], rowCount: 1 }
            : tx.query(sql, ...values),
        ),
      ),
    ),
  );
}

const newKey = () => randomBytes(32).toString('hex');

async function serviceFor(db: DatabaseInterface, key: string) {
  return SecretService.create({
    db,
    amkEnvVar: UNSET_ENV,
    masterKeyProvider: () => key,
  });
}

async function snapshot(db: DatabaseInterface): Promise<string> {
  const dump: unknown[] = [];
  for (const table of TABLE_NAMES) {
    const result = await db.query(`SELECT * FROM "${table}" ORDER BY id`);
    dump.push(result.rows);
  }
  return JSON.stringify(dump);
}

async function column(
  db: DatabaseInterface,
  table: string,
  name: string,
  tenantId: string,
  secretName: string,
): Promise<{ id: string; value: string }> {
  const result = await db.query(
    `SELECT id, ${name} AS value FROM "${table}" WHERE tenant_id = ? AND name = ?`,
    tenantId,
    secretName,
  );
  return result.rows[0] as { id: string; value: string };
}

function expectNoKeyMaterial(text: string, ...keys: string[]) {
  for (const key of keys) {
    expect(text).not.toContain(key);
    expect(text).not.toContain(Buffer.from(key, 'hex').toString('base64'));
  }
}

const backends: Array<[string, () => Promise<Fixture>, boolean]> = [
  ['SQLite', sqliteFixture, true],
  ['PostgreSQL', postgresFixture, Boolean(postgresUrl)],
];

for (const [backend, createFixture, enabled] of backends) {
  describe.skipIf(!enabled)(`replaceApplicationMasterKey (${backend})`, () => {
    let fixture: Fixture;
    let db: DatabaseInterface;
    let oldKey: string;
    let nextKey: string;
    let tenantA: string;
    let tenantB: string;
    const values = new Map<string, [string, string]>();

    beforeEach(async () => {
      enableTenancy();
      fixture = await createFixture();
      db = fixture.db;
      oldKey = newKey();
      nextKey = newKey();
      tenantA = randomUUID();
      tenantB = randomUUID();
      values.clear();

      const service = await serviceFor(db, oldKey);
      const store = async (tenantId: string, name: string) => {
        const value = `value-${randomUUID()}`;
        await service.storeForTenant(tenantId, name, value);
        values.set(`${tenantId}/${name}`, [tenantId, value]);
      };
      await store(tenantA, 'one');
      await store(tenantA, 'two');
      await withTenant({ tenantId: tenantA }, () => service.rotateKey());
      await store(tenantA, 'three'); // under the new data key; one and two stay under the retired one
      await store(tenantB, 'one');
      await withTenant({ tenantId: tenantB }, () => service.rotateKey());
      await db.query(
        `UPDATE "tenant_encryption_keys" SET status = 'compromised'
         WHERE tenant_id = ? AND status = 'retired'`,
        tenantB,
      );

      // SecretService does not fill the SMRT `tenant_keys` model table.
      const active = await db.query(
        `SELECT wrapped_key FROM "tenant_encryption_keys"
         WHERE tenant_id = ? AND status = 'active'`,
        tenantA,
      );
      const tenantKeys = await TenantKeyCollection.create({ db });
      for (const wrappedKey of [String(active.rows[0].wrapped_key), '']) {
        const row = await tenantKeys.create({
          tenantId: tenantA,
          wrappedKey,
          amkKeyId: 'smrt-amk-v1',
          status: wrappedKey ? 'active' : 'retired',
          slug: randomUUID(),
        });
        await row.save();
      }
    });

    afterEach(async () => {
      disableTenancy();
      await fixture.close();
    });

    async function expectAllRetrievable(key: string) {
      const service = await serviceFor(db, key);
      for (const [path, [tenantId, value]] of values) {
        const name = path.split('/')[1];
        const secret = await service.retrieveForTenant(tenantId, name);
        expect(secret.value).toBe(value);
      }
    }

    it('counts every table and tenant without writing by default', async () => {
      const before = await snapshot(db);
      const report = await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
      });

      expect(report.applied).toBe(false);
      expect(report.unopenable).toEqual([]);
      expect(report.tables.tenant_encryption_keys).toMatchObject({
        total: 4,
        openedByOldKey: 4,
        rewrite: 4,
      });
      expect(report.tables.secrets).toMatchObject({
        total: 4,
        openedByOldKey: 4,
        rewrite: 4,
        unmatched: 0,
      });
      expect(report.tables.tenant_keys).toMatchObject({
        total: 2,
        openedByOldKey: 1,
        empty: 1,
        rewrite: 1,
      });
      expect(report.tenants[tenantA].secrets.total).toBe(3);
      expect(report.tenants[tenantB].secrets.total).toBe(1);
      expect(report.tenants[tenantB].tenant_encryption_keys.total).toBe(2);
      expect(await snapshot(db)).toBe(before);
    });

    it('rewraps every tenant from inside one tenant context, reruns as a no-op and reverses', async () => {
      const report = await withTenant({ tenantId: tenantA }, () =>
        replaceApplicationMasterKey({
          db,
          oldKey,
          newKey: nextKey,
          apply: true,
        }),
      );
      expect(report.applied).toBe(true);
      expect(report.tables.secrets.rewrite).toBe(4);
      await expectAllRetrievable(nextKey);
      const stale = await serviceFor(db, oldKey);
      await expect(stale.retrieveForTenant(tenantB, 'one')).rejects.toThrow();

      const after = await snapshot(db);
      const again = await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        apply: true,
      });
      expect(again.tables.tenant_encryption_keys.rewrite).toBe(0);
      expect(again.tables.secrets).toMatchObject({
        openedByNewKey: 4,
        openedByOldKey: 0,
        rewrite: 0,
      });
      expect(again.tables.tenant_keys.rewrite).toBe(0);
      // The retrievals above only touched access tracking.
      expect(await snapshot(db)).toBe(after);

      await replaceApplicationMasterKey({
        db,
        oldKey: nextKey,
        newKey: oldKey,
        apply: true,
      });
      await expectAllRetrievable(oldKey);
    });

    it('supports rotateKey and reencryptAll afterwards', async () => {
      await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        apply: true,
      });
      const service = await serviceFor(db, nextKey);
      const result = await withTenant({ tenantId: tenantA }, async () => {
        await service.rotateKey();
        return service.reencryptAll();
      });
      expect(result).toEqual({ success: 3, failed: 0 });
      await expectAllRetrievable(nextKey);
    });

    it('writes nothing when the old key is wrong', async () => {
      const before = await snapshot(db);
      const wrong = newKey();
      const dry = await replaceApplicationMasterKey({
        db,
        oldKey: wrong,
        newKey: nextKey,
      });
      expect(dry.unopenable).toHaveLength(9);

      const error = await replaceApplicationMasterKey({
        db,
        oldKey: wrong,
        newKey: nextKey,
        apply: true,
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AmkReplacementError);
      expect((error as AmkReplacementError).report?.unopenable).toHaveLength(9);
      expectNoKeyMaterial(
        `${(error as Error).message} ${(error as Error).stack} ${JSON.stringify(error)}`,
        oldKey,
        wrong,
        nextKey,
      );
      expect(await snapshot(db)).toBe(before);
    });

    it('writes nothing when a single row opens with neither key', async () => {
      const row = await column(
        db,
        'secrets',
        'encrypted_value',
        tenantB,
        'one',
      );
      await db.query(
        'UPDATE "secrets" SET encrypted_value = ? WHERE id = ?',
        'not-an-envelope',
        row.id,
      );
      const before = await snapshot(db);
      await expect(
        replaceApplicationMasterKey({
          db,
          oldKey,
          newKey: nextKey,
          apply: true,
        }),
      ).rejects.toThrow('1 wrapped value(s) open with neither key');
      expect(await snapshot(db)).toBe(before);
    });

    it('rolls back every table when a write fails part-way', async () => {
      const before = await snapshot(db);
      let secretWrites = 0;
      const failing = intercepted(db, async (sql) => {
        if (sql.startsWith('UPDATE "secrets"') && ++secretWrites === 2) {
          throw new Error('injected write failure');
        }
        return 'run';
      });
      await expect(
        replaceApplicationMasterKey({
          db: failing,
          oldKey,
          newKey: nextKey,
          apply: true,
        }),
      ).rejects.toThrow('injected write failure');
      expect(secretWrites).toBe(2);
      expect(await snapshot(db)).toBe(before);
      await expectAllRetrievable(oldKey);
    });

    it('rolls back when a rewritten row does not verify', async () => {
      const before = await snapshot(db);
      const lossy = intercepted(db, async (sql) =>
        sql.startsWith('UPDATE "secrets"') ? 'skip' : 'run',
      );
      await expect(
        replaceApplicationMasterKey({
          db: lossy,
          oldKey,
          newKey: nextKey,
          apply: true,
        }),
      ).rejects.toThrow('Verification failed for secrets row');
      expect(await snapshot(db)).toBe(before);
    });

    it('repairs an envelope written with the old key after the commit', async () => {
      const stale = await column(
        db,
        'secrets',
        'encrypted_value',
        tenantA,
        'one',
      );
      await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        apply: true,
      });
      await db.query(
        'UPDATE "secrets" SET encrypted_value = ? WHERE id = ?',
        stale.value,
        stale.id,
      );

      const dry = await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
      });
      expect(dry.tables.secrets).toMatchObject({
        openedByOldKey: 1,
        openedByNewKey: 3,
        rewrite: 1,
        unmatched: 0,
      });
      await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        apply: true,
      });
      await expectAllRetrievable(nextKey);
    });

    it('records a new AMK key id on rows and envelopes when asked', async () => {
      const report = await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        newAmkKeyId: 'smrt-amk-v2',
        apply: true,
      });
      expect(report.applied).toBe(true);
      for (const table of ['tenant_encryption_keys', 'tenant_keys']) {
        const result = await db.query(
          `SELECT DISTINCT amk_key_id FROM "${table}" WHERE wrapped_key <> ''`,
        );
        expect(result.rows).toEqual([{ amk_key_id: 'smrt-amk-v2' }]);
      }
      const row = await column(
        db,
        'secrets',
        'encrypted_value',
        tenantA,
        'one',
      );
      expect(JSON.parse(row.value).amkKeyId).toBe('smrt-amk-v2');
      await expectAllRetrievable(nextKey);
    });

    it('counts tenant ids that are Object property names', async () => {
      const ids = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
      const source = await db.query(
        `SELECT wrapped_key FROM "tenant_encryption_keys" WHERE tenant_id = ?`,
        tenantA,
      );
      for (const id of ids) {
        await db.query(
          `INSERT INTO "tenant_encryption_keys"
             (id, tenant_id, wrapped_key, amk_key_id, created_at, updated_at)
           VALUES (?, ?, ?, 'smrt-amk-v1', ?, ?)`,
          randomUUID(),
          id,
          source.rows[0].wrapped_key,
          new Date().toISOString(),
          new Date().toISOString(),
        );
      }

      const report = await replaceApplicationMasterKey({
        db,
        oldKey,
        newKey: nextKey,
        apply: true,
      });
      expect(report.applied).toBe(true);
      for (const id of ids) {
        expect(Object.keys(report.tenants)).toContain(id);
        expect(report.tenants[id].tenant_encryption_keys).toMatchObject({
          total: 1,
          rewrite: 1,
        });
      }
      expect(JSON.stringify(report.tenants)).toContain('"__proto__":');
    });

    it('refuses unusable keys without repeating them', async () => {
      const short = oldKey.slice(0, 40);
      const error = await replaceApplicationMasterKey({
        db,
        oldKey: short,
        newKey: nextKey,
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AmkReplacementError);
      expect((error as Error).message).not.toContain(short);
      await expect(
        replaceApplicationMasterKey({ db, oldKey, newKey: oldKey }),
      ).rejects.toThrow('same key');
    });

    it('accepts raw key bytes and leaves the caller buffers alone', async () => {
      const oldBytes = Buffer.from(oldKey, 'hex');
      const newBytes = Buffer.from(nextKey, 'hex');
      await replaceApplicationMasterKey({
        db,
        oldKey: oldBytes,
        newKey: newBytes,
        apply: true,
      });
      expect(oldBytes.toString('hex')).toBe(oldKey);
      expect(newBytes.toString('hex')).toBe(nextKey);
      await expectAllRetrievable(nextKey);
    });

    describe.skipIf(backend !== 'PostgreSQL')(
      'tables a role cannot see',
      () => {
        async function expectRefused(
          handle: DatabaseInterface,
          reason: string,
          reader: DatabaseInterface = db,
        ) {
          const before = await snapshot(reader);
          for (const apply of [false, true]) {
            await expect(
              replaceApplicationMasterKey({
                db: handle,
                oldKey,
                newKey: nextKey,
                apply,
              }),
            ).rejects.toThrow(reason);
          }
          expect(await snapshot(reader)).toBe(before);
        }

        it('refuses when the role lacks privileges on an existing table', async (ctx) => {
          const adminUrl = process.env.SMRT_TEST_POSTGRES_ADMIN_URL;
          const { schema, url, open } = fixture.postgres as NonNullable<
            Fixture['postgres']
          >;
          const admin = await open(adminUrl ?? (postgresUrl as string));
          const can = await admin.query(
            `SELECT rolsuper OR rolcreaterole AS create_role
           FROM pg_roles WHERE rolname = current_user`,
          );
          if (!can.rows[0].create_role) ctx.skip();

          const role = `amk_role_${randomUUID().replaceAll('-', '')}`;
          const password = randomUUID();
          await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
          try {
            await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
            await admin.query(
              `GRANT SELECT, UPDATE ON "${schema}".secrets,
               "${schema}".tenant_encryption_keys TO ${role}`,
            );
            const restrictedUrl = new URL(url);
            restrictedUrl.username = role;
            restrictedUrl.password = password;
            const restricted = await open(restrictedUrl.toString());

            // The privilege-filtered lookup reports the table as absent.
            expect(await restricted.tableExists('tenant_keys')).toBe(false);
            await expectRefused(restricted, 'cannot process tenant_keys');

            await admin.query(
              `GRANT SELECT ON "${schema}".tenant_keys TO ${role}`,
            );
            await expectRefused(restricted, 'cannot process tenant_keys');

            await admin.query(
              `GRANT UPDATE ON "${schema}".tenant_keys TO ${role}`,
            );
            const report = await replaceApplicationMasterKey({
              db: restricted,
              oldKey,
              newKey: nextKey,
            });
            expect(report.tables.tenant_keys.total).toBe(2);

            // Without USAGE, name resolution skips the schema altogether.
            await admin.query(
              `REVOKE USAGE ON SCHEMA "${schema}" FROM ${role}`,
            );
            await expectRefused(restricted, 'cannot process');
            await restricted.close?.();
          } finally {
            await admin.query(`DROP OWNED BY ${role}`);
            await admin.query(`DROP ROLE ${role}`);
          }
        });

        async function inOtherSchema(
          run: (elsewhere: string) => Promise<void>,
        ) {
          const elsewhere = `${fixture.postgres?.schema}_other`;
          await db.query(`CREATE SCHEMA "${elsewhere}"`);
          try {
            await run(elsewhere);
          } finally {
            await db.query(`DROP SCHEMA "${elsewhere}" CASCADE`);
          }
        }

        /** A connection whose search_path is the given schemas, in order. */
        function onPath(...schemas: string[]) {
          const { url, open } = fixture.postgres as NonNullable<
            Fixture['postgres']
          >;
          const target = new URL(url);
          target.searchParams.set(
            'options',
            `-c search_path=${schemas.join(',')}`,
          );
          return open(target.toString().replaceAll('+', '%20'));
        }

        it('ignores a tenant_keys table in an unrelated schema', async () => {
          await inOtherSchema(async (elsewhere) => {
            await db.query(
              `CREATE TABLE "${elsewhere}".tenant_keys (id TEXT, note TEXT)`,
            );
            await db.query('DROP TABLE tenant_keys');
            for (const apply of [false, true]) {
              const report = await replaceApplicationMasterKey({
                db,
                oldKey,
                newKey: nextKey,
                apply,
              });
              expect(report.applied).toBe(apply);
              expect(report.tables.tenant_keys.total).toBe(0);
            }
          });
        });

        it('processes a tenant_keys table elsewhere on the path', async () => {
          await inOtherSchema(async (elsewhere) => {
            await db.query(`ALTER TABLE tenant_keys SET SCHEMA "${elsewhere}"`);
            const both = await onPath(
              fixture.postgres?.schema as string,
              elsewhere,
            );
            const report = await replaceApplicationMasterKey({
              db: both,
              oldKey,
              newKey: nextKey,
              apply: true,
            });
            expect(report.tables.tenant_keys.rewrite).toBe(1);
          });
        });

        it('refuses when an earlier schema hides the tenant_keys beside the key tables', async () => {
          await inOtherSchema(async (elsewhere) => {
            await db.query(
              `CREATE TABLE "${elsewhere}".tenant_keys (LIKE tenant_keys)`,
            );
            const shadowed = await onPath(
              elsewhere,
              fixture.postgres?.schema as string,
            );
            await expectRefused(shadowed, 'is hidden by one earlier');
          });
        });

        it('refuses a hidden tenant_keys in a "$user" schema on the path', async (ctx) => {
          const adminUrl = process.env.SMRT_TEST_POSTGRES_ADMIN_URL;
          const { schema, url, open } = fixture.postgres as NonNullable<
            Fixture['postgres']
          >;
          const admin = await open(adminUrl ?? (postgresUrl as string));
          const can = await admin.query(
            `SELECT rolsuper OR rolcreaterole AS create_role
           FROM pg_roles WHERE rolname = current_user`,
          );
          if (!can.rows[0].create_role) ctx.skip();

          const role = `amk_role_${randomUUID().replaceAll('-', '')}`;
          const password = randomUUID();
          await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
          try {
            // The role's own schema, without USAGE: current_schemas() omits it.
            await db.query(`CREATE SCHEMA ${role}`);
            await db.query(`ALTER TABLE tenant_keys SET SCHEMA ${role}`);
            await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
            await admin.query(
              `GRANT SELECT, UPDATE ON "${schema}".secrets,
               "${schema}".tenant_encryption_keys TO ${role}`,
            );
            const restrictedUrl = new URL(url);
            restrictedUrl.username = role;
            restrictedUrl.password = password;
            restrictedUrl.searchParams.set(
              'options',
              `-c search_path="$user",${schema}`,
            );
            const restricted = await open(
              restrictedUrl.toString().replaceAll('+', '%20'),
            );
            await expectRefused(
              restricted,
              'cannot process tenant_keys',
              await onPath(schema, role),
            );
            await restricted.close?.();
          } finally {
            await db.query(`DROP SCHEMA IF EXISTS ${role} CASCADE`);
            await admin.query(`DROP OWNED BY ${role}`);
            await admin.query(`DROP ROLE ${role}`);
          }
        });
      },
    );

    describe.skipIf(backend !== 'PostgreSQL')('concurrent writers', () => {
      it('waits for an uncommitted old-key write and rewraps it', async () => {
        const one = await column(
          db,
          'secrets',
          'encrypted_value',
          tenantA,
          'one',
        );
        const two = await column(
          db,
          'secrets',
          'encrypted_value',
          tenantA,
          'two',
        );
        const writer = await fixture.connect();
        let wrote!: () => void;
        let commit!: () => void;
        const written = new Promise<void>((resolve) => {
          wrote = resolve;
        });
        const release = new Promise<void>((resolve) => {
          commit = resolve;
        });
        const writing = (writer.transaction as any)(
          async (tx: DatabaseInterface) => {
            await tx.query(
              'UPDATE "secrets" SET encrypted_value = ? WHERE id = ?',
              two.value,
              one.id,
            );
            wrote();
            await release;
          },
        );
        await written;

        const rotating = replaceApplicationMasterKey({
          db,
          oldKey,
          newKey: nextKey,
          apply: true,
        });
        try {
          await expect
            .poll(
              async () => {
                const result = await writer.query(
                  `SELECT COUNT(*) AS waiting FROM pg_locks
                   WHERE NOT granted AND relation = 'secrets'::regclass`,
                );
                return Number(result.rows[0].waiting);
              },
              { timeout: 10_000 },
            )
            .toBe(1);
        } finally {
          commit();
          await writing;
        }
        await rotating;

        const expected = values.get(`${tenantA}/two`) as [string, string];
        values.set(`${tenantA}/one`, expected);
        await expectAllRetrievable(nextKey);
      });

      it('blocks writes while it runs', async () => {
        const writer = await fixture.connect();
        let blocked: unknown;
        const probing = intercepted(db, async (sql) => {
          if (sql.startsWith('UPDATE') && blocked === undefined) {
            blocked = await (writer.transaction as any)(
              async (tx: DatabaseInterface) => {
                await tx.query("SET LOCAL lock_timeout = '200ms'");
                await tx.query('UPDATE "secrets" SET name = name WHERE 1 = 0');
              },
            ).then(
              () => null,
              (error: unknown) => error,
            );
          }
          return 'run';
        });
        await replaceApplicationMasterKey({
          db: probing,
          oldKey,
          newKey: nextKey,
          apply: true,
        });
        expect(String((blocked as Error | null)?.message)).toMatch(/lock/i);
      });

      it('refuses a role whose rows row-level security would hide', async (ctx) => {
        const role = await db.query(
          `SELECT rolsuper OR rolbypassrls AS bypass
           FROM pg_roles WHERE rolname = current_user`,
        );
        if (role.rows[0].bypass) ctx.skip();
        await db.query('ALTER TABLE "secrets" ENABLE ROW LEVEL SECURITY');
        await db.query('ALTER TABLE "secrets" FORCE ROW LEVEL SECURITY');
        await expect(
          replaceApplicationMasterKey({ db, oldKey, newKey: nextKey }),
        ).rejects.toThrow('Row-level security applies to secrets');
      });
    });
  });
}

describe('replaceApplicationMasterKey exposure', () => {
  it('is a plain export that no generated surface knows about', async () => {
    expect(publicApi.replaceApplicationMasterKey).toBe(
      replaceApplicationMasterKey,
    );
    const operation = /replaceApplicationMasterKey|master[_-]?key|amk/i;

    // REST, MCP, CLI and agent tools are all generated from the registry. The
    // key-bearing models stay closed to REST and MCP, and read-only on CLI.
    for (const [name, cli] of [
      ['Secret', ['list']],
      ['TenantKey', ['list', 'get']],
      ['SecretAuditLog', ['list']],
    ] as const) {
      const registered = ObjectRegistry.getClassInPackage(
        '@happyvertical/smrt-secrets',
        name,
      ) as unknown as { config: Record<string, { include?: string[] }> };
      expect(registered, `${name} must be registered`).toBeTruthy();
      expect(registered.config.api.include).toEqual([]);
      expect(registered.config.mcp.include).toEqual([]);
      expect(registered.config.cli.include).toEqual(cli);
    }
    for (const qualified of ObjectRegistry.getQualifiedClassNames()) {
      expect([...ObjectRegistry.getMethods(qualified).keys()]).not.toContain(
        'replaceApplicationMasterKey',
      );
    }

    const tools = await new MCPGenerator().generateTools();
    expect(tools.filter((tool) => operation.test(tool.name))).toEqual([]);
    const paths = Object.keys(generateOpenAPISpec().paths);
    expect(paths.filter((path) => operation.test(path))).toEqual([]);

    for (const exported of Object.values(publicApi)) {
      if (typeof exported !== 'function' || !exported.prototype) continue;
      expect(Object.getOwnPropertyNames(exported.prototype)).not.toContain(
        'replaceApplicationMasterKey',
      );
    }
  });
});
