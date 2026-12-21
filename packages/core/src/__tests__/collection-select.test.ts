import { randomUUID } from 'node:crypto';
import { existsSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SmrtCollection, type SmrtSelectedRow } from '../collection.js';
import {
  field,
  foreignKey,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '../index.js';
import { GlobalInterceptors } from '../interceptors.js';
import { getTestDatabase } from '../testing/database.js';

type Assert<T extends true> = T;
type Equal<Left, Right> =
  (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2
    ? true
    : false;

// Projection SQL is the subject of this cross-adapter fixture. Keep its keys
// text-shaped so native DuckDB UUID result decoding is not part of the lane.
@smrt({ idType: 'text' })
class ProjectionAccount extends SmrtObject {
  name: string = '';
}

class ProjectionAccountCollection extends SmrtCollection<ProjectionAccount> {
  static readonly _itemClass = ProjectionAccount;
}

@smrt({ idType: 'text' })
class ProjectionOpportunity extends SmrtObject {
  title: string = '';
  status: string = '';
  priority: number = 0;
  @field({ type: 'text' })
  date: string = '';

  @foreignKey('ProjectionAccount')
  accountId: string = '';
}

class ProjectionOpportunityCollection extends SmrtCollection<ProjectionOpportunity> {
  static readonly _itemClass = ProjectionOpportunity;
}

type ProjectionCoreRow = SmrtSelectedRow<
  ProjectionOpportunity,
  readonly ['id', 'slug', 'context', 'created_at', 'updated_at', '_meta_type']
>;
type _ProjectionCoreTypeChecks = [
  Assert<Equal<ProjectionCoreRow['id'], string | null | undefined>>,
  Assert<Equal<ProjectionCoreRow['slug'], string | null | undefined>>,
  Assert<Equal<ProjectionCoreRow['context'], string>>,
  Assert<Equal<ProjectionCoreRow['created_at'], Date | null | undefined>>,
  Assert<Equal<ProjectionCoreRow['updated_at'], Date | null | undefined>>,
  Assert<Equal<ProjectionCoreRow['_meta_type'], string>>,
];

@smrt()
class ProjectionSecret extends SmrtObject {
  label: string = '';

  @field({ type: 'text', sensitive: true })
  apiSecret: string = '';
}

class ProjectionSecretCollection extends SmrtCollection<ProjectionSecret> {
  static readonly _itemClass = ProjectionSecret;
}

@smrt()
class ProjectionRestricted extends SmrtObject {
  label: string = '';

  @field({ type: 'text', readPermission: 'projection.restricted.read' })
  internalNote: string = '';
}

class ProjectionRestrictedCollection extends SmrtCollection<ProjectionRestricted> {
  static readonly _itemClass = ProjectionRestricted;
}

@smrt()
class ProjectionExternalRecord extends SmrtObject {
  @field({ type: 'text', required: true, primaryKey: true })
  externalId: string = '';

  label: string = '';
}

class ProjectionExternalRecordCollection extends SmrtCollection<ProjectionExternalRecord> {
  static readonly _itemClass = ProjectionExternalRecord;
}

const adapterConfigs = [
  {
    name: 'SQLite',
    type: 'sqlite' as const,
    makeUrl: () => ':memory:',
    cleanup: async () => {},
  },
  {
    name: 'DuckDB',
    type: 'duckdb' as const,
    makeUrl: () => ':memory:',
    cleanup: async () => {},
  },
  {
    name: 'JSON (DuckDB)',
    type: 'json' as const,
    makeUrl: () =>
      join(tmpdir(), `test-collection-select-json-${randomUUID().slice(0, 8)}`),
    cleanup: async (url: string) => {
      if (existsSync(url)) {
        rmSync(url, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'SQLite (file)',
    type: 'sqlite' as const,
    makeUrl: () =>
      join(tmpdir(), `test-collection-select-${randomUUID().slice(0, 8)}.db`),
    cleanup: async (url: string) => {
      if (existsSync(url)) {
        unlinkSync(url);
      }
    },
  },
];

describe('SmrtCollection.list({ select })', () => {
  adapterConfigs.forEach((adapterConfig) => {
    describe(adapterConfig.name, () => {
      let db: DatabaseInterface;
      let dbUrl: string;
      let accounts: ProjectionAccountCollection;
      let opportunities: ProjectionOpportunityCollection;

      beforeEach(async () => {
        dbUrl = adapterConfig.makeUrl();
        db = await getTestDatabase({
          type: adapterConfig.type,
          url: dbUrl,
          classes: ['ProjectionAccount', 'ProjectionOpportunity'],
          // Projection behavior is the subject here. DuckDB cannot enforce
          // SMRT's generated ON UPDATE CASCADE FK action (#2413).
          omitForeignKeyConstraints:
            adapterConfig.type === 'duckdb' || adapterConfig.type === 'json',
        });
        accounts = await ProjectionAccountCollection.create({ db });
        opportunities = await ProjectionOpportunityCollection.create({ db });
      });

      afterEach(async () => {
        if (db && typeof db.close === 'function') {
          await db.close();
        }
        await adapterConfig.cleanup(dbUrl);
      });

      it('preserves declared date-named text in projections', async () => {
        const account = await accounts.create({ name: 'Text dates' });
        if (!account.id) throw new Error('Expected persisted account id');
        const record = await opportunities.create({
          title: 'Literal',
          accountId: account.id,
          date: 'Jan 15, 2026',
        });
        const [projected] = await opportunities.list({
          select: ['date', 'created_at'],
          where: { id: record.id },
        });
        expect(projected.date).toBe('Jan 15, 2026');
        expect(projected.created_at).toBeInstanceOf(Date);
      });

      async function seedOpportunities() {
        const account = await accounts.create({ name: 'Acme' });
        const otherAccount = await accounts.create({ name: 'Globex' });
        const accountId = account.id;
        const otherAccountId = otherAccount.id;
        if (!accountId || !otherAccountId) {
          throw new Error('Expected persisted account ids');
        }

        await opportunities.create({
          title: 'Low priority',
          status: 'open',
          priority: 10,
          accountId,
        });
        await opportunities.create({
          title: 'Closed priority',
          status: 'closed',
          priority: 40,
          accountId: otherAccountId,
        });
        await opportunities.create({
          title: 'High priority',
          status: 'open',
          priority: 30,
          accountId,
        });
        await opportunities.create({
          title: 'Medium priority',
          status: 'open',
          priority: 20,
          accountId: otherAccountId,
        });

        return { account, otherAccount };
      }

      it('returns selected SMRT field names without hydrating objects', async () => {
        const { account, otherAccount } = await seedOpportunities();
        const queries: string[] = [];
        const originalQuery = db.query.bind(db);
        db.query = (async (sql: string, ...params: unknown[]) => {
          queries.push(sql);
          return originalQuery(sql, ...params);
        }) as DatabaseInterface['query'];

        const rows = await opportunities.list({
          select: ['id', 'title', 'accountId'] as const,
          where: { status: 'open' },
          orderBy: 'priority DESC',
          offset: 1,
          limit: 2,
        });

        expect(rows).toHaveLength(2);
        expect(rows[0]).not.toBeInstanceOf(ProjectionOpportunity);
        expect(Object.keys(rows[0]).sort()).toEqual([
          'accountId',
          'id',
          'title',
        ]);
        expect(rows.map((row) => row.title)).toEqual([
          'Medium priority',
          'Low priority',
        ]);
        expect(rows.map((row) => row.accountId)).toEqual([
          otherAccount.id,
          account.id,
        ]);

        const projectionSql = queries.find((sql) =>
          sql.includes(`FROM ${opportunities.tableName}`),
        );
        // DuckDB reads the default id as VARCHAR: its native UUID would
        // otherwise surface as a lossy `{ hugeint }` (#4459).
        const idSql =
          adapterConfig.type === 'duckdb' || adapterConfig.type === 'json'
            ? 'CAST("id" AS VARCHAR)'
            : '"id"';
        expect(projectionSql).toContain(
          `SELECT ${idSql} AS "id", "title" AS "title", "account_id" AS "accountId"`,
        );
        expect(projectionSql).not.toContain('SELECT *');
      });

      it('preserves system-field projections after registry changes with an immutable cache', async () => {
        const row = await opportunities.create({ title: 'Identity retained' });
        Object.defineProperty(opportunities, '_cachedFields', {
          writable: false,
        });
        ObjectRegistry.invalidateInheritanceCache('ProjectionAccount');
        expect(
          await opportunities.list({
            select: ['id', 'title', 'slug', 'context'],
          }),
        ).toEqual([
          {
            id: row.id,
            title: 'Identity retained',
            slug: row.slug,
            context: row.context,
          },
        ]);
      });

      it('retains identity projections when a registered model has no declared fields', async () => {
        const row = await opportunities.create({ title: 'Only identity' });
        const declared = ObjectRegistry.getFields('ProjectionOpportunity');
        const saved = new Map(declared);
        try {
          declared.clear();
          ObjectRegistry.invalidateInheritanceCache('ProjectionOpportunity');
          expect(await opportunities.list({ select: ['id'] })).toEqual([
            { id: row.id },
          ]);
        } finally {
          for (const [name, field] of saved) declared.set(name, field);
          ObjectRegistry.invalidateInheritanceCache('ProjectionOpportunity');
        }
      });

      it('supports id-only page key rows', async () => {
        await seedOpportunities();

        const rows = await opportunities.list({
          select: ['id'] as const,
          where: { status: 'open' },
          orderBy: 'priority ASC',
          limit: 1,
        });

        expect(rows).toHaveLength(1);
        expect(Object.keys(rows[0])).toEqual(['id']);
        expect(rows[0].id).toEqual(expect.any(String));
        expect(rows[0]).not.toBeInstanceOf(ProjectionOpportunity);
      });

      it('still applies beforeList interceptors before projecting rows', async () => {
        await seedOpportunities();
        GlobalInterceptors.register({
          name: 'collection-select-test',
          beforeList(_className, options) {
            return {
              ...options,
              where: {
                ...options.where,
                status: 'closed',
              },
            };
          },
        });

        try {
          const rows = await opportunities.list({
            select: ['title'] as const,
            where: { status: 'open' },
          });

          expect(rows).toEqual([{ title: 'Closed priority' }]);
        } finally {
          GlobalInterceptors.unregister('collection-select-test');
        }
      });

      it('rejects unknown projection fields clearly', async () => {
        await expect(
          opportunities.list({
            select: ['missingField'] as any,
          }),
        ).rejects.toThrow("Invalid select field: 'missingField'");
      });

      it('rejects relationship eager loading on projection rows', async () => {
        await expect(
          opportunities.list({
            select: ['id'] as const,
            include: ['accountId'] as never,
          }),
        ).rejects.toThrow('cannot eager-load relationships');
      });
    });
  });

  describe('projection validation', () => {
    let db: DatabaseInterface;

    afterEach(async () => {
      if (db && typeof db.close === 'function') {
        await db.close();
      }
    });

    it('rejects sensitive fields before building projection SQL', async () => {
      db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: ['ProjectionSecret'],
      });
      const secrets = await ProjectionSecretCollection.create({ db });

      await expect(
        secrets.list({ select: ['apiSecret'] as const }),
      ).rejects.toThrow(/sensitive/i);
    });

    it('rejects readPermission-gated fields before building projection SQL', async () => {
      db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: ['ProjectionRestricted'],
      });
      const restricted = await ProjectionRestrictedCollection.create({ db });

      await expect(
        restricted.list({ select: ['internalNote'] as const }),
      ).rejects.toThrow(/readPermission 'projection\.restricted\.read'/);
    });

    it('rejects omitted synthetic core fields on custom-primary-key tables', async () => {
      db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: ['ProjectionExternalRecord'],
      });
      const records = await ProjectionExternalRecordCollection.create({ db });

      await expect(records.list({ select: ['id'] as const })).rejects.toThrow(
        "Invalid select field: 'id'",
      );

      await expect(
        records.list({ select: ['externalId'] as const }),
      ).resolves.toEqual([]);
    });
  });
});
