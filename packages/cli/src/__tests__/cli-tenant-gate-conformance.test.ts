/**
 * Issue #6627: CLI transport tenancy gate (`--tenant` / `--all-tenants`) and
 * structured JSON error envelope (`toTransportErrorEnvelope`) conformance.
 */
import {
  field,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
  toTransportErrorEnvelope,
} from '@happyvertical/smrt-core';
import { setTenantEntryPointRunner } from '@happyvertical/smrt-core/generators';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIGenerator } from '../cli-generator.js';

@smrt({ tenantScoped: { mode: 'optional' } })
class CliTenantItem extends SmrtObject {
  @field({ type: 'text' })
  title: string = '';

  @field({ type: 'text', nullable: true })
  tenantId: string | null = null;
}

class CliTenantItemCollection extends SmrtCollection<CliTenantItem> {
  static readonly _itemClass = CliTenantItem;
}

describe('CLI transport tenancy gate & error envelope conformance (#6627)', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  const gateCalls: Array<{
    className?: string;
    tenantId?: string | null;
    allowCrossTenant?: boolean;
    surface?: string;
  }> = [];

  beforeEach(async () => {
    gateCalls.length = 0;
    ObjectRegistry.registerCollection('CliTenantItem', CliTenantItemCollection);
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['CliTenantItem'],
    });

    const coll = await CliTenantItemCollection.create({ db });
    const a = await coll.create({ title: 'Alpha', tenantId: 'tenant-a' });
    await a.save();
    const b = await coll.create({ title: 'Bravo', tenantId: 'tenant-b' });
    await b.save();

    setTenantEntryPointRunner(async (options, fn) => {
      gateCalls.push(options);
      const isScoped = options.className
        ? ObjectRegistry.isTenantScoped(options.className)
        : false;
      if (isScoped && !options.tenantId && !options.allowCrossTenant) {
        throw Object.assign(
          new Error(
            `${options.surface ?? 'CLI'} requires --tenant or --all-tenants for ${options.className}`,
          ),
          {
            code: 'TENANT_CONTEXT_REQUIRED',
            status: 403,
          },
        );
      }
      return fn();
    });
  });

  afterEach(async () => {
    setTenantEntryPointRunner(undefined);
    vi.restoreAllMocks();
    await db?.close?.();
  });

  it('fails closed without --tenant or --all-tenants and returns structured JSON error envelope with --json', async () => {
    const cli = new CLIGenerator({ prompt: false, colors: false }, { db });
    const handler = cli.generateHandler();

    let caught: Error | undefined;
    try {
      await handler(['clitenantitem:list', '--json']);
    } catch (error) {
      caught = error as Error;
    }

    expect(caught).toBeDefined();
    const envelope = JSON.parse(caught?.message ?? '{}');
    expect(envelope).toEqual({
      ok: false,
      code: 'TENANT_CONTEXT_REQUIRED',
      message: expect.stringMatching(/CLI requires --tenant or --all-tenants/),
      status: 403,
    });
    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0]).toMatchObject({
      surface: 'CLI',
      allowCrossTenant: false,
    });
  });

  it('passes --tenant and --all-tenants to runWithTenantGate and rejects conflicting flags', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg?: unknown) => {
      logs.push(String(msg ?? ''));
    });

    const cli = new CLIGenerator({ prompt: false, colors: false }, { db });
    const handler = cli.generateHandler();

    await handler(['clitenantitem:list', '--tenant', 'tenant-a', '--json']);
    expect(gateCalls.at(-1)).toMatchObject({
      surface: 'CLI',
      tenantId: 'tenant-a',
      allowCrossTenant: false,
    });
    const parsedList = JSON.parse(logs.join('\n'));
    expect(Array.isArray(parsedList)).toBe(true);

    logs.length = 0;
    await handler(['clitenantitem:list', '--all-tenants', '--json']);
    expect(gateCalls.at(-1)).toMatchObject({
      surface: 'CLI',
      allowCrossTenant: true,
    });

    let conflictErr: Error | undefined;
    try {
      await handler([
        'clitenantitem:list',
        '--tenant',
        'tenant-a',
        '--all-tenants',
        '--json',
      ]);
    } catch (error) {
      conflictErr = error as Error;
    }
    expect(conflictErr).toBeDefined();
    expect(JSON.parse(conflictErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'CLI_CONFLICTING_TENANT_FLAGS',
      message: 'Cannot combine --tenant and --all-tenants.',
      status: 400,
    });
  });

  it('normalizes not_found and TENANT_ISOLATION_VIOLATION consistently via toTransportErrorEnvelope', () => {
    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Cross-tenant row'), {
          code: 'TENANT_ISOLATION_VIOLATION',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'permission_denied',
      message: 'Permission denied.',
      status: 403,
    });

    expect(
      toTransportErrorEnvelope(new Error('CliTenantItem not found')),
    ).toEqual({
      ok: false,
      code: 'not_found',
      message: 'CliTenantItem not found',
      status: 404,
    });
  });
});
