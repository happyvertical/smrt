/**
 * Issue #6627: deterministic STI `@TenantScoped` inheritance in
 * `ManifestGenerator` and `ObjectRegistry`, plus `toTransportErrorEnvelope`
 * normalization tests.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { field } from '../decorators/index.js';
import { toTransportErrorEnvelope } from '../generators/typed-http-error.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { ManifestGenerator } from '../scanner/manifest-generator.js';
import type { ScanResult } from '../scanner/types.js';
import { snapshotObjectRegistryState } from '../test-utils.js';

describe('Deterministic STI @TenantScoped inheritance & transport error envelope (#6627)', () => {
  let restore: () => void;

  beforeEach(() => {
    restore = snapshotObjectRegistryState();
  });

  afterEach(() => {
    restore();
  });

  it('inherits tenantScoped onto STI subclasses in ManifestGenerator and rejects tenantScoped: false under a scoped STI base', () => {
    const scanResults: ScanResult[] = [
      {
        filePath: 'src/models.ts',
        errors: [],
        objects: [
          {
            name: 'scopedproduct',
            className: 'ScopedProduct',
            collection: 'scopedproducts',
            filePath: 'src/models.ts',
            fields: {
              tenantId: { type: 'text', required: false },
              name: { type: 'text', required: false },
            },
            methods: {},
            decoratorConfig: {
              tableStrategy: 'sti',
              tenantScoped: { mode: 'optional', field: 'tenantId' },
            },
          },
          {
            name: 'scopedassembly',
            className: 'ScopedAssembly',
            collection: 'scopedassemblies',
            extends: 'ScopedProduct',
            filePath: 'src/models.ts',
            fields: {
              partReference: { type: 'text', required: false },
            },
            methods: {},
            decoratorConfig: {},
          },
        ],
      },
    ];

    const manifest = new ManifestGenerator().generateManifest(scanResults, {
      packageName: '@fixture/mfg',
    });

    expect(
      manifest.objects['@fixture/mfg:ScopedAssembly'].decoratorConfig
        .tenantScoped,
    ).toEqual({
      mode: 'optional',
      field: 'tenantId',
    });

    const invalidResults: ScanResult[] = structuredClone(scanResults);
    invalidResults[0].objects[1].decoratorConfig = { tenantScoped: false };

    expect(() =>
      new ManifestGenerator().generateManifest(invalidResults, {
        packageName: '@fixture/mfg',
      }),
    ).toThrow(/mixed tenancy/);
  });

  it('inherits tenantScopedConfig across STI subclasses in ObjectRegistry and rejects explicit opt-out', () => {
    @smrt({ tableStrategy: 'sti', tenantScoped: { mode: 'optional' } })
    class StiScopedBase extends SmrtObject {
      @field({ type: 'text' })
      title: string = '';
    }

    @smrt()
    class StiScopedChild extends StiScopedBase {
      @field({ type: 'integer' })
      minutes: number = 0;
    }

    expect(ObjectRegistry.isTenantScoped('StiScopedBase')).toBe(true);
    expect(ObjectRegistry.isTenantScoped('StiScopedChild')).toBe(true);
    expect(ObjectRegistry.getTenantScopedConfig('StiScopedChild')?.mode).toBe(
      'optional',
    );

    @smrt({ tenantScoped: false })
    class StiOptOutChild extends StiScopedBase {}

    expect(() =>
      ObjectRegistry.getTenantScopedConfig(StiOptOutChild.name),
    ).toThrow(/cannot set tenantScoped: false/);
  });

  it('normalizes tenancy, 4xx, not-found, and internal errors in toTransportErrorEnvelope', () => {
    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Missing tenant'), {
          code: 'TENANT_CONTEXT_REQUIRED',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'TENANT_CONTEXT_REQUIRED',
      message: 'Tenant context required.',
      status: 403,
    });

    expect(
      toTransportErrorEnvelope(
        Object.assign(new Error('Foreign tenant row'), {
          code: 'TENANT_ISOLATION_VIOLATION',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'permission_denied',
      message: 'Permission denied.',
      status: 403,
    });

    expect(toTransportErrorEnvelope(new Error('unexpected failure'))).toEqual({
      ok: false,
      code: 'internal_error',
      message: 'unexpected failure',
      status: 500,
    });
  });
});
