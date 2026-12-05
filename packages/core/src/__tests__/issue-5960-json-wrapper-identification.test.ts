/**
 * #5960: since @happyvertical/sql 0.123 the JSON adapter has
 * `getTableSchema`, the structural marker core used to tell a native DuckDB
 * root apart (#3737). A wrapper that hides the JSON-only methods must never
 * be native DuckDB to core: a save through it reaches the table file, whether
 * it forwards `engine` or hides that too. One that forwards `engine` is the
 * JSON adapter, and the differ leaves its existing tables uncompared. A
 * native DuckDB root that hides its `engine` stays native DuckDB, so its
 * migrations keep UUID columns. Core sees each database only through the
 * wrapper here (Vitest isolates this file's module state).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SmrtCollection } from '../collection';
import { field } from '../decorators/index.js';
import {
  resolveMigrationEngine,
  SchemaComparer,
} from '../migrations/differ.js';
import {
  isJsonAdapterHandle,
  isKnownNativeDuckDbHandle,
} from '../native-duckdb';
import { SmrtObject } from '../object';
import { ObjectRegistry, smrt } from '../registry';

const TABLE = 'issue5960_wrapped_items';

@smrt({ tableName: 'issue5960_wrapped_items' })
class Issue5960WrappedItem extends SmrtObject {
  @field({ type: 'boolean' })
  enabled = true;
}

class Issue5960WrappedItems extends SmrtCollection<Issue5960WrappedItem> {
  static readonly _itemClass = Issue5960WrappedItem;
}

const JSON_ONLY = ['inferSchemaFromJSON', 'getTableLoadErrors'];

/** Forwards everything but the named members. */
function wrap(db: DatabaseInterface, hidden: Set<string>): DatabaseInterface {
  return new Proxy(db, {
    get(target, prop) {
      if (typeof prop === 'string' && hidden.has(prop)) return undefined;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    has(target, prop) {
      if (typeof prop === 'string' && hidden.has(prop)) return false;
      return Reflect.has(target, prop);
    },
  });
}

async function saveTwice(db: DatabaseInterface, dir: string) {
  const item = new Issue5960WrappedItem({ db, slug: 'item-1' });
  await item.initialize();
  await item.save();
  item.enabled = false;
  await item.save();
  const rows = JSON.parse(readFileSync(join(dir, `${TABLE}.json`), 'utf8'));
  return rows.find((row: { id: string }) => row.id === item.id)?.enabled;
}

describe('a wrapped JSON adapter is not native DuckDB (#5960)', () => {
  let dir: string;
  let raw: DatabaseInterface;
  let db: DatabaseInterface;

  beforeEach(async () => {
    ObjectRegistry.registerCollection(
      'Issue5960WrappedItem',
      Issue5960WrappedItems,
    );
    dir = mkdtempSync(join(tmpdir(), 'issue5960-json-wrapper-'));
    raw = await getDatabase({ type: 'json', url: dir });
    db = wrap(raw, new Set(JSON_ONLY));
  });

  afterEach(async () => {
    await raw?.close?.();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is identified by its engine although it has getTableSchema', () => {
    expect(typeof db.getTableSchema).toBe('function');
    expect(isJsonAdapterHandle(db)).toBe(true);
    expect(isKnownNativeDuckDbHandle(db)).toBe(false);
  });

  it('writes a save of an existing row to the table file', async () => {
    expect(await saveTwice(db, dir)).toBe(false);
  });

  it('is not native DuckDB when it hides its engine too', async () => {
    const bare = wrap(raw, new Set([...JSON_ONLY, 'engine']));
    expect(typeof bare.getTableSchema).toBe('function');
    expect(isKnownNativeDuckDbHandle(bare)).toBe(false);
    expect(await saveTwice(bare, dir)).toBe(false);
  });

  it('leaves its existing tables uncompared', async () => {
    // Declare a column the live table lacks: a compare would plan it.
    const schemas = ObjectRegistry.getAllSchemasAsDefinitions({
      tables: [TABLE],
    });
    const declared = schemas[TABLE];
    if (!declared) throw new Error('expected the declared schema');
    declared.columns = {
      ...declared.columns,
      issue5960_extra: { type: 'TEXT' },
    };
    const diff = await new SchemaComparer(db).compare(schemas);
    expect(diff.changes.filter((change) => change.table === TABLE)).toEqual([]);
  });
});

describe('a wrapped native DuckDB root stays native (#5960)', () => {
  let raw: DatabaseInterface;
  let db: DatabaseInterface;

  beforeEach(async () => {
    raw = await getDatabase({ type: 'duckdb', url: ':memory:' });
    db = wrap(raw, new Set(['engine']));
  });

  afterEach(async () => {
    await raw?.close?.();
  });

  it('is identified without its engine and migrates UUID columns as UUID', async () => {
    expect(isKnownNativeDuckDbHandle(db)).toBe(true);
    expect(resolveMigrationEngine(db)).toBe('duckdb');

    await raw.query('CREATE TABLE issue5960_native (id UUID PRIMARY KEY)');
    const diff = await new SchemaComparer(db).compare({
      issue5960_native: {
        tableName: 'issue5960_native',
        ddl: '',
        columns: {
          id: { type: 'UUID', primaryKey: true },
          related_id: { type: 'UUID' },
        },
        indexes: [],
        triggers: [],
        foreignKeys: [],
        dependencies: [],
        version: '1.0.0',
      },
    });
    const added = diff.changes.find(
      (change) => change.type === 'add_column' && change.name === 'related_id',
    );
    expect(added?.sql).toContain('"related_id" UUID');
  });
});
