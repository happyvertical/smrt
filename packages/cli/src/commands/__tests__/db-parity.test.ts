/**
 * Live-schema parity surfaces (#2368): `db:status --parity` and `doctor --db`.
 *
 * Both run against a REAL SQLite database. The point of the check is that it
 * catches drift the manifest-oracle diff cannot see, so these tests assert
 * against a database whose `db:status` drift list is empty while the live
 * schema is still wrong.
 */

import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import {
  field,
  getSystemTableShapes,
  type LiveSchemaParityReport,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrtRegistry as smrt,
} from '@happyvertical/smrt-core';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireCommandHandler } from '../../__tests__/command-handler.js';

const { autoDiscoverAndLoadMock } = vi.hoisted(() => ({
  autoDiscoverAndLoadMock: vi.fn(),
}));

vi.mock('../../discovery/index.js', () => ({
  autoDiscoverAndLoad: autoDiscoverAndLoadMock,
}));

import {
  collectRegistryConflictTargets,
  formatParityReport,
  runLiveSchemaParity,
  selectFindings,
  summarizeParityReport,
} from '../db-parity.js';
import { dbStatusCommand } from '../db-status.js';
import * as runtime from '../runtime-check-command.js';
import { utilityCommands } from '../utilities.js';

const WIDGET_SCHEMA = {
  widgets: {
    tableName: 'widgets',
    columns: {
      id: { type: 'TEXT', primaryKey: true, referenceKind: 'id' },
      slug: { type: 'TEXT' },
      context: { type: 'TEXT' },
      tenant_id: { type: 'TEXT', referenceKind: 'tenantId' },
    },
    indexes: [],
    triggers: [],
    foreignKeys: [],
    dependencies: [],
    version: '1.0.0',
  },
};

function report(
  overrides: Partial<LiveSchemaParityReport> = {},
): LiveSchemaParityReport {
  return {
    engine: 'sqlite',
    tablesChecked: 1,
    tablesMissing: 0,
    systemTablesIncluded: true,
    indexIntrospection: 'full',
    findings: [],
    counts: { error: 0, warning: 0, info: 0 },
    ok: true,
    ...overrides,
  };
}

describe('formatParityReport', () => {
  it('renders a clean report', () => {
    expect(formatParityReport(report()).join('\n')).toContain(
      '✅ Live schema matches the expected shape',
    );
  });

  it('hides informational findings unless verbose', () => {
    const withInfo = report({
      counts: { error: 0, warning: 0, info: 1 },
      findings: [
        {
          kind: 'extra_table',
          severity: 'info',
          table: 'leftovers',
          origin: 'application',
          message: 'Live table `leftovers` is not covered.',
          recommendation: 'Confirm ownership.',
        },
      ],
    });

    const quiet = formatParityReport(withInfo).join('\n');
    expect(quiet).not.toContain('leftovers');
    expect(quiet).toContain('1 informational finding(s) hidden');

    const verbose = formatParityReport(withInfo, { verbose: true }).join('\n');
    expect(verbose).toContain('leftovers');
    expect(verbose).toContain('→ Confirm ownership.');
  });

  it('always shows rename_data_pending, unlike an ordinary info finding (#2911 final review F1)', () => {
    // rename_data_pending is always `info` severity (#2911: a suggestion
    // about data, not schema drift), but unlike a harmless undeclared
    // table/column note, its message and recommendation ARE the finding —
    // hiding them by default would make the check indistinguishable from
    // having been disabled. Only the OTHER info finding counts toward the
    // "hidden" tally.
    const withMixedInfo = report({
      counts: { error: 0, warning: 0, info: 2 },
      findings: [
        {
          kind: 'extra_table',
          severity: 'info',
          table: 'leftovers',
          origin: 'application',
          message: 'Live table `leftovers` is not covered.',
          recommendation: 'Confirm ownership.',
        },
        {
          kind: 'rename_data_pending',
          severity: 'info',
          table: 'tenants',
          target: 'hierarchy_path',
          origin: 'application',
          message:
            'Column `tenants.hierarchy_path` is declared but empty, while undeclared column `tenants.timezone` holds data of a compatible type.',
          recommendation:
            'Run `smrt db:diff` for the suggested backfill SQL, review it, then copy data from `timezone` into `hierarchy_path` and drop `timezone`.',
          details: { candidates: ['timezone'] },
        },
      ],
    });

    const quiet = formatParityReport(withMixedInfo).join('\n');
    expect(quiet).toContain('tenants.hierarchy_path');
    expect(quiet).toContain('→ Run `smrt db:diff`');
    expect(quiet).not.toContain('leftovers');
    // Only the non-rename info finding is counted as hidden.
    expect(quiet).toContain('1 informational finding(s) hidden');
  });

  it('says so when index metadata could not be read', () => {
    expect(
      formatParityReport(report({ indexIntrospection: 'unavailable' })).join(
        '\n',
      ),
    ).toContain('Index metadata is not readable');
  });

  it('orders findings by table then target and summarizes counts', () => {
    const messy = report({
      ok: false,
      counts: { error: 2, warning: 0, info: 0 },
      findings: [
        {
          kind: 'missing_column',
          severity: 'error',
          table: 'zebras',
          target: 'stripes',
          origin: 'application',
          message: 'zebras.stripes',
          recommendation: 'migrate',
        },
        {
          kind: 'missing_column',
          severity: 'error',
          table: 'apples',
          target: 'core',
          origin: 'application',
          message: 'apples.core',
          recommendation: 'migrate',
        },
      ],
    });

    expect(
      selectFindings(messy, 'error').map((finding) => finding.table),
    ).toEqual(['apples', 'zebras']);
    expect(summarizeParityReport(messy)).toBe(
      '2 error(s), 0 warning(s), 0 informational',
    );
  });
});

