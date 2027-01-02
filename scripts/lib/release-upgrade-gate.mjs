/** PostgreSQL release upgrade rehearsal. Uses each release's own built migrator. */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareReleases } from '../../packages/core/dist/migrations.js';
import {
  loadCheckoutManifests,
  loadCore,
  ownersFileName,
  readOwnersOverlay,
  releaseFacts,
  validateOwnersFiles,
  verifyRetiredFactsOnline,
  writeOwnersOverlay,
} from './retired-table-facts.mjs';
import { discoverWorkspaces } from '../workspaces.mjs';
import { validateRetainedSources } from './retained-source-tables.mjs';
import {
  getSystemTableShapes,
  SYSTEM_TABLE_NAMES,
} from '../../packages/core/dist/index.js';
const bookkeepingTables = new Set(SYSTEM_TABLE_NAMES);

export const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'));
export const stableJSON = (value) =>
  `${JSON.stringify(sortKeys(value), null, 2)}\n`;
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])]),
    );
  }
  return value;
}
export function deterministicUuid(key) {
  const hash = createHash('sha256').update(key).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Register one built `dist/manifest.json`: its objects and its table
 * retirements (#5005). A package built as an app (app-shell) writes a merged
 * manifest that also carries the retirements of the packages it depends on
 * (`smrtDependencies`); `registerPackageManifest` accepts those under their
 * own package and refuses an entry of any other package.
 */
export function registerBuiltManifest(core, manifest, source) {
  const result = core.ObjectRegistry.registerPackageManifest(manifest);
  if (!result.loaded) throw new Error(`Could not load manifest ${source}`);
  return result;
}

export async function loadBuild(root, { manifests = true } = {}) {
  const core = await import(
    pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href
  );
  const migrations = await import(
    pathToFileURL(path.join(root, 'packages/core/dist/migrations.js')).href
  );
  if (manifests) {
    core.ObjectRegistry.clear();
    const packages = path.join(root, 'packages');
    // Seed every manifest before schema resolution, so cross-package ancestors
    // are available regardless of directory order. Core goes first, as in CLI discovery.
    const names = readdirSync(packages).sort((a, b) =>
      a === 'core' ? -1 : b === 'core' ? 1 : a.localeCompare(b),
    );
    let count = 0;
    for (const name of names) {
      const file = path.join(packages, name, 'dist/manifest.json');
      if (!existsSync(file)) continue;
      registerBuiltManifest(core, readJSON(file), file);
      count++;
    }
    if (!count)
      throw new Error(`No built manifests in ${root}. Run pnpm build first.`);
  }
  return {
    ...core,
    ...migrations,
    release: readJSON(path.join(root, 'packages/core/package.json')).version,
  };
}

/** Use the CLI's existing devDependency, never a new dependency of core. */
export async function createDatabase(root) {
  const harnessRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
  );
  const require = createRequire(
    path.join(harnessRoot, 'packages/cli/package.json'),
  );
  const { PGlite } = require('@electric-sql/pglite');
  const sqlPackage = findPackageJSON(
    '@happyvertical/sql',
    pathToFileURL(path.join(harnessRoot, 'packages/cli/package.json')).href,
  );
  const sqlEntry = readJSON(sqlPackage).exports['.'].import;
  const { getDatabase } = await import(
    pathToFileURL(path.resolve(path.dirname(sqlPackage), sqlEntry)).href
  );
  const client = new PGlite();
  const adapter = await getDatabase({ type: 'pglite', client });
  // PGlite executes PostgreSQL SQL. Give nested handles the same engine identity.
  const view = (db) => ({
    ...db,
    url: 'postgresql://release-gate/in-process',
    transaction: (work) => db.transaction((tx) => work(view(tx))),
    close: () => client.close(),
  });
  return view(adapter);
}

/** Introspect physical catalogs, never regenerate the old schema from new models. */
export async function introspect(
  db,
  release,
  { normalize = true, modelTables, includeTables } = {},
) {
  const tables = {};
  const list = (
    await db.query(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`,
    )
  ).rows;
  for (const { name } of list) {
    if (includeTables && !includeTables.has(name)) continue;
    const columns = (
      await db.query(
        `SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type,
      a.attnotnull AS "notNull", pg_get_expr(d.adbin,d.adrelid) AS "default", a.attidentity AS identity, a.attgenerated AS generated
      FROM pg_attribute a JOIN pg_class t ON t.oid=a.attrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
      WHERE n.nspname='public' AND t.relname=$1 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attname`,
        [name],
      )
    ).rows;
    const constraints = (
      await db.query(
        `SELECT c.conname AS name, c.contype AS type, pg_get_constraintdef(c.oid) AS definition,
      ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY AS k(num,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS columns,
      rt.relname AS "referencesTable",
      ARRAY(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY AS k(num,ord) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) AS "referencesColumns"
      FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      LEFT JOIN pg_class rt ON rt.oid=c.confrelid
      WHERE n.nspname='public' AND t.relname=$1 AND c.contype IN ('p','u','f','c') ORDER BY c.conname`,
        [name],
      )
    ).rows;
    const indexes = (
      await db.query(
        `SELECT i.relname AS name, pg_get_indexdef(i.oid) AS definition
      FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND t.relname=$1 AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid=i.oid) ORDER BY i.relname`,
        [name],
      )
    ).rows;
    const table = {
      columns: Object.fromEntries(
        columns.map(({ name: col, ...value }) => [col, value]),
      ),
      primaryKey: constraints.find((c) => c.type === 'p')?.columns ?? [],
      constraints,
      indexes,
    };
    if (name.startsWith('_smrt_')) {
      table.rows = (await db.query(`SELECT * FROM ${quote(name)}`)).rows
        .map((row) => {
          const next = { ...row };
          if (normalize) {
            for (const [col, meta] of Object.entries(table.columns)) {
              if (next[col] === null || next[col] === undefined) continue;
              if (col === 'applied_by') next[col] = 'release-upgrade-gate';
              if (/timestamp|^date$/.test(meta.type))
                next[col] = '2000-01-01T00:00:00.000Z';
              if (/^(execution_time_ms|execution_time|duration_ms)$/.test(col))
                next[col] = 0;
            }
          }
          return next;
        })
        .sort((a, b) => stableJSON(a).localeCompare(stableJSON(b)));
    }
    tables[name] = table;
  }
  if (normalize) {
    const ids = new Map();
    for (const [name, table] of Object.entries(tables))
      for (const row of table.rows ?? []) {
        if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(row.id))) {
          ids.set(
            row.id,
            deterministicUuid(
              `${name}:${stableJSON({ ...row, id: undefined })}`,
            ),
          );
        }
      }
    for (const table of Object.values(tables)) {
      for (const row of table.rows ?? [])
        for (const col of Object.keys(row))
          if (ids.has(row[col])) row[col] = ids.get(row[col]);
      table.rows?.sort((a, b) => stableJSON(a).localeCompare(stableJSON(b)));
    }
  }
  return {
    format: 1,
    release,
    engine: 'postgres',
    capturedFrom: 'migrateSmrtSchemas on an empty database',
    tables,
    ...(modelTables ? { modelTables: [...modelTables].sort() } : {}),
  };
}

export async function capture({
  root,
  build,
  createDb = () => createDatabase(root),
}) {
  build ??= await loadBuild(root);
  const db = await createDb();
  try {
    const result = await build.migrateSmrtSchemas({
      db,
      packageName: '@happyvertical/release-gate',
      engineHint: 'postgres',
      name: 'release_gate_capture',
      version: build.release,
      postgresSafe: false,
      useConcurrentIndexes: false,
    });
    if (result.refused || result.hasManualDrift)
      throw new Error(`Capture refused: ${describeStops(result).join('\n')}`);
    const snapshot = await introspect(db, build.release, {
      modelTables: Object.keys(
        build.ObjectRegistry.getAllSchemasAsDefinitions(),
      ),
    });
    // The release's system-table schema version. Migrate dates a database
    // that has no migrate record by it, so the floor record needs it when
    // this release becomes the oldest supported one.
    assertSystemSchema(
      build.SMRT_SCHEMA_VERSION,
      `the build of ${build.release} (SMRT_SCHEMA_VERSION)`,
    );
    return { ...snapshot, systemSchema: build.SMRT_SCHEMA_VERSION };
  } finally {
    await db.close();
  }
}

export async function restore(
  snapshot,
  { root, createDb = () => createDatabase(root) } = {},
) {
  if (
    snapshot.format !== 1 ||
    snapshot.engine !== 'postgres' ||
    !snapshot.tables
  )
    throw new Error('Unsupported release snapshot');
  const db = await createDb();
  try {
    await db.transaction(async (db) => {
      for (const [name, table] of Object.entries(snapshot.tables)) {
        const columns = Object.entries(table.columns).map(([col, meta]) => {
          let sql = `${quote(col)} ${meta.type}`;
          if (meta.generated)
            sql += ` GENERATED ALWAYS AS (${meta.default}) STORED`;
          else if (meta.identity)
            sql += ` GENERATED ${meta.identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY`;
          else if (meta.default !== null && meta.default !== undefined)
            sql += ` DEFAULT ${meta.default}`;
          if (meta.notNull) sql += ' NOT NULL';
          return sql;
        });
        await db.query(`CREATE TABLE ${quote(name)} (${columns.join(', ')})`);
      }
      for (const [name, table] of Object.entries(snapshot.tables)) {
        for (const row of table.rows ?? [])
          await insertRow(db, name, row, table);
      }
      // Primary/unique/check first, foreign keys last. This supports mutual cycles.
      for (const foreign of [false, true]) {
        for (const [name, table] of Object.entries(snapshot.tables)) {
          for (const constraint of table.constraints ?? []) {
            if ((constraint.type === 'f') !== foreign) continue;
            await db.query(
              `ALTER TABLE ${quote(name)} ADD CONSTRAINT ${quote(constraint.name)} ${constraint.definition}`,
            );
          }
        }
      }
      for (const table of Object.values(snapshot.tables))
        for (const index of table.indexes ?? [])
          await db.query(index.definition);
    });
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
async function insertRow(db, tableName, row, table, returning = false) {
  const columns = Object.keys(row).filter(
    (col) => !table.columns[col]?.generated,
  );
  if (!columns.length)
    return db.query(
      `INSERT INTO ${quote(tableName)} DEFAULT VALUES${returning ? ' RETURNING *' : ''}`,
    );
  return db.query(
    `INSERT INTO ${quote(tableName)} (${columns.map(quote).join(',')}) OVERRIDING SYSTEM VALUE VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})${returning ? ' RETURNING *' : ''}`,
    columns.map((col) => {
      const value = row[col];
      return /^(json|jsonb)$/.test(table.columns[col].type) &&
        value !== null &&
        typeof value !== 'string'
        ? JSON.stringify(value)
        : value;
    }),
  );
}

function valueFor(type, key) {
  if (type.endsWith('[]')) return '{}';
  if (type === 'uuid') return deterministicUuid(key);
  if (/int|numeric|decimal|real|double|float/.test(type)) return 1;
  if (type === 'boolean') return false;
  if (/timestamp/.test(type)) return '2000-01-01T00:00:00.000Z';
  if (type === 'date') return '2000-01-01';
  if (/^time/.test(type)) return '00:00:00';
  if (/^jsonb?$/.test(type)) return '{}';
  if (type === 'bytea') return new Uint8Array([1]);
  return `gate-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
function firstCheckLiteral(table, col) {
  for (const constraint of table.constraints ?? []) {
    if (constraint.type !== 'c') continue;
    // Catalog output uses = ANY (ARRAY['first'::text,...]) for IN lists.
    const escaped = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(
      `(?:"${escaped}"|\\b${escaped}\\b)\\s*(?:=\\s*ANY\\s*\\(\\s*ARRAY\\[|IN\\s*\\()\\s*('(?:''|[^'])*'|[-+]?\\d+(?:\\.\\d+)?|true|false)`,
      'i',
    ).exec(constraint.definition);
    if (match) {
      const literal = match[1];
      return literal.startsWith("'")
        ? literal.slice(1, -1).replaceAll("''", "'")
        : /true|false/i.test(literal)
          ? literal.toLowerCase() === 'true'
          : Number(literal);
    }
  }
}
const emptySeedPlan = () => ({ suppliedRows: [], emptyByDesign: [] });
const seedFileName = (release) => `seed/${release}.json`;
const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The checked-in escape for tables the generic seeder cannot fill (rule 6 wants
 * rows in every rehearsal database). `suppliedRows`: a real minimal row for a
 * table the generic row cannot satisfy. `emptyByDesign`: a table that must stay
 * empty. Each entry has a reason. A stale entry is a failure (see `seed`).
 */
export function validateSeedPlan(plan = emptySeedPlan(), label = 'seed plan') {
  if (!isRecord(plan))
    throw new Error(`${label} must be an object with suppliedRows and emptyByDesign`);
  const { suppliedRows = [], emptyByDesign = [], ...unknown } = plan;
  if (Object.keys(unknown).length)
    throw new Error(`${label} has unknown key(s): ${Object.keys(unknown).join(', ')}`);
  if (!Array.isArray(suppliedRows) || !Array.isArray(emptyByDesign))
    throw new Error(`${label}: suppliedRows and emptyByDesign must be arrays`);
  const seen = new Set();
  const named = (entry, kind) => {
    if (
      !isRecord(entry) ||
      !(typeof entry.table === 'string' && entry.table.trim()) ||
      !(typeof entry.reason === 'string' && entry.reason.trim())
    )
      throw new Error(`${label}: each ${kind} entry needs a table and a non-empty reason`);
    if (seen.has(entry.table))
      throw new Error(`${label}: table ${entry.table} is listed twice`);
    seen.add(entry.table);
  };
  for (const entry of suppliedRows) {
    named(entry, 'suppliedRows');
    if (!isRecord(entry.row) || !Object.keys(entry.row).length)
      throw new Error(`${label}: the row for ${entry.table} must be a non-empty object of column values`);
  }
  for (const entry of emptyByDesign) named(entry, 'emptyByDesign');
  return { suppliedRows, emptyByDesign };
}

/** The seed plan checked in for one snapshot; absent means both lists are empty. */
export function readSeedPlan(directory, release) {
  const file = path.join(directory, seedFileName(release));
  return existsSync(file)
    ? validateSeedPlan(readJSON(file), seedFileName(release))
    : emptySeedPlan();
}

/** A seed file whose snapshot is gone is stale; so is one with no release name. */
export function validateSeedFiles(directory, versions) {
  const folder = path.join(directory, 'seed');
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json'))) {
    if (!versions.includes(name.slice(0, -5)))
      throw new Error(
        `Stale seed file seed/${name}: there is no snapshot for ${name.slice(0, -5)}. Delete it.`,
      );
  }
}

/**
 * Put one row in every model table of the snapshot (rule 6: a rehearsal on empty
 * tables proves nothing). Returns `seedFailures`, one line per problem, each
 * naming the table and the database error. Nothing here is a warning: a table
 * that did not get a row, a seeded reference that could not be aligned or that
 * points at no row, and a stale plan entry all fail the gate.
 */
export async function seed(db, snapshot, plan = emptySeedPlan()) {
  const { suppliedRows, emptyByDesign } = validateSeedPlan(plan);
  const supplied = new Map(suppliedRows.map((entry) => [entry.table, entry]));
  const empty = new Map(emptyByDesign.map((entry) => [entry.table, entry]));
  const rows = {};
  const models = snapshot.modelTables ? new Set(snapshot.modelTables) : null;
  const values = new Map();
  for (const [name, table] of Object.entries(snapshot.tables)) {
    if (models ? !models.has(name) : bookkeepingTables.has(name)) continue;
    const row = {};
    for (const [col, meta] of Object.entries(table.columns)) {
      if (meta.generated) continue;
      const value =
        firstCheckLiteral(table, col) ?? valueFor(meta.type, `${name}.${col}`);
      values.set(`${name}.${col}`, value);
      if (
        (meta.notNull && meta.default == null && !meta.identity) ||
        table.primaryKey?.includes(col)
      )
        row[col] = value;
    }
    rows[name] = row;
  }
  // Union FK endpoints so every component, including cycles, shares values.
  const parent = new Map();
  const find = (key) => {
    let next = key;
    const seen = new Set();
    while (parent.has(next) && !seen.has(next)) {
      seen.add(next);
      next = parent.get(next);
    }
    return next;
  };
  for (const [name, table] of Object.entries(snapshot.tables))
    for (const fk of table.constraints ?? []) {
      if (fk.type !== 'f') continue;
      fk.columns.forEach((col, i) => {
        const left = find(`${name}.${col}`);
        const right = find(`${fk.referencesTable}.${fk.referencesColumns[i]}`);
        if (left !== right) parent.set(left, right);
      });
    }
  for (const [name, row] of Object.entries(rows))
    for (const col of Object.keys(row))
      row[col] = values.get(find(`${name}.${col}`)) ?? row[col];
  const seedFailures = [];
  let seededTables = 0;
  const insertedRows = new Map();
  const planFile = seedFileName(snapshot.release);
  for (const entry of [...supplied.values(), ...empty.values()])
    if (!rows[entry.table])
      seedFailures.push(
        `${entry.table}: stale entry in ${planFile}: it is not a model table of smrt ${snapshot.release}. Remove it.`,
      );
  for (const entry of supplied.values()) {
    const known = snapshot.tables[entry.table]?.columns ?? {};
    for (const column of Object.keys(entry.row))
      if (rows[entry.table] && !known[column])
        seedFailures.push(
          `${entry.table}.${column}: stale supplied row in ${planFile}: the snapshot has no such column. Fix or remove it.`,
        );
  }
  await db.query('SET session_replication_role = replica');
  try {
    for (const [name, row] of Object.entries(rows)) {
      const table = snapshot.tables[name];
      let inserted;
      let genericError;
      try {
        inserted = await insertRow(db, name, row, table, true);
      } catch (error) {
        genericError = error;
      }
      if (!genericError) {
        // The generic row works, so the plan entry is no longer needed.
        if (supplied.has(name))
          seedFailures.push(
            `${name}: stale supplied row in ${planFile}: the generic seeder now seeds this table. Remove the entry.`,
          );
        if (empty.has(name))
          seedFailures.push(
            `${name}: stale emptyByDesign entry in ${planFile}: the table accepts a seeded row. Remove the entry.`,
          );
        insertedRows.set(name, inserted.rows[0]);
        seededTables++;
        continue;
      }
      if (empty.has(name)) continue;
      const entry = supplied.get(name);
      if (!entry) {
        seedFailures.push(
          `${name}: could not seed a row: ${genericError.message}. Supply a minimal row in ${planFile} or list the table as emptyByDesign with a reason.`,
        );
        continue;
      }
      if (Object.keys(entry.row).some((column) => !table.columns[column]))
        continue; // already reported as stale above
      try {
        inserted = await insertRow(db, name, entry.row, table, true);
        rows[name] = entry.row;
        insertedRows.set(name, inserted.rows[0]);
        seededTables++;
      } catch (error) {
        seedFailures.push(
          `${name}: the supplied row in ${planFile} could not be inserted: ${error.message} (the generic row failed with: ${genericError.message})`,
        );
      }
    }
    // Defaults are evaluated by PostgreSQL. Resolve required references to
    // those actual seeded values, including non-PK unique/default columns.
    for (const [name, table] of Object.entries(snapshot.tables)) {
      const inserted = insertedRows.get(name);
      if (!inserted) continue;
      const updates = new Map();
      for (const fk of table.constraints ?? []) {
        if (fk.type !== 'f') continue;
        const parent = insertedRows.get(fk.referencesTable);
        if (!parent) continue;
        fk.columns.forEach((column, i) => {
          if (!Object.hasOwn(rows[name], column)) return;
          const value = parent[fk.referencesColumns[i]];
          if (JSON.stringify(inserted[column]) !== JSON.stringify(value))
            updates.set(column, value);
        });
      }
      if (!updates.size) continue;
      const values = [...updates.values()];
      const set = [...updates.keys()].map(
        (column, i) => `${quote(column)}=$${i + 1}`,
      );
      const where = (table.primaryKey ?? []).map((column) => {
        values.push(inserted[column]);
        return `${quote(column)}=$${values.length}`;
      });
      try {
        await db.query(
          `UPDATE ${quote(name)} SET ${set.join(', ')}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
          values,
        );
      } catch (error) {
        seedFailures.push(
          `${name}: could not align seeded foreign keys: ${error.message}`,
        );
      }
    }
    // Foreign keys are not enforced while seeding (replica role), so confirm the
    // rows would survive if they were: no seeded reference may point at nothing.
    for (const [name, table] of Object.entries(snapshot.tables)) {
      if (!insertedRows.has(name)) continue;
      for (const fk of table.constraints ?? []) {
        if (fk.type !== 'f') continue;
        const join = fk.columns
          .map(
            (column, i) =>
              `p.${quote(fk.referencesColumns[i])} = c.${quote(column)}`,
          )
          .join(' AND ');
        const present = fk.columns
          .map((column) => `c.${quote(column)} IS NOT NULL`)
          .join(' AND ');
        try {
          const { rows: dangling } = await db.query(
            `SELECT 1 FROM ${quote(name)} c WHERE ${present} AND NOT EXISTS (SELECT 1 FROM ${quote(fk.referencesTable)} p WHERE ${join}) LIMIT 1`,
          );
          if (dangling.length)
            seedFailures.push(
              `${name}.${fk.columns.join(',')}: the seeded value points at no row in ${fk.referencesTable} (${fk.name})`,
            );
        } catch (error) {
          seedFailures.push(
            `${name}.${fk.columns.join(',')}: could not check the seeded reference to ${fk.referencesTable}: ${error.message}`,
          );
        }
      }
    }
  } finally {
    await db.query('SET session_replication_role = origin');
  }
  return { seededTables, seedFailures };
}

function describeStops(result) {
  return [
    ...(result.stops ?? []).map(
      (stop) =>
        `${stop.change.table}.${stop.change.name ?? stop.change.foreignKey?.column ?? '(table)'}: ${stop.message} (${stop.reason})`,
    ),
    ...(result.packageStops ?? []).map((stop) => stop.message),
    ...(result.releaseStop ? [result.releaseStop.message] : []),
    ...(result.heldBack ?? []).map((held) => `Held back: ${held.description}`),
  ];
}
export function validateLeftovers(entries) {
  if (!Array.isArray(entries))
    throw new Error('leftover-columns.json must be an array');
  const seen = new Set();
  for (const entry of entries) {
    if (
      ![entry.table, entry.column, entry.since, entry.reason].every(
        (value) => typeof value === 'string' && value.trim(),
      )
    )
      throw new Error(
        'Each leftover column needs table, column, since and a non-empty reason',
      );
    compareReleases(entry.since, entry.since);
    const key = `${entry.table}.${entry.column}`;
    if (seen.has(key)) throw new Error(`Duplicate leftover entry: ${key}`);
    seen.add(key);
  }
  return entries;
}

async function retainedRows(db, table) {
  const { rows } = await db.query(
    `SELECT to_jsonb(source)::text AS row FROM "public".${quote(table)} AS source ORDER BY 1`,
  );
  return rows.map(({ row }) => row);
}

export async function rehearse({
  snapshot,
  label = snapshot.release,
  root,
  build,
  leftovers = [],
  retainedSources = [],
  seedPlan,
  createDb,
  inspect,
  checkStaleLeftovers = true,
  onProgress = () => {},
}) {
  build ??= await loadBuild(root);
  validateLeftovers(leftovers);
  const failures = [];
  const matchedLeftovers = new Set();
  let seededTables = 0;
  let seedFailures = [];
  const retiredChecked = [];
  const retainedChecked = [];
  const archivedBefore = new Map();
  const heldArchives = new Set(
    retainedSources
      .filter(({ table }) => snapshotModelTables(snapshot).has(table))
      .map(({ table }) => table),
  );
  let db;
  let planned;
  try {
    onProgress(
      `${label}: restoring ${Object.keys(snapshot.tables).length} table(s)`,
    );
    db = await restore(snapshot, { root, createDb });
    ({ seededTables, seedFailures } = await seed(db, snapshot, seedPlan));
    onProgress(`${label}: seeded ${seededTables} table(s)`);
    // Rule 6: a table that holds no row proves nothing. The upgrade still runs
    // below so one run reports every problem, but the gate cannot pass.
    failures.push(
      ...seedFailures.map(
        (failure) => `Seeding smrt ${snapshot.release}: ${failure}`,
      ),
    );
    // A retired table the snapshot holds is restored in its real shape and
    // seeded, so the upgrade compares its definitions with the table the
    // release created, not with a fixture (#5005).
    const listTables = async () =>
      new Set(
        (
          await db.query(
            `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')`,
          )
        ).rows.map((row) => row.name),
      );
    const heldRetired = (build.ObjectRegistry.getRetiredTables?.() ?? []).filter(
      (entry) => snapshotModelTables(snapshot).has(entry.table),
    );
    if (heldRetired.length) {
      const restored = await listTables();
      for (const entry of heldRetired)
        if (!restored.has(entry.table))
          failures.push(
            `Retired table ${entry.table} was not restored from the smrt ${snapshot.release} snapshot, so the rehearsal proves nothing about its retirement.`,
          );
    }
    if (heldArchives.size) {
      const restored = await introspect(db, snapshot.release, {
        normalize: false,
        includeTables: heldArchives,
      });
      for (const table of heldArchives) {
        const shape = restored.tables[table];
        if (
          !shape ||
          stableJSON(shape) !== stableJSON(snapshot.tables[table])
        ) {
          failures.push(
            `Retained source ${table}: restored schema differs from the smrt ${snapshot.release} snapshot.`,
          );
          continue;
        }
        const rows = await retainedRows(db, table);
        if (!rows.length) {
          failures.push(
            `Retained source ${table}: no seeded rows; the rehearsal proves nothing about data retention.`,
          );
          continue;
        }
        archivedBefore.set(table, { shape, rows });
      }
    }
    onProgress(`${label}: applying the upgrade`);
    const result = await build.migrateSmrtSchemas({
      db,
      packageName: '@happyvertical/release-gate',
      engineHint: 'postgres',
      postgresSafe: false,
      useConcurrentIndexes: false,
    });
    if (result.refused || result.hasManualDrift)
      failures.push(...describeStops(result));
    if (result.refused && !failures.length)
      failures.push('Migrate was refused without a reason');
    if (!result.refused) {
      // A snapshot that holds a table a package declares retired: it is gone
      // after the upgrade (#5005).
      const live = await listTables();
      for (const entry of heldRetired) {
        retiredChecked.push(entry.table);
        if (live.has(entry.table))
          failures.push(
            `Retired table ${entry.table} is still there after the upgrade from smrt ${snapshot.release}.`,
          );
        // Dropped by its retirement, which matched the restored table.
        else if (
          !result.statements.includes(
            `DROP TABLE IF EXISTS "public"."${entry.table}"`,
          )
        )
          failures.push(
            `Retired table ${entry.table} went away in the upgrade from smrt ${snapshot.release}, but not by its retirement.`,
          );
      }
      onProgress(`${label}: checking convergence`);
      const pending = await build.getPendingSchemaStatements(db, {
        engineHint: 'postgres',
      });
      if (
        pending.hasChanges ||
        pending.hasManualDrift ||
        pending.statements.length
      ) {
        failures.push(`Migration did not converge from ${snapshot.release}`);
        failures.push(...describeStops(pending.decision));
        for (const change of pending.diff.changes)
          failures.push(
            `${change.table}.${change.name ?? '(table)'}: ${change.description ?? change.type}`,
          );
        failures.push(...pending.statements);
      }
    }
  } catch (error) {
    const statement =
      error.query ?? error.sql ?? error.statement ?? error.cause?.query;
    failures.push(
      `Upgrade from ${snapshot.release}: ${error.message}${statement ? `; statement: ${statement}` : ''}`,
    );
    if (db) {
      try {
        planned = await build.getPendingSchemaStatements(db, {
          engineHint: 'postgres',
        });
      } catch {
        /* Preserve the migration error when inspection also fails. */
      }
    }
    if (planned)
      failures.push(
        ...planned.statements.map((sql) => `Planned statement: ${sql}`),
      );
  }
  try {
    if (db) {
      const live = await introspect(db, snapshot.release, { normalize: false });
      const schemas = build.ObjectRegistry.getAllSchemasAsDefinitions();
      const systemShapes = getSystemTableShapes('postgres');
      for (const [name, before] of archivedBefore) {
        if (
          Object.hasOwn(schemas, name) ||
          systemShapes.has(name) ||
          bookkeepingTables.has(name)
        ) {
          failures.push(
            `Retained source ${name}: the source has active or system storage.`,
          );
          continue;
        }
        const after = live.tables[name];
        if (!after || stableJSON(after) !== stableJSON(before.shape)) {
          failures.push(
            `Retained source ${name}: the upgrade changed or removed its published schema.`,
          );
        } else if (
          stableJSON(await retainedRows(db, name)) !== stableJSON(before.rows)
        ) {
          failures.push(
            `Retained source ${name}: the upgrade changed or removed its seeded rows.`,
          );
        } else {
          retainedChecked.push(name);
        }
      }
      const oldModels = new Set(
        snapshot.modelTables ??
          Object.keys(snapshot.tables).filter(
            (name) => !bookkeepingTables.has(name),
          ),
      );
      const verifiedArchives = new Set(retainedChecked);
      for (const [tableName, table] of Object.entries(live.tables)) {
        if (verifiedArchives.has(tableName)) continue;
        if (
          !schemas[tableName] &&
          !oldModels.has(tableName) &&
          !systemShapes.has(tableName)
        )
          continue;
        const declaredColumns =
          schemas[tableName]?.columns ??
          Object.fromEntries(
            (systemShapes.get(tableName)?.columns ?? []).map((column) => [
              column.name,
              column,
            ]),
          );
        for (const column of Object.keys(table.columns)) {
          if (!table.columns[column] || declaredColumns[column]) continue;
          const key = `${tableName}.${column}`;
          const meta = table.columns[column];
          const count = Number(
            (
              await db.query(
                `SELECT COUNT(*) AS n FROM ${quote(tableName)} WHERE ${quote(column)} IS NOT NULL`,
              )
            ).rows[0].n,
          );
          const entry = leftovers.find(
            (item) => item.table === tableName && item.column === column,
          );
          if (entry) matchedLeftovers.add(key);
          if (meta.notNull && meta.default == null)
            failures.push(
              `${key}: NOT NULL orphan without a default blocks new inserts (from smrt ${snapshot.release})`,
            );
          if (count && !entry)
            failures.push(
              `${key}: column no longer declared holds ${count} non-NULL row(s) from smrt ${snapshot.release}`,
            );
        }
      }
      await inspect?.(db);
    }
  } catch (error) {
    failures.push(`Inspect upgrade from ${snapshot.release}: ${error.message}`);
  } finally {
    await db?.close();
  }
  if (checkStaleLeftovers)
    for (const entry of leftovers)
      if (!matchedLeftovers.has(`${entry.table}.${entry.column}`))
        failures.push(`Stale leftover entry: ${entry.table}.${entry.column}`);
  return {
    label,
    release: snapshot.release,
    failures,
    seededTables,
    seedFailures,
    matchedLeftovers: [...matchedLeftovers],
    retiredChecked,
    retainedChecked,
    ok: failures.length === 0,
  };
}

/**
 * The tables a snapshot holds as models (not smrt's bookkeeping tables).
 */
function snapshotModelTables(snapshot) {
  return new Set(
    snapshot.modelTables ??
      Object.keys(snapshot.tables).filter((name) => !bookkeepingTables.has(name)),
  );
}

/**
 * The declared retirements (#5005) against the release snapshots, without a
 * database. Each failure names the table.
 *
 * - A declaration whose table is in no supported snapshot is stale: the list
 *   shrinks over time, so it fails until the declaration is removed.
 * - `lastOwner` must be a class that declared the table, in every supported
 *   snapshot that holds it. Who declared what comes from the release's owners
 *   file (`owners/<release>.json`), written by
 *   `scripts/retired-table-facts.mjs owners` from that release's published
 *   manifests; a snapshot without one cannot vouch for the owner, and fails
 *   naming the command.
 * - A package retires only a table its own models declared: `lastOwner` must
 *   be a class of the declaring package.
 * - Every supported snapshot that holds the table matches one of the
 *   declaration's `definitions` column for column, by name. The definitions
 *   are the published manifests projected through this build's core; a base
 *   column or reference kind core gained since that release would appear in
 *   them and not in the release's tables, and migrate would then refuse the
 *   retirement. This fails it at build time instead. (Types are proven by the
 *   rehearsal: migrate compares each definition with the restored table.)
 *
 * `supported` are the snapshots at or after the oldest supported release;
 * `owners` maps a release to its owners file, when it has one.
 */
export function checkRetiredDeclarations({ retired, supported, owners }) {
  const failures = [];
  for (const entry of retired) {
    const where = `Retired table ${entry.table} (${entry.packageName})`;
    if (!entry.lastOwner.startsWith(`${entry.packageName}:`))
      failures.push(
        `${where}: lastOwner ${entry.lastOwner} is not a class of ${entry.packageName}. A package may retire only a table its own models declared.`,
      );
    const holding = supported.filter((snapshot) =>
      snapshotModelTables(snapshot).has(entry.table),
    );
    if (!holding.length) {
      failures.push(
        `${where}: stale. The table is in no supported release snapshot (${supported.map((snapshot) => snapshot.release).join(', ') || 'none'}). Remove the declaration.`,
      );
      continue;
    }
    for (const snapshot of holding) {
      const physical = Object.keys(
        snapshot.tables[entry.table]?.columns ?? {},
      ).sort();
      const definitions = entry.definitions ?? [];
      const matching = definitions.find((definition) => {
        const declared = Object.keys(definition.columns ?? {}).sort();
        return declared.join(',') === physical.join(',');
      });
      if (!matching) {
        const tried = definitions.map((definition) => {
          const declared = new Set(Object.keys(definition.columns ?? {}));
          const lacks = physical.filter((name) => !declared.has(name));
          const extra = [...declared].filter((name) => !physical.includes(name));
          return `release ${definition.release}${lacks.length ? ` lacks ${lacks.join(', ')}` : ''}${extra.length ? `${lacks.length ? ' and' : ''} has ${extra.join(', ')}` : ''}`;
        });
        failures.push(
          `${where}: no definition has the columns smrt ${snapshot.release} created (${physical.join(', ')})${tried.length ? `: ${tried.join('; ')}` : ''}. Either that release's shape is not declared (run node scripts/retired-table-facts.mjs definition --package ${entry.packageName} --table ${entry.table} --release ${snapshot.release}) or this build's core projects the manifests differently from that release, and migrate would refuse the retirement.`,
        );
      }
      const recorded = owners?.get(snapshot.release)?.owners?.[entry.table];
      if (!recorded)
        failures.push(
          `${where}: smrt ${snapshot.release} has no owners file recording who declared the table, so lastOwner ${entry.lastOwner} cannot be checked. Run node scripts/retired-table-facts.mjs owners --release ${snapshot.release} to write owners/${snapshot.release}.json from that release's published manifests. Never edit the snapshot.`,
        );
      else if (!recorded.includes(entry.lastOwner))
        failures.push(
          `${where}: lastOwner ${entry.lastOwner} did not declare the table in smrt ${snapshot.release} (declared by ${recorded.join(', ')}).`,
        );
    }
  }
  return failures;
}

export function selectPrevious(snapshots, current, compare) {
  const versions = snapshots
    .filter((version) => compare(version, current) <= 0)
    .sort(compare);
  if (!versions.length)
    throw new Error(`No release snapshot at or before ${current}`);
  return versions.at(-1);
}
export function validateOldest(directory, compare) {
  const record = readJSON(path.join(directory, 'oldest-supported.json'));
  if (
    !record.decision?.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(record.recordedAt) ||
    !Array.isArray(record.history)
  )
    throw new Error('Invalid oldest-supported.json decision, date or history');
  if (record.snapshot !== `snapshots/${record.release}.json`)
    throw new Error(
      'Oldest supported release must match its snapshot file name',
    );
  const snapshot = readJSON(path.join(directory, record.snapshot));
  if (snapshot.release !== record.release)
    throw new Error('Oldest supported release does not match snapshot.release');
  compare(record.release, record.release);
  // Migrate warns about a database with no migrate record whose system tables
  // are older than this version, so a missing or wrong value would silence
  // the warning for every such database, or raise it for supported ones.
  if (
    typeof record.systemSchema !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(record.systemSchema)
  )
    throw new Error(
      'oldest-supported.json must name systemSchema, the system-table schema version (SMRT_SCHEMA_VERSION) of the oldest supported release',
    );
  if (record.systemSchema !== snapshot.systemSchema)
    throw new Error(
      'Oldest supported systemSchema does not match snapshot.systemSchema',
    );
  if (record.history.length) {
    if (
      !record.upgradeFirstTo ||
      !record.decision.includes(`smrt ${record.upgradeFirstTo}`)
    )
      throw new Error(
        'Oldest supported decision must name the release older databases must upgrade to first',
      );
    const firstHop = readJSON(
      path.join(directory, `snapshots/${record.upgradeFirstTo}.json`),
    );
    if (firstHop.release !== record.upgradeFirstTo)
      throw new Error('First-hop release must match its snapshot');
    for (const previous of record.history) {
      if (
        !previous.decision?.trim() ||
        compare(previous.release, record.release) >= 0
      )
        throw new Error('Invalid oldest supported release history');
    }
  }
  return record;
}
export function snapshotVersions(directory) {
  if (!existsSync(path.join(directory, 'snapshots'))) return [];
  return readdirSync(path.join(directory, 'snapshots'))
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5));
}
export function prune(directory, oldest, compare) {
  const versions = snapshotVersions(directory).sort(compare);
  const keep = new Set([
    oldest,
    ...versions.filter((version) => version !== oldest).slice(-2),
  ]);
  // A first-hop snapshot is executable provenance, so keep it as well.
  const record = readJSON(path.join(directory, 'oldest-supported.json'));
  if (record.upgradeFirstTo) keep.add(record.upgradeFirstTo);
  for (const version of versions)
    if (!keep.has(version)) {
      unlinkSync(path.join(directory, `snapshots/${version}.json`));
      const plan = path.join(directory, seedFileName(version));
      if (existsSync(plan)) unlinkSync(plan);
      // The owners file goes with its snapshot (#5005).
      const owners = path.join(directory, ownersFileName(version));
      if (existsSync(owners)) unlinkSync(owners);
    }
  return [...keep].sort(compare);
}
export function moveOldest({
  directory,
  to,
  upgradeFirstTo,
  reason,
  compare,
  recordedAt = new Date().toISOString().slice(0, 10),
}) {
  if (!to || !upgradeFirstTo || !reason?.trim())
    throw new Error(
      'move-oldest requires --to, --upgrade-first-to and --reason',
    );
  const previous = validateOldest(directory, compare);
  if (compare(to, previous.release) <= 0)
    throw new Error('Oldest supported release must move forward');
  let systemSchema;
  for (const version of [to, upgradeFirstTo]) {
    const snapshot = readJSON(
      path.join(directory, `snapshots/${version}.json`),
    );
    if (snapshot.release !== version)
      throw new Error(`Snapshot does not match ${version}`);
    if (version === to) systemSchema = snapshot.systemSchema;
  }
  assertSystemSchema(systemSchema, `Snapshot ${to}`);
  if (
    compare(upgradeFirstTo, previous.release) < 0 ||
    compare(upgradeFirstTo, to) >= 0
  )
    throw new Error(
      'First upgrade release must be supported by the old floor and older than the new floor',
    );
  const { history, ...oldRecord } = previous;
  const next = {
    release: to,
    snapshot: `snapshots/${to}.json`,
    systemSchema,
    decision: `${reason.trim()} Older databases must first upgrade with smrt ${upgradeFirstTo}.`,
    upgradeFirstTo,
    recordedAt,
    history: [...history, oldRecord],
  };
  writeFileSync(
    path.join(directory, 'oldest-supported.json'),
    stableJSON(next),
  );
  return next;
}

