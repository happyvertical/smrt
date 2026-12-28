import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as appEngineEntry from '../../app-engine.js';
import * as migrationsEntry from '../index.js';
import {
  declarePermissionIndependentScan,
  type PermissionIndependentScanRunner,
  permissionIndependentScanFor,
} from '../permission-independent-scan.js';
import {
  declareRuntimeManagedDatabase,
  runtimeManagedDatabaseDeclaration,
} from '../runtime-managed-database.js';

const handles: DatabaseInterface[] = [];
const open = async () => {
  const db = await getDatabase({ type: 'sqlite', url: ':memory:' });
  handles.push(db);
  return db;
};
const runner = (db: DatabaseInterface): PermissionIndependentScanRunner =>
  vi.fn((scan) => scan(db)) as PermissionIndependentScanRunner;

/** An adapter whose transactions run on a client of their own, as `pg`'s do. */
const pooled = () => {
  const child = () => ({ client: {} }) as unknown as DatabaseInterface;
  return {
    client: {},
    transaction: async <T>(cb: (tx: DatabaseInterface) => Promise<T>) =>
      cb(child()),
    beginTransaction: async () => child(),
  } as unknown as DatabaseInterface & {
    transaction: NonNullable<DatabaseInterface['transaction']>;
    beginTransaction: NonNullable<DatabaseInterface['beginTransaction']>;
  };
};

describe('host-declared permission-independent scans (#6515)', () => {
  afterEach(async () => {
    for (const db of handles.splice(0)) await db.close?.();
  });

  it('answers the declared runner for the handle and its transactions', async () => {
    const db = await open();
    const run = runner(db);
    declarePermissionIndependentScan(db, run);
    expect(permissionIndependentScanFor(db)).toBe(run);
    await db.transaction?.(async (tx) => {
      expect(tx).not.toBe(db);
      expect(permissionIndependentScanFor(tx)).toBe(run);
    });
  });

  it('covers a derived handle that only shares the client', async () => {
    const db = await open();
    const run = runner(db);
    declarePermissionIndependentScan(db, run);
    const derived = { client: db.client } as DatabaseInterface;
    expect(permissionIndependentScanFor(derived)).toBe(run);
  });

  it('covers transactions that run on a client of their own', async () => {
    const db = pooled();
    const run = runner(db);
    declarePermissionIndependentScan(db, run);
    await db.transaction(async (tx) => {
      expect(permissionIndependentScanFor(tx)).toBe(run);
    });
    expect(permissionIndependentScanFor(await db.beginTransaction())).toBe(run);
  });

  it('answers nothing for an undeclared handle', async () => {
    const declared = await open();
    declarePermissionIndependentScan(declared, runner(declared));
    expect(permissionIndependentScanFor(await open())).toBeUndefined();
  });

  it('lives beside a runtime-managed declaration on one handle', async () => {
    const db = pooled();
    const run = runner(db);
    const declaration = {
      owner: '@test/host',
      reason: 'It builds the schema.',
    };
    declareRuntimeManagedDatabase(db, declaration);
    declarePermissionIndependentScan(db, run);
    await db.transaction(async (tx) => {
      expect(permissionIndependentScanFor(tx)).toBe(run);
      expect(runtimeManagedDatabaseDeclaration(tx)).toEqual(declaration);
    });
  });

  it('needs a handle and a runner', async () => {
    const db = await open();
    expect(() =>
      declarePermissionIndependentScan(null as never, runner(db)),
    ).toThrow(TypeError);
    expect(() =>
      declarePermissionIndependentScan(db, undefined as never),
    ).toThrow(TypeError);
  });

  it('is one registry behind both entries and every copy of core', async () => {
    const db = await open();
    const run = runner(db);
    appEngineEntry.declarePermissionIndependentScan(db, run);
    expect(migrationsEntry.permissionIndependentScanFor(db)).toBe(run);
    vi.resetModules();
    const copy = await import('../permission-independent-scan.js');
    expect(copy.permissionIndependentScanFor).not.toBe(
      permissionIndependentScanFor,
    );
    expect(copy.permissionIndependentScanFor(db)).toBe(run);
  });
});
