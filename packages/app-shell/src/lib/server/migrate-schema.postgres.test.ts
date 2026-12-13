// `smrt-app-shell migrate-schema` (#5767): the complete hosted schema from the
// shell's own build, on an empty PostgreSQL database (an in-process PGlite, and
// the real server when SMRT_TEST_POSTGRES_URL is set: CI's "Registered
// PostgreSQL Suites" lane). Part of `test:postgres`.
//
// The build's stamp (`.smrt/build-schema.js`) and registration
// (`smrt-register.ts`) are what the built server bundle loads, so this runs the
// command against the real build, then proves the startup check's comparison
// holds on what it wrote.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  ObjectRegistry,
  readLastMigrateRecord,
  registerBuildSchema,
  registeredBuildSchema,
} from '@happyvertical/smrt-core';
import {
  BackfillTracker,
  MigrationRefusedError,
} from '@happyvertical/smrt-core/migrations';
import { PROFILE_EMAIL_KEY_BACKFILL_NAME } from '@happyvertical/smrt-profiles';
import type { getDatabase as GetDatabase } from '@happyvertical/sql';
import { importPGlite } from '@happyvertical/sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pkg from '../../../package.json' with { type: 'json' };
import {
  MIGRATE_SCHEMA_COMMAND,
  migrateShellSchema,
  runMigrateSchemaCommand,
} from './migrate-schema.ts';

/** smrt-users' marker name (not exported; `backfillUserEmailKeys.ts`). */
const USER_EMAIL_KEY_BACKFILL_NAME =
  '@happyvertical/smrt-users:user-email-keys:v1';

const serverUrl = process.env.SMRT_TEST_POSTGRES_URL;
const backends = ['pglite', ...(serverUrl ? ['postgres'] : [])] as const;

/** A single-connection stand-in has no session to pin; the real server does. */
const noLock = async () => ({
  held: false,
  waitedMs: 0,
  assertHeld: async () => {},
  release: async () => {},
});

/**
 * Production dependencies that declare tables but are NOT part of the shell
 * build's schema (`smrt.config.ts` `consumer.packages`), so the build, its
 * stamp and the server's startup check never include them. Every other
 * dependency that declares tables must be migrated: add a package here only
 * with the reason it is not part of the hosted schema.
 */
const NOT_IN_THE_BUILD: Record<string, string> = {
  '@happyvertical/smrt-app-mcp':
    'smrt_mcp_call_audits: written only through an auditSink, which the shell never passes (src/routes/mcp/+server.ts, src/lib/server/mcp-server.ts)',
  '@happyvertical/smrt-chat':
    'only AssistantTurnRun is used (src/lib/server/assistant/turn.ts), which tracks the turn in the core _smrt_ai_runs tables; no chat_* or agent_sessions table is read or written',
  '@happyvertical/smrt-reports':
    'only runRuntimeReport over the app database is used (src/engine/reports.ts); no runtime_reports or _smrt_report_* table is read or written',
};

/** The packages with tables among the shell's production dependencies. */
function tableDeclaringDependencies(): Map<string, string[]> {
  const require = createRequire(
    join(import.meta.dirname, '../../../package.json'),
  );
  const found = new Map<string, string[]>();
  for (const name of Object.keys(pkg.dependencies)) {
    if (!name.startsWith('@happyvertical/smrt-')) continue;
    let manifest: {
      objects?: Record<string, { schema?: { tableName?: string } }>;
    };
    try {
      manifest = require(require.resolve(`${name}/manifest`));
    } catch {
      continue; // no published manifest: no tables of its own
    }
    const tables = Object.values(manifest.objects ?? {})
      .map((o) => o.schema?.tableName)
      .filter((t): t is string => typeof t === 'string');
    if (tables.length) found.set(name, [...new Set(tables)]);
  }
  return found;
}

