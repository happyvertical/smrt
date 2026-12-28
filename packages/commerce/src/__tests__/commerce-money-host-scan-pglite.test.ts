/**
 * Old-format money detection on a host that gives commerce no database address
 * (#6515): the scan runs through the runner the host declared on the handle,
 * past the caller's row policies, and never on a connection of commerce's own.
 *
 * In-process PGlite. The caller's handle reports an unreachable `postgres:`
 * URL and runs every statement as a role that row policies apply to, as an
 * app-shell worker's handle does.
 */
import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  type DatabaseInterface,
  declarePermissionIndependentScan,
} from '@happyvertical/smrt-core/migrations';
import * as sql from '@happyvertical/sql';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { withDocumentMoneyTransaction } from '../document-money-internal.js';
import '../index.js';
import {
  assertCommerceMoneySchemaCurrent,
  assertTenantMoneyCurrent,
  COMMERCE_DATA_NEEDS_UPGRADE,
  findTenantlessMoneyDocuments,
  tenantHasMoneyDocuments,
} from '../upgrade/detect.js';

vi.mock('@happyvertical/sql', async (original) => {
  const actual = await original<typeof import('@happyvertical/sql')>();
  return { ...actual, getDatabase: vi.fn(actual.getDatabase) };
});

const TABLES = [
  'invoices',
  'invoice_line_items',
  'contracts',
  'contract_line_items',
  'tax_settings',
];
const ROLE = 'commerce_member_6515';