describe('collectRegistryConflictTargets', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps registered object classes onto their table conflict target, excluding collections', () => {
    vi.spyOn(ObjectRegistry, 'getQualifiedClassNames').mockReturnValue([
      '@app:Widget',
      '@app:Gadget',
      '@app:WidgetCollection',
    ]);
    vi.spyOn(ObjectRegistry, 'getTableName').mockImplementation((name) =>
      name === '@app:Widget' || name === '@app:WidgetCollection'
        ? 'widgets'
        : 'gadgets',
    );
    vi.spyOn(ObjectRegistry, 'getConflictColumns').mockImplementation((name) =>
      name === '@app:Widget' || name === '@app:WidgetCollection'
        ? ['slug', 'context']
        : ['tenant_id', 'code'],
    );
    vi.spyOn(ObjectRegistry, 'getClass').mockImplementation((name) =>
      name === '@app:WidgetCollection'
        ? ({ extends: 'SmrtCollection' } as never)
        : ({ extends: 'SmrtObject' } as never),
    );

    expect(collectRegistryConflictTargets()).toEqual({
      widgets: [{ columns: ['slug', 'context'], source: '@app:Widget' }],
      gadgets: [{ columns: ['tenant_id', 'code'], source: '@app:Gadget' }],
    });
  });

  it('skips classes with no table or no conflict columns', () => {
    vi.spyOn(ObjectRegistry, 'getQualifiedClassNames').mockReturnValue([
      '@app:Abstract',
      '@app:Empty',
    ]);
    vi.spyOn(ObjectRegistry, 'getTableName').mockImplementation((name) =>
      name === '@app:Abstract' ? undefined : 'empties',
    );
    vi.spyOn(ObjectRegistry, 'getConflictColumns').mockReturnValue([]);

    expect(collectRegistryConflictTargets()).toEqual({});
  });

  it('uses real registration to retain custom, tenant, and STI object targets while excluding collections', () => {
    ObjectRegistry.clear();
    try {
      @smrt({
        tableName: 'issue_2762_custom_records',
        conflictColumns: ['external_key'],
      })
      class Issue2762CustomRecord extends SmrtObject {
        @field({ type: 'text', required: true })
        externalKey: string = '';
      }

      @smrt({
        tableName: 'issue_2762_tenant_records',
        tenantScoped: { mode: 'optional' },
      })
      class Issue2762TenantRecord extends SmrtObject {
        @field({ type: 'text', required: true })
        // @ts-expect-error Intentionally shadow the base accessor to test registration of a declared slug field.
        slug: string = '';
      }

      @smrt({ tableName: 'issue_2762_events', tableStrategy: 'sti' })
      class Issue2762Event extends SmrtObject {
        @field({ type: 'text', required: true })
        // @ts-expect-error Intentionally shadow the base accessor to test registration of a declared slug field.
        slug: string = '';
      }

      @smrt()
      class Issue2762Meeting extends Issue2762Event {}

      @smrt()
      class Issue2762CustomRecordCollection extends SmrtCollection<Issue2762CustomRecord> {
        static readonly _itemClass = Issue2762CustomRecord;
      }

      @smrt()
      class Issue2762TenantRecordCollection extends SmrtCollection<Issue2762TenantRecord> {
        static readonly _itemClass = Issue2762TenantRecord;
      }

      @smrt()
      class Issue2762MeetingCollection extends SmrtCollection<Issue2762Meeting> {
        static readonly _itemClass = Issue2762Meeting;
      }

      const targets = collectRegistryConflictTargets();
      for (const objectClass of [
        Issue2762CustomRecord,
        Issue2762TenantRecord,
        Issue2762Meeting,
      ]) {
        const name = objectClass.name;
        const source = ObjectRegistry.getClass(name)?.qualifiedName ?? name;
        const tableName = ObjectRegistry.getTableName(name);
        expect(tableName).toBeDefined();
        expect(targets[tableName as string]).toContainEqual({
          columns: ObjectRegistry.getConflictColumns(source),
          source,
        });
      }

      for (const collectionClass of [
        Issue2762CustomRecordCollection,
        Issue2762TenantRecordCollection,
        Issue2762MeetingCollection,
      ]) {
        const name = collectionClass.name;
        const source = ObjectRegistry.getClass(name)?.qualifiedName ?? name;
        const tableName = ObjectRegistry.getTableName(name);
        // A collection's own slot may name no planned table at all (its item
        // keeps an explicit tableName, #3098); either way it contributes none.
        expect(targets[tableName as string] ?? []).not.toContainEqual({
          columns: ObjectRegistry.getConflictColumns(source),
          source,
        });
      }
    } finally {
      ObjectRegistry.clear();
    }
  });
});