/** A snapshot must not hold fewer than this share of the previous one's model tables. */
export const MIN_MODEL_TABLE_SHARE = 0.9;
/**
 * Refuse a snapshot that cannot prove an upgrade: one with no tables, no model
 * tables, or markedly fewer model tables than the previous snapshot (#4933).
 * An empty snapshot restores nothing, so the rehearsal would pass vacuously.
 */
/**
 * A system-table schema version (`SMRT_SCHEMA_VERSION`) is three numbers.
 * Migrate dates a database that has no migrate record by it, so a snapshot
 * without one, or a floor record with a malformed one, would silence or
 * misdirect that warning.
 */
export function assertSystemSchema(value, label) {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value))
    throw new Error(
      `${label} must record systemSchema, the system-table schema version as major.minor.patch; got ${JSON.stringify(value)}`,
    );
}

export function assertSnapshotPlausible(snapshot, previous) {
  const label = `release snapshot ${snapshot.release}`;
  assertSystemSchema(snapshot.systemSchema, label);
  const count = snapshot.modelTables?.length ?? 0;
  if (!Object.keys(snapshot.tables ?? {}).length || count === 0)
    throw new Error(
      `Refusing ${label}: it holds ${count} model table(s) and ${Object.keys(snapshot.tables ?? {}).length} table(s). Rebuild with a clean build (pnpm build --force) and capture again.`,
    );
  const before = previous?.modelTables?.length ?? 0;
  if (before && count < before * MIN_MODEL_TABLE_SHARE)
    throw new Error(
      `Refusing ${label}: ${count} model table(s) is fewer than ${MIN_MODEL_TABLE_SHARE * 100}% of the ${before} in ${previous.release}. Rebuild with a clean build and capture again.`,
    );
}
/** The repository this script runs from: its core projects manifests. */
const harnessRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