describe('money detection through a host-declared scan (#6515)', () => {
  let db: DatabaseInterface;
  const current = randomUUID();
  const old = randomUUID();

  /** A handle that runs each statement as the restricted role. */
  const handle = (systemContext: boolean): DatabaseInterface => {
    const as = <T>(run: (tx: DatabaseInterface) => Promise<T>): Promise<T> => {
      if (!db.transaction) throw new Error('PGlite supports transactions');
      return db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE ${ROLE}`);
        await tx.query(
          "SELECT set_config('smrt.system_context', ?, true)",
          String(systemContext),
        );
        return run(tx);
      });
    };
    const made = {
      // Unique per handle: a pass is cached by URL for the whole process.
      url: `postgres://broker.invalid/app/${randomUUID()}`,
      engine: 'postgres',
      client: {},
      query: (text: string, ...values: unknown[]) =>
        as((tx) => tx.query(text, ...values)),
      tableExists: (table: string) => as((tx) => tx.tableExists(table)),
      transaction: <T>(run: (tx: DatabaseInterface) => Promise<T>) =>
        run({ ...made, client: {} } as unknown as DatabaseInterface),
    };
    return made as unknown as DatabaseInterface;
  };

  /** The caller's handle, with a runner that raises the setting for the scan. */
  const hosted = () => {
    const caller = handle(false);
    const runner = vi.fn((scan: (scanDb: DatabaseInterface) => unknown) =>
      scan(handle(true)),
    );
    declarePermissionIndependentScan(caller, runner as never);
    return { caller, runner };
  };

  const invoice = (tenantId: string | null, status: string) => {
    const id = randomUUID();
    return db.query(
      `INSERT INTO invoices (id, slug, tenant_id, kind, status, invoice_number, currency)
       VALUES (?, ?, ?, 'invoice', ?, ?, 'CAD')`,
      id,
      id,
      tenantId,
      status,
      `HS-${id.slice(0, 8)}`,
    );
  };

  beforeAll(async () => {
    db = await getTestDatabase({
      type: 'pglite',
      classes: [
        'Invoice',
        'InvoiceLineItem',
        'Contract',
        'ContractLineItem',
        'TaxSettings',
      ],
    });
    for (const tenantId of [current, old])
      await db.query(
        'INSERT INTO tax_settings (id, slug, tenant_id) VALUES (?, ?, ?)',
        randomUUID(),
        tenantId,
        tenantId,
      );
    await invoice(current, 'draft');
    // Issued without a money snapshot: the current model never writes this.
    await invoice(old, 'sent');
    await db.query(`CREATE ROLE ${ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    for (const table of TABLES) {
      await db.query(`GRANT SELECT ON ${table} TO ${ROLE}`);
      await db.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    }
    // Settings are readable; documents only in system context.
    await db.query('CREATE POLICY open ON tax_settings USING (true)');
    for (const table of TABLES.slice(0, 4))
      await db.query(
        `CREATE POLICY system_only ON ${table} USING (current_setting('smrt.system_context', true) = 'true')`,
      );
  }, 60_000);

  afterAll(async () => {
    await db?.close?.();
  });

  beforeEach(() => {
    vi.mocked(sql.getDatabase).mockClear();
  });

  it('scans through the declared runner and opens no connection', async () => {
    const { caller, runner } = hosted();
    await assertCommerceMoneySchemaCurrent(caller);
    expect(runner).toHaveBeenCalledTimes(1);
    await assertTenantMoneyCurrent(caller, current);
    expect(runner).toHaveBeenCalledTimes(2);
    expect(await tenantHasMoneyDocuments(caller, current)).toBe(true);
    expect(sql.getDatabase).not.toHaveBeenCalled();
  });

  it('finds the runner from a money transaction, by its executor or its root', async () => {
    const { caller, runner } = hosted();
    await withDocumentMoneyTransaction(caller, (tx) =>
      assertTenantMoneyCurrent(tx, current),
    );
    expect(runner).toHaveBeenCalled();
    // A frozen handle hands out executors the declaration cannot follow.
    const frozen = Object.freeze(handle(false));
    const rootRunner = vi.fn((scan: (scanDb: DatabaseInterface) => unknown) =>
      scan(handle(true)),
    );
    declarePermissionIndependentScan(frozen, rootRunner as never);
    await withDocumentMoneyTransaction(frozen, (tx) =>
      assertTenantMoneyCurrent(tx, current),
    );
    expect(rootRunner).toHaveBeenCalled();
    expect(sql.getDatabase).not.toHaveBeenCalled();
  });

  it('refuses a tenant whose old documents the caller cannot see', async () => {
    const { caller } = hosted();
    const visible = await caller.query('SELECT id FROM invoices');
    expect(visible.rows).toEqual([]);
    await expect(assertTenantMoneyCurrent(caller, old)).rejects.toMatchObject({
      code: COMMERCE_DATA_NEEDS_UPGRADE,
      tenantId: old,
    });
    // A refusal is not cached as a pass.
    await expect(assertTenantMoneyCurrent(caller, old)).rejects.toMatchObject({
      code: COMMERCE_DATA_NEEDS_UPGRADE,
    });
    // The control: a "runner" with the caller's own rights sees no document
    // and passes, so the refusal above is the raised scan's doing.
    const wrong = handle(false);
    declarePermissionIndependentScan(wrong, (scan) => scan(wrong));
    await expect(assertTenantMoneyCurrent(wrong, old)).resolves.toBe(undefined);
  });

  it('refuses the database for a hidden document without a tenant', async () => {
    await invoice(null, 'draft');
    try {
      const { caller } = hosted();
      expect(await findTenantlessMoneyDocuments(caller)).toHaveLength(1);
      await expect(
        assertCommerceMoneySchemaCurrent(caller),
      ).rejects.toMatchObject({ code: COMMERCE_DATA_NEEDS_UPGRADE });
    } finally {
      await db.query('DELETE FROM invoices WHERE tenant_id IS NULL');
    }
  });

  it('still opens its own connection without a declaration, and throws when it cannot', async () => {
    const caller = handle(false);
    // Nothing listens on port 1.
    const url = 'postgres://127.0.0.1:1/none';
    Object.assign(caller, { url });
    for (let attempt = 0; attempt < 2; attempt++)
      await expect(assertTenantMoneyCurrent(caller, old)).rejects.toThrow(
        /ECONNREFUSED|connect/i,
      );
    expect(sql.getDatabase).toHaveBeenCalledWith({
      type: 'postgres',
      url,
      cache: false,
      max: 1,
    });
  });

  it('passes a failing runner on instead of scanning another way', async () => {
    const caller = handle(false);
    declarePermissionIndependentScan(caller, async () => {
      throw new Error('the host could not raise the setting');
    });
    await expect(assertTenantMoneyCurrent(caller, current)).rejects.toThrow(
      'the host could not raise the setting',
    );
    expect(sql.getDatabase).not.toHaveBeenCalled();
  });
});
