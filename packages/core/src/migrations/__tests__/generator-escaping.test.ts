import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MigrationGenerator } from '../generator.js';

interface LoadedMigration {
  id: string;
  description: string;
  up(db: { query(sql: string): Promise<void> }): Promise<void>;
  down(db: { query(sql: string): Promise<void> }): Promise<void>;
}

/** Transpile and evaluate the generated module, recording what it runs. */
async function load(content: string) {
  const { outputText, diagnostics } = ts.transpileModule(content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });
  expect(diagnostics).toEqual([]);
  const module = { exports: {} as { default: LoadedMigration } };
  new Function('module', 'exports', outputText)(module, module.exports);
  const migration = module.exports.default;
  const up: string[] = [];
  const down: string[] = [];
  await migration.up({ query: async (sql) => void up.push(sql) });
  await migration.down({ query: async (sql) => void down.push(sql) });
  return { migration, up, down };
}

const generate = (
  statements: string[],
  options: { name: string; description?: string },
  format: 'sql' | 'typescript' = 'typescript',
) =>
  new MigrationGenerator({ format }).generateFromSQL(
    statements,
    statements,
    options,
  ).content;

const hostile = [
  "CHECK (code ~ '\\d+\\.\\w')",
  'SELECT \\`; globalThis.__injected = true; //',
  'SELECT `${globalThis.__injected = true}`',
  'SELECT \\${globalThis.__injected = true}',
  "SELECT '$$ $1', E'\\n', 'trailing \\",
  'SELECT 1\r\nFROM t\rWHERE 1\n',
];

describe('MigrationGenerator escaping', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-01-02T03:04:05.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { __injected?: boolean }).__injected;
  });

  it('runs exactly the given SQL from the generated module', async () => {
    const loaded = await load(generate(hostile, { name: '0001_hostile' }));
    expect(loaded.up).toEqual(hostile);
    expect(loaded.down).toEqual(hostile);
    expect((globalThis as { __injected?: boolean }).__injected).toBeUndefined();
  });

  it.each([
    'back\\slash and \\\' and \\"',
    'two\nlines\r\nand\u2028more',
    "closes */ globalThis.__injected = true; /* '",
    '${globalThis.__injected = true} `',
  ])('keeps the id and description %j as data', async (text) => {
    const loaded = await load(generate([], { name: text, description: text }));
    expect(loaded.migration.id).toBe(text);
    expect(loaded.migration.description).toBe(text);
    expect((globalThis as { __injected?: boolean }).__injected).toBeUndefined();
  });

  it('keeps a multi-line description inside the SQL header comment', () => {
    const content = generate(
      [],
      { name: '0001_x', description: 'one\nDROP TABLE users;\r\ntwo' },
      'sql',
    );
    expect(content).toContain('-- @description: one DROP TABLE users; two\n');
  });

  it('leaves ordinary TypeScript output unchanged', () => {
    const content = new MigrationGenerator({
      format: 'typescript',
    }).generateFromSQL(
      ['CREATE TABLE "a" ("id" TEXT DEFAULT \'x\')', 'SELECT $1, $$b$$'],
      ['DROP TABLE "a"'],
      { name: '0001_add_a', description: 'Add the "a" table\'s columns' },
    ).content;
    expect(content).toBe(`/**
 * Migration: 0001_add_a
 * Add the "a" table's columns
 *
 * Generated: 2026-01-02T03:04:05.000Z
 */

import type { Migration } from '@happyvertical/smrt-core';

export default {
  id: '0001_add_a',
  description: 'Add the "a" table\\'s columns',
  version: '1.0.0',

  up: async (db) => {
      await db.query(\`CREATE TABLE "a" ("id" TEXT DEFAULT 'x')\`);
      await db.query(\`SELECT \\$1, \\$\\$b\\$\\$\`);
  },

  down: async (db) => {
      await db.query(\`DROP TABLE "a"\`);
  },
} satisfies Migration;
`);
  });
});