describe.each(backends)('smrt-app-shell migrate-schema (%s)', (backend) => {
  let db: Awaited<ReturnType<typeof GetDatabase>>;
  let close: () => Promise<void> = async () => undefined;
  const saved = process.env.NODE_ENV;

  beforeAll(async () => {
    // The test setup pre-creates registered tables in every database it opens;
    // this one must start empty, as a first deployment's does.
    const { getDatabase } =
      await vi.importActual<typeof import('@happyvertical/sql')>(
        '@happyvertical/sql',
      );
    if (
      !existsSync(join(import.meta.dirname, '../../../.smrt/build-schema.js'))
    )
      throw new Error(
        'Run `pnpm build` first: .smrt/build-schema.js (the build stamp) is missing',
      );
    // What the built server bundle imports first (the build's stamp), then its
    // generated registration (every model the shell uses).
    await import('../../../.smrt/build-schema.js');
    await import('./smrt-register.ts');
    if (backend === 'postgres') {
      // The shared server's other suites keep their tables: this one runs in a
      // database of its own, made and dropped here.
      const admin = await getDatabase({
        type: 'postgres',
        url: serverUrl,
        max: 1,
        cache: false,
      } as never);
      const name = `smrt_migrate_${randomUUID().replaceAll('-', '')}`;
      await admin.query(`CREATE DATABASE ${name}`);
      const url = new URL(serverUrl as string);
      url.pathname = `/${name}`;
      db = await getDatabase({
        type: 'postgres',
        url: url.toString(),
        max: 2,
        cache: false,
      } as never);
      close = async () => {
        await db.close?.();
        // End only this role's own client backends (a connection the suite
        // left behind), then drop without FORCE. FORCE signals EVERY backend
        // of the database, and a role without pg_signal_backend is refused
        // (42501) the moment the server's autovacuum worker has opened the
        // freshly filled database; a plain DROP signals that worker itself.
        // A backend of any other role still fails the drop, loudly.
        await admin.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
            WHERE datname = ? AND usename = current_user
              AND backend_type = 'client backend' AND pid <> pg_backend_pid()`,
          [name],
        );
        await admin.query(`DROP DATABASE IF EXISTS ${name}`);
        await admin.close?.();
      };
    } else {
      const { PGlite } = await importPGlite();
      const client = await PGlite.create();
      db = await getDatabase({ type: 'pglite', client } as never);
      close = async () => {
        await client.close();
      };
    }
  });
  afterAll(async () => {
    // The build stamp stays registered: the module that registers it runs once
    // per file, and the next backend's suite reads it too.
    process.env.NODE_ENV = saved;
    await close();
  });

  const tablesOf = async () =>
    new Set(
      (
        await db.query(
          'SELECT tablename FROM pg_tables WHERE schemaname = current_schema()',
        )
      ).rows.map((r) => String(r.tablename)),
    );
  const lock = backend === 'pglite' ? { acquireLock: noLock } : {};

  it('migrates a first run to the complete schema and records this build', async () => {
    const build = registeredBuildSchema();
    expect(build?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await tablesOf()).not.toContain('apps');

    const first = await migrateShellSchema(db, lock);
    expect(first.applied).toBe(true);
    const have = await tablesOf();
    for (const table of Object.keys(build?.tables ?? {}))
      expect(have, table).toContain(table);
    // The framework's system tables a freshly migrated database needs.
    for (const table of ['_smrt_jobs', '_smrt_ai_usage', '_smrt_ai_runs'])
      expect(have, table).toContain(table);

    // The email-key backfills OIDC provisioning requires (#6117): without
    // them the first account can never sign in.
    const tracker = new BackfillTracker({ db });
    for (const name of [
      PROFILE_EMAIL_KEY_BACKFILL_NAME,
      USER_EMAIL_KEY_BACKFILL_NAME,
    ])
      expect(await tracker.isApplied(name), name).toBe(true);

    // The comparison the server's startup check makes.
    const record = await readLastMigrateRecord(db, { engineHint: 'postgres' });
    expect(record.state === 'recorded' && record.record.fingerprint).toBe(
      build?.fingerprint,
    );

    // Idempotent: a current database changes nothing.
    const again = await migrateShellSchema(db, lock);
    expect(again.applied).toBe(false);
    expect(await tablesOf()).toEqual(have);
  });

  it('leaves out no package the shell uses at runtime', async () => {
    const wanted = tableDeclaringDependencies();
    // The oracle itself must see the packages named in the issue.
    for (const name of [
      'features',
      'subscriptions',
      'secrets',
      'preferences',
      'inference',
    ])
      expect(wanted.has(`@happyvertical/smrt-${name}`), name).toBe(true);
    const have = await tablesOf();
    const build = registeredBuildSchema();
    for (const [name, tables] of wanted) {
      if (name in NOT_IN_THE_BUILD) {
        expect(build?.packages, name).not.toContain(name);
        continue;
      }
      expect(build?.packages, `${name} is in the shell build`).toContain(name);
      for (const table of tables)
        expect(have, `${name}: ${table}`).toContain(table);
    }
  });

  it('the prompt overrides the shell resolves through the shell database exist (#5767)', async () => {
    // change-review.ts, import-workflow.ts and assistant/guidance.ts pass the
    // shell database to resolvePrompt, which reads _smrt_prompt_overrides.
    await import('./assistant/guidance.ts');
    await import('./change-review.ts');
    const { resolvePrompt } = await import('@happyvertical/smrt-prompts');
    for (const key of [
      'app-shell.assistant.system',
      'app-shell.change-review',
    ]) {
      await expect(
        resolvePrompt(key, {
          db,
          tenantId: '00000000-0000-4000-8000-000000000001',
        }),
        key,
      ).resolves.toBeDefined();
    }
  });

  it('refuses, and applies nothing, when a package the build lists is not loaded', async () => {
    const build = registeredBuildSchema();
    if (!build) throw new Error('no build stamp');
    expect(ObjectRegistry.getAllSchemasAsDefinitions()).not.toHaveProperty(
      'ghost_table',
    );
    registerBuildSchema({
      ...build,
      tables: { ...build.tables, ghost_table: ['@acme/ghost'] },
      packages: [...build.packages, '@acme/ghost'].sort(),
    });
    try {
      await expect(migrateShellSchema(db, lock)).rejects.toBeInstanceOf(
        MigrationRefusedError,
      );
      expect(await tablesOf()).not.toContain('ghost_table');
    } finally {
      registerBuildSchema(build);
    }
  });

  it('the command: exit 0 with a summary, nonzero and silent about the connection on failure', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
    };
    // Closing is the command's job, but this suite shares one handle.
    const shared = { open: async () => db, release: async () => {} };

    expect(
      await runMigrateSchemaCommand([MIGRATE_SCHEMA_COMMAND, '--json'], io, {
        ...shared,
        profile: async () => 'cloud',
        options: lock,
      }),
    ).toBe(0);
    expect(JSON.parse(out.join('')).ok).toBe(true);

    // The local profile has no business here.
    expect(
      await runMigrateSchemaCommand([MIGRATE_SCHEMA_COMMAND], io, {
        ...shared,
        profile: async () => 'local',
      }),
    ).toBe(1);
    // Usage.
    expect(await runMigrateSchemaCommand(['migrate-schema', '--x'], io)).toBe(
      2,
    );

    // A driver failure that carries the connection string prints none of it.
    err.length = 0;
    expect(
      await runMigrateSchemaCommand([MIGRATE_SCHEMA_COMMAND], io, {
        profile: async () => 'cloud',
        open: async () => {
          throw Object.assign(
            new TypeError(
              'connect failed postgres://admin:hunter2@db.example/prod',
            ),
            { code: 'ECONNREFUSED' },
          );
        },
      }),
    ).toBe(1);
    const printed = err.join('\n');
    expect(printed).not.toContain('hunter2');
    expect(printed).not.toContain('db.example');
    expect(printed).toContain('ECONNREFUSED');
  });
});
