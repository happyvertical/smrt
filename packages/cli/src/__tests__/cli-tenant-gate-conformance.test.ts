/**
 * Issue #6627: CLI transport tenancy gate (`--tenant` / `--all-tenants`) and
 * structured JSON error envelope (`toTransportErrorEnvelope`) conformance.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  field,
  ObjectRegistry,
  SmrtCollection,
  SmrtObject,
  smrt,
  toTransportErrorEnvelope,
} from '@happyvertical/smrt-core';
import { setTenantEntryPointRunner } from '@happyvertical/smrt-core/generators';
import { setRuntimeExposureGate } from '@happyvertical/smrt-core/runtime-exposure';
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
    setRuntimeExposureGate(undefined);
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

  it('fails closed when tenancy runner is absent, auto-bootstraps consumer @happyvertical/smrt-tenancy, rejects empty --tenant, and emits typed 400/404 JSON envelopes', async () => {
    // 1. Clear pre-installed runner: when @happyvertical/smrt-tenancy is not
    // installed in the invoking project, tenant-scoped commands must still
    // refuse execution fail-closed instead of running unscoped.
    setTenantEntryPointRunner(undefined);

    const cli = new CLIGenerator({ prompt: false, colors: false }, { db });
    const handler = cli.generateHandler();

    let missingPkgErr: Error | undefined;
    try {
      await handler(['clitenantitem:list', '--json']);
    } catch (error) {
      missingPkgErr = error as Error;
    }
    expect(missingPkgErr).toBeDefined();
    expect(JSON.parse(missingPkgErr?.message ?? '{}')).toMatchObject({
      ok: false,
      code: 'TENANT_CONTEXT_REQUIRED',
      status: 403,
    });

    // 2. When @happyvertical/smrt-tenancy is installed only in the consumer's
    // dependency graph (not @happyvertical/smrt-cli's), fresh unscoped commands
    // resolve it via importConsumerPackage, call enableTenancy(), and fail closed.
    const consumerRoot = mkdtempSync(join(tmpdir(), 'smrt-cli-tenancy-'));
    try {
      const tenancyPkgDir = join(
        consumerRoot,
        'node_modules/@happyvertical/smrt-tenancy',
      );
      mkdirSync(tenancyPkgDir, { recursive: true });
      const generatorsUrl = pathToFileURL(
        join(import.meta.dirname, '../../../core/dist/generators/index.js'),
      ).href;
      writeFileSync(
        join(tenancyPkgDir, 'package.json'),
        JSON.stringify({
          name: '@happyvertical/smrt-tenancy',
          version: '0.0.0-test',
          type: 'module',
          exports: { '.': './index.js' },
        }),
      );
      writeFileSync(
        join(tenancyPkgDir, 'index.js'),
        [
          `import { setTenantEntryPointRunner } from ${JSON.stringify(generatorsUrl)};`,
          'let enabled = false;',
          'export function isTenancyEnabled() { return enabled; }',
          'export function enableTenancy() {',
          '  enabled = true;',
          '  setTenantEntryPointRunner(async (options, fn) => {',
          '    if (!options.tenantId && !options.allowCrossTenant) {',
          "      throw Object.assign(new Error('Consumer tenancy gate refused unscoped CLI read'), { code: 'TENANT_CONTEXT_REQUIRED', status: 403 });",
          '    }',
          '    return fn();',
          '  });',
          '}',
        ].join('\n'),
      );

      vi.spyOn(process, 'cwd').mockReturnValue(consumerRoot);
      setTenantEntryPointRunner(undefined);

      let unscopedErr: Error | undefined;
      try {
        await handler(['clitenantitem:list', '--json']);
      } catch (error) {
        unscopedErr = error as Error;
      }
      expect(unscopedErr).toBeDefined();
      expect(JSON.parse(unscopedErr?.message ?? '{}')).toEqual({
        ok: false,
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Consumer tenancy gate refused unscoped CLI read',
        status: 403,
      });
      expect(
        (globalThis as { __smrtTenantEntryPointRunner?: unknown })
          .__smrtTenantEntryPointRunner,
      ).toBeTypeOf('function');
    } finally {
      rmSync(consumerRoot, { recursive: true, force: true });
    }

    // Empty --tenant "" and trailing --tenant must return 400 CLI_INVALID_TENANT_FLAG
    let emptyTenantErr: Error | undefined;
    try {
      await handler(['clitenantitem:list', '--tenant', '   ', '--json']);
    } catch (error) {
      emptyTenantErr = error as Error;
    }
    expect(JSON.parse(emptyTenantErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'CLI_INVALID_TENANT_FLAG',
      message: '--tenant must be a non-empty tenant ID.',
      status: 400,
    });

    let trailingTenantErr: Error | undefined;
    try {
      await handler(['clitenantitem:list', '--json', '--tenant']);
    } catch (error) {
      trailingTenantErr = error as Error;
    }
    expect(JSON.parse(trailingTenantErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'CLI_INVALID_TENANT_FLAG',
      message: '--tenant must be a non-empty tenant ID.',
      status: 400,
    });

    // Missing required argument with --json must return 400 CLI_MISSING_ARGUMENTS
    let missingArgErr: Error | undefined;
    try {
      await handler(['clitenantitem:get', '--json']);
    } catch (error) {
      missingArgErr = error as Error;
    }
    expect(JSON.parse(missingArgErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'CLI_MISSING_ARGUMENTS',
      message: 'Missing required arguments: id',
      status: 400,
    });

    // Missing row on update/delete with --json must return 404 not_found
    let updateMissingErr: Error | undefined;
    try {
      await handler([
        'clitenantitem:update',
        '00000000-0000-4000-8000-000000000999',
        '--title',
        'Nope',
        '--all-tenants',
        '--json',
      ]);
    } catch (error) {
      updateMissingErr = error as Error;
    }
    expect(JSON.parse(updateMissingErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'not_found',
      message: 'CliTenantItem not found',
      status: 404,
    });

    let deleteMissingErr: Error | undefined;
    try {
      await handler([
        'clitenantitem:delete',
        '00000000-0000-4000-8000-000000000999',
        '--force',
        '--all-tenants',
        '--json',
      ]);
    } catch (error) {
      deleteMissingErr = error as Error;
    }
    expect(JSON.parse(deleteMissingErr?.message ?? '{}')).toEqual({
      ok: false,
      code: 'not_found',
      message: 'CliTenantItem not found',
      status: 404,
    });

    // Untyped 5xx stays opaque in toTransportErrorEnvelope
    expect(
      toTransportErrorEnvelope(new Error('Internal DB pool not found')),
    ).toEqual({
      ok: false,
      code: 'internal_error',
      message: 'Internal server error.',
      status: 500,
    });

    setTenantEntryPointRunner(undefined);
  });

  it('evaluates runtime exposure lookup and create target resolution against the effective --tenant override', async () => {
    const seenTenants: Array<string | null | undefined> = [];
    setRuntimeExposureGate({
      isEnabled(_model, context) {
        seenTenants.push(context.tenantId);
        return context.tenantId === 'tenant-a';
      },
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // Host default context is tenant-b (disabled), while CLI flag passes --tenant tenant-a (enabled)
    const cli = new CLIGenerator(
      { prompt: false, colors: false },
      { db, tenantId: 'tenant-b' },
    );
    const handler = cli.generateHandler();

    await handler([
      'clitenantitem:create',
      '--title',
      'ScopedCreate',
      '--tenant',
      'tenant-a',
      '--json',
    ]);
    expect(seenTenants).toContain('tenant-a');

    // Conversely, host default tenant-a (enabled) must not bypass --tenant tenant-b (disabled)
    const cliAllowedHost = new CLIGenerator(
      { prompt: false, colors: false },
      { db, tenantId: 'tenant-a' },
    );
    await expect(
      cliAllowedHost.generateHandler()([
        'clitenantitem:create',
        '--title',
        'BlockedCreate',
        '--tenant',
        'tenant-b',
        '--json',
      ]),
    ).rejects.toThrow(/Unknown command/);
  });
});