export async function check({
  root,
  directory = path.join(root, 'packages/core/release-upgrade'),
  report = console.log,
  // Opt in (`check --verify-owners`): regenerate the owners files and
  // definitions of the supported snapshots from npm and compare (#5005).
  verifyOwners = false,
  verify = verifyRetiredFactsOnline,
}) {
  const build = await loadBuild(root);
  const versions = snapshotVersions(directory);
  if (!versions.length)
    throw new Error(
      'No release snapshots. Save the first supported release before checking upgrades.',
    );
  const oldest = validateOldest(directory, build.compareReleases);
  const previous = selectPrevious(
    versions,
    build.release,
    build.compareReleases,
  );
  const selected = [...new Set([previous, oldest.release])];
  report(
    `Previous: ${previous}; oldest supported: ${oldest.release}${selected.length === 1 ? ' (same snapshot; rehearsing once)' : ''}`,
  );
  const leftovers = validateLeftovers(
    readJSON(path.join(directory, 'leftover-columns.json')),
  );
  validateSeedFiles(directory, versions);
  const ordered = [...versions].sort(build.compareReleases);
  ordered.forEach((release, index) =>
    assertSnapshotPlausible(
      readJSON(path.join(directory, `snapshots/${release}.json`)),
      index
        ? readJSON(path.join(directory, `snapshots/${ordered[index - 1]}.json`))
        : undefined,
    ),
  );
  // Owners files are checked with their snapshots (#5005).
  const snapshots = new Map(
    versions.map((version) => [
      version,
      readJSON(path.join(directory, `snapshots/${version}.json`)),
    ]),
  );
  validateOwnersFiles(directory, snapshots);
  // Table ownership contracts use every supported published snapshot.
  const supportedVersions = versions
    .filter((version) => build.compareReleases(version, oldest.release) >= 0)
    .filter((version) => build.compareReleases(version, build.release) <= 0);
  const supported = supportedVersions.map((version) => snapshots.get(version));
  const owners = new Map(
    supportedVersions.map((version) => [
      version,
      readOwnersOverlay(directory, version),
    ]),
  );
  const archiveFile = path.join(directory, 'retained-source-tables.json');
  const archives = existsSync(archiveFile) ? readJSON(archiveFile) : [];
  const workspaceNames = Array.isArray(archives) && archives.some((entry) => entry?.removedPackage)
    ? new Set((await discoverWorkspaces(root)).map(({ name }) => name))
    : undefined;
  const retainedSources = validateRetainedSources(
    archives,
    {
      workspaceNames,
      snapshots: supported,
      owners,
      registry: build.ObjectRegistry,
      systemTables: new Set([
        ...bookkeepingTables,
        ...getSystemTableShapes('postgres').keys(),
      ]),
    },
  );
  const results = [];
  for (const release of selected) {
    const snapshot = readJSON(
      path.join(directory, `snapshots/${release}.json`),
    );
    if (snapshot.release !== release)
      throw new Error(`Snapshot file name does not match release ${release}`);
    const result = await rehearse({
      snapshot,
      root,
      build,
      leftovers,
      retainedSources,
      seedPlan: readSeedPlan(directory, release),
      label: release,
      checkStaleLeftovers: false,
      onProgress: report,
    });
    results.push(result);
    report(`${release}: seeded ${result.seededTables} table(s)`);
    for (const name of result.retainedChecked)
      report(`${release}: verified retained source ${name}`);
    for (const failure of result.failures)
      report(`FAIL ${release}: ${failure}`);
  }
  const retired = build.ObjectRegistry.getRetiredTables?.() ?? [];
  const retiredFailures = checkRetiredDeclarations({
    retired,
    supported,
    owners,
  });
  for (const failure of retiredFailures) report(`FAIL retired table: ${failure}`);
  // Asked for, so it fails when npm cannot answer rather than skipping.
  if (verifyOwners) {
    const verdict = await verify({
      root,
      directory,
      releases: supportedVersions,
      log: report,
    });
    report(verdict.message);
    for (const failure of verdict.failures)
      retiredFailures.push(`owners check: ${failure}`);
    if (verdict.state === 'skipped')
      retiredFailures.push(`owners check: ${verdict.message}`);
    for (const failure of verdict.failures) report(`FAIL owners: ${failure}`);
  }
  const matched = new Set(results.flatMap((result) => result.matchedLeftovers));
  const stale = leftovers.filter(
    (entry) => !matched.has(`${entry.table}.${entry.column}`),
  );
  for (const entry of stale)
    report(`FAIL stale leftover: ${entry.table}.${entry.column}`);
  const unrehearsedSources = retainedSources.filter(
    ({ table }) =>
      !selected.some((release) =>
        snapshotModelTables(snapshots.get(release)).has(table),
      ),
  );
  for (const { table } of unrehearsedSources)
    report(
      `FAIL retained source: ${table} is not exercised by either selected release.`,
    );
  const ok =
    results.every((result) => result.ok) &&
    stale.length === 0 &&
    unrehearsedSources.length === 0 &&
    retiredFailures.length === 0;
  report(
    `Release upgrade gate: ${ok ? 'PASS' : 'FAIL'} (${results.length} starting release(s), ${results.reduce((n, result) => n + result.failures.length, stale.length + retiredFailures.length + unrehearsedSources.length)} failure(s))`,
  );
  return { ok, results, stale, retiredFailures, unrehearsedSources };
}