describe('live parity against a real SQLite database', () => {
  let dbUrl: string;
  let getSchemasSpy: ReturnType<typeof vi.spyOn>;

  async function withDatabase(
    run: (db: Awaited<ReturnType<typeof getDatabase>>) => Promise<void>,
  ): Promise<void> {
    const db = await getDatabase({ type: 'sqlite', url: dbUrl });
    try {
      await run(db);
    } finally {
      await db.close?.();
    }
  }

  async function createSystemTables(): Promise<void> {
    await withDatabase(async (db) => {
      for (const shape of getSystemTableShapes('sqlite').values()) {
        const primaryKey = shape.columns
          .filter((column) => column.primaryKey)
          .map((column) => column.name);
        const compositeKey = primaryKey.length > 1;
        const columns = shape.columns
          .map(
            (column) =>
              `${column.name} ${column.type}${column.primaryKey && !compositeKey ? ' PRIMARY KEY' : ''}${
                column.notNull ? ' NOT NULL' : ''
              }${column.unique ? ' UNIQUE' : ''}`,
          )
          .concat(
            shape.uniqueConstraints.map(
              (columnSet) => `UNIQUE(${columnSet.join(', ')})`,
            ),
          );
        if (compositeKey)
          columns.push(`PRIMARY KEY (${primaryKey.join(', ')})`);
        await db.query(
          `CREATE TABLE ${shape.tableName} (${columns.join(', ')})`,
        );
        for (const index of shape.indexes) {
          await db.query(
            `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${index.name} ON ${shape.tableName}(${index.columns.join(', ')})${
              index.where ? ` WHERE ${index.where}` : ''
            }`,
          );
        }
      }
    });
  }

  beforeEach(() => {
    process.exitCode = undefined;
    dbUrl = join(
      tmpdir(),
      `parity-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    clearCache();
    setConfig({
      packages: { cli: { database: { type: 'sqlite', url: dbUrl } } },
    } as never);
    autoDiscoverAndLoadMock.mockResolvedValue({
      discovered: [],
      totalObjects: 0,
    });
    getSchemasSpy = vi.spyOn(ObjectRegistry, 'getAllSchemasAsDefinitions');
    getSchemasSpy.mockReturnValue(WIDGET_SCHEMA as never);
    vi.spyOn(ObjectRegistry, 'getQualifiedClassNames').mockReturnValue([
      '@app:Widget',
    ]);
    vi.spyOn(ObjectRegistry, 'getTableName').mockReturnValue('widgets');
    vi.spyOn(ObjectRegistry, 'getConflictColumns').mockReturnValue([
      'slug',
      'context',
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearCache();
    process.exitCode = undefined;
    rmSync(dbUrl, { force: true });
  });

  it('reports drift that the manifest diff calls "in sync"', async () => {
    await withDatabase(async (db) => {
      await db.query(
        'CREATE TABLE widgets (id TEXT PRIMARY KEY, slug TEXT, context TEXT, tenant_id TEXT)',
      );
      await db.query(
        'CREATE INDEX widgets_slug_context_idx ON widgets(slug, context)',
      );
    });
    await createSystemTables();

    const { report: parity, error } = await runLiveSchemaParity();

    expect(error).toBeNull();
    // The manifest declares no indexes at all, so the differ sees nothing.
    // The parity policy still sees a non-unique conflict target and an
    // unindexed tenant column.
    expect(
      selectFindings(parity as LiveSchemaParityReport, 'error').map(
        (finding) => finding.kind,
      ),
    ).toContain('conflict_target_not_unique');
    expect(
      selectFindings(parity as LiveSchemaParityReport, 'warning').map(
        (finding) => finding.target,
      ),
    ).toContain('tenant_id');
    expect(parity?.systemTablesIncluded).toBe(true);
  });

  it('finds no system table missing after a fresh db:migrate (#3297)', async () => {
    autoDiscoverAndLoadMock.mockResolvedValue({
      discovered: [
        {
          path: '/tmp/parity-3297/.smrt/manifest.json',
          source: 'project',
          objectCount: 1,
        },
      ],
      totalObjects: 1,
    });
    const lines: string[] = [];
    const capture = (...args: unknown[]) => lines.push(args.join(' '));
    const spies = (['log', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(capture),
    );
    try {
      await requireCommandHandler(utilityCommands['db:migrate'])([], {});
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(process.exitCode ?? 0, lines.join('\n')).toBe(0);
    const { report: parity, error } = await runLiveSchemaParity();
    expect(error).toBeNull();
    const systemTables = [...getSystemTableShapes('sqlite').keys()];
    expect(
      (parity as LiveSchemaParityReport).findings
        .filter(
          (finding) =>
            finding.kind === 'missing_table' &&
            systemTables.includes(finding.table),
        )
        .map((finding) => finding.table),
    ).toEqual([]);
  });

  it('fails closed when no persistent database is configured', async () => {
    clearCache();
    setConfig({
      packages: { cli: { database: { type: 'sqlite', url: ':memory:' } } },
    } as never);

    const outcome = await runLiveSchemaParity();

    expect(outcome.report).toBeNull();
    expect(outcome.error).toContain('No persistent database is configured');
  });

  it('db:status --parity prints findings and exits non-zero', async () => {
    await withDatabase(async (db) => {
      await db.query('CREATE TABLE widgets (id TEXT PRIMARY KEY, slug TEXT)');
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await requireCommandHandler(dbStatusCommand)([], {
      parity: true,
      verbose: true,
    });
    const output = logSpy.mock.calls.flat().join('\n');

    expect(output).toContain('Live Schema Parity');
    expect(output).toContain('_smrt_changes');
    expect(output).toContain('widgets.context');
    expect(process.exitCode).toBe(1);
  });

  it('db:status --json carries the parity report', async () => {
    // A reference-lead index (tenant_id) is no longer silently exempted from
    // `extra_index` (#2751): declare it so this "clean" fixture stays clean
    // under the new policy, matching the live-parity.test.ts repair.
    getSchemasSpy.mockReturnValue({
      widgets: {
        ...WIDGET_SCHEMA.widgets,
        indexes: [{ name: 'widgets_tenant_id_idx', columns: ['tenant_id'] }],
      },
    } as never);

    await withDatabase(async (db) => {
      await db.query(
        'CREATE TABLE widgets (id TEXT PRIMARY KEY, slug TEXT, context TEXT, tenant_id TEXT)',
      );
      await db.query(
        'CREATE UNIQUE INDEX widgets_slug_context_idx ON widgets(slug, context)',
      );
      await db.query(
        'CREATE INDEX widgets_tenant_id_idx ON widgets(tenant_id)',
      );
    });
    await createSystemTables();

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await requireCommandHandler(dbStatusCommand)([], {
      json: true,
      parity: true,
    });
    const payload = JSON.parse(logSpy.mock.calls.flat().join('\n'));

    expect(payload.parity.ok).toBe(true);
    expect(payload.parity.findings).toEqual([]);
    expect(payload.parityError).toBeNull();
  });

  it('db:status without --parity leaves the parity block empty', async () => {
    await withDatabase(async (db) => {
      await db.query('CREATE TABLE widgets (id TEXT PRIMARY KEY, slug TEXT)');
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await requireCommandHandler(dbStatusCommand)([], { json: true });
    const payload = JSON.parse(logSpy.mock.calls.flat().join('\n'));

    expect(payload.parity).toBeNull();
    expect(payload.parityError).toBeNull();
  });

  describe('doctor --db', () => {
    const tempDirs: string[] = [];
    const originalCwd = process.cwd();

    afterEach(async () => {
      process.chdir(originalCwd);
      for (const dir of tempDirs.splice(0)) {
        await rm(dir, { recursive: true, force: true });
      }
    });

    async function enterProject(): Promise<void> {
      const projectDir = await mkdtemp(
        resolve(originalCwd, '.tmp-smrt-doctor-db-'),
      );
      tempDirs.push(projectDir);
      await writeFile(
        resolve(projectDir, 'package.json'),
        JSON.stringify({
          name: 'parity-fixture',
          private: true,
          dependencies: { '@happyvertical/smrt-core': '0.0.0-test' },
        }),
      );
      process.chdir(projectDir);
    }

    it('reports live-schema errors as doctor issues', async () => {
      await withDatabase(async (db) => {
        await db.query('CREATE TABLE widgets (id TEXT PRIMARY KEY, slug TEXT)');
      });
      await enterProject();

      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((
        code?: string | number | null,
      ) => {
        throw new Error(`exit:${code ?? ''}`);
      }) as typeof process.exit);

      await expect(
        requireCommandHandler(utilityCommands.doctor)([], { db: true }),
      ).rejects.toThrow('exit:1');

      const output = logSpy.mock.calls.flat().join('\n');
      expect(output).toContain('Live Database Parity');
      expect(output).toContain('live schema: _smrt_contexts (missing_table)');

      exitSpy.mockRestore();
    });

    it('keeps runtime-only tables out of parity and the migration preview (#6650)', async () => {
      await createSystemTables();
      await enterProject();
      // A transitive dependency registers additional models during hydration.
      const hydrate = vi
        .spyOn(runtime, 'runRuntimeCheckSafely')
        .mockImplementationOnce(async (projectRoot) => {
          getSchemasSpy.mockReturnValue({
            ...WIDGET_SCHEMA,
            optional_widgets: {
              ...WIDGET_SCHEMA.widgets,
              tableName: 'optional_widgets',
            },
          } as never);
          return { projectRoot, discoveredManifestCount: 1, findings: [] };
        });
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error(`exit:${code}`);
      });

      await expect(
        requireCommandHandler(utilityCommands.doctor)([], { db: true }),
      ).rejects.toThrow('exit:1');

      expect(hydrate).toHaveBeenCalledOnce();
      const output = log.mock.calls.flat().join('\n');
      expect(output).toContain('live schema: widgets (missing_table)');
      expect(output).toMatch(/Tables to create:\s+widgets\b/);
      expect(output).not.toContain('optional_widgets');
    });

    it('does not open a database when --db is absent', async () => {
      await enterProject();

      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((
        code?: string | number | null,
      ) => {
        throw new Error(`exit:${code ?? ''}`);
      }) as typeof process.exit);

      await requireCommandHandler(utilityCommands.doctor)([], {}).catch(
        () => undefined,
      );

      expect(logSpy.mock.calls.flat().join('\n')).not.toContain(
        'Live Database Parity',
      );

      exitSpy.mockRestore();
    });
  });
});
