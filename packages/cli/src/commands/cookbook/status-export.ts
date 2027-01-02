/**
 * `smrt cookbook status|export` and `smrt app-def status|export` (#6624).
 *
 * Inspects or exports saved composition from older installations from `_smrt_app_model_changes`
 * (the retired editor journal) or `_smrt_cookbook_host` (local host checkpoint)
 * against the on-disk seed file (`smrt.cookbook.json` or `smrt.application.json`).
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { validateCookbook } from '@happyvertical/smrt-core/cookbook';
import { canonical } from '@happyvertical/smrt-core/cookbook/engine';
import type { Cookbook } from '@happyvertical/smrt-types';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { closeDatabaseConnection } from '../db-command-utils.js';
import { APPLICATION_CONFIG_FILE, COOKBOOK_CONFIG_FILE } from './apply.js';

const ABANDONED_MARKER = '{"abandoned":true,"abandonedBy":';

export interface SeedCookbookSource {
  kind: 'cookbook' | 'application';
  path: string;
  cookbook: Cookbook;
  wrapper?: Record<string, unknown>;
}

export interface LiveCookbookJournalState {
  source: 'app_model_changes' | 'cookbook_host' | 'none';
  application?: string;
  tenantId?: string;
  revision: number;
  pendingRevision: number | null;
  cookbook: Cookbook | null;
}

export interface CookbookDriftDiff {
  recipes: { added: string[]; removed: string[] };
  features: { added: string[]; removed: string[] };
  models: {
    addedLists: string[];
    removedLists: string[];
    changedLists: string[];
    addedFields: string[];
    removedFields: string[];
    changedFields: string[];
  };
  policies: { added: string[]; removed: string[]; changed: string[] };
  otherChangedKeys: string[];
}

export interface CookbookStatusReport {
  ok: boolean;
  inSync: boolean;
  seedFile: string | null;
  seedKind: 'cookbook' | 'application' | null;
  liveSource: LiveCookbookJournalState['source'];
  application?: string;
  tenantId?: string;
  revision: number;
  pendingRevision: number | null;
  diff: CookbookDriftDiff;
}

export interface CookbookStatusExportOptions {
  cwd?: string;
  file?: string;
  db?: string;
  dbType?: 'sqlite' | 'postgres';
  tenant?: string;
  application?: string;
  output?: string;
  write?: boolean;
  json?: boolean;
}

export class CookbookStatusError extends Error {}

function inferDbType(url: string, explicit?: string): 'sqlite' | 'postgres' {
  if (explicit === 'postgres' || explicit === 'sqlite') return explicit;
  if (/^postgres(?:ql)?:\/\//i.test(url)) return 'postgres';
  return 'sqlite';
}

export function readSeedCookbook(
  cwd: string,
  explicitFile?: string,
): SeedCookbookSource | null {
  let targetPath: string | null = null;
  let kind: 'cookbook' | 'application' = 'cookbook';

  if (explicitFile) {
    targetPath = resolve(cwd, explicitFile);
    if (!existsSync(targetPath)) {
      throw new CookbookStatusError(`Seed file not found: ${targetPath}`);
    }
    kind = targetPath.endsWith(APPLICATION_CONFIG_FILE)
      ? 'application'
      : 'cookbook';
  } else {
    const cookbookPath = join(cwd, COOKBOOK_CONFIG_FILE);
    const appPath = join(cwd, APPLICATION_CONFIG_FILE);
    if (existsSync(cookbookPath)) {
      targetPath = cookbookPath;
      kind = 'cookbook';
    } else if (existsSync(appPath)) {
      targetPath = appPath;
      kind = 'application';
    }
  }

  if (!targetPath) return null;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(readFileSync(targetPath, 'utf-8'));
  } catch (error) {
    throw new CookbookStatusError(
      `Failed to parse ${targetPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let doc: unknown = parsedJson;
  let wrapper: Record<string, unknown> | undefined;
  if (
    kind === 'application' ||
    (parsedJson &&
      typeof parsedJson === 'object' &&
      !Array.isArray(parsedJson) &&
      'initialComposition' in parsedJson)
  ) {
    kind = 'application';
    wrapper = parsedJson as Record<string, unknown>;
    doc = wrapper.initialComposition;
  }

  const checked = validateCookbook(doc);
  if (!checked.ok) {
    throw new CookbookStatusError(
      `Invalid cookbook in ${targetPath}: ${checked.errors.join('; ')}`,
    );
  }

  return {
    kind,
    path: targetPath,
    cookbook: canonical(checked.cookbook),
    ...(wrapper ? { wrapper } : {}),
  };
}

function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /no such table|does not exist|42P01/i.test(message);
}

function parseValidatedCookbook(raw: unknown, label: string): Cookbook {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const checked = validateCookbook(parsed);
  if (!checked.ok) {
    throw new CookbookStatusError(
      `Invalid cookbook stored in ${label}: ${checked.errors.join('; ')}`,
    );
  }
  return canonical(checked.cookbook);
}

export async function readLiveCookbookState(
  db: DatabaseInterface,
  filters: { application?: string; tenant?: string } = {},
): Promise<LiveCookbookJournalState> {
  // 1. Check durable `_smrt_app_model_changes` journal first.
  try {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.application) {
      clauses.push('application = ?');
      params.push(filters.application);
    }
    if (filters.tenant) {
      clauses.push('tenant_id = ?');
      params.push(filters.tenant);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await db.query(
      `SELECT application, tenant_id, revision, status, before_doc, after_doc, receipt_json, result_json FROM _smrt_app_model_changes${where} ORDER BY revision ASC`,
      params,
    );
    if (rows.length > 0) {
      const applications = [
        ...new Set(rows.map((r) => String(r.application ?? ''))),
      ].filter(Boolean);
      if (!filters.application && applications.length > 1) {
        throw new CookbookStatusError(
          `Multiple applications found in _smrt_app_model_changes (${applications.join(', ')}); pass --application <id>`,
        );
      }
      const tenants = [
        ...new Set(rows.map((r) => String(r.tenant_id ?? ''))),
      ].filter(Boolean);
      if (!filters.tenant && tenants.length > 1) {
        throw new CookbookStatusError(
          `Multiple tenants found in _smrt_app_model_changes; pass --tenant <id>`,
        );
      }

      let pendingRevision: number | null = null;
      let latestCookbook: Cookbook | null = null;
      let latestRevision = 0;

      for (const row of rows) {
        const rev = Number(row.revision);
        const resultText =
          row.result_json != null ? String(row.result_json) : '';
        const abandoned = resultText.startsWith(ABANDONED_MARKER);
        if (row.status === 'pending') {
          pendingRevision = rev;
          continue;
        }
        if (abandoned) continue;
        if (row.status === 'applied') {
          let docRaw: unknown = row.after_doc;
          if (row.receipt_json) {
            try {
              const receipt = JSON.parse(String(row.receipt_json)) as {
                cookbook?: unknown;
              };
              if (receipt && typeof receipt === 'object' && receipt.cookbook) {
                docRaw = receipt.cookbook;
              }
            } catch {
              // Fall back to after_doc when receipt_json has no cookbook projection
            }
          }
          latestCookbook = parseValidatedCookbook(
            docRaw,
            `_smrt_app_model_changes revision ${rev}`,
          );
          latestRevision = rev;
        }
      }

      if (!latestCookbook) {
        latestCookbook = parseValidatedCookbook(
          rows[0].before_doc,
          '_smrt_app_model_changes baseline',
        );
      }

      return {
        source: 'app_model_changes',
        application: applications[0] ?? filters.application,
        tenantId: tenants[0] ?? filters.tenant,
        revision: latestRevision,
        pendingRevision,
        cookbook: latestCookbook,
      };
    }
  } catch (error) {
    if (error instanceof CookbookStatusError) throw error;
    if (!isMissingTableError(error)) throw error;
  }

  // 2. Fall back to `_smrt_cookbook_host` checkpoint (`user_id = ''`).
  try {
    const params: unknown[] = filters.tenant ? [filters.tenant] : [];
    const where = filters.tenant
      ? "WHERE user_id = '' AND tenant_id = ?"
      : "WHERE user_id = ''";
    const { rows } = await db.query(
      `SELECT tenant_id, state FROM _smrt_cookbook_host ${where}`,
      params,
    );
    if (rows.length > 0) {
      const tenants = [
        ...new Set(rows.map((r) => String(r.tenant_id ?? ''))),
      ].filter(Boolean);
      if (!filters.tenant && tenants.length > 1) {
        throw new CookbookStatusError(
          `Multiple tenants found in _smrt_cookbook_host; pass --tenant <id>`,
        );
      }
      const parsedState = JSON.parse(String(rows[0].state)) as {
        revision?: number;
        cookbook?: unknown;
      };
      if (
        parsedState &&
        typeof parsedState === 'object' &&
        parsedState.cookbook
      ) {
        return {
          source: 'cookbook_host',
          tenantId: tenants[0] ?? filters.tenant,
          revision:
            typeof parsedState.revision === 'number' ? parsedState.revision : 0,
          pendingRevision: null,
          cookbook: parseValidatedCookbook(
            parsedState.cookbook,
            '_smrt_cookbook_host',
          ),
        };
      }
    }
  } catch (error) {
    if (error instanceof CookbookStatusError) throw error;
    if (!isMissingTableError(error)) throw error;
  }

  return {
    source: 'none',
    ...(filters.application ? { application: filters.application } : {}),
    ...(filters.tenant ? { tenantId: filters.tenant } : {}),
    revision: 0,
    pendingRevision: null,
    cookbook: null,
  };
}

function diffSets(before: readonly string[], after: readonly string[]) {
  const b = new Set(before);
  const a = new Set(after);
  return {
    added: [...a].filter((x) => !b.has(x)).sort(),
    removed: [...b].filter((x) => !a.has(x)).sort(),
  };
}

export function diffCookbooks(
  seedInput: Cookbook | null,
  liveInput: Cookbook | null,
): CookbookDriftDiff {
  const empty: CookbookDriftDiff = {
    recipes: { added: [], removed: [] },
    features: { added: [], removed: [] },
    models: {
      addedLists: [],
      removedLists: [],
      changedLists: [],
      addedFields: [],
      removedFields: [],
      changedFields: [],
    },
    policies: { added: [], removed: [], changed: [] },
    otherChangedKeys: [],
  };
  if (!seedInput || !liveInput) return empty;

  const seed = canonical(seedInput);
  const live = canonical(liveInput);

  const recipes = diffSets(seed.recipes, live.recipes);
  const features = diffSets(seed.features ?? [], live.features ?? []);

  const seedLists = seed.models?.lists ?? {};
  const liveLists = live.models?.lists ?? {};
  const listDiff = diffSets(Object.keys(seedLists), Object.keys(liveLists));
  const changedLists = Object.keys(seedLists)
    .filter(
      (name) =>
        Object.hasOwn(liveLists, name) &&
        JSON.stringify(seedLists[name]) !== JSON.stringify(liveLists[name]),
    )
    .sort();

  const flattenFields = (doc: Cookbook) => {
    const map = new Map<string, string>();
    for (const [modelRef, fields] of Object.entries(doc.models?.fields ?? {})) {
      for (const [fieldName, def] of Object.entries(fields)) {
        map.set(`${modelRef}:${fieldName}`, JSON.stringify(def));
      }
    }
    return map;
  };
  const seedFields = flattenFields(seed);
  const liveFields = flattenFields(live);
  const fieldKeyDiff = diffSets([...seedFields.keys()], [...liveFields.keys()]);
  const changedFields = [...seedFields.keys()]
    .filter(
      (key) =>
        liveFields.has(key) && seedFields.get(key) !== liveFields.get(key),
    )
    .sort();

  const policyMap = (doc: Cookbook) =>
    new Map(
      doc.policies.map((row) => [
        `${row.objectRef}:${row.fieldName}`,
        JSON.stringify(row),
      ]),
    );
  const seedPolicies = policyMap(seed);
  const livePolicies = policyMap(live);
  const policyKeyDiff = diffSets(
    [...seedPolicies.keys()],
    [...livePolicies.keys()],
  );
  const changedPolicies = [...seedPolicies.keys()]
    .filter(
      (key) =>
        livePolicies.has(key) &&
        seedPolicies.get(key) !== livePolicies.get(key),
    )
    .sort();

  const otherChangedKeys: string[] = [];
  for (const key of [
    'name',
    'description',
    'specs',
    'exposure',
    'layout',
    'theme',
    'overviews',
    'links',
  ] as const) {
    if (
      JSON.stringify(seed[key] ?? null) !== JSON.stringify(live[key] ?? null)
    ) {
      otherChangedKeys.push(key);
    }
  }
  if (
    (seed.models?.packageName ?? null) !== (live.models?.packageName ?? null)
  ) {
    otherChangedKeys.push('models.packageName');
  }

  return {
    recipes,
    features,
    models: {
      addedLists: listDiff.added,
      removedLists: listDiff.removed,
      changedLists,
      addedFields: fieldKeyDiff.added,
      removedFields: fieldKeyDiff.removed,
      changedFields,
    },
    policies: {
      added: policyKeyDiff.added,
      removed: policyKeyDiff.removed,
      changed: changedPolicies,
    },
    otherChangedKeys,
  };
}

async function resolveDatabaseTarget(
  cwd: string,
  options: CookbookStatusExportOptions,
): Promise<{ type: 'sqlite' | 'postgres'; url: string } | null> {
  if (options.db) {
    const type = inferDbType(options.db, options.dbType);
    const url =
      type === 'sqlite' &&
      options.db !== ':memory:' &&
      !/^[a-z][a-z0-9+.-]*:/i.test(options.db)
        ? resolve(cwd, options.db)
        : options.db;
    return { type, url };
  }

  const { resolveCliDatabaseConfig } = await import(
    '@happyvertical/smrt-config'
  );
  const resolved = resolveCliDatabaseConfig();
  if (
    resolved.database?.url &&
    resolved.database.url !== ':memory:' &&
    (resolved.database.type === 'sqlite' ||
      resolved.database.type === 'postgres')
  ) {
    return {
      type: resolved.database.type,
      url:
        resolved.database.type === 'sqlite' &&
        !/^[a-z][a-z0-9+.-]*:/i.test(resolved.database.url)
          ? resolve(cwd, resolved.database.url)
          : resolved.database.url,
    };
  }

  // Try default local runtime SQLite database path when `package.json` names an app.
  const pkgFile = join(cwd, 'package.json');
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf-8')) as {
        name?: string;
      };
      if (pkg.name) {
        const { resolveApplicationId, resolveLocalRuntimePaths } = await import(
          '@happyvertical/smrt-app-runtime'
        );
        const appId = resolveApplicationId({
          packageName: pkg.name,
        });
        const paths = resolveLocalRuntimePaths({
          appId,
          sourceRoot: cwd,
        });
        if (existsSync(paths.database)) {
          return { type: 'sqlite', url: paths.database };
        }
      }
    } catch {
      // Optional fallback when app-runtime state does not exist yet
    }
  }

  return null;
}

function defaultApplicationFilter(
  cwd: string,
  explicit?: string,
): string | undefined {
  if (explicit) return explicit;
  return undefined;
}

function atomicWriteText(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, content, 'utf-8');
  renameSync(tempPath, filePath);
}

export async function inspectCookbookStatus(
  options: CookbookStatusExportOptions = {},
  injectedDb?: DatabaseInterface,
): Promise<CookbookStatusReport> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const seed = readSeedCookbook(cwd, options.file);
  const dbTarget = injectedDb
    ? null
    : await resolveDatabaseTarget(cwd, options);

  if (!seed && !injectedDb && !dbTarget) {
    throw new CookbookStatusError(
      `No ${COOKBOOK_CONFIG_FILE}, ${APPLICATION_CONFIG_FILE}, or configured database found in ${cwd}`,
    );
  }

  let db = injectedDb;
  let openedHere = false;
  try {
    if (!db && dbTarget) {
      if (dbTarget.type === 'sqlite' && !existsSync(dbTarget.url)) {
        if (options.db) {
          throw new CookbookStatusError(
            `Database file not found: ${dbTarget.url}`,
          );
        }
      } else {
        db = await getDatabase({ type: dbTarget.type, url: dbTarget.url });
        openedHere = true;
      }
    }

    const live: LiveCookbookJournalState = db
      ? await readLiveCookbookState(db, {
          application: defaultApplicationFilter(cwd, options.application),
          tenant: options.tenant,
        })
      : {
          source: 'none',
          revision: 0,
          pendingRevision: null,
          cookbook: null,
        };

    const effectiveLive = live.cookbook ?? seed?.cookbook ?? null;
    const diff = diffCookbooks(seed?.cookbook ?? null, effectiveLive);
    const inSync =
      Boolean(seed) &&
      live.pendingRevision === null &&
      (live.cookbook === null ||
        JSON.stringify(seed?.cookbook) === JSON.stringify(live.cookbook));

    return {
      ok: true,
      inSync,
      seedFile: seed?.path ?? null,
      seedKind: seed?.kind ?? null,
      liveSource: live.source,
      ...(live.application ? { application: live.application } : {}),
      ...(live.tenantId ? { tenantId: live.tenantId } : {}),
      revision: live.revision,
      pendingRevision: live.pendingRevision,
      diff,
    };
  } finally {
    if (openedHere && db) {
      await closeDatabaseConnection(db);
    }
  }
}

export async function exportLiveCookbook(
  options: CookbookStatusExportOptions = {},
  injectedDb?: DatabaseInterface,
): Promise<{
  cookbook: Cookbook;
  source: LiveCookbookJournalState['source'] | 'seed';
  revision: number;
  writtenTo?: string;
}> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const seed = readSeedCookbook(cwd, options.file);
  const dbTarget = injectedDb
    ? null
    : await resolveDatabaseTarget(cwd, options);

  let db = injectedDb;
  let openedHere = false;
  try {
    if (!db && dbTarget) {
      if (dbTarget.type === 'sqlite' && !existsSync(dbTarget.url)) {
        if (options.db) {
          throw new CookbookStatusError(
            `Database file not found: ${dbTarget.url}`,
          );
        }
      } else {
        db = await getDatabase({ type: dbTarget.type, url: dbTarget.url });
        openedHere = true;
      }
    }

    const live = db
      ? await readLiveCookbookState(db, {
          application: defaultApplicationFilter(cwd, options.application),
          tenant: options.tenant,
        })
      : null;

    const exported = live?.cookbook ?? seed?.cookbook ?? null;
    if (!exported) {
      throw new CookbookStatusError(
        'No live cookbook state found in database and no seed cookbook file present on disk',
      );
    }

    const checked = validateCookbook(exported);
    if (!checked.ok) {
      throw new CookbookStatusError(
        `Exported cookbook failed validation: ${checked.errors.join('; ')}`,
      );
    }
    const normalized = canonical(checked.cookbook);
    const source: LiveCookbookJournalState['source'] | 'seed' = live?.cookbook
      ? live.source
      : 'seed';
    const revision = live?.revision ?? 0;

    let writtenTo: string | undefined;
    if (options.write) {
      const dest = seed?.path ?? join(cwd, COOKBOOK_CONFIG_FILE);
      const payload =
        seed?.kind === 'application' && seed.wrapper
          ? { ...seed.wrapper, initialComposition: normalized }
          : normalized;
      atomicWriteText(dest, `${JSON.stringify(payload, null, 2)}\n`);
      writtenTo = dest;
    } else if (options.output) {
      const dest = resolve(cwd, options.output);
      atomicWriteText(dest, `${JSON.stringify(normalized, null, 2)}\n`);
      writtenTo = dest;
    }

    return {
      cookbook: normalized,
      source,
      revision,
      ...(writtenTo ? { writtenTo } : {}),
    };
  } finally {
    if (openedHere && db) {
      await closeDatabaseConnection(db);
    }
  }
}

export function formatCookbookStatusReport(
  report: CookbookStatusReport,
): string {
  const lines: string[] = [];
  lines.push(
    `Cookbook status: ${report.inSync ? 'in sync' : 'drifted'}${report.pendingRevision !== null ? ` (pending revision ${report.pendingRevision})` : ''}`,
  );
  lines.push(`  Seed file: ${report.seedFile ?? '(none)'}`);
  lines.push(
    `  Live source: ${report.liveSource} (revision ${report.revision})`,
  );
  if (report.application) lines.push(`  Application: ${report.application}`);
  if (report.tenantId) lines.push(`  Tenant: ${report.tenantId}`);

  const { diff } = report;
  if (diff.recipes.added.length || diff.recipes.removed.length) {
    lines.push(
      `  Recipes: +[${diff.recipes.added.join(', ')}] -[${diff.recipes.removed.join(', ')}]`,
    );
  }
  if (diff.features.added.length || diff.features.removed.length) {
    lines.push(
      `  Features: +[${diff.features.added.join(', ')}] -[${diff.features.removed.join(', ')}]`,
    );
  }
  if (
    diff.models.addedLists.length ||
    diff.models.removedLists.length ||
    diff.models.changedLists.length
  ) {
    lines.push(
      `  Model lists: +[${diff.models.addedLists.join(', ')}] -[${diff.models.removedLists.join(', ')}] ~[${diff.models.changedLists.join(', ')}]`,
    );
  }
  if (
    diff.models.addedFields.length ||
    diff.models.removedFields.length ||
    diff.models.changedFields.length
  ) {
    lines.push(
      `  Model fields: +[${diff.models.addedFields.join(', ')}] -[${diff.models.removedFields.join(', ')}] ~[${diff.models.changedFields.join(', ')}]`,
    );
  }
  if (
    diff.policies.added.length ||
    diff.policies.removed.length ||
    diff.policies.changed.length
  ) {
    lines.push(
      `  Policies: +${diff.policies.added.length} -${diff.policies.removed.length} ~${diff.policies.changed.length}`,
    );
  }
  if (diff.otherChangedKeys.length) {
    lines.push(`  Changed sections: ${diff.otherChangedKeys.join(', ')}`);
  }
  return lines.join('\n');
}