/**
 * Write the owners overlay of `release` (#5005) from a built checkout's own
 * manifests: the checkout the snapshot is captured from, so no registry is
 * needed. The manifests are projected through `coreRoot`'s core (this
 * script's build), as `retired-table-facts.mjs refresh` and `check` project
 * the published ones, so the three agree.
 */
export async function writeSnapshotOwners({
  root,
  directory,
  release,
  coreRoot = harnessRoot,
}) {
  const facts = releaseFacts(
    await loadCore(coreRoot),
    loadCheckoutManifests({ root, release }),
  );
  return writeOwnersOverlay({ directory, release, owners: facts.owners });
}

/**
 * Capture the built checkout's snapshot, write its empty seed plan and its
 * owners overlay (from the same checkout), prune, and, when npm can answer,
 * check the overlay and the release's definitions against the published
 * manifests (skipped with a message when it cannot). A check that finds a
 * difference fails the save after the files are written.
 */
export async function save({
  root,
  directory,
  captureSnapshot = capture,
  coreRoot = harnessRoot,
  verify = verifyRetiredFactsOnline,
  report = console.log,
}) {
  const snapshot = await captureSnapshot({ root });
  mkdirSync(path.join(directory, 'snapshots'), { recursive: true });
  const build = await loadBuild(root, { manifests: false });
  const compare = build.compareReleases ?? compareReleases;
  const oldest = validateOldest(directory, compare);
  // Every snapshot already saved must name its system schema before this one
  // is written or anything is pruned: `check` refuses an undated snapshot that
  // survives pruning, and pruning must not hide one. The release this capture
  // replaces is skipped: saving it again is how it is repaired.
  for (const release of snapshotVersions(directory)) {
    if (release === snapshot.release) continue;
    assertSystemSchema(
      readJSON(path.join(directory, `snapshots/${release}.json`)).systemSchema,
      `release snapshot ${release}`,
    );
  }
  const older = snapshotVersions(directory)
    .filter((version) => compare(version, snapshot.release) < 0)
    .sort(compare)
    .at(-1);
  assertSnapshotPlausible(
    snapshot,
    older
      ? readJSON(path.join(directory, `snapshots/${older}.json`))
      : undefined,
  );
  writeFileSync(
    path.join(directory, `snapshots/${snapshot.release}.json`),
    stableJSON(snapshot),
  );
  // Every snapshot has its seed plan, empty until a table needs an entry.
  mkdirSync(path.join(directory, 'seed'), { recursive: true });
  if (!existsSync(path.join(directory, seedFileName(snapshot.release))))
    writeFileSync(
      path.join(directory, seedFileName(snapshot.release)),
      stableJSON(emptySeedPlan()),
    );
  // And its owners overlay, from the checkout it was captured from.
  const owners = await writeSnapshotOwners({
    root,
    directory,
    release: snapshot.release,
    coreRoot,
  });
  const kept = prune(directory, oldest.release, compare);
  const verdict = await verify({
    root: coreRoot,
    directory,
    releases: [snapshot.release],
    log: (line) => console.error(line),
  });
  report(verdict.message);
  if (verdict.state === 'failed')
    throw new Error(
      `${verdict.message}:\n${verdict.failures.join('\n')}\nThe snapshot and ${path.relative(directory, owners)} were written; regenerate with ${'pnpm release-upgrade:refresh-owners'} and compare.`,
    );
  return { snapshot, kept, owners, verified: verdict.state };
}
