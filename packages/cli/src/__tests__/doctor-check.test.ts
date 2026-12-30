/**
 * Portable static source guardrails (`smrt doctor --check`, #6633).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatDoctorStaticCheckReport,
  runDoctorStaticCheck,
} from '../commands/doctor-check.js';
import { utilityCommands } from '../commands/utilities.js';

function writeProjectFile(
  root: string,
  relPath: string,
  content: string,
): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf-8');
}

describe('smrt doctor --check static source guardrails (#6633)', () => {
  const tempDirs: string[] = [];

  const createTempProject = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'smrt-doctor-check-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns ok: true with zero scanned files when src/ does not exist', () => {
    const root = createTempProject();
    const report = runDoctorStaticCheck(root);
    expect(report).toEqual({
      ok: true,
      findings: [],
      scannedFiles: 0,
      summary: { errors: 0, warnings: 0, info: 0 },
    });
  });

  it('passes a clean downstream project using module boundaries, integer minor units, requiredFor, and collection.create()', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      'src/lib/modules/billing/models/Invoice.ts',
      [
        "import { field, smrt, SmrtObject, tenantId } from '@happyvertical/smrt-core';",
        '',
        '@smrt()',
        'export class Invoice extends SmrtObject {',
        '  @tenantId()',
        "  tenantId = '';",
        '',
        "  @field({ required: true, requiredFor: 'identity' })",
        "  invoiceNumber = '';",
        '',
        '  amountMinor = 0;',
        '  taxRate = 0.0;',
        '}',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/lib/modules/billing/services/invoice-service.ts',
      [
        'export async function createInvoice(runtime: { getCollection: (n: string) => Promise<any> }, number: string) {',
        "  const invoices = await runtime.getCollection('Invoice');",
        '  return invoices.create({ invoiceNumber: number, amountMinor: 1999 });',
        '}',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/routes/+page.server.ts',
      [
        "import { env } from '$env/dynamic/private';",
        'export async function load() {',
        '  return { configured: Boolean(env.DATABASE_URL) };',
        '}',
        '',
      ].join('\n'),
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(true);
    expect(report.findings).toEqual([]);
    expect(report.scannedFiles).toBe(3);
    expect(report.summary).toEqual({ errors: 0, warnings: 0, info: 0 });
    expect(formatDoctorStaticCheckReport(report)[0]).toContain(
      'Static source guardrails passed (3 file(s) scanned)',
    );
  });

  it('(a) flags hand-written CREATE/ALTER/DROP TABLE outside migrations while allowing src/migrations/ and prose', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      'src/lib/server/setup.ts',
      [
        'export async function setup(db: { query: (sql: string) => Promise<void> }) {',
        "  await db.query('CREATE TABLE foo (id TEXT PRIMARY KEY)');",
        "  await db.query('ALTER TABLE bar ADD COLUMN baz TEXT');",
        '  // DROP TABLE commented_out',
        '  const msg = "failed to create table \'x\'";',
        '  return msg;',
        '}',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/migrations/001.ts',
      "export const up = 'CREATE TABLE allowed_in_migration (id TEXT)';\n",
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(false);
    expect(report.findings).toHaveLength(2);
    expect(report.findings.map((f) => f.code)).toEqual([
      'hand-written-ddl',
      'hand-written-ddl',
    ]);
    expect(report.findings[0]).toMatchObject({
      file: 'src/lib/server/setup.ts',
      line: 2,
      symbol: 'CREATE TABLE foo',
      severity: 'error',
    });
    expect(report.findings[1]).toMatchObject({
      file: 'src/lib/server/setup.ts',
      line: 3,
      symbol: 'ALTER TABLE bar',
      severity: 'error',
    });
  });

  it('(b) flags direct new Model(...) for local and manifest-declared models while allowing non-models and collection.create()', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      '.smrt/manifest.json',
      JSON.stringify({
        objects: {
          '@happyvertical/smrt-crm:Customer': {
            className: 'Customer',
            qualifiedName: '@happyvertical/smrt-crm:Customer',
          },
          '@happyvertical/smrt-crm:CustomerCollection': {
            className: 'CustomerCollection',
            extends: 'SmrtCollection',
          },
        },
      }),
    );

    writeProjectFile(
      root,
      'src/lib/models/Invoice.ts',
      [
        "import { smrt, SmrtObject } from '@happyvertical/smrt-core';",
        '@smrt()',
        'export class Invoice extends SmrtObject {}',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/lib/services/billing.ts',
      [
        "import { Customer, CustomerCollection, BillingService } from '@happyvertical/smrt-crm';",
        "import { Invoice } from '../models/Invoice.js';",
        '',
        'export async function run(col: { create: (d: Record<string, unknown>) => Promise<unknown> }) {',
        '  const a = new Invoice();',
        '  const b = new Customer();',
        '  const c = new CustomerCollection();',
        '  const s = new BillingService();',
        '  const map = new Map();',
        "  const err = new Error('boom');",
        '  const ok = await col.create({});',
        '  return { a, b, c, s, map, err, ok };',
        '}',
        '',
      ].join('\n'),
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(false);
    expect(report.findings).toHaveLength(2);
    expect(report.findings.map((f) => [f.code, f.symbol, f.line])).toEqual([
      ['direct-model-construction', 'Invoice', 5],
      ['direct-model-construction', 'Customer', 6],
    ]);
  });

  it('(c) validates requiredFor presence and allowed values on @smrt() models', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      'src/lib/models/Ticket.ts',
      [
        "import { field, foreignKey, smrt, SmrtObject, tenantId } from '@happyvertical/smrt-core';",
        '',
        '@smrt()',
        'export class Ticket extends SmrtObject {',
        '  @tenantId()',
        "  tenantId = '';",
        '',
        "  @field({ required: true, requiredFor: 'identity' })",
        "  code = '';",
        '',
        '  @field({ required: true })',
        "  title = '';",
        '',
        '  @field()',
        '  externalId!: string;',
        '',
        "  @field({ required: true, requiredFor: 'because' })",
        "  reasonBad = '';",
        '',
        "  @field({ requiredFor: 'identity' })",
        '  optionalWithReason?: string;',
        '',
        '  @foreignKey(Ticket, { required: true })',
        '  parentId = null;',
        '}',
        '',
      ].join('\n'),
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(false);
    expect(report.findings.map((f) => [f.code, f.symbol])).toEqual([
      ['missing-required-for', 'Ticket.title'],
      ['missing-required-for', 'Ticket.externalId'],
      ['invalid-required-for', 'Ticket.reasonBad'],
      ['invalid-required-for', 'Ticket.optionalWithReason'],
      ['missing-required-for', 'Ticket.parentId'],
    ]);
  });

  it('(d) flags decimal money fields and allows integer minor units and decimal rates', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      'src/lib/models/Order.ts',
      [
        "import { field, smrt, SmrtObject } from '@happyvertical/smrt-core';",
        '',
        '@smrt()',
        'export class Order extends SmrtObject {',
        '  totalAmountMinor = 0;',
        '  taxRate = 0.0;',
        '  itemCount = 0;',
        '  totalAmount = 0.0;',
        "  @field({ type: 'decimal' })",
        '  unitPrice = 0;',
        '',
        '  compute() {',
        '    const price = 1.5;',
        '    return price;',
        '  }',
        '}',
        '',
      ].join('\n'),
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(false);
    expect(report.findings.map((f) => [f.code, f.symbol])).toEqual([
      ['decimal-money-field', 'Order.totalAmount'],
      ['decimal-money-field', 'Order.unitPrice'],
    ]);
  });

  it('(e) flags $app/* and $env/* imports inside module models/services and top-level runtime.getCollection()/classOptions()', () => {
    const root = createTempProject();

    writeProjectFile(
      root,
      'src/lib/modules/orders/models/Order.ts',
      [
        "import { page } from '$app/state';",
        "import { smrt, SmrtObject } from '@happyvertical/smrt-core';",
        '@smrt()',
        'export class Order extends SmrtObject {}',
        'export const currentPath = page?.url?.pathname;',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/lib/modules/orders/services/order-service.ts',
      [
        "import { env } from '$env/dynamic/private';",
        '',
        'const retained = await runtime.getCollection("Order");',
        'const retainedOpts = runtime.classOptions("Order");',
        '',
        'export const lazyGetter = () => runtime.getCollection("Order");',
        '',
        'export async function listOrders(reqRuntime: typeof runtime) {',
        '  const col = await reqRuntime.getCollection("Order");',
        '  return { col, env, retained, retainedOpts };',
        '}',
        '',
      ].join('\n'),
    );

    writeProjectFile(
      root,
      'src/routes/+page.server.ts',
      "import { env } from '$env/dynamic/private';\nexport const load = () => ({ ok: Boolean(env) });\n",
    );

    const report = runDoctorStaticCheck(root);
    expect(report.ok).toBe(false);
    expect(report.findings.map((f) => [f.code, f.file, f.symbol])).toEqual([
      [
        'module-framework-leak',
        'src/lib/modules/orders/models/Order.ts',
        '$app/state',
      ],
      [
        'module-framework-leak',
        'src/lib/modules/orders/services/order-service.ts',
        '$env/dynamic/private',
      ],
      [
        'retained-request-collection',
        'src/lib/modules/orders/services/order-service.ts',
        'runtime.getCollection',
      ],
      [
        'retained-request-collection',
        'src/lib/modules/orders/services/order-service.ts',
        'runtime.classOptions',
      ],
    ]);
  });

  it('doctor.handler supports --check --json and standalone --check with non-zero exit on violations', async () => {
    const root = createTempProject();
    writeProjectFile(
      root,
      'src/lib/server/bad.ts',
      "export const sql = 'DROP TABLE leaked_table';\n",
    );

    const originalCwd = process.cwd();
    process.chdir(root);
    try {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((
        code?: string | number | null,
      ) => {
        throw new Error(`exit:${code ?? ''}`);
      }) as typeof process.exit);

      const handler = utilityCommands.doctor.handler;
      if (!handler) throw new Error('doctor handler missing');

      await expect(handler([], { check: true, json: true })).rejects.toThrow(
        'exit:1',
      );

      const jsonOut = logSpy.mock.calls.flat().join('\n');
      const parsed = JSON.parse(jsonOut) as {
        ok: boolean;
        findings: Array<{ code: string }>;
      };
      expect(parsed.ok).toBe(false);
      expect(parsed.findings[0]?.code).toBe('hand-written-ddl');

      logSpy.mockClear();
      await expect(handler([], { check: true })).rejects.toThrow('exit:1');
      const textOut = logSpy.mock.calls.flat().join('\n');
      expect(textOut).toContain('Static Source Guardrails (--check)');
      expect(textOut).toContain('[hand-written-ddl]');

      exitSpy.mockRestore();
      logSpy.mockRestore();
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('doctor.handler --check exits cleanly (0) on a clean project', async () => {
    const root = createTempProject();
    writeProjectFile(
      root,
      'src/lib/models/Note.ts',
      [
        "import { field, smrt, SmrtObject } from '@happyvertical/smrt-core';",
        '@smrt()',
        'export class Note extends SmrtObject {',
        "  @field({ required: true, requiredFor: 'identity' })",
        "  slug = '';",
        '}',
        '',
      ].join('\n'),
    );

    const originalCwd = process.cwd();
    process.chdir(root);
    try {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((
        code?: string | number | null,
      ) => {
        throw new Error(`exit:${code ?? ''}`);
      }) as typeof process.exit);

      const handler = utilityCommands.doctor.handler;
      if (!handler) throw new Error('doctor handler missing');

      await handler([], { check: true, json: true });
      const parsed = JSON.parse(logSpy.mock.calls.flat().join('\n')) as {
        ok: boolean;
      };
      expect(parsed.ok).toBe(true);
      expect(exitSpy).not.toHaveBeenCalled();

      logSpy.mockClear();
      await handler([], { check: true });
      expect(logSpy.mock.calls.flat().join('\n')).toContain(
        'Static source guardrails passed',
      );
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      process.chdir(originalCwd);
    }
  });
});
